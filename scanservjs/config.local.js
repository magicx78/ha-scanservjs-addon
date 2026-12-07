/* eslint-disable no-unused-vars */
const options = { paths: ['/usr/lib/scanservjs', '/usr/lib/scanservjs/server'] };
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const MERGE_PAGES = process.env.PAPERLESS_MERGE_SCRIPT || '/opt/scanservjs-paperless/merge-pages.sh';

// Dateitypen, die Paperless-ngx im consume-Ordner annimmt (ohne Office/Mail,
// die nur mit Tika/Gotenberg gehen). ZIP gehoert ausdruecklich NICHT dazu.
const PAPERLESS_EXTENSIONS = new Set([
  '.pdf', '.tif', '.tiff', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.txt'
]);

function logCopy(level, message) {
  const line = `[paperless-copy] ${message}`;
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

// scanservjs 3.0.3 schreibt Pipeline-Eingaben ohne 'error'-Handler auf stdin.
// Beendet sich der Kindprozess vorher, wirft Node einen unbehandelten EPIPE
// und der ganze Server stuerzt ab (Addon-Neustart, Scan verloren). Nur genau
// diesen Fall abfangen; alles andere beendet den Prozess wie bisher.
process.on('uncaughtException', (error) => {
  if (error && error.code === 'EPIPE' && error.syscall === 'write') {
    console.error(`[addon] EPIPE beim Schreiben an einen Kindprozess abgefangen: ${error.message}`);
    return;
  }
  console.error(error);
  process.exit(1);
});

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

/**
 * Packt ein scanservjs-ZIP (mehrere Einzelseiten) aus und fuegt die Seiten
 * zu einer Datei zusammen (bevorzugt PDF, sonst mehrseitige TIF).
 * @param {string} zipPath
 * @param {string} workDir
 * @returns {Promise.<string>} Pfad der zusammengefuegten Datei
 */
async function mergeZip(zipPath, workDir) {
  const AdmZip = require(require.resolve('adm-zip', options));
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries()
    .filter(e => !e.isDirectory)
    .map(e => e.entryName)
    .filter(name => PAPERLESS_EXTENSIONS.has(path.extname(name).toLowerCase()))
    .filter(name => !['.pdf', '.txt'].includes(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  if (entries.length === 0) {
    throw new Error(`ZIP enthaelt keine Bildseiten: ${zipPath}`);
  }

  const pagesDir = path.join(workDir, 'pages');
  await fs.mkdir(pagesDir, { recursive: true });
  const pages = [];
  for (const [index, name] of entries.entries()) {
    const target = path.join(pagesDir, `page-${String(index + 1).padStart(4, '0')}${path.extname(name).toLowerCase()}`);
    await fs.writeFile(target, zip.getEntry(name).getData());
    pages.push(target);
  }

  const outBase = path.join(workDir, path.basename(zipPath, path.extname(zipPath)));
  const stdout = await run(MERGE_PAGES, [outBase, ...pages]);
  const merged = stdout.trim().split('\n').filter(l => l.length > 0).pop();
  if (!merged) {
    throw new Error('merge-pages.sh lieferte keine Datei');
  }
  logCopy('info', `${entries.length} Seiten aus ${path.basename(zipPath)} zusammengefuegt: ${path.basename(merged)}`);
  return merged;
}

/**
 * Kopiert atomar (erst versteckte Temp-Datei, dann rename), damit Paperless
 * nie eine halb geschriebene Datei sieht.
 * @param {string} source
 * @param {string} destinationDir
 * @returns {Promise.<string>}
 */
async function copyAtomic(source, destinationDir) {
  const name = path.basename(source);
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

/**
 * Einzelblatt-Modus: Pipelines, die je gescannter Seite ein eigenes PDF
 * erzeugen. scanservjs 3.0.3 packt mehrere Ausgabedateien in ein ZIP; ein ZIP
 * aus lauter PDFs entsteht nur durch diese Pipelines (die Standard-PDF-
 * Pipelines liefern immer genau eine Datei). afterScan erkennt das am Inhalt
 * und legt jede Seite als eigenes Dokument im consume-Ordner ab.
 * Die Seiten werden ueber eine Zaehlvariable nummeriert, damit die
 * Reihenfolge des Stapels erhalten bleibt.
 */
const SINGLE_SHEET_PIPELINES = [
  {
    extension: 'pdf',
    description: 'PDF Einzelblaetter (JPG | je Seite ein Dokument)',
    commands: [
      'i=0; while read filename ; do i=$((i+1)); convert "$filename" -quality 92 -compress jpeg "sheet-$(printf %04d "$i").pdf" ; done',
      'ls sheet-*.pdf'
    ]
  },
  {
    extension: 'pdf',
    description: 'PDF Einzelblaetter (verlustfrei | je Seite ein Dokument)',
    commands: [
      'i=0; while read filename ; do i=$((i+1)); convert "$filename" -compress zip "sheet-$(printf %04d "$i").pdf" ; done',
      'ls sheet-*.pdf'
    ]
  }
];

/**
 * Liefert die PDF-Eintraege eines ZIPs in Stapelreihenfolge, wenn das ZIP
 * ausschliesslich PDFs enthaelt (Einzelblatt-Pipeline), sonst null.
 * @param {string} zipPath
 * @returns {{zip: any, names: string[]}|null}
 */
function singleSheetEntries(zipPath) {
  const AdmZip = require(require.resolve('adm-zip', options));
  const zip = new AdmZip(zipPath);
  const names = zip.getEntries()
    .filter(e => !e.isDirectory)
    .map(e => e.entryName);
  if (names.length === 0 || !names.every(n => path.extname(n).toLowerCase() === '.pdf')) {
    return null;
  }
  names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { zip, names };
}

/**
 * Kopiert jede Seite eines Einzelblatt-ZIPs als eigenes PDF
 * (<scan>_p01.pdf, <scan>_p02.pdf, ...) atomar in den Zielordner.
 * @param {string} zipPath
 * @param {{zip: any, names: string[]}} sheets
 * @param {string} workDir
 * @param {string} destinationDir
 * @returns {Promise.<string[]>} kopierte Zielpfade
 */
async function copySingleSheets(zipPath, sheets, workDir, destinationDir) {
  const base = path.basename(zipPath, path.extname(zipPath));
  const width = Math.max(2, String(sheets.names.length).length);
  const staged = [];
  // Erst alle Seiten auspacken; erst danach kopieren, damit ein kaputtes ZIP
  // nicht zu einem halben Stapel im consume-Ordner fuehrt.
  for (const [index, name] of sheets.names.entries()) {
    const data = sheets.zip.getEntry(name).getData();
    if (!data || data.length === 0) {
      throw new Error(`Seite ${name} im ZIP ist leer`);
    }
    const target = path.join(workDir, `${base}_p${String(index + 1).padStart(width, '0')}.pdf`);
    await fs.writeFile(target, data);
    staged.push(target);
  }
  await fs.mkdir(destinationDir, { recursive: true });
  const copied = [];
  for (const file of staged) {
    copied.push(await copyAtomic(file, destinationDir));
  }
  return copied;
}

let routesHooked = false;
let addonApi = null;

function loadAddonApi() {
  if (addonApi === null) {
    try {
      addonApi = require(process.env.ADDON_API_MODULE || '/opt/scanservjs-web/addon-api.js');
    } catch (error) {
      console.error(`[addon] Zusatz-API nicht geladen: ${error.message}`);
      addonApi = false;
    }
  }
  return addonApi;
}

/**
 * Haengt die Zusatz-Routen (Schnellscan, Voreinstellungen, Verlauf, HA) und bei
 * eingeschaltetem Fax die Fax-Routen direkt vor app.listen() in die Express-App.
 * server.js laedt diese Datei vor dem Aufbau der App.
 */
function registerRoutes(config) {
  if (routesHooked) {
    return;
  }
  try {
    const express = require(require.resolve('express', options));
    const faxOn = process.env.FAX_ENABLE === 'true' || process.env.FAX_RX_ENABLE === 'true';
    const originalListen = express.application.listen;
    express.application.listen = function (...args) {
      const api = loadAddonApi();
      if (api) {
        try {
          api.register(this, express, {
            outputDir: () => config.outputDirectory,
            port: () => config.port,
            faxEnabled: process.env.FAX_ENABLE === 'true',
            faxRxEnabled: process.env.FAX_RX_ENABLE === 'true'
          });
          console.log('[addon] Schnellscan <ingress>/schnellscan/, Verlauf <ingress>/verlauf/');
        } catch (error) {
          console.error(`[addon] Zusatz-Routen nicht registriert: ${error.message}`);
        }
      }
      if (faxOn) {
        try {
          const fax = require(process.env.FAX_API_MODULE || '/opt/scanservjs-fax/fax-api.js');
          fax.register(this, express, () => config.outputDirectory);
          console.log('[fax] Fax-Seite aktiv: <ingress>/fax/');
        } catch (error) {
          console.error(`[fax] Fax-Routen nicht registriert: ${error.message}`);
        }
      }
      express.application.listen = originalListen;
      return originalListen.apply(this, args);
    };
    routesHooked = true;
  } catch (error) {
    console.error(`[addon] Routen nicht eingehaengt: ${error.message}`);
  }
}

/**
 * Traegt den Scan in den Verlauf ein und meldet ihn an Home Assistant.
 * Fehler hier duerfen den Scan nie scheitern lassen.
 * @param {FileInfo} fileInfo
 * @param {string} copied
 */
async function recordScan(fileInfo, copied, extra) {
  const api = loadAddonApi();
  if (!api) {
    return;
  }
  try {
    await api.recordScan(fileInfo, copied, extra);
  } catch (error) {
    console.error(`[addon] Scan-Verlauf: ${error.message}`);
  }
}

let scanPrinterStarted = false;

function startScanPrinter(config) {
  if (scanPrinterStarted) {
    return;
  }
  scanPrinterStarted = true;
  try {
    const scanPrinter = require(process.env.SCAN_PRINTER_MODULE || '/opt/scanservjs-scanprinter/scan-printer.js');
    scanPrinter.start({
      pipelines: () => config.pipelines,
      extraPipelines: SINGLE_SHEET_PIPELINES,
      filename: () => config.filename(),
      outputDir: () => config.outputDirectory,
      copy: fileInfo => copyToTarget(fileInfo),
      record: (fileInfo, copied, extra) => recordScan(fileInfo, copied, extra)
    });
  } catch (error) {
    console.error(`[ha-scan] Scan-Drucker nicht gestartet: ${error.message}`);
  }
}

/**
 * Kopie eines fertigen Scans nach copy_scans_to (Paperless).
 * @param {FileInfo} fileInfo
 * @returns {Promise.<any>}
 */
async function copyToTarget(fileInfo) {
  const destinationDir = process.env.COPY_SCANS_TO;
  if (!destinationDir) {
    return undefined;
  }
  const extension = path.extname(fileInfo.fullname).toLowerCase();
  let workDir = null;
  try {
    let source = fileInfo.fullname;

    if (extension === '.zip') {
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'paperless-copy-'));
      const sheets = singleSheetEntries(fileInfo.fullname);
      if (sheets) {
        // Einzelblatt-Pipeline: jede Seite wird ein eigenes Dokument.
        const copied = await copySingleSheets(fileInfo.fullname, sheets, workDir, destinationDir);
        logCopy('info', `Einzelblatt-Stapel ${fileInfo.name}: ${copied.length} Dokumente nach ${destinationDir} kopiert`);
        return `Copied ${copied.length} single sheets to ${destinationDir}`;
      }
      // Mehrseitiger Scan mit Bild-Pipeline: scanservjs packt die Seiten in
      // ein ZIP, das Paperless ignoriert. Zu einer Datei zusammenfuegen.
      source = await mergeZip(fileInfo.fullname, workDir);
    } else if (!PAPERLESS_EXTENSIONS.has(extension)) {
      logCopy('info', `${fileInfo.name} nicht kopiert: Dateityp ${extension || '<ohne>'} nimmt Paperless nicht an`);
      return `Not copied: unsupported type ${extension}`;
    }

    await fs.mkdir(destinationDir, { recursive: true });
    const destinationPath = await copyAtomic(source, destinationDir);
    logCopy('info', `kopiert nach ${destinationPath}`);
    return `Copied to ${destinationPath}`;
  } catch (error) {
    // Nie das ZIP als Ersatz kopieren: lieber nichts als eine Datei, die
    // Paperless liegen laesst. Der Scan bleibt im scanservjs-Ausgabeordner.
    logCopy('error', `Kopie von ${fileInfo.name} nach ${destinationDir} fehlgeschlagen: ${error.message}`);
    return error;
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * This file is ignored. If you want to apply overrides, make a copy in this
 * location and name it `config.local.js`. Then make the necessary changes.
 */
module.exports = {
  /**
   * @param {Configuration} config
   */
  afterConfig(config) {
    /**
     * Override any of the following values
     */
    // config.host = '127.0.0.1';
    // config.port = 8080;
    // config.devices = [];
    // config.ocrLanguage = 'eng';
    // config.log.level = 'DEBUG';
    // config.scanimage = '/usr/bin/scanimage';
    // config.convert = '/usr/bin/convert';
    // config.tesseract = '/usr/bin/tesseract';
    // config.previewResolution = 100;

    // Addon: Geraeteliste und Ausgabeordner ausserhalb des Containers halten,
    // damit nach einem Neustart weder neu gesucht wird noch Scans fehlen.
    if (process.env.SCANSERVJS_DEVICES_PATH) {
      config.devicesPath = process.env.SCANSERVJS_DEVICES_PATH;
    }
    if (process.env.SCANSERVJS_OUTPUT_DIR) {
      config.outputDirectory = process.env.SCANSERVJS_OUTPUT_DIR;
    }

    // Addon: Einzelblatt-Pipelines (ADF-Stapel -> je Seite ein Paperless-Dokument).
    // Abschaltbar mit der Addon-Option single_sheet_pipelines: false.
    if (process.env.SCANSERVJS_SINGLE_SHEET_PIPELINES !== 'false') {
      config.pipelines.push(...SINGLE_SHEET_PIPELINES);
    }

    // Addon: Schnellscan, Voreinstellungen, Verlauf, HA-Anbindung und (bei
    // fax_enable/fax_receive_enable) Fax. Routen werden vor app.listen() angehaengt.
    registerRoutes(config);

    // Addon: Netzwerkdrucker HA-Scan (Option scan_printer_enable). Druckauftraege
    // laufen durch dieselben Pipelines und dieselbe Kopie/Verlauf wie ein Scan.
    if (process.env.SCAN_PRINTER_ENABLE === 'true') {
      startScanPrinter(config);
    }

    /* When all scans are complete, the filenames are all piped into stdin of the
    first pipeline command. It would be nicer to pipe the binary output of scanimage
    but that doesn't work with multipage scans so we have no choice but to write to
    the filesystem.
 
    The stdout of each pipeline feeds into the stdin of the next. Although clumsy in
    some respects (especially where we have to write temporary files and then list
    them) it at least provides a means of user configuration with "just" shell
    scripting.
 
    The overall output of the pipelines (i.e. the last pipeline output) must be a
    list of the files you want kept. The convention is to output files of the form
    `scan-0000.ext` but it's convention only. You can output whatever you want. If
    multiple files are output then the results will be zipped into a single file.
 
    Each command is executed with the CWD set to the temporary location so no
    directory traversal is required. Pipeline commands are always read from this
    file (and never from the browser request, even though it is sent). It would be
    possible to subvert these commands for malicious use, but it doesn't give any
    further privilege than the user account running scanservjs and still requires
    access to this file. You obviously should not be running as root.
 
    Some useful pointers:
    - `convert` can read a list of files from a file with the @ argument. The `-`
      file is stdin. So `convert @- -argument output` performs the conversion on
      each file piped into stdin
    - `tesseract` has a similar feature using `-c stream_filelist=true`
    - `convert` can also output multiple files if you use an output filename with
      `%d` in it. C string style formatting is available so you can do things like
      output to `scan-%04d.jpg`. Formats which do not support multiple pages must
      use this option. Multi-page formats including PDF and TIF do not use this
      option.
    - if you just wanted to take a filename from stdin and have its content read out
      you could `xargs cat` provided there were no spaces or commas in the filename
      (which there won't be)
    */

    /**
     * Create a custom pipeline
     */
    // const myPipelines = [
    //   {
    //     extension: 'jpg',
    //     description: 'JPG | Super quality',
    //     commands: [
    //       'convert @- -quality 96 scan-%04d.jpg',
    //       'ls scan-*.*'
    //     ]
    //   }
    // ];

    /**
     * Replace all existing pipelines
     */
    // config.pipelines = myPipelines;

    /**
     * Append to existing pipelines
     */
    // config.pipelines.push(myPipelines[0]);
  },

  /**
   * This method is called after devices have been read (from the scanner or
   * disk) but before being returned to anything else. You can use this to
   * override default settings from the scanner, or resolution options or
   * anything else for that matter.
   *
   * Note that the devices parameter is an array. Most systems will likely just
   * have one scanner, but that's not always true. Therefore you will need to
   * identify the scanner by id or index. It's also possible that the list will
   * be empty if there's an upstream error.
   * @param {ScanDevice[]} devices
   */
  afterDevices(devices) {
    /**
     * Example code below
     */
    // const device = devices.filter(d => d.id.startsWith('plustek'))[0];
    // if (device) {
    //   device.features['--mode'].default = 'Gray';
    //   device.features['--resolution'].default = 150;
    //   device.features['--resolution'].options = [150, 300, 600];
    //   device.features['--brightness'].default = 10;
    //   device.features['--contrast'].default = 20;
    //   device.features['-x'].default = 215;
    //   device.features['-y'].default = 297;
    // }
  },

  /**
   * This method is called after every scan has completed with the resultant
   * FileInfo.
   * @param {FileInfo} fileInfo
   * @returns {Promise.<any>}
   */
  async afterScan(fileInfo) {
    const result = await copyToTarget(fileInfo);
    const copied = typeof result === 'string' && result.startsWith('Copied') ? result.replace(/^Copied (to )?/, '') : '';
    await recordScan(fileInfo, copied);
    return result;
  },

  /**
   * Returns a list of actions that can be run either through the UI or at the
   * end of a specific pipeline
   * @type {Action[]}
   */
  actions: [
    // {
    //   name: 'Echo',
    //   async execute(fileInfo) {
    //     return await Process.spawn(`echo '${fileInfo.fullname}'`);
    //   }
    // }
  ]
};
