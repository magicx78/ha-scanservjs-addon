'use strict';
/* Fertige Scans ablegen, nie als ZIP.
 *
 * scanservjs 3.0.3 packt mehrere Ausgabedateien einer Pipeline in ein ZIP, das
 * Paperless nicht verarbeiten kann. afterScan ruft unpackScan() auf, bevor
 * scanservjs antwortet: aus <scan>.zip werden <scan>_p01.<endung>,
 * <scan>_p02.<endung>, ... und das ZIP wird geloescht.
 *
 * Kopie nach copy_scans_to (copyScan): PDF-Einzelblaetter je Seite ein
 * Dokument, mehrere Bildseiten (JPG/PNG/TIF) als ein mehrseitiges PDF.
 *
 * Diese Datei ist in scanservjs und scanservjs-ai identisch (Test prueft das).
 */
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SCANSERVJS_PATHS = { paths: ['/usr/lib/scanservjs', '/usr/lib/scanservjs/server'] };

// Dateitypen, die Paperless-ngx im consume-Ordner annimmt (ohne Office/Mail,
// die nur mit Tika/Gotenberg gehen). ZIP gehoert ausdruecklich NICHT dazu.
const IMAGE_EXTENSIONS = new Set(['.tif', '.tiff', '.jpg', '.jpeg', '.png', '.gif', '.webp']);
const PAPERLESS_EXTENSIONS = new Set(['.pdf', '.txt', ...IMAGE_EXTENSIONS]);

const extensionOf = file => path.extname(file).toLowerCase();
const isImage = file => IMAGE_EXTENSIONS.has(extensionOf(file));

function logCopy(level, message) {
  const line = `[paperless-copy] ${message}`;
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        error.message = `${error.message}\n${stderr}`;
        reject(error);
      } else {
        resolve(stdout.toString());
      }
    });
  });
}

