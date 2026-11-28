import "./phase1.test.mjs";
import "./worker-phase1.test.mjs";
import assert from "node:assert/strict";
import Database from 'better-sqlite3';
import { JSDOM } from 'jsdom';
const db = new Database(':memory:');
const D1 = { prepare(q) { const st = { args: [], bind(...a) { st.args = a; return st; },
  async first() { const r = db.prepare(q); return r.reader ? r.get(...st.args) ?? null : null; },
  async all() { return { results: db.prepare(q).all(...st.args) }; },
  async run() { const r = db.prepare(q); if (r.reader) { r.all(...st.args); return { meta: {} }; } const i = r.run(...st.args); return { meta: { last_row_id: Number(i.lastInsertRowid) } }; } }; return st; },
  async batch(list) { for (const s of list) await s.run(); } };
let now = Date.now(); let pit = 250, meat = 140; const pushes = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url.startsWith('https://api.cloud.thermoworks.com')) {
    const ch = [pit, meat, meat + 10, meat - 5].map((v, i) => ({ id: 'c' + i, number: i + 1, enabled: true, probeFailed: false, value: v, units: 'F', lastTelemetrySaved: new Date(now).toISOString() }));
    return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), devices: [{ id: 'aa', type: 'BlueDOT', channels: [ch[0]] }, { id: 'bb', type: 'Signals', label: 'Signals', channels: ch }] }), { headers: { ETag: 'W/"' + now + '"' } });
  }
  if (url.includes('pushover') || url.includes('ntfy')) { pushes.push(url.includes('pushover') ? 'pushover:' + opt.body.get('title') + ':' + opt.body.get('priority') : 'ntfy:' + JSON.parse(opt.body).title); return new Response(JSON.stringify({ status: 1, receipt: 'r' + pushes.length })); }
  throw new Error('unexpected fetch ' + url);
};
const env = { DB: D1, TW_API_KEY: crypto.randomUUID(), PUSHOVER_USER: crypto.randomUUID(), PUSHOVER_TOKEN: crypto.randomUUID(), NTFY_TOPIC: crypto.randomUUID(), MCP_TOKEN: crypto.randomUUID() };
const W = (await import(process.env.W || '../worker.js')).default;
const ctx = { waitUntil: p => p };
// simulate 20 minutes: steady, then pit falls (fire out)
const realNow = Date.now; let fake = Date.now() - 30 * 60e3; Date.now = () => fake;
for (let i = 0; i < 30; i++) { fake += 60e3; now = fake; if (i > 18) pit -= 12; meat += 0.3; await W.scheduled({}, env, { waitUntil: p => p }); await new Promise(r => setTimeout(r, 0)); }
// wait for promises
await new Promise(r => setTimeout(r, 50));
const call = async (path, init) => W.fetch(new Request('https://smoker.test' + path, init), env, ctx);
const st = await (await call('/api/state')).json();
console.log('rows', st.rows.length, 'latest', JSON.stringify(st.latest), 'alarms', JSON.stringify(st.alarms));
console.log('events', st.events.map(e => e.text).join(' || '));
console.log('pushes', pushes.join(', '));
// MCP
const mcp = async (body) => (await call('/mcp/' + env.MCP_TOKEN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
console.log('init', JSON.stringify((await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).result.serverInfo));
console.log('tools', (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map(t => t.name).join(','));
console.log('note', (await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add_note', arguments: { text: 'Opened lid to spritz', time: '7:15' } } })).result.content[0].text);
console.log('status', (await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_status', arguments: {} } })).result.content[0].text.slice(0, 300));
console.log('log', (await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_log', arguments: { hours: 48 } } })).result.content[0].text.slice(0, 400));
console.log('wrong token', (await call('/mcp/nope', { method: 'POST', body: '{}' })).status);
console.log('notif', (await call('/mcp/' + env.MCP_TOKEN, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).status);
// web page render
Date.now = realNow;
const html = await (await call('/')).text();
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://smoker.test/', pretendToBeVisual: true,
  beforeParse(w) { w.fetch = async (u, init) => { const r = await call(new URL(u, 'https://smoker.test/').pathname + new URL(u, 'https://smoker.test/').search, init); return { status: r.status, json: () => r.json() }; }; w.AudioContext = class { constructor() { this.state = 'running'; this.destination = {}; } createOscillator() { return { frequency: { value: 0 }, connect: x => x, start() {}, stop() {}, type: '' }; } createGain() { return { gain: { value: 0 }, connect: x => x }; } resume() {} close() {} }; Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } }); w.navigator.wakeLock = { request: async () => ({ addEventListener() {} }) }; w.prompt = () => ''; } });
await new Promise(r => setTimeout(r, 800));
const d = dom.window.document;
console.log('cards', [...d.querySelectorAll('#bm .bm-card')].map(c => c.querySelector('input').value + '=' + c.querySelector('.bm-temp').textContent).join(' | '));
console.log('banner', d.getElementById('bmalarm')?.textContent.slice(0, 120));
console.log('log li', d.querySelectorAll('#bm .bm-log li').length, 'pins', d.querySelectorAll('svg.bm-big circle[r="9"]').length, 'fulllog link', !!d.querySelector('a.bm-btn'));
const lh = await (await call('/log')).text(); console.log('log page', lh.length, (await call('/icon.svg')).status, (await call('/manifest.webmanifest')).status);
assert.ok(st.rows.length>=29);
assert.ok(d.querySelector('#bm'),'Dashboard mounted');
assert.equal(d.querySelector('[data-view-choice]'),null,'one dashboard view: no Simple or Advanced switch');
assert.equal(d.querySelector('[data-yzoom]'),null,'no zoom in/out buttons');
const ys=d.querySelector('[data-ylevel]');ys.value='80';ys.dispatchEvent(new dom.window.Event('change'));
assert.equal(d.querySelector('[data-ylevel]').value,'80','slider zoom keeps its level');
d.querySelector('[data-resetzoom]').click();
assert.equal(d.querySelector('[data-ylevel]').value,'50','Fit resets the slider');
const search=d.querySelector('#bmfilters input');
search.value='unmatched entry';search.dispatchEvent(new dom.window.Event('input'));
assert.equal(JSON.parse(dom.window.localStorage.getItem('cook_log_filters')).query,'unmatched entry');
assert.ok(d.querySelector('details.bm-log[open]'),'the cook log is a dropdown, open on a live cook');
assert.ok(d.querySelector('.bm-cards'),'the full dashboard is the only view');
// Colors live on the Settings page now (left menu), together with limits, phone alerts and the log download.
const goPage=h=>{dom.window.location.hash=h;dom.window.dispatchEvent(new dom.window.Event('hashchange'));};
goPage('#settings');
assert.ok(d.querySelector('.bm-setgrid'),'Settings page opens from the menu');assert.ok(d.querySelector('.sb-side a[href="/#settings"][aria-current]'),'menu marks Settings');
assert.ok(d.querySelector('#bmtest')&&d.querySelector('#bmdl')&&d.querySelector('[data-cutsopen]'),'test alarm, download and cut profiles are in Settings');
for (const mode of ['dark','light']) {
  const picker=d.querySelector('[data-appearance-choice]');picker.value=mode;picker.dispatchEvent(new dom.window.Event('change'));
  assert.equal(d.querySelector('#bm').dataset.appearance,mode);
  assert.equal(dom.window.localStorage.getItem('smoker_appearance'),mode);
}
goPage('');assert.equal(d.querySelector('.bm-setgrid'),null,'back on the dashboard');assert.ok(d.querySelector('.sb-side a[href="/"][aria-current]'),'menu marks Dashboard');
// Alarm switch: a bell on each card, and a clear banner when every alarm is off.
const bell=d.querySelector('[data-bell="1"]');assert.ok(bell,'pit card has an alarm bell');assert.equal(bell.getAttribute('aria-pressed'),'true');
const pick=d.querySelector('#bmoffpick');assert.ok(pick,'turn-all-off control is shown');
pick.value='forever';pick.dispatchEvent(new dom.window.Event('change'));
await new Promise(r=>setTimeout(r,100));
assert.match(d.querySelector('.bm-alarmsoff')?.textContent||'',/All alarms are off.*until you turn them back on/s,'off banner says how long');
assert.equal(d.querySelector('#bmoffpick'),null,'the off picker is replaced by the banner');
d.querySelector('#bmalarmson').click();
await new Promise(r=>setTimeout(r,300));
assert.equal(d.querySelector('.bm-alarmsoff'),null,'banner goes away when alarms are back on');
d.querySelector('[data-bell="2"]').click();
assert.equal(d.querySelector('[data-bell="2"]').getAttribute('aria-pressed'),'false','a channel bell turns that channel off');
assert.match(d.querySelector('[data-card="2"] .bm-chip').textContent,/Alerts off/);
dom.window.close();
process.exit(0);
