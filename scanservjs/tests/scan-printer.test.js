'use strict';
// Aufruf: node --test scanservjs/tests/
// Tests fuer den Netzwerkdrucker HA-Scan (scanprinter/scan-options.js, scan-printer.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const opts = require(path.join(__dirname, '..', 'scanprinter', 'scan-options.js'));
const { storePages } = require(path.join(__dirname, '..', 'paperless', 'scan-files.js'));
const { createProcessor, PIPELINE_FOR, destinationFor } = require(path.join(__dirname, '..', 'scanprinter', 'scan-printer.js'));

const DEFAULTS = { format: 'pdf', mode: 'auto', resolution: 300, copy: true };

test('ohne Schluesselwort gelten die Vorgaben, Farbe bei auto ohne Dialogangabe', () => {
  const r = opts.parseJob('Rechnung Stadtwerke', '', DEFAULTS);
  assert.equal(r.format, 'pdf');
  assert.equal(r.mode, 'color');
  assert.equal(r.resolution, 300);
  assert.equal(r.copy, true);
  assert.equal(r.name, 'Rechnung Stadtwerke');
});

test('Schluesselwoerter fuer Format, Farbe, Aufloesung und Paperless', () => {
  const r = opts.parseJob('Vertrag OCR Grau 150dpi OhnePaperless', '', DEFAULTS);
  assert.deepEqual([r.format, r.mode, r.resolution, r.copy], ['pdf_ocr', 'gray', 150, false]);
  assert.equal(r.name, 'Vertrag');
});

test('Einzelblatt, JPG, Original, SW, 600 dpi mit Leerzeichen', () => {
  assert.equal(opts.parseJob('Stapel Einzelblatt', '', DEFAULTS).format, 'pdf_sheets');
  assert.equal(opts.parseJob('Stapel einzelblaetter', '', DEFAULTS).format, 'pdf_sheets');
  assert.equal(opts.parseJob('Foto JPG', '', DEFAULTS).format, 'jpg');
  assert.equal(opts.parseJob('Plan original', '', DEFAULTS).format, 'original');
  const r = opts.parseJob('Brief SW 600 dpi', '', DEFAULTS);
  assert.deepEqual([r.mode, r.resolution], ['lineart', 600]);
});

test('Datum und Nummern am Ende des Namens bleiben stehen', () => {
  const name = title => opts.parseJob(title, '', DEFAULTS).name;
  assert.equal(name('Rechnung 05.12.2026'), 'Rechnung 05 12 2026');
  assert.equal(name('Rechnung 05.12.2026.pdf'), 'Rechnung 05 12 2026');
  assert.equal(name('Vertrag Nr.123'), 'Vertrag Nr 123');
});

test('Dateiendung zaehlt nicht als Schluesselwort und wird aus dem Namen entfernt', () => {
  const r = opts.parseJob('Urlaub.jpg', '', { ...DEFAULTS, format: 'pdf_ocr' });
  assert.equal(r.format, 'pdf_ocr');
  assert.equal(r.name, 'Urlaub');
  assert.equal(opts.parseJob('Microsoft Word - Angebot.docx', '', DEFAULTS).name, 'Angebot');
});

test('OCR hat Vorrang vor PDF, unbekannte dpi werden gerundet', () => {
  assert.equal(opts.parseJob('PDF OCR Brief', '', DEFAULTS).format, 'pdf_ocr');
  assert.equal(opts.parseJob('Brief 250dpi', '', DEFAULTS).resolution, 200);
  assert.equal(opts.parseJob('Brief 999dpi', '', DEFAULTS).resolution, 600);
});

test('Druckdialog: Graustufen bei auto, Schluesselwort und feste Vorgabe gehen vor', () => {
  assert.equal(opts.parseJob('Brief', 'print-color-mode=monochrome job-uuid=x', DEFAULTS).mode, 'gray');
  assert.equal(opts.parseJob('Brief', 'ColorModel=Gray', DEFAULTS).mode, 'gray');
  assert.equal(opts.parseJob('Brief Farbe', 'print-color-mode=monochrome', DEFAULTS).mode, 'color');
  assert.equal(opts.parseJob('Brief', 'print-color-mode=monochrome', { ...DEFAULTS, mode: 'color' }).mode, 'color');
});

