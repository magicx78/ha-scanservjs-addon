'use strict';
// Tests fuer paperless/scan-files.js (nie ZIP). Aufruf: node --test scanservjs/tests/
// adm-zip gibt es nur im Image; hier liest eine Attrappe das "ZIP" als JSON.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-files-test-'));
const fakeZip = path.join(tmp, 'adm-zip.js');
fs.writeFileSync(fakeZip, `module.exports = class { constructor(f) { this.e = JSON.parse(require('fs').readFileSync(f, 'utf8')); }
  getEntries() { return Object.entries(this.e).map(([entryName, d]) => ({ entryName, isDirectory: false, getData: () => Buffer.from(d) })); } };`);
const resolve = Module._resolveFilename;
Module._resolveFilename = (name, ...rest) => (name === 'adm-zip' ? fakeZip : resolve(name, ...rest));

const merge = path.join(tmp, 'merge.sh');
fs.writeFileSync(merge, '#!/bin/bash\nout="$1.pdf"; shift; cat "$@" > "$out"; echo "$out"\n', { mode: 0o755 });
process.env.PAPERLESS_MERGE_SCRIPT = merge;
const { finishScan, copyScan } = require(path.join(__dirname, '..', 'paperless', 'scan-files.js'));

let n = 0;
async function scan(entries, { same = false } = {}) {
  n += 1;
  const out = path.join(tmp, `out${n}`);
  const consume = same ? out : path.join(tmp, `consume${n}`);
  fs.mkdirSync(out, { recursive: true });
  process.env.COPY_SCANS_TO = consume;
  const fullname = path.join(out, 'scan_1.zip');
  fs.writeFileSync(fullname, typeof entries === 'string' ? entries : JSON.stringify(entries));
  const fileInfo = { name: 'scan_1.zip', fullname };
  const files = await finishScan(fileInfo);
  if (files.length) {
    await copyScan(files);
  }
  const list = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
  return { fileInfo, out: list(out), consume: list(consume), read: f => fs.readFileSync(path.join(consume, f), 'utf8') };
}

test('PDF-Einzelblaetter: einzelne Dateien in Ausgabe und Paperless, Reihenfolge bleibt', async () => {
  const r = await scan({ 'sheet-10.pdf': 'c', 'sheet-2.pdf': 'b', 'sheet-1.pdf': 'a' });
  const pages = ['scan_1_p01.pdf', 'scan_1_p02.pdf', 'scan_1_p03.pdf'];
  assert.deepEqual(r.out, pages);
  assert.deepEqual(r.consume, pages);
  assert.equal(pages.map(r.read).join(''), 'abc');
  assert.equal(r.fileInfo.name, pages[0]);
  assert.deepEqual(r.fileInfo.files, pages);
});

for (const ext of ['jpg', 'png', 'tif']) {
  test(`${ext}: einzelne Bilder in der Ausgabe, ein PDF in Paperless`, async () => {
    const r = await scan({ [`scan-1.${ext}`]: 'a', [`scan-2.${ext}`]: 'b' });
    assert.deepEqual(r.out, [`scan_1_p01.${ext}`, `scan_1_p02.${ext}`]);
    assert.deepEqual(r.consume, ['scan_1.pdf']);
    assert.equal(r.read('scan_1.pdf'), 'ab');
  });
}

test('Ausgabeordner ist der Paperless-Ordner: nichts doppelt, kein ZIP', async () => {
  assert.deepEqual((await scan({ 'a-1.jpg': 'a', 'a-2.jpg': 'b' }, { same: true })).out, ['scan_1.pdf']);
  assert.deepEqual((await scan({ 'a-1.pdf': 'a', 'a-2.pdf': 'b' }, { same: true })).out, ['scan_1_p01.pdf', 'scan_1_p02.pdf']);
});

test('unlesbares ZIP: Scan geht nicht verloren, wird aber nie kopiert', async () => {
  const r = await scan('kaputt');
  assert.deepEqual(r.out, ['scan_1.zip']);
  assert.deepEqual(r.consume, []);
});
