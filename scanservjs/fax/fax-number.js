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
  let digits = trimmed.replace(/[ ()\-/.]/g, '');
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
