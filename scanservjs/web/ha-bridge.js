/* Anbindung an Home Assistant (Option ha_integration, Standard an).
 *
 * Ueber die Supervisor-API (homeassistant_api: true, SUPERVISOR_TOKEN):
 *   - Ereignisse fuer Automationen:
 *       scanservjs_scan_completed, scanservjs_fax_received,
 *       scanservjs_fax_sent, scanservjs_fax_failed
 *   - Sensoren (Zustand = Zeitpunkt, device_class timestamp):
 *       sensor.scanservjs_letzter_scan, sensor.scanservjs_fax_empfangen,
 *       sensor.scanservjs_fax_gesendet
 *     Ueber /api/states gesetzte Zustaende ueberleben keinen HA-Neustart; sie
 *     werden deshalb beim Start und alle 10 Minuten neu geschrieben.
 *   - Optional (fax_receive_notify) eine Benachrichtigung in HA je empfangenem Fax.
 *   - Optional (fax_receive_preview) ein Vorschaubild der ersten Seite je empfangenem
 *     Fax fuer die Benachrichtigung aufs Handy, siehe createPreview.
 *
 * Fax-Ereignisse kommen aus /data/fax/fax-log.jsonl (schreiben fax-api.js und
 * pcfax-rx.py); die Datei wird alle 5 s auf neue Zeilen geprueft. Fehler beim
 * Senden an HA werden nur einmal je Art protokolliert und brechen nichts ab.
 */
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const apiBase = () => process.env.HA_API_URL || 'http://supervisor/core/api';
const FAX_LOG = path.join(process.env.FAX_DATA_DIR || '/data/fax', 'fax-log.jsonl');
const POLL_MS = 5000;
const REFRESH_MS = 10 * 60 * 1000;
const RECEIVED_DIR = path.join(process.env.FAX_DATA_DIR || '/data/fax', 'received');
const PREVIEW_DIR = process.env.FAX_PREVIEW_DIR || '/media/.scanservjs-fax';
const PREVIEW_URL = '/media/local/.scanservjs-fax';
const PREVIEW_NAME = /^[0-9a-f]{32}\.jpg$/;
const PREVIEW_MAX_AGE_MS = 48 * 60 * 60 * 1000;

const enabled = () => process.env.HA_INTEGRATION !== 'false' && Boolean(process.env.SUPERVISOR_TOKEN || process.env.HA_API_URL);
const reported = new Set();
const sensors = new Map();