async function withWorkDir(action) {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scan-files-'));
  try {
    return await action(workDir);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function exists(file) {
  return fs.access(file).then(() => true, () => false);
}

/** Zeigen beide Pfade auf denselben Ordner (auch ueber Symlinks)? */
async function sameDir(a, b) {
  if (!a || !b) {
    return false;
  }
  const real = dir => fs.realpath(dir).catch(() => path.resolve(dir));
  return await real(a) === await real(b);
}

/**
 * Kopiert atomar (erst versteckte Temp-Datei, dann rename), damit Paperless
 * nie eine halb geschriebene Datei sieht.
 */
async function copyAtomic(source, destinationDir, name = path.basename(source)) {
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

/** Fuegt Bildseiten zu <workDir>/<base>.pdf zusammen (Rueckfall: mehrseitige TIF). */
async function mergePages(pages, workDir, base) {
  const script = process.env.PAPERLESS_MERGE_SCRIPT || '/opt/scanservjs-paperless/merge-pages.sh';
  const stdout = await run(script, [path.join(workDir, base), ...pages]);
  const merged = stdout.trim().split('\n').filter(l => l.length > 0).pop();
  if (!merged) {
    throw new Error('merge-pages.sh lieferte keine Datei');
  }
  logCopy('info', `${pages.length} Seiten zusammengefuegt: ${path.basename(merged)}`);
  return merged;
}

/**
 * Legt mehrere Ergebnisdateien als <base>_p01.<endung>, <base>_p02.<endung>, ...
 * im Ausgabeordner ab. Ist er zugleich der Paperless-Ordner, werden Bildseiten
 * gleich zu einem PDF, sonst wuerde Paperless jedes Bild einzeln einlesen.
 * @param {string[]} sources    Dateien in Stapelreihenfolge
 * @param {string} outputDir
 * @param {string} base         Name ohne Endung
 * @returns {Promise.<string[]>} abgelegte Dateien
 */
async function storePages(sources, outputDir, base) {
  return withWorkDir(async workDir => {
    let files = sources;
    if (sources.every(isImage) && await sameDir(outputDir, process.env.COPY_SCANS_TO)) {
      files = await mergePages(sources, workDir, 'merged').then(merged => [merged], error => {
        logCopy('error', `Zusammenfuegen fehlgeschlagen, lege einzelne Seiten ab: ${error.message}`);
        return sources;
      });
    }
    const width = Math.max(2, String(files.length).length);
    const namesFor = stem => files.map((file, i) => (files.length === 1
      ? `${stem}${extensionOf(file)}`
      : `${stem}_p${String(i + 1).padStart(width, '0')}${extensionOf(file)}`));
    let names = namesFor(base);
    for (let i = 2; (await Promise.all(names.map(n => exists(path.join(outputDir, n))))).some(Boolean); i += 1) {
      names = namesFor(`${base}-${i}`);
    }
    const stored = [];
    try {
      for (const [i, file] of files.entries()) {
        stored.push(await copyAtomic(file, outputDir, names[i]));
      }
    } catch (error) {
      // Kein halber Stapel: der Aufrufer behaelt die Quelle.
      await Promise.all(stored.map(f => fs.rm(f, { force: true }).catch(() => {})));
      throw error;
    }
    return stored;
  });
}

/**
 * Ersetzt das ZIP eines mehrseitigen Scans durch seine einzelnen Seiten.
 * Das ZIP wird erst geloescht, wenn alle Seiten abgelegt sind.
 * @param {string} scan  Pfad des fertigen Scans
 * @returns {Promise.<string[]>} Dateien des Scans
 */
async function unpackScan(scan) {
  if (extensionOf(scan) !== '.zip') {
    return [scan];
  }
  return withWorkDir(async workDir => {
    const AdmZip = require(require.resolve('adm-zip', SCANSERVJS_PATHS));
    const entries = new AdmZip(scan).getEntries()
      .filter(e => !e.isDirectory)
      .sort((a, b) => a.entryName.localeCompare(b.entryName, 'en', { numeric: true }));
    if (entries.length === 0) {
      throw new Error(`${path.basename(scan)} ist leer`);
    }
    const pages = [];
    for (const [i, entry] of entries.entries()) {
      const data = entry.getData();
      if (!data || data.length === 0) {
        throw new Error(`Seite ${entry.entryName} in ${path.basename(scan)} ist leer`);
      }
      const page = path.join(workDir, `page-${String(i + 1).padStart(4, '0')}${extensionOf(entry.entryName)}`);
      await fs.writeFile(page, data);
      pages.push(page);
    }
    const stored = await storePages(pages, path.dirname(scan), path.basename(scan, path.extname(scan)));
    await fs.rm(scan, { force: true });
    return stored;
  });
}

/**
 * Kopie eines fertigen Scans nach copy_scans_to (Paperless).
 * @param {string[]} files  Dateien des Scans, siehe unpackScan
 * @returns {Promise.<any>} "Copied to ...", "Not copied: ..." oder Error
 */
async function copyScan(files) {
  const destinationDir = process.env.COPY_SCANS_TO;
  if (!destinationDir) {
    return undefined;
  }
  try {
    const usable = files.filter(f => PAPERLESS_EXTENSIONS.has(extensionOf(f)));
    if (usable.length === 0) {
      const types = [...new Set(files.map(f => extensionOf(f) || '<ohne>'))].join(', ');
      logCopy('info', `${path.basename(files[0])} nicht kopiert: Dateityp ${types} nimmt Paperless nicht an`);
      return `Not copied: unsupported type ${types}`;
    }
    await fs.mkdir(destinationDir, { recursive: true });
    if (await sameDir(path.dirname(usable[0]), destinationDir)) {
      return `Copied to ${destinationDir}`; // liegt schon dort
    }
    return await withWorkDir(async workDir => {
      let sources = usable;
      if (usable.length > 1 && usable.every(isImage)) {
        const base = path.basename(usable[0], path.extname(usable[0])).replace(/_p\d+$/, '');
        sources = [await mergePages(usable, workDir, base)];
      }
      const copied = [];
      for (const file of sources) {
        copied.push(await copyAtomic(file, destinationDir));
      }
      if (copied.length > 1) {
        logCopy('info', `${copied.length} Dokumente nach ${destinationDir} kopiert`);
        return `Copied ${copied.length} single sheets to ${destinationDir}`;
      }
      logCopy('info', `kopiert nach ${copied[0]}`);
      return `Copied to ${copied[0]}`;
    });
  } catch (error) {
    // Der Scan bleibt im scanservjs-Ausgabeordner.
    logCopy('error', `Kopie von ${path.basename(files[0])} nach ${destinationDir} fehlgeschlagen: ${error.message}`);
    return error;
  }
}

/**
 * Fuer afterScan: ZIP aufloesen und fileInfo auf die erste Seite umstellen
 * (scanservjs gibt genau dieses Objekt danach an den Browser zurueck).
 * @param {FileInfo} fileInfo
 * @returns {Promise.<string[]>} Dateien des Scans; leer, wenn das ZIP nicht lesbar war
 */
async function finishScan(fileInfo) {
  let files;
  try {
    files = await unpackScan(fileInfo.fullname);
  } catch (error) {
    // Das ZIP bleibt liegen, damit kein Scan verloren geht, wird aber nie kopiert.
    logCopy('error', `${fileInfo.name} liess sich nicht in einzelne Seiten aufteilen: ${error.message}`);
    return [];
  }
  if (files[0] !== fileInfo.fullname) {
    const stat = await fs.stat(files[0]);
    Object.assign(fileInfo, {
      fullname: files[0], name: path.basename(files[0]), extension: path.extname(files[0]), size: stat.size, lastModified: stat.mtime
    });
    if ('sizeString' in fileInfo) {
      fileInfo.sizeString = `${Math.max(1, Math.round(stat.size / 1024))} KB`;
    }
    if (files.length > 1) {
      fileInfo.files = files.map(f => path.basename(f));
    }
  }
  return files;
}

module.exports = { storePages, unpackScan, copyScan, finishScan };
