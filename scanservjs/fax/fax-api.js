/* Fax senden ueber den Brother-PC-FAX-Treiber (brpcfax / CUPS-Warteschlange BRFAX)
 * und Anzeige empfangener Faxe (pcfax-rx.py, Option fax_receive_enable).
 *
 * Wird von config.local.js nur geladen, wenn fax_enable oder fax_receive_enable an ist.
 * Die Sende-Routen antworten nur bei fax_enable mit etwas anderem als 403.
 * Haengt sich vor app.listen() in die Express-App von scanservjs ein und stellt
 * unter <ingress>/fax-api/ eine kleine API fuer die Seite <ingress>/fax/ bereit.
 *
 * Ablauf einer Sendung (bewusst zweistufig, eine Sendung pro Klick):
 *   1. POST fax-api/prepare  (Datei aus der scanservjs-Liste oder Upload + Nummer)
 *      -> PDF wird erzeugt, Seiten gezaehlt, Nummer geprueft, Einmal-Token
 *   2. POST fax-api/send     (Token + dieselbe Nummer, nach Bestaetigung im Browser)
 *      -> brpcfax, Protokolleintrag, Kopie des PDFs nach copy_scans_to
 * Ein Token ist genau einmal gueltig und verfaellt nach 10 Minuten.
 */
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { normalizeNumber, numberFromTitle } = require('./fax-number.js');

const FAX_DIR = process.env.FAX_DATA_DIR || '/data/fax';
const OUTBOX = path.join(FAX_DIR, 'outbox');
const LOG_FILE = path.join(FAX_DIR, 'fax-log.jsonl');
const RECEIVED_DIR = path.join(FAX_DIR, 'received');
const RX_STATUS_FILE = path.join(FAX_DIR, 'rx-status.json');
const RECEIVED_NAME = /^fax_empfangen_[A-Za-z0-9_+-]+\.pdf$/;
// Verlauf: Kopie jedes gesendeten Faxes (die letzten FAX_HISTORY_KEEP Stueck).
const SENT_DIR = path.join(FAX_DIR, 'sent');
const SENT_NAME = /^fax_gesendet_[0-9_-]+\.pdf$/;
function historyKeep() {
  const keep = Number(process.env.FAX_HISTORY_KEEP || 50);
  return Number.isInteger(keep) && keep >= 0 && keep <= 1000 ? keep : 50;
}
const sendEnabled = () => process.env.FAX_ENABLE === 'true';
const receiveEnabled = () => process.env.FAX_RX_ENABLE === 'true';
const printerEnabled = () => sendEnabled() && process.env.FAX_PRINTER_ENABLE === 'true';
// Fax-Drucker HA-Fax: das CUPS-Backend faxinbox legt Auftraege in PRINT_INBOX ab.
const PRINT_INBOX = path.join(FAX_DIR, 'printin');
const WAITING_DIR = path.join(FAX_DIR, 'waiting');
const PRINT_JOB_ID = /^job[0-9]+-[0-9]+$/;
const PRINT_POLL_MS = 5000;
function waitHours() {
  const hours = Number(process.env.FAX_PRINT_WAIT_HOURS || 24);
  return Number.isFinite(hours) && hours > 0 && hours <= 168 ? hours : 24;
}
const QUEUE = process.env.FAX_QUEUE || 'BRFAX';
const NUMBER_CHECK = process.env.FAX_NUMBER_CHECK || '/opt/brother/fax/brmfcfax/lpd/x86_64/brps2brfax';
const MERGE_PAGES = process.env.PAPERLESS_MERGE_SCRIPT || '/opt/scanservjs-paperless/merge-pages.sh';
const TOKEN_TTL_MS = 10 * 60 * 1000;
const MAX_UPLOAD = '25mb';
const MAX_PAGES = 50;
const MIN_SEND_INTERVAL_MS = 15 * 1000;
const ALLOWED_INPUT = new Set(['.pdf', '.tif', '.tiff', '.jpg', '.jpeg', '.png']);

