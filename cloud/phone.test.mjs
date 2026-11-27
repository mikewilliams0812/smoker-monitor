// Phone view: the page loads, the home-screen layout saves and comes back, bad layouts are cleaned, notes keep their time.
// Run on its own: node cloud/phone.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
let now=Date.now()-60*60000, twCalls=0;
globalThis.fetch=async url=>{
  url=String(url);
  if(!url.includes('thermoworks'))return new Response('{}');
  twCalls++;
  const ts=new Date(now).toISOString();
  return new Response(JSON.stringify({devices:[{id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:[228,150,160,165].map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))}]}),{headers:{ETag:'W/"'+now+'"'}});
};
Date.now=()=>now;
const tick=async(e=env)=>{let p;await W.scheduled({},e,{waitUntil:x=>p=x});await p;};
const call=async(path,body,e=env,method)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:method||'POST',body:JSON.stringify(body)}:{method:method||'GET'}),e,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
for(let i=0;i<3;i++){now+=60000;await tick();}

// The phone page loads and the classic page sends phones to it unless Classic view was chosen.
const page=await (await call('/phone')).text();
assert.match(page,/Press and hold a tile to rearrange/);
const classic=await (await call('/')).text();
assert.match(classic,/location\.replace\('\/phone'\)/);assert.match(classic,/sb_view/);assert.match(classic,/Phone view/);

// No layout yet.
let s=await (await call('/api/state?since=0')).json();
assert.equal(s.phoneLayout,null);

// Save a layout: order and sizes come back for every phone.
const good={tiles:[{k:'grill',s:'M'},{k:'piece:pork butt',s:'M'},{k:'actions',s:'L'},{k:'notes',s:'W'},{k:'probe|7c:9e:smoker|2',s:'S'}],removed:['claude']};
let r=await (await call('/api/layout',{layout:good})).json();
assert.equal(r.ok,true);
s=await (await call('/api/state?since=0')).json();
assert.deepEqual(s.phoneLayout.tiles,good.tiles);assert.deepEqual(s.phoneLayout.removed,['claude']);

// Junk is dropped, not stored: unknown sizes, missing keys, oversize lists.
r=await (await call('/api/layout',{layout:{tiles:[{k:'grill',s:'XXL'},{s:'M'},{k:'x'.repeat(200),s:'M'},{k:'alarms',s:'L',extra:'<script>'},...Array.from({length:60},(_,i)=>({k:'t'+i,s:'S'}))],removed:[5,'ok']}})).json();
assert.equal(r.layout.tiles.length,40);assert.deepEqual(r.layout.tiles[0],{k:'alarms',s:'L'});assert.deepEqual(r.layout.removed,['ok']);
assert.equal((await call('/api/layout',{layout:null})).status,400);
assert.equal((await call('/api/layout',{})).status,400);

// With a PIN set, the layout cannot be changed without it.
const locked={...env,ADMIN_PIN:'4321'};
assert.equal((await call('/api/layout',{layout:good},locked)).status,401);

// A note typed on the phone lands at the time the cook picked, not at "now".
const when=now-25*60000;
assert.equal((await (await call('/api/notes',{text:'Spritzed',t:when})).json()).ok,true);
s=await (await call('/api/state?since=0')).json();
assert.equal(s.notes.find(n=>n.text==='Spritzed').t,when);

console.log('phone tests passed');
