'use strict';
// Aufruf: node --test scanservjs/tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-api-test-'));
process.env.ADDON_DATA_DIR = tmp;
process.env.FAX_DATA_DIR = path.join(tmp, 'fax');
process.env.FAX_PREVIEW_DIR = path.join(tmp, 'media', '.scanservjs-fax');

const calls = [];
const ha = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => { calls.push({ path: req.url, body: JSON.parse(body || '{}') }); res.end('{}'); });
});

test.before(async () => {
  await new Promise(resolve => ha.listen(0, '127.0.0.1', resolve));
  process.env.HA_API_URL = `http://127.0.0.1:${ha.address().port}`;
});
test.after(() => { ha.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const api = require(path.join(__dirname, '..', 'web', 'addon-api.js'));
const bridge = require(path.join(__dirname, '..', 'web', 'ha-bridge.js'));

const request = { params: { deviceId: 'brother4:net1;dev0', resolution: '300', mode: 'True Gray', source: 'Automatic Document Feeder(left aligned)', evil: 'x' }, filters: [], pipeline: 'PDF (JPG | @:pipeline.medium-quality)', batch: 'auto' };

test('cleanRequest uebernimmt nur bekannte Felder und wandelt die Aufloesung', () => {
  const r = api.cleanRequest(request);
  assert.equal(r.params.resolution, 300);
  assert.equal(r.params.evil, undefined);
  assert.equal(r.batch, 'auto');
});

test('cleanRequest lehnt fehlendes Geraet und Format ab', () => {
  assert.throws(() => api.cleanRequest({ params: {}, pipeline: 'x' }), /Gerät/);
  assert.throws(() => api.cleanRequest({ params: { deviceId: 'a' } }), /Format/);
  assert.throws(() => api.cleanRequest({ params: { deviceId: 'a', resolution: 99999 }, pipeline: 'x' }), /Auflösung/);
});

test('cleanPresets vergibt IDs, prueft Namen und Standard', () => {
  const r = api.cleanPresets({ defaultId: 'unbekannt', presets: [{ name: ' Brief ', request }, { name: 'Foto', request, id: 'abcdef12' }] });
  assert.equal(r.presets.length, 2);
  assert.match(r.presets[0].id, /^[a-z0-9]{8}$/);
  assert.equal(r.presets[0].name, 'Brief');
  assert.equal(r.presets[1].id, 'abcdef12');
  assert.equal(r.defaultId, '');
  assert.throws(() => api.cleanPresets({ presets: [{ name: '', request }] }), /Name/);
  assert.throws(() => api.cleanPresets({ presets: Array(21).fill({ name: 'x', request }) }), /Höchstens/);
});

test('recordScan schreibt den Verlauf und meldet Ereignis und Sensor an HA', async () => {
  const file = path.join(tmp, 'scan_1.pdf');
  fs.writeFileSync(file, 'x'.repeat(2048));
  calls.length = 0;
  await api.recordScan({ name: 'scan_1.pdf', fullname: file }, '/share/consume/scan_1.pdf');
  // HA-Meldung laeuft bewusst ohne await (Scan soll nicht warten)
  for (let i = 0; i < 50 && calls.length < 2; i++) await new Promise(r => setTimeout(r, 20));
  const lines = fs.readFileSync(path.join(tmp, 'scan-history.jsonl'), 'utf8').trim().split('\n');
  const entry = JSON.parse(lines[lines.length - 1]);
  assert.equal(entry.file, 'scan_1.pdf');
  assert.equal(entry.size, 2048);
  assert.ok(calls.some(c => c.path === '/events/scanservjs_scan_completed' && c.body.file === 'scan_1.pdf'));
  const sensor = calls.find(c => c.path === '/states/sensor.scanservjs_letzter_scan');
  assert.equal(sensor.body.attributes.device_class, 'timestamp');
});

test('recordScan fuer HA-Scan: Quelle und Dokumentname in Verlauf und Ereignis', async () => {
  const file = path.join(tmp, 'scan_2_Rechnung.pdf');
  fs.writeFileSync(file, 'x');
  calls.length = 0;
  await api.recordScan({ name: 'scan_2_Rechnung.pdf', fullname: file }, '', { source: 'HA-Scan', title: 'Rechnung OCR' });
  for (let i = 0; i < 50 && calls.length < 2; i++) await new Promise(r => setTimeout(r, 20));
  const lines = fs.readFileSync(path.join(tmp, 'scan-history.jsonl'), 'utf8').trim().split('\n');
  const entry = JSON.parse(lines[lines.length - 1]);
  assert.equal(entry.source, 'HA-Scan');
  assert.equal(entry.preset, 'HA-Scan');
  assert.equal(entry.title, 'Rechnung OCR');
  const event = calls.find(c => c.path === '/events/scanservjs_scan_completed');
  assert.equal(event.body.source, 'HA-Scan');
  assert.equal(event.body.title, 'Rechnung OCR');
});

test('Fax-Protokoll: neues Fax -> Ereignis, Sensor, Benachrichtigung; beim Start nur Sensor', async () => {
  fs.mkdirSync(process.env.FAX_DATA_DIR, { recursive: true });
  const log = path.join(process.env.FAX_DATA_DIR, 'fax-log.jsonl');
  fs.writeFileSync(log, `${JSON.stringify({ time: '2026-12-01T10:00:00Z', event: 'received', sender: 'Alt', pages: 1, file: 'fax_empfangen_alt.pdf' })}\n`);
  calls.length = 0;
  await bridge._pollFaxLog(true);
  assert.deepEqual(calls.map(c => c.path), ['/states/sensor.scanservjs_fax_empfangen']);

  process.env.FAX_ADDON_SLUG = '1234abcd_scanservjs';
  calls.length = 0;
  fs.appendFileSync(log, `${JSON.stringify({ time: '2026-12-07T10:00:00Z', event: 'received', sender: 'Firma', number: '0521', pages: 3, file: 'fax_empfangen_neu.pdf' })}\n`);
  fs.appendFileSync(log, `${JSON.stringify({ time: '2026-12-07T10:05:00Z', event: 'sent', number: '0521', pages: 1, source: 'brief.pdf' })}\n`);
  await bridge._pollFaxLog(false);
  const paths = calls.map(c => c.path);
  assert.ok(paths.includes('/events/scanservjs_fax_received'));
  assert.ok(paths.includes('/services/persistent_notification/create'));
  assert.match(calls.find(c => c.path === '/services/persistent_notification/create').body.message, /\(\/app\/1234abcd_scanservjs\)/);
  assert.ok(paths.includes('/events/scanservjs_fax_sent'));
  assert.equal(calls.find(c => c.path === '/events/scanservjs_fax_received').body.pages, 3);
});

test('Benachrichtigung abschaltbar (fax_receive_notify: false)', async () => {
  process.env.FAX_RX_NOTIFY = 'false';
  calls.length = 0;
  await bridge._faxEvent({ time: '2026-12-07T11:00:00Z', event: 'received', sender: 'X', pages: 1 }, false);
  assert.ok(!calls.some(c => c.path.includes('persistent_notification')));
  delete process.env.FAX_RX_NOTIFY;
});

test('Vorschaubild: Pfad im Ereignis, ohne Bild bei Fehler oder abgeschalteter Option, Aufraeumen', async () => {
  const bin = path.join(tmp, 'bin');
  const received = path.join(process.env.FAX_DATA_DIR, 'received');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(received, { recursive: true });
  fs.writeFileSync(path.join(received, 'fax_empfangen_bild.pdf'), '%PDF-');
  // Attrappe fuer Ghostscript: schreibt die Datei aus -sOutputFile
  fs.writeFileSync(path.join(bin, 'gs'), '#!/bin/sh\nfor a in "$@"; do case "$a" in -sOutputFile=*) echo jpg > "${a#-sOutputFile=}";; esac; done\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  const receive = async file => {
    calls.length = 0;
    await bridge._faxEvent({ time: '2026-12-07T12:00:00Z', event: 'received', sender: 'X', pages: 1, file }, false);
    return calls.find(c => c.path === '/events/scanservjs_fax_received').body.image;
  };
  const dir = process.env.FAX_PREVIEW_DIR;
  try {
    const image = await receive('fax_empfangen_bild.pdf');
    assert.match(image, /^\/media\/local\/\.scanservjs-fax\/[0-9a-f]{32}\.jpg$/);
    assert.deepEqual(fs.readdirSync(dir), [path.basename(image)]);

    assert.equal(await receive('fehlt.pdf'), '');
    assert.equal(await receive('../fax-log.jsonl'), '');
    fs.writeFileSync(path.join(bin, 'gs'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.equal(await receive('fax_empfangen_bild.pdf'), '');
    assert.equal(fs.readdirSync(dir).length, 1);

    await bridge._cleanPreviews();
    assert.equal(fs.readdirSync(dir).length, 1);
    const old = Date.now() / 1000 - 49 * 3600;
    fs.utimesSync(path.join(dir, path.basename(image)), old, old);
    fs.writeFileSync(path.join(dir, 'fremd.jpg'), 'x');
    await bridge._cleanPreviews();
    assert.deepEqual(fs.readdirSync(dir), ['fremd.jpg']);

    process.env.FAX_RX_PREVIEW = 'false';
    assert.equal(await receive('fax_empfangen_bild.pdf'), '');
  } finally {
    process.env.PATH = oldPath;
    delete process.env.FAX_RX_PREVIEW;
  }
});

test('Offener Stapel sperrt den Scan per Voreinstellung (409)', async () => {
  // Attrappe der scanservjs-API: erster Durchgang eines Stapels antwortet mit index
  const scans = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body);
      scans.push(b.index);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(b.index === 1 && b.batch === 'manual' ? { index: 1 } : { file: { name: 'x.pdf' } }));
    });
  });
  await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
  const routes = {};
  const app = { get: (p, ...h) => { routes[`GET ${p}`] = h.pop(); }, put: (p, ...h) => { routes[`PUT ${p}`] = h.pop(); }, post: (p, ...h) => { routes[`POST ${p}`] = h.pop(); } };
  const express = { json: () => (req, res, next) => next() };
  api.register(app, express, { outputDir: () => tmp, port: () => fake.address().port, faxEnabled: false, faxRxEnabled: false });
  const call = async (key, req) => new Promise(resolve => {
    const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); } };
    routes[key]({ params: {}, query: {}, ...req }, res);
  });
  const auto = { ...request, batch: 'auto' };
  const saved = await call('PUT /addon-api/presets', { body: { presets: [{ name: 'Auto', request: auto }] } });
  const id = saved.body.presets[0].id;
  const manual = { ...request, batch: 'manual' };
  const first = await call('POST /addon-api/scan', { body: { request: manual, index: 1 } });
  assert.deepEqual(first.body, { index: 1 });
  const blocked = await call('POST /addon-api/presets/:id/scan', { params: { id } });
  assert.equal(blocked.code, 409);
  const done = await call('POST /addon-api/scan', { body: { request: manual, index: -1 } });
  assert.equal(done.body.file.name, 'x.pdf');
  const ok = await call('POST /addon-api/presets/:id/scan', { params: { id } });
  assert.equal(ok.code, 200);
  fake.close();
});