/** @type {Map<string, {file: string, pages: number, number: string, created: number}>} */
const pending = new Map();
let sending = false;
let lastSend = 0;

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 4 * 1024 * 1024, timeout: options.timeout || 120000, env: options.env || process.env },
      (error, stdout, stderr) => {
        if (error) {
          error.message = `${error.message}\n${stderr}`.trim();
          reject(error);
        } else {
          resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
        }
      });
  });
}

async function appendLog(entry) {
  await fs.mkdir(FAX_DIR, { recursive: true });
  await fs.appendFile(LOG_FILE, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  console.log(`[fax] ${entry.event}: ${entry.message || ''}`.trim());
}

async function readLog(limit = 50) {
  try {
    const text = await fs.readFile(LOG_FILE, 'utf8');
    return text.trim().split('\n').filter(Boolean).slice(-limit).reverse()
      .map(line => { try { return JSON.parse(line); } catch (e) { return null; } })
      .filter(Boolean);
  } catch (error) {
    return [];
  }
}

async function receiveStatus() {
  if (!receiveEnabled()) {
    return { enabled: false };
  }
  let status = {};
  try {
    status = JSON.parse(await fs.readFile(RX_STATUS_FILE, 'utf8'));
  } catch (error) {
    status = { init: 'Empfänger noch nicht gestartet' };
  }
  return { enabled: true, ...status };
}

async function listReceived(limit = 30) {
  try {
    const names = (await fs.readdir(RECEIVED_DIR)).filter(name => RECEIVED_NAME.test(name));
    const files = await Promise.all(names.map(async name => {
      const stat = await fs.stat(path.join(RECEIVED_DIR, name));
      return { name, size: stat.size, mtime: stat.mtime.toISOString() };
    }));
    return files.sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, limit);
  } catch (error) {
    return [];
  }
}

async function countPdfPages(file) {
  // Ghostscript ist im Image (ImageMagick-PDF-Delegate). Das PDF kann aus dem LAN
  // kommen (Druckauftrag, Upload): Sandbox an, nur diese eine Datei lesbar.
  const { stdout } = await run('gs', ['-q', '-dNODISPLAY', '-dSAFER', `--permit-file-read=${file}`, '-dNOPAUSE', '-dBATCH',
    '-c', `(${file.replace(/[()\\]/g, '\\$&')}) (r) file runpdfbegin pdfpagecount = quit`], { timeout: 60000 });
  const pages = parseInt(stdout.trim().split('\n').pop(), 10);
  if (!Number.isFinite(pages) || pages < 1) {
    throw new Error('Seitenzahl des PDFs nicht ermittelbar');
  }
  return pages;
}

/**
 * Macht aus der Eingabe ein PDF im Postausgang.
 * @param {string} source  Pfad einer vorhandenen Datei
 * @param {string} id
 */
