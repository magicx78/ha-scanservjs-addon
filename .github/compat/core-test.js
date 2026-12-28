/* Prueft die HA-Anbindung (scanservjs/web/ha-bridge.js) und den Blueprint gegen
 * ein echtes Home Assistant Core. Braucht Node >= 22 (WebSocket) und ein frisches,
 * noch nicht eingerichtetes HA unter HA_URL.
 */
const assert = require('node:assert/strict');

const HA = process.env.HA_URL || 'http://localhost:8123';
const CLIENT = `${HA}/`;
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

async function until(what, fn, seconds) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(1000);
  }
  throw new Error(`${what}: Zeitlimit (${last ? last.message : 'kein Ergebnis'})`);
}

async function login() {
  const user = { client_id: CLIENT, name: 'Test', username: 'test', password: 'nur-fuer-ci-container', language: 'de' };
  const res = await until('Home Assistant startet', async () => {
    const r = await fetch(`${HA}/api/onboarding/users`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(user)
    });
    return r.ok && r;
  }, 180);
  const { auth_code: code } = await res.json();
  const token = await fetch(`${HA}/auth/token`, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: CLIENT })
  });
  assert.equal(token.status, 200, 'Anmeldung');
  return (await token.json()).access_token;
}

function websocket(token) {
  const ws = new WebSocket(`${HA.replace(/^http/, 'ws')}/api/websocket`);
  const waiting = new Map();
  let id = 0;
  const ready = new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error('WebSocket-Fehler'));
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      if (msg.type === 'auth_ok') resolve();
      if (msg.type === 'auth_invalid') reject(new Error(msg.message));
      if (msg.type === 'result') waiting.get(msg.id)(msg);
    };
  });
  return {
    ready,
    close: () => ws.close(),
    call: body => new Promise((resolve, reject) => {
      id += 1;
      waiting.set(id, msg => (msg.success ? resolve(msg.result) : reject(new Error(JSON.stringify(msg.error)))));
      ws.send(JSON.stringify({ id, ...body }));
    })
  };
}

async function main() {
  const token = await login();
  const state = async entity => {
    const r = await fetch(`${HA}/api/states/${entity}`, { headers: { Authorization: `Bearer ${token}` } });
    return r.ok ? r.json() : null;
  };
  // Automationen lauschen erst, wenn HA fertig gestartet ist; vorher gingen Ereignisse verloren.
  await until('Automationen lauschen', async () => {
    const r = await fetch(`${HA}/api/events`, { headers: { Authorization: `Bearer ${token}` } });
    const listening = r.ok ? (await r.json()).map(e => e.event) : [];
    return ['scanservjs_scan_completed', 'scanservjs_fax_received'].every(e => listening.includes(e));
  }, 180);

  process.env.HA_API_URL = `${HA}/api`;
  process.env.SUPERVISOR_TOKEN = token;
  const bridge = require('../../scanservjs/web/ha-bridge.js');
  const time = new Date().toISOString();

  await bridge.scanCompleted({ time, file: 'scan-test.pdf', size: 2048 });
  await bridge._faxEvent({ event: 'received', time, sender: 'Test', pages: 1, file: 'fax-test.pdf' }, false);

  await until('Scan-Ereignis', async () => (await state('input_text.letzter_scan'))?.state === 'scan-test.pdf', 20);
  await until('Fax-Ereignis', async () => (await state('input_text.letztes_fax'))?.state === 'fax-test.pdf', 20);
  const sensor = await state('sensor.scanservjs_letzter_scan');
  assert.equal(sensor.state, time);
  assert.equal(sensor.attributes.device_class, 'timestamp');
  assert.ok(await state('sensor.scanservjs_fax_empfangen'), 'Fax-Sensor');

  const ws = websocket(token);
  await ws.ready;
  const notes = await ws.call({ type: 'persistent_notification/get' });
  assert.ok(notes.some(n => n.title === 'Fax empfangen'), 'Benachrichtigung');

  const path = 'scanservjs/fax_empfangen_benachrichtigen.yaml';
  const blueprint = (await ws.call({ type: 'blueprint/list', domain: 'automation' }))[path];
  assert.ok(blueprint && !blueprint.error, `Blueprint: ${blueprint ? blueprint.error : 'nicht gefunden'}`);
  const { substituted_config: config } = await ws.call({
    type: 'blueprint/substitute', domain: 'automation', path, input: { notify_device: 'test' }
  });
  const { triggers } = await ws.call({ type: 'validate_config', triggers: config.triggers });
  assert.ok(triggers.valid, `Blueprint-Ausloeser: ${triggers.error}`);
  ws.close();
  console.log('Home-Assistant-Anbindung und Blueprint in Ordnung');
}

main().then(() => process.exit(0), error => { console.error(`::error::${error.message}`); process.exit(1); });
