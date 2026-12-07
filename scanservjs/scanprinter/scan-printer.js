'use strict';
/* Netzwerkdrucker HA-Scan (Option scan_printer_enable): druckt nie.
 *
 * Das CUPS-Backend scaninbox legt jeden Auftrag als PDF mit Beschreibung
 * (<id>.json: Titel, Benutzer, CUPS-Optionen) in /data/scanprinter/inbox ab.
 * Dieses Modul laeuft im scanservjs-Prozess, holt die Auftraege ab und
 * behandelt sie wie einen Scan:
 *   1. PDF mit Ghostscript zu Seitenbildern (TIF) rastern, mit Aufloesung und
 *      Farbmodus wie beim Scannen (Format "original" behaelt das PDF).
 *   2. Dieselbe scanservjs-Pipeline wie in der Oberflaeche (PDF, OCR, JPG,
 *      Einzelblaetter) mit denselben Befehlen ausfuehren.
 *   3. Ergebnis in den scanservjs-Ausgabeordner (Dateien-Tab) legen,
 *      wie scanservjs mehrere Dateien als ZIP.
 *   4. Optional nach copy_scans_to kopieren (gleiche Funktion wie bei Scans),
 *      in den Verlauf eintragen und an Home Assistant melden.
 * Fehlerhafte Auftraege landen in /data/scanprinter/failed (die letzten 20).
 */
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { parseJob, defaultsFromEnv, gsDevice } = require('./scan-options.js');

const SCANSERVJS_PATHS = { paths: ['/usr/lib/scanservjs', '/usr/lib/scanservjs/server'] };
const DATA_DIR = process.env.SCAN_PRINTER_DIR || '/data/scanprinter';
const JOB_ID = /^job[0-9]+-[0-9]+$/;
const POLL_MS = 3000;
const MAX_PAGES = 300;
const KEEP_FAILED = 20;
const GS_TIMEOUT_MS = 10 * 60 * 1000;
const PIPELINE_TIMEOUT_MS = 30 * 60 * 1000;

/** Beschreibung der scanservjs-Pipeline je Format (wie in der Oberflaeche). */
const PIPELINE_FOR = {
  pdf: 'PDF (JPG | @:pipeline.high-quality)',
  pdf_ocr: '@:pipeline.ocr | PDF (JPG | @:pipeline.high-quality)',
  pdf_sheets: 'PDF Einzelblaetter (JPG | je Seite ein Dokument)',
  jpg: 'JPG | @:pipeline.high-quality'
};

const log = message => console.log(`[ha-scan] ${message}`);
const logError = message => console.error(`[ha-scan] ${message}`);

function execFileP(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 4 * 1024 * 1024, timeout: options.timeout || 120000, cwd: options.cwd },
      (error, stdout, stderr) => {
        if (error) {
          error.message = `${error.message}\n${String(stderr).slice(-2000)}`;
          reject(error);
        } else {
          resolve(String(stdout));
        }
      });
  });
}

