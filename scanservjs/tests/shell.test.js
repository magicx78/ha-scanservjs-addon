'use strict';
// Tests der Shell-Teile (run.sh, brother-skey/common.sh) mit Attrappen fuer scanimage.
// Aufruf: node --test scanservjs/tests/*.test.js   (braucht bash und jq)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ADDON = path.join(__dirname, '..');
const RUN_SH = path.join(ADDON, 'run.sh');
const COMMON_SH = path.join(ADDON, 'brother-skey', 'common.sh');
const STUBS = 'bashio::log.info() { :; }; bashio::log.warning() { :; }; bashio::log.error() { :; }; export SCANSERVJS_RUN_LIB=true;';

function workDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-shell-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function stub(dir, name, body) {
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}

function bash(dir, script, env = {}) {
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, ...env }
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const calls = dir => (fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n').filter(Boolean) : []);

test('opt: gesetztes false bleibt false, Standard nur wenn die Option fehlt', t => {
  const dir = workDir(t);
  const special = 'a\'b "c" $(touch x) `id` \\ ;d';
  fs.writeFileSync(path.join(dir, 'options.json'), JSON.stringify({
    aus: false, an: true, leer: '', nichts: null, zahl: 0, special, zeilen: 'eins\nzwei'
  }));
  const out = bash(dir, `${STUBS} source "${RUN_SH}"; CONFIG_PATH="${dir}/options.json"; load_options
    for args in "aus true" "an false" "leer x" "nichts x" "fehlt x" "fehlt" "zahl 5" special zeilen; do
      printf '<%s>' "$(opt $args)"
    done`);
  assert.equal(out, `<false><true><><x><x><><0><${special}><eins\nzwei>`);
});

test('load_options meldet kaputtes JSON', t => {
  const dir = workDir(t);
  fs.writeFileSync(path.join(dir, 'options.json'), '{kaputt');
  const out = bash(dir, `${STUBS} source "${RUN_SH}"; CONFIG_PATH="${dir}/options.json"; load_options 2>/dev/null && echo ok || echo fehler`);
  assert.equal(out.trim(), 'fehler');
});

test('Geraetesuche hoert nach dem ersten Treffer auf', t => {
  const dir = workDir(t);
  stub(dir, 'scanimage', `echo "$*" >>"${dir}/calls"; [[ "$*" == *net1\\;dev1* ]] && echo "All options specific to device x"; exit 0`);
  const out = bash(dir, `${STUBS} source "${RUN_SH}"; probe_brother_device_id`);
  assert.equal(out.trim(), 'brother4:net1;dev1');
  assert.equal(calls(dir).length, 2);
});

/** scanimage-Attrappe: -A nennt den ADF, --batch legt Seiten an und endet mit EXIT. */
function batchStub(dir, pages, exit) {
  stub(dir, 'scanimage', `echo "$*" >>"${dir}/calls"
    if [[ "$1" == "-A" ]]; then echo "  --source FlatBed|Automatic Document Feeder(left aligned)"; exit 0; fi
    for a in "$@"; do [[ "$a" == --batch=* ]] && pattern="\${a#--batch=}"; done
    for ((i = 1; i <= ${pages}; i++)); do printf "Seite $i" >"$(printf "$pattern" "$i")"; done
    exit ${exit}`);
  stub(dir, 'merge', 'out="$1.pdf"; shift; cat "$@" >"$out"; echo "$out"');
}

function multipage(dir) {
  return bash(dir, `source "${COMMON_SH}"; BROTHER_BUTTON_LOG_FILE="${dir}/log"; button_log() { echo "$*" >>"${dir}/log"; }
    rc=0; out="$(scan_multipage "brother4:net1;dev0" "${dir}/scan.tif")" || rc=$?; printf '%s|%s' "$rc" "$out"`,
  { BROTHER_ADF_SOURCE_CACHE: path.join(dir, 'adf'), BROTHER_MERGE_PAGES: path.join(dir, 'bin', 'merge') });
}

test('ADF: ganzer Stapel, ADF-Name wird nur einmal abgefragt', t => {
  const dir = workDir(t);
  batchStub(dir, 3, 7);
  assert.equal(multipage(dir), `0|${dir}/scan.pdf`);
  assert.equal(fs.readFileSync(`${dir}/scan.pdf`, 'utf8'), 'Seite 1Seite 2Seite 3');
  assert.equal(multipage(dir), `0|${dir}/scan.pdf`);
  assert.equal(calls(dir).filter(c => c.startsWith('-A')).length, 1);
});

test('ADF: Papierstau behaelt die gescannten Seiten und verwirft den gemerkten Namen', t => {
  const dir = workDir(t);
  batchStub(dir, 2, 6);
  assert.equal(multipage(dir), `0|${dir}/scan_unvollstaendig.pdf`);
  assert.equal(fs.readFileSync(`${dir}/scan_unvollstaendig.pdf`, 'utf8'), 'Seite 1Seite 2');
  assert.equal(fs.existsSync(path.join(dir, 'adf')), false);
});

test('ADF: eine Seite vor dem Stau bleibt als TIF erhalten', t => {
  const dir = workDir(t);
  batchStub(dir, 1, 9);
  assert.equal(multipage(dir), `0|${dir}/scan_unvollstaendig.tif`);
});

test('ADF leer oder defekt ohne Seite: Rueckfall aufs Flachbett (2)', t => {
  for (const exit of [7, 6]) {
    const dir = workDir(t);
    batchStub(dir, 0, exit);
    assert.equal(multipage(dir), '2|');
  }
});

test('Alle Aufrufe von opt nennen eine Option aus config.yaml', () => {
  for (const addon of ['scanservjs', 'scanservjs-ai']) {
    const dir = path.join(ADDON, '..', addon);
    const schema = fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8').split(/^schema:/m)[1];
    const known = new Set([...schema.matchAll(/^ {2}(\w+):/gm)].map(m => m[1]));
    const used = [...fs.readFileSync(path.join(dir, 'run.sh'), 'utf8').matchAll(/\$\(opt (\w+)/g)].map(m => m[1]);
    assert.ok(used.length > 30);
    assert.deepEqual(used.filter(name => !known.has(name)), [], addon);
  }
});

test('Gemeinsame Skripte sind in beiden Addons gleich', () => {
  for (const file of ['brother-skey/common.sh', 'paperless/merge-pages.sh', 'paperless/scan-files.js']) {
    assert.equal(fs.readFileSync(path.join(ADDON, '..', 'scanservjs-ai', file), 'utf8'), fs.readFileSync(path.join(ADDON, file), 'utf8'),
      `${file}: Aenderung auch nach scanservjs-ai kopieren`);
  }
});
