/* eslint-disable no-unused-vars */
const options = { paths: ['/usr/lib/scanservjs', '/usr/lib/scanservjs/server'] };
const path = require('path');
const scanFiles = require(process.env.SCAN_FILES_MODULE || '/opt/scanservjs-paperless/scan-files.js');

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

/**
 * Einzelblatt-Modus: Pipelines, die je gescannter Seite ein eigenes PDF
 * erzeugen. scanservjs 3.0.3 packt mehrere Ausgabedateien in ein ZIP;
 * afterScan loest es sofort wieder in einzelne Seiten auf (scan-files.js).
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
      storePages: scanFiles.storePages,
      copy: files => scanFiles.copyScan(files),
      record: (fileInfo, copied, extra) => recordScan(fileInfo, copied, extra)
    });
  } catch (error) {
    console.error(`[ha-scan] Scan-Drucker nicht gestartet: ${error.message}`);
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
    multiple files are output, the add-on stores them as single pages (_p01, _p02).
 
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
    const files = await scanFiles.finishScan(fileInfo);
    const result = files.length > 0 ? await scanFiles.copyScan(files) : undefined;
    const copied = typeof result === 'string' && result.startsWith('Copied') ? result.replace(/^Copied (to )?/, '') : '';
    await recordScan(fileInfo, copied, { files: files.map(f => path.basename(f)) });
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
