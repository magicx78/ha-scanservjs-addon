'use strict';
// Aufruf: node --test scanservjs/tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { numberFromTitle, normalizeNumber } = require(path.join(__dirname, '..', 'fax', 'fax-number.js'));

const ok = (title, number) => test(`ok: ${title}`, () => {
  assert.deepEqual(numberFromTitle(title), { status: 'ok', number, raw: numberFromTitle(title).raw });
});
const status = (title, expected) => test(`${expected}: ${title}`, () => {
  assert.equal(numberFromTitle(title).status, expected);
});

ok('Fax 0521 9323713 Rechnung', '05219323713');
ok('Fax 0521-9323713', '05219323713');
ok('fax 0521/9323713 Angebot.pdf', '05219323713');
ok('Fax_0521-9323713_Rechnung.pdf', '05219323713');
ok('Fax: +49 521 9323713', '00495219323713');
ok('Fax +49 (0)521 9323713 Brief', '00495219323713');
ok('Telefax 05202 9952751', '052029952751');
ok('Fax-Nr. 05202-9952751 Kuendigung', '052029952751');
ok('Faxnummer: 0521 9323713', '05219323713');
ok('Fax an 0521 9323713', '05219323713');
ok('Microsoft Word - Fax 0521 9323713 Rechnung.docx', '05219323713');
ok('Rechnung (Fax 0521 9323713)', '05219323713');
ok('Fax 0521 9323713 und nochmal Fax 0521-9323713', '05219323713');
ok('FAX(0521)9323713', '05219323713');

ok('Fax 0049 (0)521 9323713', '00495219323713');
ok('Fax 0521 93 23 71 Angebot', '0521932371');      // Zweiergruppen gehoeren zur Nummer
ok('Fax 0521 9323713.pdf', '05219323713');
ok('Fax 0521 9323713 vom 05.12.2026', '05219323713');

// Datum oder Zahl direkt hinter der Nummer: nie raten, sondern nachfragen.
status('Fax 0521 123456 05.12.2026', 'invalid');
status('Fax 0521 123456 2026-12-05', 'invalid');
status('Fax 0521 123456 05/12/2026', 'invalid');
status('Fax 0521 123456 2026', 'invalid');
status('Fax 0521 123456 3 Seiten', 'invalid');
status('Fax 0521 123456 2 Mahnungen', 'invalid');
status('Fax 0521 93 23 71 3 Seiten', 'invalid');
status('Fax 0521 123456 2. Mahnung', 'invalid');
status('Fax 0521 123456 3D-Druck', 'invalid');

status('Rechnung 2026-11-30', 'none');
status('Rechnung 0521 9323713', 'none');           // ohne Wort "Fax" wird nie gesendet
status('Faxgeraet Anleitung', 'none');
status('Fax 0521 9323713 oder Fax 0521 1111111', 'multiple');
status('Fax 112', 'invalid');
status('Fax 110', 'invalid');
status('Fax 4711 Rechnung', 'invalid');            // muss mit 0 oder + beginnen
status('Fax 0521', 'invalid');                     // zu kurz
status('Fax 05.12.2026', 'invalid');               // Datum mit Punkten -> nur "05" -> zu kurz
status('Fax 0521 9323713 und Fax 112', 'multiple'); // eine gueltige + eine ungueltige -> nicht senden
status('', 'none');
status(undefined, 'none');

test('normalizeNumber bleibt unveraendert', () => {
  assert.deepEqual(normalizeNumber('+49 521 123456'), { ok: true, number: '0049521123456' });
  assert.equal(normalizeNumber('112').ok, false);
});
