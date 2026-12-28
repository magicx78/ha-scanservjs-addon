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

test('Listen-Optionen: auch der letzte und ein einzelner Eintrag zaehlen', t => {
  for (const addon of ['scanservjs', 'scanservjs-ai']) {
    const out = bash(workDir(t), `${STUBS} source "${path.join(ADDON, '..', addon, 'run.sh')}"
      for value in "a" "a; b" ";a;;b;" "" "  "; do while IFS= read -r x; do printf '<%s>' "$x"; done < <(split_delim_lines "$value"); printf '|'; done
      first_delim_item " ;x;y"`);
    assert.equal(out, '<a>|<a><b>|<a><b>|||x\n', addon);
  }
});

test('AirScan-Geraete stehen unter [devices], nicht am Dateiende', t => {
  const dir = workDir(t);
  const conf = path.join(dir, 'airscan.conf');
  fs.writeFileSync(conf, '# Kopf\n[devices]\n\n[options]\n\n[blacklist]\nGeneric eSCL = http://192.0.2.1/eSCL, eSCL\n');
  bash(dir, `${STUBS} AIRSCAN_CONF="${conf}"; source "${RUN_SH}"
    for i in 1 2; do ensure_generic_airscan_fallbacks 192.0.2.1; done`);
  assert.equal(fs.readFileSync(conf, 'utf8'), '# Kopf\n[devices]\nGeneric WSD = http://192.0.2.1/WebServices/ScannerService, WSD\n'
    + 'Generic eSCL = http://192.0.2.1/eSCL, eSCL\n\n[options]\n\n[blacklist]\n');
});

test('Brother-ID neben anderen Geraeten wird nicht am Semikolon zerlegt', t => {
  const run = devices => bash(workDir(t), `${STUBS} source "${RUN_SH}"; DEVICES='${devices}'; protect_brother_devices; printf '%s %s' "$DELIMITER" "$DEVICES"`);
  assert.equal(run('brother4:net1;dev0;airscan:e0:Test'), '| brother4:net1;dev0|airscan:e0:Test');
  assert.equal(run('airscan:e0:A;airscan:e1:B'), '; airscan:e0:A;airscan:e1:B');
});

test('Ohne Netzwerkroute laeuft der Start weiter', t => {
  const dir = workDir(t);
  stub(dir, 'ip', 'exit 2');
  assert.equal(bash(dir, `${STUBS} source "${RUN_SH}"; iface="$(route_interface_for_ip 192.0.2.1)"; src="$(route_source_for_ip x)"; printf '<%s%s>' "$iface" "$src"`), '<>');
});

test('Brother-Treiber: kaputter Download und falsche Pruefsumme werden weder installiert noch gemerkt', t => {
  const dir = workDir(t);
  // Attrappen: "gut" ist ein lesbares Paket, alles andere ein abgebrochener Download.
  stub(dir, 'dpkg-deb', 'grep -q gut "$2"');
  stub(dir, 'dpkg', `[[ "$1" == -s ]] && exit 1; echo "$2" >>"${dir}/calls"`);
  stub(dir, 'id', 'echo 0');
  stub(dir, 'curl', `for ((i = 1; i <= $#; i++)); do [[ "\${!i}" == -o ]] && { j=$((i + 1)); printf '%s' "$BODY" >"\${!j}"; exit "\${RC:-0}"; }; done; echo "DEB64=x.deb"`);
  const install = (source, sha, env) => bash(dir, `${STUBS} source "${RUN_SH}"; BROTHER_DEB_CACHE_DIR="${dir}/cache"
    ensure_line() { :; }; ensure_brother_sane_links() { :; }; rm -f "${dir}/calls"
    install_brscan4 true ${source} http://x/y.deb "${sha}" "" >/dev/null 2>&1 && echo ok || echo fehler`, env).trim();
  const cached = () => fs.existsSync(path.join(dir, 'cache')) ? fs.readdirSync(path.join(dir, 'cache')).sort() : [];
  assert.equal(install('auto', '', { BODY: 'halb' }), 'fehler');
  assert.equal(install('auto', '', { BODY: 'gut', RC: '22' }), 'fehler');
  assert.equal(install('auto', 'f'.repeat(64), { BODY: 'gut' }), 'fehler');
  assert.deepEqual([calls(dir), cached()], [[], []]);
  // Ein schon frueher gespeichertes kaputtes Paket wird ersetzt.
  fs.writeFileSync(path.join(dir, 'cache', 'brscan4.amd64.deb'), 'halb');
  assert.equal(install('auto', '', { BODY: 'gut' }), 'ok');
  assert.equal(calls(dir).length, 2);
  assert.deepEqual(cached(), ['brscan-skey.amd64.deb', 'brscan4.amd64.deb']);
  assert.equal(install('auto', '', { BODY: 'halb' }), 'ok'); // aus dem Zwischenspeicher
});