/** Ersatz fuer Process.chain von scanservjs (gleiche Semantik: stdout -> stdin). */
function spawnShell(cmd, stdin, cwd) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, [], { shell: '/bin/bash', cwd });
    let stdout = Buffer.alloc(0);
    let stderr = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), PIPELINE_TIMEOUT_MS);
    proc.stdout.on('data', d => { stdout = Buffer.concat([stdout, d]); });
    proc.stderr.on('data', d => { stderr += d; });
    proc.stdin.on('error', () => {});
    proc.on('error', e => { clearTimeout(timer); reject(e); });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${cmd} exited with code: ${code}, stderr: ${stderr.slice(-2000)}`));
      } else {
        resolve(stdout);
      }
    });
    if (stdin) {
      proc.stdin.write(stdin);
    }
    proc.stdin.end();
  });
}

/** Nutzt das Process-Modul von scanservjs, wenn es da ist; sonst den Ersatz. */
function defaultChain() {
  try {
    const Process = require(require.resolve('./classes/process', SCANSERVJS_PATHS));
    return (cmds, stdin, cwd) => Process.chain(cmds, stdin, { cwd });
  } catch (error) {
    return async (cmds, stdin, cwd) => {
      let input = stdin;
      for (const cmd of cmds) {
        input = await spawnShell(cmd, input, cwd);
      }
      return input;
    };
  }
}

function defaultZip(target, files) {
  const AdmZip = require(require.resolve('adm-zip', SCANSERVJS_PATHS));
  const zip = new AdmZip();
  for (const file of files) {
    zip.addLocalFile(file);
  }
  zip.writeZip(target);
}

/** PDF -> page-0001.tif ... (Aufloesung und Farbmodus wie beim Scan). */
async function rasterize(pdf, workDir, settings) {
  await execFileP('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', `-sDEVICE=${gsDevice(settings.mode)}`,
    `-r${settings.resolution}`, '-dFirstPage=1', `-dLastPage=${MAX_PAGES}`,
    `-sOutputFile=${path.join(workDir, 'page-%04d.tif')}`, pdf], { timeout: GS_TIMEOUT_MS, cwd: workDir });
  const pages = (await fs.readdir(workDir)).filter(n => /^page-\d{4}\.tif$/.test(n)).sort();
  if (pages.length === 0) {
    throw new Error('Ghostscript lieferte keine Seiten');
  }
  return pages;
}

async function moveFile(source, destination) {
  try {
    await fs.rename(source, destination);
  } catch (error) {
    if (error.code !== 'EXDEV') {
      throw error;
    }
    const temp = path.join(path.dirname(destination), `.${path.basename(destination)}.part`);
    try {
      await fs.copyFile(source, temp);
      await fs.rename(temp, destination);
    } catch (copyError) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw copyError;
    }
    await fs.rm(source, { force: true });
  }
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    return false;
  }
}

/** Zielname wie bei scanservjs (config.filename()), ergaenzt um den Dokumentnamen. */
async function destinationFor(outputDir, base, name, extension) {
  const stem = name ? `${base}_${name}` : base;
  let candidate = path.join(outputDir, `${stem}.${extension}`);
  for (let i = 2; await exists(candidate); i += 1) {
    candidate = path.join(outputDir, `${stem}-${i}.${extension}`);
  }
  return candidate;
}

/**
 * @param {object} deps
 * @param {() => object[]} deps.pipelines      aktuelle scanservjs-Pipelines (config.pipelines)
 * @param {object[]} [deps.extraPipelines]     Einzelblatt-Pipelines (auch wenn in der Oberflaeche aus)
 * @param {() => string} deps.filename         config.filename()
 * @param {() => string} deps.outputDir        config.outputDirectory
 * @param {(fileInfo: object) => Promise<any>} deps.copy     Kopie nach copy_scans_to
 * @param {(fileInfo: object, copied: string, extra: object) => Promise<any>} deps.record  Verlauf + HA
 */
function createProcessor(deps) {
  const dataDir = deps.dataDir || DATA_DIR;
  const inbox = path.join(dataDir, 'inbox');
  const failedDir = path.join(dataDir, 'failed');
  const chain = deps.chain || defaultChain();
  const zip = deps.zip || defaultZip;
  const raster = deps.rasterize || rasterize;
  const defaults = deps.defaults || defaultsFromEnv();
  let busy = false;

  function findPipeline(format) {
    const description = PIPELINE_FOR[format];
    const all = [...(deps.pipelines() || []), ...(deps.extraPipelines || [])];
    const pipeline = all.find(p => p.description === description);
    if (!pipeline) {
      throw new Error(`Pipeline "${description}" nicht gefunden`);
    }
    return pipeline;
  }

  async function keepFailed(id, pdf, metaFile, message) {
    await fs.mkdir(failedDir, { recursive: true });
    await moveFile(pdf, path.join(failedDir, `${id}.pdf`)).catch(() => {});
    await fs.rm(metaFile, { force: true }).catch(() => {});
    await fs.writeFile(path.join(failedDir, `${id}.txt`), `${new Date().toISOString()} ${message}\n`).catch(() => {});
    const old = (await fs.readdir(failedDir).catch(() => []))
      .filter(n => n.endsWith('.pdf')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const name of old.slice(0, Math.max(0, old.length - KEEP_FAILED))) {
      await fs.rm(path.join(failedDir, name), { force: true }).catch(() => {});
      await fs.rm(path.join(failedDir, name.replace(/\.pdf$/, '.txt')), { force: true }).catch(() => {});
    }
  }

  /** Verarbeitet einen Auftrag. @returns {Promise<object>} Eintrag (Datei, Einstellungen, Kopie) */
  async function processJob(id) {
    const pdf = path.join(inbox, `${id}.pdf`);
    const metaFile = path.join(inbox, `${id}.json`);
    let meta;
    try {
      meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
    } catch (error) {
      meta = { title: '', user: '', options: '' };
    }
    const settings = parseJob(meta.title, meta.options, defaults);
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ha-scan-'));
    try {
      let outputs;
      let extension;
      if (settings.format === 'original') {
        const target = path.join(workDir, 'scan-0000.pdf');
        await fs.copyFile(pdf, target);
        outputs = [target];
        extension = 'pdf';
      } else {
        const pipeline = findPipeline(settings.format);
        const pages = await raster(pdf, workDir, settings);
        const stdin = Buffer.from(pages.map(p => `${p}\n`).join(''));
        const stdout = await chain(pipeline.commands, stdin, workDir);
        outputs = String(stdout).split('\n').map(s => s.trim()).filter(Boolean).map(f => path.join(workDir, f));
        if (outputs.length === 0) {
          throw new Error('Pipeline lieferte keine Datei');
        }
        extension = pipeline.extension;
      }
      let source = outputs[0];
      if (outputs.length > 1) {
        source = path.join(workDir, 'archive.zip');
        zip(source, outputs);
        extension = 'zip';
      }
      const outputDir = deps.outputDir();
      await fs.mkdir(outputDir, { recursive: true });
      const destination = await destinationFor(outputDir, deps.filename(), settings.name, extension);
      await moveFile(source, destination);
      const size = (await fs.stat(destination)).size;
      const fileInfo = { name: path.basename(destination), fullname: destination, size, extension: `.${extension}` };
      let copied = '';
      if (settings.copy) {
        const result = await deps.copy(fileInfo);
        if (typeof result === 'string' && result.startsWith('Copied')) {
          copied = result.replace(/^Copied (to )?/, '');
        }
      }
      await deps.record(fileInfo, copied, { source: 'HA-Scan', title: meta.title || '' });
      await fs.rm(pdf, { force: true });
      await fs.rm(metaFile, { force: true });
      const entry = { id, file: fileInfo.name, settings, copied };
      log(`Auftrag ${id} ("${meta.title || ''}") -> ${fileInfo.name} (${settings.format}, ${settings.mode}, ${settings.resolution} dpi${copied ? ', Kopie nach copy_scans_to' : ''})`);
      return entry;
    } catch (error) {
      logError(`Auftrag ${id} ("${meta.title || ''}") fehlgeschlagen: ${error.message}`);
      await keepFailed(id, pdf, metaFile, error.message);
      throw error;
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Holt alle fertigen Auftraege ab (nacheinander). */
  async function poll() {
    if (busy) {
      return [];
    }
    busy = true;
    const done = [];
    try {
      let names;
      try {
        names = await fs.readdir(inbox);
      } catch (error) {
        return done;
      }
      const ids = names.filter(n => n.endsWith('.pdf') && JOB_ID.test(n.slice(0, -4)))
        .map(n => n.slice(0, -4))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      for (const id of ids) {
        try {
          done.push(await processJob(id));
        } catch (error) {
          // schon protokolliert, Auftrag liegt in failed/
        }
      }
    } finally {
      busy = false;
    }
    return done;
  }

  return { poll, processJob, findPipeline, inbox, failedDir };
}

let started = false;

/** Startet die Abholung (einmal pro Prozess). */
function start(deps) {
  if (started) {
    return null;
  }
  started = true;
  const processor = createProcessor(deps);
  fs.mkdir(processor.inbox, { recursive: true }).catch(() => {});
  setInterval(() => { processor.poll().catch(() => {}); }, POLL_MS).unref();
  processor.poll().catch(() => {});
  log(`Netzwerkdrucker HA-Scan aktiv, Eingang ${processor.inbox}`);
  return processor;
}

module.exports = { start, createProcessor, PIPELINE_FOR, destinationFor };
