// Two thermometers: a second Signals (the oven) never takes the smoker's place, and gets its own tab data.
// Run on its own: node cloud/devices.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
let now=Date.now()-40*60000, both=false;
const chans=(vals)=>vals.map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:new Date(now).toISOString()}));
globalThis.fetch=async url=>{
  url=String(url);
  if(!url.includes('thermoworks'))return new Response('{}');
  const smoker={id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:chans([228,150,160,165])};
  const oven={id:'7c:9e:oven',type:'Signals',label:'Signals',channels:chans([225,140,150,null])};
  // The new Signals comes back first in the list once the key can see it.
  const dot={id:'00:a0:dot',type:'BlueDOT',label:'BlueDOT',battery:80,channels:chans([66])};
  return new Response(JSON.stringify({devices:both?[oven,dot,smoker]:[smoker]}),{headers:{ETag:'W/"'+now+'"'}});
};
const realNow=Date.now;Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
for(let i=0;i<10;i++){now+=60000;await tick();}
both=true;
for(let i=0;i<20;i++){now+=60000;await tick();}
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
let st=await (await call('/api/state')).json();
// Other thermometers join a cook only when added (PiFire-first, 9.25): none show until then, and both are offered.
assert.equal(st.others.length,0,'nothing else shows until it is added');assert.equal(st.spotChecks.length,0);
assert.deepEqual(st.addable.map(d=>d.id).sort(),['00:a0:dot','7c:9e:oven']);
for(const id of ['7c:9e:oven','00:a0:dot'])assert.equal((await call('/api/cook/thermometers',{action:'add',device_id:id})).status,200);
st=await (await call('/api/state')).json();
assert.equal(st.addable.length,0,'nothing left to add');
assert.equal(st.primaryId,'7c:9e:smoker','the smoker stays the main thermometer after a second Signals appears');
assert.equal(st.latest[1],228,'pit stays the smoker CH 1, not the oven');
assert.equal(st.others.length,1,'BlueDOT is not a tab');
assert.equal(st.spotChecks.length,1);assert.equal(st.spotChecks[0].label,'BlueDOT');assert.equal(st.primaryLabel,'Smoker');
const o=st.others[0];
assert.equal(o.id,'7c:9e:oven');assert.equal(o.label,'Oven','a second Signals with the same name is called Oven');
assert.equal(o.vals[1],225);assert.ok(o.hist[1].length>=15,'oven history comes from saved samples');
assert.equal(o.hist[4],undefined,'an empty channel has no history');
// A piece on the oven probes uses that device.
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
await tool('start_cook',{title:'Oven test'});
await tool('set_pieces',{pieces:[{name:'Brisket',cut:'brisket',target:203,probes:[{device_id:'7c:9e:oven',channel:2,spot:'Flat'}]}]});
now+=60000;await tick();
const st2=await (await call('/api/state')).json();
const b=st2.pieces.find(p=>p.name==='Brisket');
assert.equal(Math.round(b.low.value),140,'piece reads the oven probe');
// A piece pulled off the smoker can move to the oven: its oven probe (even CH 1) reads for it.
await tool('set_pieces',{pieces:[{name:'Brisket',cut:'brisket',target:203,probes:[{device_id:'7c:9e:oven',channel:2,spot:'Flat'}]},{name:'Round',cut:'other',target:203,probes:[{device_id:'7c:9e:smoker',channel:3,spot:'Round'}]}]});
now+=60000;await tick();
const rid=(await (await call('/api/state')).json()).pieces.find(p=>p.name==='Round').id;
assert.equal((await tool('mark_pulled',{piece_id:rid})).ok,true);
await tool('set_pieces',{pieces:[{name:'Brisket',cut:'brisket',target:203,probes:[{device_id:'7c:9e:oven',channel:2,spot:'Flat'}]},{id:rid,name:'Round',cut:'other',target:203,probes:[{device_id:'7c:9e:oven',channel:1,spot:'Round'}]}]});
now+=60000;await tick();
const st3=await (await call('/api/state')).json(), round=st3.pieces.find(p=>p.name==='Round');
assert.ok(round.pulled_at,'still marked off the smoker');
assert.equal(Math.round(round.low.value),225,'reads oven CH 1');
assert.deepEqual(round.past_probes.map(x=>x.channel),[3],'smoker probe kept in its history');
assert.notEqual(round.estimate?.state,'Off the smoker','a pulled piece that moved to the oven keeps its live status');
const ended=await tool('end_cook',{rating:4});
assert.match(ended.summary,/ROUND/);
// The cook keeps its list; the live one empties, and "Cook again" would bring it back.
assert.deepEqual(JSON.parse(db.prepare('SELECT extra_devices FROM cooks ORDER BY id DESC LIMIT 1').get().extra_devices).sort(),['00:a0:dot','7c:9e:oven']);
assert.equal((await (await call('/api/state')).json()).others.length,0,'an ended cook takes its added thermometers with it');
await call('/api/cook/thermometers',{action:'add',device_id:'7c:9e:oven'});
// Tabs can be renamed, on the site and by Claude.
assert.equal((await (await call('/api/device-label',{id:'7c:9e:oven',label:'Kitchen oven'})).json()).ok,true);
assert.equal((await tool('rename_thermometer',{device_id:'7c:9e:smoker',label:'Traeger'})).ok,true);
const st4=await (await call('/api/state')).json();
assert.equal(st4.others[0].label,'Kitchen oven');assert.equal(st4.primaryLabel,'Traeger');
assert.equal((await call('/api/device-label',{id:'nope',label:'x'})).status,400);
const gs=await tool('get_status');
assert.equal(gs.thermometers.find(t=>t.main).label,'Traeger');assert.equal(gs.thermometers.find(t=>t.spot_check).battery,80);
Date.now=realNow;
console.log('Devices passed.');