async function toOutboxPdf(source, id) {
  await fs.mkdir(OUTBOX, { recursive: true });
  const ext = path.extname(source).toLowerCase();
  const target = path.join(OUTBOX, `${id}.pdf`);
  if (ext === '.pdf') {
    await fs.copyFile(source, target);
    return target;
  }
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'fax-'));
  try {
    const { stdout } = await run(MERGE_PAGES, [path.join(work, 'fax'), source]);
    const merged = stdout.trim().split('\n').pop();
    if (!merged || path.extname(merged) !== '.pdf') {
      throw new Error('Umwandlung in PDF fehlgeschlagen');
    }
    await fs.copyFile(merged, target);
    return target;
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

function cleanupPending() {
  const now = Date.now();
  for (const [token, entry] of pending) {
    if (now - entry.created > TOKEN_TTL_MS) {
      pending.delete(token);
      fs.rm(entry.file, { force: true }).catch(() => {});
    }
  }
}

async function copyAtomic(source, destinationDir, name) {
  await fs.mkdir(destinationDir, { recursive: true });
  const destination = path.join(destinationDir, name);
  const temp = path.join(destinationDir, `.${name}.part`);
  try {
    await fs.copyFile(source, temp);
    await fs.rename(temp, destination);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  return destination;
}

function timestamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Liefert die Dateien aus dem scanservjs-Ausgabeordner, die gefaxt werden koennen.
 * @param {string} outputDir
 */
async function listScans(outputDir) {
  let names = [];
  try {
    names = await fs.readdir(outputDir);
  } catch (error) {
    return [];
  }
  const files = [];
  for (const name of names) {
    if (name.startsWith('.') || !ALLOWED_INPUT.has(path.extname(name).toLowerCase())) {
      continue;
    }
    const stat = await fs.stat(path.join(outputDir, name)).catch(() => null);
    if (stat && stat.isFile()) {
      files.push({ name, size: stat.size, mtime: stat.mtime.toISOString() });
    }
  }
  return files.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

async function queueStatus() {
  try {
    const { stdout } = await run('lpstat', ['-p', QUEUE, '-v', QUEUE], { timeout: 10000 });
    return { ok: true, text: stdout.trim() };
  } catch (error) {
    return { ok: false, text: error.message };
  }
}

async function jobList() {
  try {
    const { stdout } = await run('lpstat', ['-W', 'all', '-o', QUEUE], { timeout: 10000 });
    return stdout.trim().split('\n').filter(Boolean).slice(-20);
  } catch (error) {
    return [];
  }
}

/**
 * Registriert die Routen. Wird vor app.listen() aufgerufen.
 * @param {import('express').Express} app
 * @param {any} express
 * @param {() => string} getOutputDir
 */
function register(app, express, getOutputDir) {
  const send = (res, code, body) => res.status(code).json(body);
  const sendOff = res => send(res, 403, { error: 'Fax senden ist ausgeschaltet (Option fax_enable)' });

  app.get('/fax-api/status', async (req, res) => {
    send(res, 200, {
      enabled: true,
      sendEnabled: sendEnabled(),
      receive: await receiveStatus(),
      received: await listReceived(),
      printer: printerEnabled() ? { enabled: true, waiting: await listWaiting(), waitHours: waitHours() } : { enabled: false },
      queue: sendEnabled() ? await queueStatus() : { ok: true, text: 'Fax senden ist ausgeschaltet.' },
      jobs: sendEnabled() ? await jobList() : [],
      log: await readLog(),
      copyTo: process.env.COPY_SCANS_TO || ''
    });
  });

  app.get('/fax-api/received/:name', async (req, res) => {
    const name = String(req.params.name || '');
    if (!RECEIVED_NAME.test(name)) {
      return send(res, 400, { error: 'Ungültiger Dateiname' });
    }
    const file = path.join(RECEIVED_DIR, name);
    if (!fsSync.existsSync(file)) {
      return send(res, 404, { error: 'Datei nicht gefunden' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    return fsSync.createReadStream(file).pipe(res);
  });

  app.get('/fax-api/sent/:name', async (req, res) => {
    const name = String(req.params.name || '');
    if (!SENT_NAME.test(name)) {
      return send(res, 400, { error: 'Ungültiger Dateiname' });
    }
    const file = path.join(SENT_DIR, name);
    if (!fsSync.existsSync(file)) {
      return send(res, 404, { error: 'Datei nicht mehr im Verlauf' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    return fsSync.createReadStream(file).pipe(res);
  });

  app.get('/fax-api/waiting/:id/pdf', async (req, res) => {
    const id = String(req.params.id || '');
    const item = await readWaiting(id);
    if (!item) {
      return send(res, 404, { error: 'Wartender Auftrag nicht gefunden' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${id}.pdf"`);
    return fsSync.createReadStream(path.join(WAITING_DIR, `${id}.pdf`)).pipe(res);
  });

  app.post('/fax-api/waiting/:id/prepare', async (req, res) => {
    if (!printerEnabled()) {
      return sendOff(res);
    }
    try {
      const item = await readWaiting(String(req.params.id || ''));
      if (!item) {
        return send(res, 404, { error: 'Wartender Auftrag nicht gefunden (schon gesendet, verworfen oder abgelaufen)' });
      }
      const result = await prepare(path.join(WAITING_DIR, `${item.id}.pdf`), `Drucker: ${item.title}`, req.body && req.body.number);
      pending.get(result.token).waitingId = item.id;
      return send(res, 200, result);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  });

  app.post('/fax-api/waiting/:id/discard', async (req, res) => {
    if (!printerEnabled()) {
      return sendOff(res);
    }
    const item = await readWaiting(String(req.params.id || ''));
    if (!item) {
      return send(res, 404, { error: 'Wartender Auftrag nicht gefunden' });
    }
    await removeWaiting(item.id);
    await appendLog({ event: 'print-discarded', pages: item.pages, source: `Drucker: ${item.title}`, message: 'Verworfen' });
    return send(res, 200, { ok: true, message: 'Verworfen, nichts gesendet.' });
  });

  if (printerEnabled()) {
    setInterval(() => { processInbox(); }, PRINT_POLL_MS).unref();
    processInbox();
  }

  app.get('/fax-api/files', async (req, res) => {
    send(res, 200, { files: await listScans(getOutputDir()) });
  });

  // Upload: Rohdaten, Dateiname im Query-Parameter.
  app.post('/fax-api/prepare-upload', express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
    if (!sendEnabled()) {
      return sendOff(res);
    }
    try {
      const name = path.basename(String(req.query.name || ''));
      const ext = path.extname(name).toLowerCase();
      if (!ALLOWED_INPUT.has(ext)) {
        return send(res, 400, { error: `Dateityp ${ext || '<ohne>'} nicht erlaubt (PDF, TIF, JPG, PNG)` });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return send(res, 400, { error: 'Leere Datei' });
      }
      const work = await fs.mkdtemp(path.join(os.tmpdir(), 'fax-up-'));
      try {
        const file = path.join(work, `upload${ext}`);
        await fs.writeFile(file, req.body);
        return send(res, 200, await prepare(file, name, req.query.number));
      } finally {
        await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      }
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  });

  app.post('/fax-api/prepare', async (req, res) => {
    if (!sendEnabled()) {
      return sendOff(res);
    }
    try {
      const name = path.basename(String((req.body && req.body.file) || ''));
      if (!name || !ALLOWED_INPUT.has(path.extname(name).toLowerCase())) {
        return send(res, 400, { error: 'Bitte eine PDF-, TIF-, JPG- oder PNG-Datei wählen' });
      }
      const source = path.join(getOutputDir(), name);
      if (!fsSync.existsSync(source)) {
        return send(res, 404, { error: `Datei nicht gefunden: ${name}` });
      }
      return send(res, 200, await prepare(source, name, req.body.number));
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  });

  app.post('/fax-api/send', async (req, res) => {
    if (!sendEnabled()) {
      return sendOff(res);
    }
    cleanupPending();
    const token = String((req.body && req.body.token) || '');
    const entry = pending.get(token);
    if (!entry) {
      return send(res, 409, { error: 'Sendung unbekannt oder schon ausgeführt. Bitte neu vorbereiten.' });
    }
    // Token sofort verbrauchen: auch bei Doppelklick oder Wiederholung nur eine Sendung.
    pending.delete(token);
    const check = normalizeNumber(String((req.body && req.body.number) || ''));
    if (!check.ok || check.number !== entry.number) {
      await fs.rm(entry.file, { force: true }).catch(() => {});
      return send(res, 400, { error: 'Faxnummer stimmt nicht mit der bestätigten Nummer überein' });
    }
    if (sending || Date.now() - lastSend < MIN_SEND_INTERVAL_MS) {
      await fs.rm(entry.file, { force: true }).catch(() => {});
      return send(res, 429, { error: 'Es läuft gerade eine Sendung. Bitte kurz warten und neu vorbereiten.' });
    }
    if (entry.waitingId && !fsSync.existsSync(path.join(WAITING_DIR, `${entry.waitingId}.pdf`))) {
      await fs.rm(entry.file, { force: true }).catch(() => {});
      return send(res, 409, { error: 'Dieser wartende Auftrag wurde schon gesendet oder verworfen.' });
    }
    try {
      const result = await performSend(entry);
      if (entry.waitingId) {
        await removeWaiting(entry.waitingId);
      }
      return send(res, 200, { ok: true, message: `Fax an ${entry.number} (${entry.pages} Seite${entry.pages === 1 ? '' : 'n'}) an die Warteschlange ${QUEUE} übergeben`, job: result.jobInfo, copied: result.copied });
    } catch (error) {
      return send(res, 500, { error: `Senden fehlgeschlagen: ${error.message}` });
    } finally {
      await fs.rm(entry.file, { force: true }).catch(() => {});
    }
  });
}

/** Legt eine Kopie fuer den Verlauf ab und loescht die aeltesten ueber historyKeep(). */
async function archiveSent(file, name) {
  if (historyKeep() === 0) {
    return '';
  }
  try {
    await copyAtomic(file, SENT_DIR, name);
    const names = (await fs.readdir(SENT_DIR)).filter(n => SENT_NAME.test(n)).sort();
    for (const old of names.slice(0, Math.max(0, names.length - historyKeep()))) {
      await fs.rm(path.join(SENT_DIR, old), { force: true });
    }
    return name;
  } catch (error) {
    console.error(`[fax] Verlaufskopie fehlgeschlagen: ${error.message}`);
    return '';
  }
}

function canSendNow() {
  return !sending && Date.now() - lastSend >= MIN_SEND_INTERVAL_MS;
}

/**
 * Eine Sendung: Nummernpruefung des Treibers, Auftrag an BRFAX, Kopie nach
 * copy_scans_to, Protokoll. Die Datei entry.file raeumt der Aufrufer weg.
 */
async function performSend(entry) {
  sending = true;
  try {
    // Wie brpcfax (Brother-Wrapper): erst Nummernpruefung des Treibers, dann
    // Auftrag an BRFAX. brpcfax selbst meldet immer Erfolg und keine Job-ID,
    // daher hier direkt ueber lp.
    const checked = (await run(NUMBER_CHECK, ['--number-check', `--fax_num=${entry.number}`, '--fax_list='], { timeout: 10000 })).stdout.trim();
    if (!/^[0-9]+$/.test(checked)) {
      throw new Error(`Treiber lehnt die Nummer ab: ${checked}`);
    }
    const { stdout, stderr } = await run('lp', ['-d', QUEUE, '-t', `Fax ${checked}`, '-o', `fax-number=${checked}`, '-o', 'PageSize=A4', entry.file]);
    lastSend = Date.now();
    const jobInfo = `${stdout}${stderr}`.trim();
    let copied = '';
    const copyName = `fax_gesendet_${timestamp()}_${entry.number}.pdf`;
    const copyTo = process.env.COPY_SCANS_TO;
    if (copyTo) {
      try {
        copied = await copyAtomic(entry.file, copyTo, copyName);
      } catch (error) {
        await appendLog({ event: 'copy-error', number: entry.number, message: error.message });
      }
    }
    const archive = await archiveSent(entry.file, copyName);
    await appendLog({ event: 'sent', number: entry.number, pages: entry.pages, source: entry.source, job: jobInfo, copied, archive });
    return { jobInfo, copied };
  } catch (error) {
    await appendLog({ event: 'send-error', number: entry.number, pages: entry.pages, source: entry.source, message: error.message });
    throw error;
  } finally {
    sending = false;
  }
}

// --- Fax-Drucker: Eingang, Wartebereich, HA-Benachrichtigung ------------------

async function haNotification(service, data) {
  const base = process.env.FAX_NOTIFY_URL || 'http://supervisor/core/api';
  const token = process.env.SUPERVISOR_TOKEN || '';
  if (!token && !process.env.FAX_NOTIFY_URL) {
    return;
  }
  const res = await fetch(`${base}/services/persistent_notification/${service}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    throw new Error(`HA-Benachrichtigung: HTTP ${res.status}`);
  }
}

function notifyWaiting(item) {
  const slug = process.env.FAX_ADDON_SLUG || '';
  const link = slug ? `[scanservjs öffnen](/hassio/ingress/${slug}), dann unten rechts „Fax“` : 'scanservjs öffnen, dann „Fax“';
  const until = new Date(item.expires).toLocaleString('de-DE', { timeZone: process.env.TZ || 'Europe/Berlin' });
  return haNotification('create', {
    notification_id: `scanservjs_fax_${item.id}`,
    title: 'Fax wartet auf eine Nummer',
    message: `Der Druckauftrag „${item.title || item.id}“ (${item.pages} Seite${item.pages === 1 ? '' : 'n'}) wurde nicht gesendet.\n\nGrund: ${item.reason}\n\n${link} → „Wartende Faxe“: Nummer eingeben und senden oder verwerfen. Ohne Aktion wird er am ${until} gelöscht.`
  }).catch(error => appendLog({ event: 'notify-error', message: error.message }));
}

function dismissWaiting(id) {
  return haNotification('dismiss', { notification_id: `scanservjs_fax_${id}` }).catch(() => {});
}

async function writeAtomic(file, text) {
  const temp = `${file}.part`;
  await fs.writeFile(temp, text);
  await fs.rename(temp, file);
}

async function listWaiting() {
  let names;
  try {
    names = await fs.readdir(WAITING_DIR);
  } catch (error) {
    return [];
  }
  const items = [];
  for (const name of names) {
    if (!name.endsWith('.json') || !PRINT_JOB_ID.test(name.slice(0, -5))) {
      continue;
    }
    try {
      items.push(JSON.parse(await fs.readFile(path.join(WAITING_DIR, name), 'utf8')));
    } catch (error) {
      // halb geschriebene oder kaputte Beschreibung ueberspringen
    }
  }
  return items.sort((a, b) => String(b.created).localeCompare(String(a.created)));
}

async function readWaiting(id) {
  if (!PRINT_JOB_ID.test(id)) {
    return null;
  }
  try {
    return JSON.parse(await fs.readFile(path.join(WAITING_DIR, `${id}.json`), 'utf8'));
  } catch (error) {
    return null;
  }
}

async function moveToWaiting(meta, pdfFile, pages, reason) {
  await fs.mkdir(WAITING_DIR, { recursive: true });
  const item = {
    id: meta.id,
    title: meta.title || '',
    user: meta.user || '',
    pages,
    reason,
    created: new Date().toISOString(),
    expires: new Date(Date.now() + waitHours() * 3600 * 1000).toISOString()
  };
  await fs.rename(pdfFile, path.join(WAITING_DIR, `${item.id}.pdf`));
  await writeAtomic(path.join(WAITING_DIR, `${item.id}.json`), JSON.stringify(item));
  await appendLog({ event: 'print-waiting', pages, source: `Drucker: ${item.title}`, message: reason });
  await notifyWaiting(item);
  return item;
}

async function removeWaiting(id) {
  await fs.rm(path.join(WAITING_DIR, `${id}.json`), { force: true });
  await fs.rm(path.join(WAITING_DIR, `${id}.pdf`), { force: true });
  await dismissWaiting(id);
}

async function expireWaiting() {
  const now = Date.now();
  for (const item of await listWaiting()) {
    if (Date.parse(item.expires) < now) {
      await removeWaiting(item.id);
      await appendLog({ event: 'print-expired', pages: item.pages, source: `Drucker: ${item.title}`, message: 'Wartezeit abgelaufen, gelöscht' });
    }
  }
}

function waitingReason(found, pages) {
  if (found.status === 'none') {
    return 'Keine Faxnummer im Dokumentnamen (erwartet z. B. „Fax 0521 123456 …“)';
  }
  if (found.status === 'multiple') {
    return `Mehrere Nummern im Dokumentnamen (${found.numbers.join(', ')})`;
  }
  if (found.status === 'invalid') {
    return `Nummer „${found.raw}“ nicht verwendbar: ${found.error}`;
  }
  if (pages > MAX_PAGES) {
    return `Zu viele Seiten (${pages}, höchstens ${MAX_PAGES})`;
  }
  return null;
}

let inboxBusy = false;

/** Neue Druckauftraege: Nummer im Titel -> eine Sendung, sonst Wartebereich. */
async function processInbox() {
  if (inboxBusy || !printerEnabled()) {
    return;
  }
  inboxBusy = true;
  try {
    await expireWaiting();
    let names;
    try {
      names = await fs.readdir(PRINT_INBOX);
    } catch (error) {
      return;
    }
    for (const name of names.filter(n => n.endsWith('.pdf') && PRINT_JOB_ID.test(n.slice(0, -4))).sort()) {
      const id = name.slice(0, -4);
      const pdf = path.join(PRINT_INBOX, name);
      const metaFile = path.join(PRINT_INBOX, `${id}.json`);
      let meta;
      try {
        meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
      } catch (error) {
        meta = { title: '', user: '' };
      }
      meta.id = id;
      let pages = 0;
      let reason = null;
      try {
        pages = await countPdfPages(pdf);
      } catch (error) {
        reason = `PDF nicht lesbar: ${error.message}`;
      }
      const found = numberFromTitle(meta.title);
      reason = reason || waitingReason(found, pages);
      if (reason) {
        await moveToWaiting(meta, pdf, pages, reason);
        await fs.rm(metaFile, { force: true });
        continue;
      }
      if (!canSendNow()) {
        break; // naechster Durchlauf
      }
      // Erst aus dem Eingang nehmen, dann senden: hoechstens eine Sendung pro Auftrag.
      await fs.mkdir(OUTBOX, { recursive: true });
      const out = path.join(OUTBOX, `${id}.pdf`);
      await fs.rename(pdf, out);
      await fs.rm(metaFile, { force: true });
      const entry = { file: out, pages, number: found.number, source: `Drucker: ${meta.title}` };
      try {
        await performSend(entry);
        await fs.rm(out, { force: true });
      } catch (error) {
        await moveToWaiting(meta, out, pages, `Senden an ${found.number} fehlgeschlagen: ${error.message}`);
      }
    }
  } catch (error) {
    await appendLog({ event: 'print-error', message: error.message }).catch(() => {});
  } finally {
    inboxBusy = false;
  }
}

async function prepare(source, displayName, rawNumber) {
  cleanupPending();
  const check = normalizeNumber(String(rawNumber || ''));
  if (!check.ok) {
    throw new Error(check.error);
  }
  const token = crypto.randomBytes(16).toString('hex');
  const file = await toOutboxPdf(source, token);
  let pages;
  try {
    pages = await countPdfPages(file);
  } catch (error) {
    await fs.rm(file, { force: true }).catch(() => {});
    throw error;
  }
  if (pages > MAX_PAGES) {
    await fs.rm(file, { force: true }).catch(() => {});
    throw new Error(`Zu viele Seiten (${pages}, höchstens ${MAX_PAGES})`);
  }
  pending.set(token, { file, pages, number: check.number, source: displayName, created: Date.now() });
  return { token, pages, number: check.number, file: displayName };
}

module.exports = { register, normalizeNumber, numberFromTitle, countPdfPages };
