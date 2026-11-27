// Smokers: pick the smoker, it learns how each dial setting runs at the end of a cook, and a typed-in number fills in until then.
// Run on its own: node cloud/smokers.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,
    all:async()=>({results:d.prepare(sql).all(...args)}),
    run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
let now=Date.now()-8*3600e3, n=0;
globalThis.fetch=async url=>{
  if(!String(url).includes('thermoworks'))return new Response('{}');
  const ts=new Date(now).toISOString(); n++;
  return new Response(JSON.stringify({devices:[{id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:[235+n%3,150+n/10,160,165].map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))}]}),{headers:{ETag:'W/"'+now+'"'}});
};
Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const run=async mins=>{for(let i=0;i<mins;i++){now+=60000;await tick();}};

await run(3);
// One smoker to start with, nothing known about it.
let s=await tool('get_smokers');
assert.equal(s.list.length,1);assert.equal(s.active,1);assert.deepEqual(s.profile,[]);

await tool('start_cook',{title:'First cook'});
assert.equal(db.prepare('SELECT smoker_id FROM cooks WHERE ended_at IS NULL').get().smoker_id,1,'a new cook belongs to the smoker in use');
await tool('set_smoker_temp',{temp:225});

// Claude (or the owner) can say how it runs before anything is measured.
s=await tool('update_smoker',{action:'offset',temp:225,offset:20});
assert.deepEqual(s.profile.map(p=>[p.temp,p.offset,p.source]),[[225,20,'claude']]);
assert.equal((await (await call('/api/state')).json()).smoker.profile[0].offset,20,'the dashboard gets the profile');
s=await (await call('/api/smokers',{action:'rename',name:'Traeger Tailgater'})).json();
assert.equal(s.name,'Traeger Tailgater');

// A long cook at one setting: at the end, what was measured takes over from the typed-in number.
await run(200);
await tool('end_cook',{});
s=await tool('get_smokers');
const p=s.profile.find(x=>x.temp===225);
assert.equal(p.source,'learned');assert.equal(p.cooks,1);assert.ok(Math.abs(p.offset-11)<=1,'runs about 11° hot ('+p.offset+')');assert.equal(p.typed,20,'the typed-in number is kept beside it');

// A second smoker starts empty and becomes the one in use. A running cook moves with the choice.
await run(1);
s=await tool('update_smoker',{action:'add',name:'Kettle'});
assert.equal(s.active,2);assert.deepEqual(s.profile,[]);
await tool('start_cook',{title:'Second cook'});
assert.equal(db.prepare('SELECT smoker_id FROM cooks WHERE ended_at IS NULL').get().smoker_id,2);
await tool('update_smoker',{action:'select',id:1});
assert.equal(db.prepare('SELECT smoker_id FROM cooks WHERE ended_at IS NULL').get().smoker_id,1);

// Typed in from the website. Clearing it leaves what was learned.
s=await (await call('/api/smokers',{action:'offset',temp:180,offset:25})).json();
assert.deepEqual(s.profile.map(x=>[x.temp,x.source]),[[180,'typed'],[225,'learned']]);
s=await (await call('/api/smokers',{action:'offset',temp:180,offset:null})).json();
assert.deepEqual(s.profile.map(x=>x.temp),[225]);

// Refuses nonsense, and never removes the last smoker.
assert.equal((await call('/api/smokers',{action:'offset',temp:20,offset:5})).status,400);
assert.equal((await call('/api/smokers',{action:'nope'})).status,400);
await tool('end_cook',{});
await call('/api/smokers',{action:'delete',id:2});
assert.equal((await call('/api/smokers',{action:'delete',id:1})).status,400);

// Rebuilding from past cooks gives the same answer as learning cook by cook.
s=await tool('update_smoker',{action:'relearn'});
assert.ok(Math.abs(s.profile.find(x=>x.temp===225).offset-p.offset)<=1);
console.log('Smokers passed.');