async function call(method, urlPath, body) {
  if (!enabled()) {
    return false;
  }
  try {
    const res = await fetch(`${apiBase()}${urlPath}`, {
      method,
      headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN || ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return true;
  } catch (error) {
    const key = `${urlPath.split('/')[1]}:${error.message}`;
    if (!reported.has(key)) {
      reported.add(key);
      console.error(`[ha] ${urlPath}: ${error.message}`);
    }
    return false;
  }
}

function fireEvent(type, data) {
  return call('POST', `/events/${type}`, data);
}

function setSensor(entityId, state, attributes) {
  sensors.set(entityId, { state, attributes });
  return call('POST', `/states/${entityId}`, { state, attributes });
}

function notify(id, title, message) {
  return call('POST', '/services/persistent_notification/create', { notification_id: id, title, message });
}

// Seitenadresse einer App in HA (seit 2026.2; /hassio/ingress/ gibt es nicht mehr).
const ingressLink = () => {
  const slug = process.env.FAX_ADDON_SLUG || '';
  return slug ? `/app/${slug}` : '';
};

// --- Scans -------------------------------------------------------------------

let scansToday = { day: '', count: 0 };

const localDay = time => new Date(time).toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Berlin' });

function countToday() {
  const day = localDay(Date.now());
  if (scansToday.day !== day) {
    scansToday = { day, count: 0 };
  }
  scansToday.count += 1;
  return scansToday.count;
}

/** @param {{time: string, file: string, size: number, preset?: string, copied?: string}} entry */
async function scanCompleted(entry) {
  const data = { file: entry.file, size: entry.size, preset: entry.preset || '', copied: entry.copied || '', time: entry.time,
    source: entry.source || 'scan', title: entry.title || '', files: entry.files || [entry.file] };
  await fireEvent('scanservjs_scan_completed', data);
  await setSensor('sensor.scanservjs_letzter_scan', entry.time, {
    friendly_name: 'scanservjs letzter Scan',
    icon: 'mdi:scanner',
    device_class: 'timestamp',
    datei: entry.file,
    groesse_kb: Math.round((entry.size || 0) / 1024),
    voreinstellung: entry.preset || '',
    scans_heute: countToday()
  });
}

// --- Fax ---------------------------------------------------------------------

const previewEnabled = () => process.env.FAX_RX_PREVIEW !== 'false';

/** Loescht Vorschaubilder, die aelter als 48 h sind; bei abgeschalteter Option alle. */
async function cleanPreviews() {
  const names = await fs.readdir(PREVIEW_DIR).catch(() => []);
  for (const name of names.filter(n => PREVIEW_NAME.test(n))) {
    const file = path.join(PREVIEW_DIR, name);
    try {
      if (!previewEnabled() || Date.now() - (await fs.stat(file)).mtimeMs > PREVIEW_MAX_AGE_MS) {
        await fs.unlink(file);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error(`[ha] Vorschaubild loeschen: ${error.message}`);
      }
    }
  }
}

/* Erste Seite als JPG (rund 830 x 1170 Pixel). Faxe sind privat: HA liefert /media nur
 * an angemeldete Benutzer aus, der Ordner mit Punkt erscheint nicht im Medienbrowser,
 * der Dateiname ist zufaellig und das Bild verschwindet nach 48 h.
 * Liefert den Pfad fuer die Companion-App oder '' (dann kommt die Meldung ohne Bild). */
async function createPreview(name) {
  if (!previewEnabled() || !name || path.basename(name) !== name) {
    return '';
  }
  const target = `${crypto.randomBytes(16).toString('hex')}.jpg`;
  const file = path.join(PREVIEW_DIR, target);
  try {
    await fs.access(path.join(RECEIVED_DIR, name));
    await fs.mkdir(PREVIEW_DIR, { recursive: true });
    await new Promise((resolve, reject) => {
      execFile('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=jpeggray', '-r300', '-dDownScaleFactor=3',
        '-dJPEGQ=80', '-dFirstPage=1', '-dLastPage=1', `-sOutputFile=${file}`, path.join(RECEIVED_DIR, name)],
      { timeout: 30000 }, error => (error ? reject(error) : resolve()));
    });
    if (!(await fs.stat(file)).size) {
      throw new Error('leeres Bild');
    }
    return `${PREVIEW_URL}/${target}`;
  } catch (error) {
    console.error(`[ha] Vorschaubild: ${error.message}`);
    await fs.unlink(file).catch(() => {});
    return '';
  }
}

async function faxEvent(entry, initial) {
  if (entry.event === 'received') {
    const attributes = {
      friendly_name: 'scanservjs Fax empfangen',
      icon: 'mdi:fax',
      device_class: 'timestamp',
      absender: entry.sender || '',
      nummer: entry.number || '',
      seiten: entry.pages || 0,
      datei: entry.file || ''
    };
    await setSensor('sensor.scanservjs_fax_empfangen', entry.time, attributes);
    if (initial) {
      return;
    }
    await fireEvent('scanservjs_fax_received', {
      sender: entry.sender || '', number: entry.number || '', pages: entry.pages || 0,
      file: entry.file || '', copied: entry.copied || '', time: entry.time,
      image: await createPreview(entry.file), link: ingressLink()
    });
    if (process.env.FAX_RX_NOTIFY !== 'false') {
      // Absender kommt vom fremden Faxgeraet: Markdown-Zeichen entschaerfen.
      const from = String(entry.sender || entry.number || 'unbekannt').replace(/[[\]()<>*_`\\]/g, ' ').slice(0, 60);
      const link = ingressLink();
      await notify(`scanservjs_fax_rx_${entry.time}`, 'Fax empfangen',
        `Von ${from}, ${entry.pages || '?'} Seite${entry.pages === 1 ? '' : 'n'}: ${String(entry.file || '').replace(/[[\]()<>*_`\\]/g, ' ')}` +
        (link ? `\n\n[Verlauf öffnen](${link}) → „Verlauf“` : ''));
    }
  } else if (entry.event === 'sent' || entry.event === 'send-error') {
    const ok = entry.event === 'sent';
    await setSensor('sensor.scanservjs_fax_gesendet', entry.time, {
      friendly_name: 'scanservjs Fax gesendet',
      icon: ok ? 'mdi:fax' : 'mdi:alert-circle',
      device_class: 'timestamp',
      ergebnis: ok ? 'gesendet' : 'fehler',
      nummer: entry.number || '',
      seiten: entry.pages || 0,
      quelle: entry.source || '',
      meldung: entry.message || ''
    });
    if (!initial) {
      await fireEvent(ok ? 'scanservjs_fax_sent' : 'scanservjs_fax_failed', {
        number: entry.number || '', pages: entry.pages || 0, source: entry.source || '',
        message: entry.message || '', time: entry.time
      });
    }
  } else if (entry.event === 'rx-error' && !initial) {
    await fireEvent('scanservjs_fax_failed', { direction: 'receive', message: entry.message || '', time: entry.time });
  }
}

let offset = 0;
let polling = false;

async function readNewLines(initial) {
  let stat;
  try {
    stat = await fs.stat(FAX_LOG);
  } catch (error) {
    return [];
  }
  if (stat.size < offset) {
    offset = 0; // Datei wurde gekuerzt oder neu angelegt
  }
  if (stat.size === offset) {
    return [];
  }
  const handle = await fs.open(FAX_LOG, 'r');
  try {
    const length = stat.size - offset;
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, offset);
    const text = buffer.toString('utf8');
    const end = text.lastIndexOf('\n');
    if (end < 0) {
      return [];
    }
    offset += Buffer.byteLength(text.slice(0, end + 1));
    const lines = text.slice(0, end).split('\n').filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch (e) { return null; } })
      .filter(Boolean);
    if (initial) {
      // Beim Start nur den jeweils letzten Stand als Sensor setzen, keine Ereignisse.
      const last = {};
      for (const entry of lines) {
        if (entry.event === 'received') last.rx = entry;
        if (entry.event === 'sent' || entry.event === 'send-error') last.tx = entry;
      }
      return [last.rx, last.tx].filter(Boolean);
    }
    return lines;
  } finally {
    await handle.close();
  }
}

async function pollFaxLog(initial = false) {
  if (polling) {
    return;
  }
  polling = true;
  try {
    for (const entry of await readNewLines(initial)) {
      await faxEvent(entry, initial);
    }
  } catch (error) {
    console.error(`[ha] Fax-Protokoll: ${error.message}`);
  } finally {
    polling = false;
  }
}

async function refreshSensors() {
  for (const [entityId, value] of sensors) {
    await call('POST', `/states/${entityId}`, value);
  }
}

let started = false;

/** @param {object[]} scans  Verlauf (aelteste zuerst): letzter Scan und Zaehler von heute */
function start(scans = []) {
  if (started || !enabled()) {
    return;
  }
  started = true;
  const s = scans[scans.length - 1];
  if (s) {
    const today = localDay(Date.now());
    scansToday = { day: today, count: scans.filter(e => Date.parse(e.time) && localDay(e.time) === today).length };
    setSensor('sensor.scanservjs_letzter_scan', s.time, {
      friendly_name: 'scanservjs letzter Scan', icon: 'mdi:scanner', device_class: 'timestamp',
      datei: s.file, groesse_kb: Math.round((s.size || 0) / 1024), voreinstellung: s.preset || '',
      scans_heute: scansToday.count
    });
  }
  pollFaxLog(true);
  cleanPreviews();
  setInterval(() => { cleanPreviews(); }, 60 * 60 * 1000).unref();
  setInterval(() => { pollFaxLog(false); }, POLL_MS).unref();
  setInterval(() => { refreshSensors(); }, REFRESH_MS).unref();
  console.log('[ha] Home-Assistant-Anbindung aktiv (Ereignisse scanservjs_*, Sensoren sensor.scanservjs_*)');
}

module.exports = { start, scanCompleted, enabled, _faxEvent: faxEvent, _pollFaxLog: pollFaxLog, _cleanPreviews: cleanPreviews };