test('Tastenscan: nicht doppelt nach Paperless und in die Datenfresser-Inbox', t => {
  const dir = workDir(t);
  const copy = target => {
    fs.rmSync(`${dir}/inbox`, { recursive: true, force: true });
    bash(dir, `source "${COMMON_SH}"; button_log() { :; }; mkdir -p "${dir}/ziel"; echo x >"${dir}/scan.pdf"
      paperless_target_enabled() { ${target === 'paperless' ? 'true' : 'false'}; }
      COPY_SCANS_TO="${target === 'leer' ? '' : `${dir}/ziel`}"; DATENFRESSER_ENABLED=true; DATENFRESSER_INBOX="${dir}/inbox"
      BROTHER_COPY_FILE_TO_TARGET=true; copy_scan_output "${dir}/scan.pdf" file`);
    return fs.existsSync(`${dir}/inbox/scan.pdf`);
  };
  assert.equal(copy('paperless'), false);
  assert.equal(copy('anderer Ordner'), true);
  assert.equal(copy('leer'), true);
});

test('KI-Addon: Abfrage-Intervall bleibt fuer cron gueltig', t => {
  const dir = workDir(t);
  const run = value => bash(dir, `${STUBS} source "${path.join(ADDON, '..', 'scanservjs-ai', 'run.sh')}"
    opt() { echo "${value}"; }; cron() { :; }; chmod() { :; }; eval "$(declare -f start_ai_cron | sed 's#/etc/cron.d/paperless-ai#${dir}/cron#')"; start_ai_cron; cat "${dir}/cron"`).split(' ')[0];
  assert.deepEqual(['0', '15', '90', 'x'].map(run), ['*/5', '*/15', '*/59', '*/5']);
});

test('KI-Addon: ohne Schluessel wird die Konfiguration mit Zugang none geschrieben', t => {
  const dir = workDir(t);
  const run = options => {
    fs.writeFileSync(path.join(dir, 'options.json'), JSON.stringify(options));
    return bash(dir, `${STUBS} source "${path.join(ADDON, '..', 'scanservjs-ai', 'run.sh')}"; CONFIG_PATH="${dir}/options.json"; AI_CONFIG_FILE="${dir}/ki.yaml"
      load_options; if write_ai_config; then echo an; else echo aus; fi; grep claude_access_type "${dir}/ki.yaml"`).trim().split(/\n/);
  };
  assert.deepEqual(run({}), ['aus', 'claude_access_type: "none"']);
  assert.deepEqual(run({ anthropic_api_key: 'k' }), ['aus', 'claude_access_type: "none"']);
  assert.deepEqual(run({ claude_access_type: 'none', paperless_token: 't' }), ['aus', 'claude_access_type: "none"']);
  assert.deepEqual(run({ anthropic_api_key: 'k', paperless_token: 't' }), ['an', 'claude_access_type: "api_key"']);
});

test('Gemeinsame Skripte sind in beiden Addons gleich', () => {
  for (const file of ['brother-skey/common.sh', 'paperless/merge-pages.sh', 'paperless/scan-files.js']) {
    assert.equal(fs.readFileSync(path.join(ADDON, '..', 'scanservjs-ai', file), 'utf8'), fs.readFileSync(path.join(ADDON, file), 'utf8'),
      `${file}: Aenderung auch nach scanservjs-ai kopieren`);
  }
});
