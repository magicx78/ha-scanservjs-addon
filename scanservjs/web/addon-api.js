/* Zusatz-API des Addons unter <ingress>/addon-api/ (immer aktiv):
 *   - Scan-Voreinstellungen (gleiche Felder wie die scanservjs-Oberflaeche),
 *     gespeichert in /data/scan-presets.json, fuer alle Geraete gleich.
 *   - Schnellscan: leitet eine Scan-Anfrage an die eigene scanservjs-API weiter
 *     (/api/v1/scan) und merkt sich dabei die Voreinstellung fuer den Verlauf.
 *   - Scan per Voreinstellung ohne Browser (z. B. rest_command aus HA).
 *   - Verlauf: Scans (scan-history.jsonl) sowie gesendete und empfangene Faxe
 *     (aus /data/fax/fax-log.jsonl).
 *
 * Wird von config.local.js vor app.listen() registriert. afterScan() ruft
 * recordScan() fuer jeden fertigen Scan (Oberflaeche, Schnellscan, API).
 */
const fs = require('fs/promises');
const fsSync = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.ADDON_DATA_DIR || '/data';
const PRESETS_FILE = path.join(DATA_DIR, 'scan-presets.json');
const HISTORY_FILE = path.join(DATA_DIR, 'scan-history.jsonl');
const FAX_DIR = process.env.FAX_DATA_DIR || '/data/fax';
const FAX_LOG = path.join(FAX_DIR, 'fax-log.jsonl');
const MAX_PRESETS = 20;
const MAX_HISTORY = 500;
const SCAN_TIMEOUT_MS = 15 * 60 * 1000;
const UNATTENDED_BATCH = new Set(['none', 'auto']);
const TEXT_FIELDS = ['deviceId', 'mode', 'source', 'adfMode'];

const ha = require('./ha-bridge.js');

let scanning = false;
let pendingPreset = '';
// Offener Stapel (Sortiert/Manuell): zwischen den Durchgaengen darf kein neuer
// Scan mit index 1 starten, sonst loescht scanservjs die schon gescannten Seiten.
const BATCH_OPEN_MS = 15 * 60 * 1000;
let batchOpenUntil = 0;

// --- Hilfen ------------------------------------------------------------------

async function writeAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
  await fs.writeFile(temp, text);
  await fs.rename(temp, file);
}

async function readJsonLines(file) {
  try {
    const text = await fs.readFile(file, 'utf8');
    return text.split('\n').filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch (e) { return null; } })
      .filter(Boolean);
  } catch (error) {
    return [];
  }
}

const isText = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;

// --- Voreinstellungen ----------------------------------------------------------

/**
 * Prueft und bereinigt eine Scan-Anfrage aus dem Browser. Gueltige Werte fuer
 * Geraet, Modus usw. prueft danach scanservjs selbst (Request-Klasse).
 * @returns {{params: object, filters: string[], pipeline: string, batch: string}}
 */
function cleanRequest(input) {
  if (!input || typeof input !== 'object' || !input.params || typeof input.params !== 'object') {
    throw new Error('Einstellungen fehlen');
  }
  const params = {};
  for (const key of TEXT_FIELDS) {
    if (input.params[key] !== undefined && input.params[key] !== null && input.params[key] !== '') {
      if (!isText(input.params[key])) {
        throw new Error(`Ungueltiger Wert fuer ${key}`);
      }
      params[key] = input.params[key];
    }
  }
  if (!params.deviceId) {
    throw new Error('Kein Geraet gewaehlt');
  }
  const resolution = Number(input.params.resolution);
  if (input.params.resolution !== undefined && input.params.resolution !== '') {
    if (!Number.isFinite(resolution) || resolution < 1 || resolution > 9600) {
      throw new Error('Ungueltige Aufloesung');
    }
    params.resolution = resolution;
  }
  for (const key of ['brightness', 'contrast']) {
    if (input.params[key] !== undefined) {
      const n = Number(input.params[key]);
      if (Number.isFinite(n) && n >= -100 && n <= 100) {
        params[key] = n;
      }
    }
  }
  const filters = Array.isArray(input.filters) ? input.filters : [];
  if (filters.length > 10 || !filters.every(f => isText(f))) {
    throw new Error('Ungueltige Filter');
  }
  if (!isText(input.pipeline)) {
    throw new Error('Kein Format gewaehlt');
  }
  const batch = isText(input.batch, 40) ? input.batch : 'none';
  return { params, filters, pipeline: input.pipeline, batch };
}

async function readPresets() {
  try {
    const data = JSON.parse(await fs.readFile(PRESETS_FILE, 'utf8'));
    return {
      defaultId: typeof data.defaultId === 'string' ? data.defaultId : '',
      presets: Array.isArray(data.presets) ? data.presets : []
    };
  } catch (error) {
    return { defaultId: '', presets: [] };
  }
}

