// Thermometers that send their own readings: private address, pushed devices in the device list, grill block, removal.
// Run on its own: node cloud/sources.test.mjs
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

// The page and the overview load, and never carry a token.
assert.equal((await call('/thermometers')).status,200);
let o=await (await call('/api/thermometers')).json();
assert.equal(o.thermoworks.ok,true);assert.equal(o.thermoworks.devices,1);
assert.equal(o.devices.length,1);assert.equal(o.devices[0].main,true);assert.equal(o.devices[0].source,'ThermoWorks Cloud');

// Create an address. The token comes back once.
const made=await (await call('/api/sources',{kind:'pifire',label:'Back porch PiFire'})).json();
assert.equal(made.ok,true);assert.match(made.token,/^[0-9a-f]{48}$/);assert.equal(made.path,'/ingest/'+made.token);
assert.equal((await call('/api/sources',{kind:'nope'})).status,400);
o=await (await call('/api/thermometers')).json();
assert.equal(o.sources.length,1);assert.equal(JSON.stringify(o).includes(made.token),false,'the token is never listed');
assert.equal(db.prepare('SELECT token_hash FROM sources').get().token_hash.includes(made.token),false,'only a hash is stored');

// Wrong or malformed addresses are 404; GET is refused; an empty body is a clear 400.
assert.equal((await call('/ingest/'+'0'.repeat(48),{probes:{1:200}})).status,404);
assert.equal((await call('/ingest/short',{probes:{1:200}})).status,404);
assert.equal((await call(made.path)).status,405);
assert.equal((await call(made.path,{})).status,400);

// A reading in Celsius with a grill block.
now+=60000;
let r=await (await call(made.path,{name:'PiFire',units:'C',probes:[{channel:1,name:'Grill',value:110},{channel:2,name:'Probe 1',value:60},{channel:9,value:50},{channel:3,value:'junk'}],grill:{setpoint:107.2,mode:'Hold',pellets:62}})).json();
assert.equal(r.ok,true);assert.equal(r.device_id,'push:1');assert.equal(r.grill,true);
// Too soon: accepted but skipped, so a chatty sender cannot flood the database.
r=await (await call(made.path,{probes:{1:999}})).json();assert.ok(r.skipped);
await tick();
o=await (await call('/api/thermometers')).json();
const pf=o.devices.find(d=>d.id==='push:1');
assert.ok(pf,'the pushed thermometer is in the list');assert.equal(pf.source,'PiFire');assert.equal(pf.live,true);
assert.deepEqual(pf.probes.map(p=>[p.channel,p.value,p.name]),[[1,230,'Grill'],[2,140,'Probe 1'],[3,null,null]],'°C converted, bad value blank, channel 9 dropped');
assert.equal(o.grill.setpoint,225);assert.equal(o.grill.mode,'Hold');assert.equal(o.grill.pellets,62);
assert.equal(o.devices.find(d=>d.main).id,'7c:9e:smoker','the Signals stays the main thermometer');

// The grill's set temperature is logged like a typed one, once.
let st=await (await call('/api/state')).json();
assert.equal(st.setpoints.at(-1).temp,225);assert.equal(st.setpoints.at(-1).source,'device');assert.equal(st.grill.pellets,62);
assert.ok(!st.others.some(d=>d.id==='push:1')&&st.addable.some(d=>d.id==='push:1'),'it is offered, not shown, until added');
await call('/api/cook/thermometers',{action:'add',device_id:'push:1'});
st=await (await call('/api/state')).json();
assert.ok(st.others.some(d=>d.id==='push:1'),'it gets its own tab');
now+=60000;await call(made.path,{probes:{1:232,2:141},grill:{setpoint:225,mode:'Hold',pellets:61}});await tick();
st=await (await call('/api/state')).json();
assert.equal(st.setpoints.filter(s=>s.temp===225).length,1,'same setting is not logged twice');
assert.equal((await tool('get_status')).grill.pellets,61);
assert.ok((await tool('get_status')).thermometers.some(t=>t.source==='PiFire'));

// A piece can use the pushed probe; the address cannot be removed while it does.
await tool('start_cook',{title:'Push test'});
await tool('set_pieces',{pieces:[{name:'Chicken',cut:'chicken',target:165,probes:[{device_id:'push:1',channel:2,spot:'Breast'}]}]});
now+=60000;await call(made.path,{probes:{1:233,2:143}});await tick();
st=await (await call('/api/state')).json();
assert.equal(Math.round(st.pieces.find(p=>p.name==='Chicken').low.value),143,'piece reads the pushed probe');
assert.equal((await call('/api/sources/delete',{id:made.id})).status,400);
await tool('end_cook',{});

// Readings land in samples for history.
assert.ok(db.prepare("SELECT COUNT(*) n FROM samples WHERE device_id='push:1' AND channel=2").get().n>=3);

// Remove it: gone from the list, and the old address stops working.
assert.equal((await (await call('/api/sources/delete',{id:made.id})).json()).ok,true);
now+=60000;await tick();
o=await (await call('/api/thermometers')).json();
assert.equal(o.devices.some(d=>d.id==='push:1'),false);assert.equal(o.sources.length,0);assert.equal(o.grill,null);
assert.equal((await call(made.path,{probes:{1:200}})).status,404);

// With no ThermoWorks key at all, a pushed thermometer still runs the monitor.
const db2=new DatabaseSync(':memory:'), env2={DB:wrap(db2),MCP_TOKEN:'t'};
const before=twCalls;
await tick(env2);
let s2=await (await call('/api/state',undefined,env2)).json();
assert.match(s2.status.error,/TW_API_KEY/,'still says the key is missing when nothing else is connected');
const m2=await (await call('/api/sources',{kind:'other',label:'ESP32'},env2)).json();
for(let i=0;i<3;i++){now+=60000;await call(m2.path,{probes:{1:240+i,2:120+i}},env2);await tick(env2);}
s2=await (await call('/api/state',undefined,env2)).json();
assert.equal(twCalls,before,'ThermoWorks is never called without a key');
assert.equal(s2.status.error,undefined);assert.equal(s2.primaryId,'push:1');assert.equal(s2.latest[1],242,'pushed pit feeds the dashboard readings');
console.log('sources tests passed');
