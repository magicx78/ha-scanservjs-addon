'use strict';
/* Einstellungen fuer einen Druckauftrag an HA-Scan (Option scan_printer_enable).
 *
 * Reihenfolge: Schluesselwort im Dokumentnamen > Druckdialog (nur Farbe/Grau,
 * wenn scan_printer_mode "auto" ist) > Addon-Option (scan_printer_*).
 *
 * Schluesselwoerter (Gross-/Kleinschreibung egal, als eigenes Wort):
 *   Format:     PDF, OCR, Einzelblatt/Einzelblaetter/Einzeln, JPG/JPEG, Original
 *   Farbe:      Farbe/Color, Grau/Graustufen/Gray, SW/Schwarzweiss/Lineart
 *   Aufloesung: 150dpi, 300 dpi usw. (75, 100, 150, 200, 300, 400, 600)
 *   Paperless:  Paperless (Kopie nach copy_scans_to), OhnePaperless (keine Kopie)
 * Eine Dateiendung wie ".pdf" oder ".jpg" im Namen zaehlt nicht als Schluesselwort.
 */

const FORMATS = ['pdf', 'pdf_ocr', 'pdf_sheets', 'jpg', 'original'];
const MODES = ['auto', 'color', 'gray', 'lineart'];
const RESOLUTIONS = [75, 100, 150, 200, 300, 400, 600];
const MAX_NAME = 60;

const KEYWORDS = [
  { re: 'ocr', set: { format: 'pdf_ocr' } },
  { re: 'einzelbl(?:att|aetter|ätter)|einzeln', set: { format: 'pdf_sheets' } },
  { re: 'jpe?g', set: { format: 'jpg' } },
  { re: 'original', set: { format: 'original' } },
  { re: 'pdf', set: { format: 'pdf' } },
  { re: 'farbe|farbig|colou?r', set: { mode: 'color' } },
  { re: 'grau(?:stufen)?|gr[ae]y', set: { mode: 'gray' } },
  { re: 'sw|s\\/w|schwarzwei(?:ss|ß)|lineart', set: { mode: 'lineart' } },
  { re: 'ohnepaperless|nopaperless', set: { copy: false } },
  { re: 'paperless', set: { copy: true } },
  { re: '(\\d{2,3})\\s?dpi', set: { resolution: m => Number(m[m.length - 1]) } }
];

// Eigenes Wort: davor kein Buchstabe, keine Ziffer und kein Punkt (Dateiendung).
const wordRe = re => new RegExp(`(^|[^\\p{L}\\p{N}.])(?:${re})(?=$|[^\\p{L}\\p{N}])`, 'iu');

/** Naechste erlaubte Aufloesung (75 bis 600 dpi). */
function clampResolution(value, fallback = 300) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    return fallback;
  }
  return RESOLUTIONS.reduce((best, r) => (Math.abs(r - n) < Math.abs(best - n) ? r : best), RESOLUTIONS[0]);
}

/** Vorgaben aus den Umgebungsvariablen (von run.sh aus den Addon-Optionen gesetzt). */
function defaultsFromEnv(env = process.env) {
  const format = FORMATS.includes(env.SCAN_PRINTER_FORMAT) ? env.SCAN_PRINTER_FORMAT : 'pdf';
  const mode = MODES.includes(env.SCAN_PRINTER_MODE) ? env.SCAN_PRINTER_MODE : 'auto';
  return {
    format,
    mode,
    resolution: clampResolution(env.SCAN_PRINTER_RESOLUTION, 300),
    copy: env.SCAN_PRINTER_COPY_TO_TARGET !== 'false'
  };
}

/**
 * Farbwunsch aus den CUPS-Auftragsoptionen (argv[5] des Backends),
 * z. B. "print-color-mode=monochrome ColorModel=Gray". null = keine Angabe.
 */
function colorFromCupsOptions(options) {
  const text = String(options || '');
  if (/(^|\s)print-color-mode=(monochrome|process-monochrome|auto-monochrome)(\s|$)/i.test(text)
    || /(^|\s)ColorModel=(Gray|Grayscale|Mono|Black|KGray)(\s|$)/i.test(text)) {
    return 'gray';
  }
  if (/(^|\s)print-color-mode=color(\s|$)/i.test(text) || /(^|\s)ColorModel=(RGB|CMYK|Color)(\s|$)/i.test(text)) {
    return 'color';
  }
  return null;
}

// Nur bekannte Endungen: "Rechnung 05.12.2026" oder "Nr.123" sind keine.
const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|od[tsp]|rtf|txt|csv|md|x?html?|xml|jpe?g|png|tiff?|gif|bmp|webp|heic|svg|xps|eml|msg|pages|numbers|key)$/i;

/** Entfernt Programm-Praefixe, Dateiendung, Schluesselwoerter und Sonderzeichen. */
function cleanTitle(title, matched) {
  let text = String(title || '');
  text = text.replace(/^(microsoft\s+\w+|libreoffice\s+\w+|adobe\s+acrobat(\s+reader)?)\s+-\s+/i, '');
  text = text.replace(FILE_EXT, '');
  for (const re of matched) {
    text = text.replace(new RegExp(wordRe(re).source, 'giu'), '$1');
  }
  text = text.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  text = text.replace(/^[-_ ]+|[-_ ]+$/g, '');
  return text.slice(0, MAX_NAME).trim();
}

/**
 * Einstellungen fuer einen Auftrag.
 * @param {string} title     Dokumentname aus dem Druckauftrag
 * @param {string} options   CUPS-Optionen (argv[5])
 * @param {{format: string, mode: string, resolution: number, copy: boolean}} defaults
 * @returns {{format: string, mode: string, resolution: number, copy: boolean, name: string, keywords: string[]}}
 */
function parseJob(title, options, defaults) {
  const result = { ...defaults };
  const found = {};
  const matched = [];
  const keywords = [];
  const text = String(title || '');
  for (const kw of KEYWORDS) {
    const m = text.match(wordRe(kw.re));
    if (!m) {
      continue;
    }
    matched.push(kw.re);
    keywords.push(m[0].replace(/^[^\p{L}\p{N}]/u, ''));
    for (const [key, value] of Object.entries(kw.set)) {
      // Erstes Schluesselwort je Einstellung gewinnt (OCR vor PDF usw.).
      if (!(key in found)) {
        found[key] = typeof value === 'function' ? value(m) : value;
      }
    }
  }
  if (found.resolution !== undefined) {
    found.resolution = clampResolution(found.resolution, result.resolution);
  }
  Object.assign(result, found);
  if (result.mode === 'auto') {
    result.mode = colorFromCupsOptions(options) || 'color';
  }
  result.name = cleanTitle(text, matched);
  result.keywords = keywords;
  return result;
}

/** Ghostscript-Geraet fuer die Rasterung je Farbmodus. */
function gsDevice(mode) {
  if (mode === 'gray') {
    return 'tiffgray';
  }
  if (mode === 'lineart') {
    return 'tiffg4';
  }
  return 'tiff24nc';
}

module.exports = { FORMATS, MODES, RESOLUTIONS, parseJob, defaultsFromEnv, colorFromCupsOptions, clampResolution, cleanTitle, gsDevice };
