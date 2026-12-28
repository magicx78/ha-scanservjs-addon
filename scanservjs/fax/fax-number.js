/* Faxnummern pruefen und aus Auftragsnamen lesen. Ohne Abhaengigkeiten, damit testbar. */
'use strict';

/**
 * Prueft und normalisiert eine Faxnummer.
 * Erlaubt: Ziffern, fuehrendes +, Leerzeichen, - / ( ) . als Trenner.
 * Ergebnis: nur Ziffern (fuehrendes + wird zu 00).
 * @param {string} input
 * @returns {{ok: true, number: string}|{ok: false, error: string}}
 */
function normalizeNumber(input) {
  if (typeof input !== 'string') {
    return { ok: false, error: 'Faxnummer fehlt' };
  }
  const trimmed = input.trim();
  if (!/^\+?[0-9 ()\-/.]+$/.test(trimmed)) {
    return { ok: false, error: 'Faxnummer darf nur Ziffern, + und Trennzeichen (Leerzeichen - / ( ) .) enthalten' };
  }
  // "+49 (0)521 ...": die Null in Klammern waehlt man nur ohne Laendervorwahl.
  const dialed = /^(\+|00)/.test(trimmed) ? trimmed.replace(/\(0\)/, '') : trimmed;
  let digits = dialed.replace(/[ ()\-/.]/g, '');
  if (digits.startsWith('+')) {
    digits = `00${digits.slice(1)}`;
  }
  if (digits.includes('+')) {
    return { ok: false, error: '+ ist nur am Anfang erlaubt' };
  }
  if (digits.length < 3 || digits.length > 20) {
    return { ok: false, error: 'Faxnummer muss 3 bis 20 Ziffern haben' };
  }
  if (['110', '112', '115', '116116', '116117', '19222'].includes(digits)) {
    return { ok: false, error: 'Notruf- und Sondernummern sind gesperrt' };
  }
  return { ok: true, number: digits };
}

// Schluesselwort vor der Nummer: Fax, Telefax, Fax-Nr., Faxnummer, Fax an, Fax to ...
// Danach die Nummer: beginnt mit +, 0 oder (0; Ziffern mit Leerzeichen - / ( ) als Trenner.
// Punkte gehoeren bewusst nicht dazu, damit Datumsangaben (05.12.2026) nie als Nummer gelten.
const TITLE_PATTERN = /(?:^|[^a-z0-9])(?:tele)?fax(?:[\s_:#.-]*(?:nr|nummer|no|number|an|to))?[\s_:#.-]*(\+?\(?0?[0-9][0-9 \-/()]*[0-9]|\+?[0-9])/gi;
const MIN_TITLE_DIGITS = 6;

// Datum oder Jahr am Ende der gefundenen Ziffern: "0521 123456 2026-12-05", "... 05/12/2026", "... 2026".
const TRAILING_DATE = /[ ](?:(?:19|20)\d\d(?:[-/]\d{1,2}[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})$/;
// Kurze Zahl am Ende, die zum folgenden Wort gehoert: "0521 123456 3 Seiten", "... 2. Mahnung".
const TRAILING_COUNT = /[ ]\d{1,2}$/;
// Einzelne kurze Zahl nach einem langen Block: "0521 123456 2 Mahnungen".
const LONELY_COUNT = /\d{4,}[ ]\d{1,2}$/;
const COUNT_WORD = /^(?:\.\s|\s*(?:seiten?|blatt|blaetter|bl\u00e4tter|pages?|stk|st\u00fcck|x)(?![a-z]))/i;

/**
 * Gehoert ein Teil der Ziffern vermutlich nicht zur Nummer? Dann wird nicht
 * gesendet, sondern im Wartebereich nachgefragt. Lieber einmal zu oft fragen,
 * als ein Fax an einen fremden Anschluss zu schicken.
 */
function looksAmbiguous(raw, rest) {
  return TRAILING_DATE.test(raw)
    || LONELY_COUNT.test(raw)
    || /^\.\d/.test(rest) // 05.12.2026: die "05" haengt sonst an der Nummer
    || /^\p{L}/u.test(rest) // 3D-Druck, 2x
    || (TRAILING_COUNT.test(raw) && COUNT_WORD.test(rest));
}

/**
 * Sucht im Auftrags- oder Dateinamen eine Faxnummer hinter dem Wort "Fax".
 * @param {string} title
 * @returns {{status: 'ok', number: string, raw: string}
 *   | {status: 'none'}
 *   | {status: 'multiple', numbers: string[]}
 *   | {status: 'invalid', raw: string, error: string}}
 */
function numberFromTitle(title) {
  const text = String(title || '');
  const found = new Map();
  let invalid = null;
  for (const match of text.matchAll(TITLE_PATTERN)) {
    const raw = match[1].trim();
    if (!/^(\+|\(?0)/.test(raw)) {
      invalid = invalid || { status: 'invalid', raw, error: 'Nummer muss mit 0 oder + beginnen' };
      continue;
    }
    const check = normalizeNumber(raw);
    if (!check.ok) {
      invalid = invalid || { status: 'invalid', raw, error: check.error };
      continue;
    }
    if (check.number.length < MIN_TITLE_DIGITS) {
      invalid = invalid || { status: 'invalid', raw, error: `Nummer zu kurz (mindestens ${MIN_TITLE_DIGITS} Ziffern)` };
      continue;
    }
    if (looksAmbiguous(raw, text.slice(match.index + match[0].length))) {
      invalid = invalid || { status: 'invalid', raw, error: 'Nummer nicht eindeutig (Datum oder Zahl direkt dahinter)' };
      continue;
    }
    if (!found.has(check.number)) {
      found.set(check.number, raw);
    }
  }
  if (found.size > 1) {
    return { status: 'multiple', numbers: [...found.keys()] };
  }
  if (found.size === 1) {
    const [[number, raw]] = [...found.entries()];
    return invalid ? { status: 'multiple', numbers: [number, invalid.raw] } : { status: 'ok', number, raw };
  }
  return invalid || { status: 'none' };
}

module.exports = { normalizeNumber, numberFromTitle, MIN_TITLE_DIGITS };
