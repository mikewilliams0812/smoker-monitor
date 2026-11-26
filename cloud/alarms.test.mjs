// Alarm switch: all alarms off (timed or until turned back on), and one piece or channel at a time.
// Run on its own: node cloud/alarms.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID(),NTFY_TOPIC:'test-topic'};
let now=Date.now()-60*60000, pit=228, meat=150; const pushes=[];
const chans=vals=>vals.map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:new Date(now).toISOString()}));
globalThis.fetch=async(url,init)=>{
  url=String(url);
  if(url.startsWith('https://ntfy.sh')){pushes.push(JSON.parse(init.body).message);return new Response('{}');}
  if(!url.includes('thermoworks'))return new Response('{}');
  return new Response(JSON.stringify({devices:[{id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:chans([pit,meat,140,130])}]}),{headers:{ETag:'W/"'+now+'"'}});
};
const realNow=Date.now;Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>{const t=(await (await call("/mcp/"+env.MCP_TOKEN,{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})).json()).result.content[0].text;try{return JSON.parse(t)}catch{throw Error(t)}}
const state=async()=>(await call('/api/state')).json();
for(let i=0;i<5;i++){now+=60000;await tick();}

// All off until turned back on: a new alarm is logged but nothing is pushed.
assert.equal((await (await call('/api/alarms',{off:true})).json()).on,false);
let st=await state();assert.equal(st.alarmsOff.until,null,'no end time means until turned back on');
pushes.length=0;pit=400;now+=60000;await tick();
st=await state();
assert.ok(st.alarms.ch1,'the alarm is still recorded');
assert.equal(pushes.length,0,'no phone alert while alarms are off');
assert.ok(st.events.some(e=>e.text==='All alarms turned off until turned back on'),'switching off is logged');
for(let i=0;i<7;i++){now+=60000;await tick();}
assert.equal(pushes.length,0,'no repeats either');
const gs=await tool('get_status');assert.equal(gs.alarmSwitch.all_on,false);
// Back on: the still-active alarm rings again.
assert.equal((await (await call('/api/alarms',{off:false})).json()).on,true);
now+=6*60000;await tick();
assert.ok(pushes.length>0,'alarms ring again once turned back on');

// Timed off ends on its own.
pit=228;for(let i=0;i<3;i++){now+=60000;await tick();}
assert.equal((await tool('set_alarms',{on:false,minutes:30})).alarms.all_on,false);
assert.equal((await call('/api/alarms',{off:true,minutes:-5})).status,400,'a bad time is refused');
now+=31*60000;await tick();
st=await state();assert.equal(st.alarmsOff,null,'timer ended');
assert.ok(st.events.some(e=>e.text==='All alarms back on (timer ended)'));

// One piece off: its probe alarm never fires; the other piece's does.
await tool('start_cook',{title:'Alarm test'});
await tool('set_pieces',{pieces:[{name:'Belly',cut:'pork belly',target:200,probe_tender_start:190,probes:[{device_id:'7c:9e:smoker',channel:2,spot:'Left'}]},{name:'Ribs',cut:'other',target:200,probe_tender_start:190,probes:[{device_id:'7c:9e:smoker',channel:3,spot:'Mid'}]}]});
st=await state();const belly=st.pieces.find(p=>p.name==='Belly'),ribs=st.pieces.find(p=>p.name==='Ribs');
assert.equal((await (await call('/api/alarms/piece',{id:belly.id,on:false})).json()).on,false);
assert.equal((await call('/api/alarms/piece',{id:123,on:false})).status,400);
meat=195;now+=60000;await tick();
st=await state();
assert.equal(st.pieceAlarmsOff[belly.id],true);
assert.ok(!Object.keys(st.alarms).some(k=>k.startsWith('piece/'+belly.id)),'belly alarm is off');
await tool('set_alarms',{on:true,piece_id:belly.id});
now+=60000;await tick();st=await state();
assert.ok(Object.keys(st.alarms).some(k=>k.startsWith('piece/'+belly.id)),'belly alarm back on');
assert.ok(!Object.keys(st.alarms).some(k=>k.startsWith('piece/'+ribs.id)),'ribs still under its limit');
// A channel can be switched by Claude too.
assert.equal((await tool('set_alarms',{on:false,channel:1})).alarms.channels_off[0],1);
assert.equal((await tool('set_alarms',{on:false,channel:9})).error,'Channel must be 1 to 4.');
Date.now=realNow;
console.log('Alarms passed.');