/** Prueft die komplette Liste aus dem Browser und vergibt fehlende IDs. */
function cleanPresets(input) {
  if (!input || !Array.isArray(input.presets)) {
    throw new Error('Liste der Voreinstellungen fehlt');
  }
  if (input.presets.length > MAX_PRESETS) {
    throw new Error(`Hoechstens ${MAX_PRESETS} Voreinstellungen`);
  }
  const seen = new Set();
  const presets = input.presets.map(p => {
    const name = String((p && p.name) || '').trim();
    if (!name || name.length > 40) {
      throw new Error('Name der Voreinstellung: 1 bis 40 Zeichen');
    }
    let id = String(p.id || '');
    if (!/^[a-z0-9]{8}$/.test(id) || seen.has(id)) {
      id = crypto.randomBytes(4).toString('hex');
    }
    seen.add(id);
    return { id, name, request: cleanRequest(p.request) };
  });
  const defaultId = presets.some(p => p.id === input.defaultId) ? input.defaultId : '';
  return { defaultId, presets };
}

// --- Scan ---------------------------------------------------------------------

/**
 * POST mit JSON an 127.0.0.1. http.request statt fetch: fetch bricht nach 300 s
 * ohne Antwort-Header ab (undici headersTimeout), scanservjs antwortet aber erst,
 * wenn alle Seiten gescannt und verarbeitet sind (grosse Stapel, OCR).
 * @returns {Promise<{status: number, text: string}>}
 */