test('HA-Sensor nach einem Neustart: letzter Scan und Zaehler von heute aus dem Verlauf', async () => {
  calls.length = 0;
  const now = new Date().toISOString();
  const code = `require(${JSON.stringify(path.join(__dirname, '..', 'web', 'ha-bridge.js'))}).start([
    { time: '2020-01-01T10:00:00Z', file: 'alt.pdf', size: 1024 },
    { time: '${now}', file: 'a.pdf', size: 1024 }, { time: '${now}', file: 'b.pdf', size: 2048 }]);`;
  await new Promise((resolve, reject) => {
    execFile(process.execPath, ['-e', code], error => (error ? reject(error) : resolve()));
  });
  const sensor = calls.find(c => c.path === '/states/sensor.scanservjs_letzter_scan');
  assert.equal(sensor.body.attributes.datei, 'b.pdf');
  assert.equal(sensor.body.attributes.scans_heute, 2);
});

test('Scan-Anfrage: Fehlermeldung von scanservjs kommt als 502 an', async () => {
  const fake = http.createServer((req, res) => { req.resume(); res.statusCode = 500; res.end(JSON.stringify({ message: 'Scanner belegt' })); });
  await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
  const routes = {};
  const add = (p, ...h) => { routes[p] = h.pop(); };
  api.register({ get() {}, put() {}, post: add }, { json: () => null }, { outputDir: () => tmp, port: () => fake.address().port });
  const answer = await new Promise(resolve => {
    const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); } };
    routes['/addon-api/scan']({ body: { request, index: 1 } }, res);
  });
  assert.deepEqual(answer, { code: 502, body: { error: 'Scanner belegt' } });
  fake.close();
});