test('Name ohne Sonderzeichen, hoechstens 60 Zeichen', () => {
  const r = opts.parseJob('Akte: "Müller" / 2026 <neu>?', '', DEFAULTS);
  assert.equal(r.name, 'Akte Müller 2026 neu');
  assert.ok(opts.parseJob('x'.repeat(200), '', DEFAULTS).name.length <= 60);
  assert.doesNotMatch(opts.parseJob('a/../../etc', '', DEFAULTS).name, /[/.]/);
});

test('Vorgaben aus den Umgebungsvariablen, ungueltige Werte fallen zurueck', () => {
  assert.deepEqual(opts.defaultsFromEnv({}), { format: 'pdf', mode: 'auto', resolution: 300, copy: true });
  assert.deepEqual(opts.defaultsFromEnv({
    SCAN_PRINTER_FORMAT: 'pdf_ocr', SCAN_PRINTER_MODE: 'gray', SCAN_PRINTER_RESOLUTION: '150', SCAN_PRINTER_COPY_TO_TARGET: 'false'
  }), { format: 'pdf_ocr', mode: 'gray', resolution: 150, copy: false });
  assert.equal(opts.defaultsFromEnv({ SCAN_PRINTER_FORMAT: 'exe', SCAN_PRINTER_MODE: 'x' }).format, 'pdf');
});

test('Ghostscript-Geraet je Farbmodus', () => {
  assert.equal(opts.gsDevice('color'), 'tiff24nc');
  assert.equal(opts.gsDevice('gray'), 'tiffgray');
  assert.equal(opts.gsDevice('lineart'), 'tiffg4');
});

// --- Verarbeitung (ohne Ghostscript/ImageMagick: Rasterung und Pipeline simuliert) ---

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ha-scan-test-'));
  const dataDir = path.join(root, 'data');
  const outputDir = path.join(root, 'output');
  await fs.mkdir(path.join(dataDir, 'inbox'), { recursive: true });
  return { root, dataDir, outputDir };
}

async function addJob(dataDir, id, title, options = '') {
  await fs.writeFile(path.join(dataDir, 'inbox', `${id}.json`), JSON.stringify({ id, title, user: 'test', options }));
  await fs.writeFile(path.join(dataDir, 'inbox', `${id}.pdf`), '%PDF-1.4\n% test\n');
}

function makeProcessor(env, overrides = {}) {
  const calls = { copy: [], record: [], raster: [], commands: [] };
  const pipelines = Object.values(PIPELINE_FOR).filter(d => !d.startsWith('PDF Einzel')).map(description => ({
    description, extension: description.startsWith('JPG') ? 'jpg' : 'pdf', commands: [description]
  }));
  const processor = createProcessor({
    dataDir: env.dataDir,
    defaults: DEFAULTS,
    pipelines: () => pipelines,
    extraPipelines: [{ description: PIPELINE_FOR.pdf_sheets, extension: 'pdf', commands: ['sheets'] }],
    filename: () => 'scan_2026-12-07 10.00.00',
    outputDir: () => env.outputDir,
    rasterize: async (pdf, workDir, settings) => {
      calls.raster.push(settings);
      await fs.writeFile(path.join(workDir, 'page-0001.tif'), 'tif');
      await fs.writeFile(path.join(workDir, 'page-0002.tif'), 'tif');
      return ['page-0001.tif', 'page-0002.tif'];
    },
    chain: async (cmds, stdin, cwd) => {
      calls.commands.push({ cmds, stdin: String(stdin) });
      if (cmds[0] === 'sheets') {
        await fs.writeFile(path.join(cwd, 'sheet-0001.pdf'), 'a');
        await fs.writeFile(path.join(cwd, 'sheet-0002.pdf'), 'b');
        return Buffer.from('sheet-0001.pdf\nsheet-0002.pdf\n');
      }
      await fs.writeFile(path.join(cwd, 'scan-0000.pdf'), 'pdf');
      return Buffer.from('scan-0000.pdf\n');
    },
    storePages,
    copy: async files => { calls.copy.push(files); return `Copied to /consume/${path.basename(files[0])}`; },
    record: async (fileInfo, copied, extra) => { calls.record.push({ fileInfo, copied, extra }); },
    ...overrides
  });
  return { processor, calls };
}