function postJson(port, urlPath, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, path: urlPath, method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Content-Length': payload.length },
      signal: AbortSignal.timeout(timeoutMs)
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Schickt eine Anfrage an die eigene scanservjs-API. Nur eine gleichzeitig,
 * weil scanservjs selbst parallele Scans nicht abfaengt.
 */
async function forwardScan(port, body, presetName) {
  if (scanning) {
    const error = new Error('Es laeuft schon ein Scan. Bitte warten.');
    error.status = 409;
    throw error;
  }
  scanning = true;
  pendingPreset = presetName || '';
  try {
    const { status, text } = await postJson(port, '/api/v1/scan', body, SCAN_TIMEOUT_MS);
    let data;
    try { data = JSON.parse(text); } catch (e) { data = { message: text }; }
    if (status < 200 || status > 299) {
      batchOpenUntil = 0;
      const error = new Error((data && (data.message || data.error)) || `scanservjs: HTTP ${status}`);
      error.status = 502;
      throw error;
    }
    batchOpenUntil = data && 'index' in data && !data.file ? Date.now() + BATCH_OPEN_MS : 0;
    return data;
  } finally {
    scanning = false;
    // afterScan laeuft vor der Antwort; danach gilt die Voreinstellung nicht mehr.
    pendingPreset = '';
  }
}

// --- Verlauf --------------------------------------------------------------------

async function trimHistory() {
  const entries = await readJsonLines(HISTORY_FILE);
  if (entries.length > MAX_HISTORY) {
    await writeAtomic(HISTORY_FILE, `${entries.slice(-MAX_HISTORY).map(e => JSON.stringify(e)).join('\n')}\n`);
  }
}

let appended = 0;

/**
 * Traegt einen fertigen Scan ein und meldet ihn an HA.
 * @param {{name: string, fullname: string, size?: number}} fileInfo
 * @param {string} copied  Ziel der Paperless-Kopie (leer = keine)
 * @param {{source?: string, title?: string, files?: string[]}} [extra]  Herkunft (z. B. Drucker HA-Scan), Seiten
 */
async function recordScan(fileInfo, copied, extra = {}) {
  let size = fileInfo.size;
  if (!Number.isFinite(size)) {
    size = (await fs.stat(fileInfo.fullname).catch(() => ({ size: 0 }))).size;
  }
  const entry = { time: new Date().toISOString(), file: fileInfo.name, size, preset: pendingPreset, copied: copied || '' };
  if (extra && Array.isArray(extra.files) && extra.files.length > 1) {
    entry.files = extra.files; // mehrseitiger Scan: eine Datei je Seite
  }
  if (extra && extra.source) {
    // Druckauftrag (HA-Scan): Herkunft statt Voreinstellung, Dokumentname dazu.
    entry.source = String(extra.source).slice(0, 40);
    entry.preset = entry.source;
    if (extra.title) {
      entry.title = String(extra.title).slice(0, 200);
    }
  }
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.appendFile(HISTORY_FILE, `${JSON.stringify(entry)}\n`);
  appended += 1;
  if (appended % 50 === 0) {
    await trimHistory();
  }
  // Nicht warten: ein haengender Supervisor darf den Scan nicht verzoegern.
  ha.scanCompleted(entry).catch(() => {});
  return entry;
}

async function scanHistory(outputDir, limit) {
  const entries = (await readJsonLines(HISTORY_FILE)).slice(-limit).reverse();
  return entries.map(e => ({ ...e, available: Boolean(outputDir) && fsSync.existsSync(path.join(outputDir, path.basename(e.file))) }));
}

async function faxHistory(kind, limit) {
  const wanted = kind === 'fax-received' ? new Set(['received', 'rx-error']) : new Set(['sent', 'send-error']);
  const dir = path.join(FAX_DIR, kind === 'fax-received' ? 'received' : 'sent');
  const entries = (await readJsonLines(FAX_LOG)).filter(e => wanted.has(e.event)).slice(-limit).reverse();
  return entries.map(e => {
    const file = e.archive || e.file || '';
    return { ...e, archive: file, available: Boolean(file) && fsSync.existsSync(path.join(dir, path.basename(file))) };
  });
}

// --- Routen --------------------------------------------------------------------

/**
 * @param {import('express').Express} app
 * @param {any} express
 * @param {{outputDir: () => string, port: () => number, faxEnabled: boolean, faxRxEnabled: boolean}} env
 */
function register(app, express, env) {
  const send = (res, code, body) => res.status(code).json(body);
  const json = express.json({ limit: '256kb' });

  app.get('/addon-api/info', (req, res) => {
    send(res, 200, {
      fax: env.faxEnabled || env.faxRxEnabled,
      faxSend: env.faxEnabled,
      faxReceive: env.faxRxEnabled,
      ha: ha.enabled(),
      scanning
    });
  });

  app.get('/addon-api/presets', async (req, res) => {
    send(res, 200, await readPresets());
  });

  app.put('/addon-api/presets', json, async (req, res) => {
    try {
      const data = cleanPresets(req.body);
      await writeAtomic(PRESETS_FILE, JSON.stringify(data, null, 2));
      send(res, 200, data);
    } catch (error) {
      send(res, 400, { error: error.message });
    }
  });

  // Schnellscan aus dem Browser: alle Stapel-Modi, Durchgaenge (index) wie die Oberflaeche.
  app.post('/addon-api/scan', json, async (req, res) => {
    try {
      const request = cleanRequest(req.body && req.body.request);
      const index = Number((req.body && req.body.index) || 1);
      if (!Number.isInteger(index) || index < -1 || index > 500 || index === 0) {
        return send(res, 400, { error: 'Ungueltiger Durchgang' });
      }
      const preset = isText(req.body.preset, 40) ? req.body.preset : '';
      if (index === 1 && Date.now() < batchOpenUntil) {
        batchOpenUntil = 0; // neuer Start aus dem Browser verwirft den offenen Stapel bewusst
      }
      return send(res, 200, await forwardScan(env.port(), { ...request, index }, preset));
    } catch (error) {
      return send(res, error.status || 400, { error: error.message });
    }
  });

  // Scan ohne Browser, z. B. aus einer HA-Automation (rest_command). Nur Stapel-Modi
  // ohne Rueckfrage (Aus, Automatisch).
  app.post('/addon-api/presets/:id/scan', async (req, res) => {
    const { presets } = await readPresets();
    const preset = presets.find(p => p.id === String(req.params.id || ''));
    if (!preset) {
      return send(res, 404, { error: 'Voreinstellung nicht gefunden' });
    }
    if (Date.now() < batchOpenUntil) {
      return send(res, 409, { error: 'Im Schnellscan ist ein mehrseitiger Scan offen. Erst dort beenden.' });
    }
    if (!UNATTENDED_BATCH.has(preset.request.batch)) {
      return send(res, 400, { error: 'Ohne Browser nur mit „Mehrseitiges Scannen“ Aus oder Automatisch' });
    }
    try {
      const result = await forwardScan(env.port(), { ...preset.request, index: 1 }, preset.name);
      return send(res, 200, { ok: true, preset: preset.name, file: result.file ? result.file.name : '',
        files: result.file ? result.file.files || [result.file.name] : [] });
    } catch (error) {
      return send(res, error.status || 500, { error: error.message });
    }
  });

  app.get('/addon-api/history', async (req, res) => {
    const kind = String(req.query.kind || 'scan');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), MAX_HISTORY);
    if (kind === 'scan') {
      return send(res, 200, { kind, entries: await scanHistory(env.outputDir(), limit) });
    }
    if (kind === 'fax-sent' || kind === 'fax-received') {
      return send(res, 200, { kind, entries: await faxHistory(kind, limit) });
    }
    return send(res, 400, { error: 'kind: scan, fax-sent oder fax-received' });
  });

  trimHistory().catch(() => {});
  readJsonLines(HISTORY_FILE)
    .then(entries => ha.start(entries))
    .catch(() => ha.start());
}

module.exports = { register, recordScan, cleanRequest, cleanPresets };