test('Auftrag wird wie ein Scan abgelegt, kopiert und im Verlauf eingetragen', async () => {
  const env = await setup();
  await addJob(env.dataDir, 'job7-100', 'Rechnung OCR Grau');
  const { processor, calls } = makeProcessor(env);
  const done = await processor.poll();
  assert.equal(done.length, 1);
  assert.equal(done[0].file, 'scan_2026-12-07 10.00.00_Rechnung.pdf');
  assert.equal((await fs.readFile(path.join(env.outputDir, done[0].file), 'utf8')), 'pdf');
  assert.deepEqual(calls.commands[0].cmds, [PIPELINE_FOR.pdf_ocr]);
  assert.equal(calls.commands[0].stdin, 'page-0001.tif\npage-0002.tif\n');
  assert.equal(calls.raster[0].mode, 'gray');
  assert.equal(calls.copy.length, 1);
  assert.equal(calls.record[0].copied, `/consume/${done[0].file}`);
  assert.deepEqual(calls.record[0].extra, { source: 'HA-Scan', title: 'Rechnung OCR Grau', files: [done[0].file] });
  assert.deepEqual(await fs.readdir(path.join(env.dataDir, 'inbox')), []);
});

test('Einzelblaetter werden einzeln abgelegt, nie als ZIP', async () => {
  const env = await setup();
  await addJob(env.dataDir, 'job8-100', 'Stapel Einzelblatt');
  const { processor, calls } = makeProcessor(env);
  const [entry] = await processor.poll();
  const pages = ['scan_2026-12-07 10.00.00_Stapel_p01.pdf', 'scan_2026-12-07 10.00.00_Stapel_p02.pdf'];
  assert.equal(entry.file, pages[0]);
  assert.deepEqual((await fs.readdir(env.outputDir)).sort(), pages);
  assert.equal(await fs.readFile(path.join(env.outputDir, pages[1]), 'utf8'), 'b');
  assert.deepEqual(calls.copy[0].map(f => path.basename(f)), pages);
  assert.deepEqual(calls.record[0].extra.files, pages);
});

test('Original: PDF unveraendert, ohne Rasterung; OhnePaperless: keine Kopie', async () => {
  const env = await setup();
  await addJob(env.dataDir, 'job9-100', 'Plan Original OhnePaperless');
  const { processor, calls } = makeProcessor(env);
  const [entry] = await processor.poll();
  assert.equal(calls.raster.length, 0);
  assert.equal(calls.copy.length, 0);
  assert.equal(calls.record[0].copied, '');
  assert.match(await fs.readFile(path.join(env.outputDir, entry.file), 'utf8'), /^%PDF-/);
});

test('gleicher Name in derselben Sekunde bekommt eine Nummer', async () => {
  const env = await setup();
  await fs.mkdir(env.outputDir, { recursive: true });
  await fs.writeFile(path.join(env.outputDir, 'scan_x_Brief.pdf'), '');
  assert.equal(path.basename(await destinationFor(env.outputDir, 'scan_x', 'Brief', 'pdf')), 'scan_x_Brief-2.pdf');
  assert.equal(path.basename(await destinationFor(env.outputDir, 'scan_x', '', 'pdf')), 'scan_x.pdf');
});

test('fehlerhafter Auftrag landet in failed/, nichts im Ausgabeordner, kein Verlauf', async () => {
  const env = await setup();
  await addJob(env.dataDir, 'job10-100', 'Kaputt');
  const { processor, calls } = makeProcessor(env, { rasterize: async () => { throw new Error('gs kaputt'); } });
  const done = await processor.poll();
  assert.equal(done.length, 0);
  assert.equal(calls.record.length, 0);
  const failed = await fs.readdir(path.join(env.dataDir, 'failed'));
  assert.deepEqual(failed.sort(), ['job10-100.pdf', 'job10-100.txt']);
  assert.match(await fs.readFile(path.join(env.dataDir, 'failed', 'job10-100.txt'), 'utf8'), /gs kaputt/);
  assert.deepEqual(await fs.readdir(path.join(env.dataDir, 'inbox')), []);
});

test('unfertige Uebergabedateien und fremde Namen werden nicht angefasst', async () => {
  const env = await setup();
  await fs.writeFile(path.join(env.dataDir, 'inbox', '.job11-1.pdf.part'), 'x');
  await fs.writeFile(path.join(env.dataDir, 'inbox', 'evil.pdf'), 'x');
  const { processor } = makeProcessor(env);
  assert.deepEqual(await processor.poll(), []);
  assert.equal((await fs.readdir(path.join(env.dataDir, 'inbox'))).length, 2);
});
