// Database reads: a page refresh during a long cook only reads what is new, and shows the same graphs as a full read.
// Run on its own: node cloud/reads.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
let read=0, listReads=0;
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,
    all:async()=>{const results=d.prepare(sql).all(...args);if(/FROM (samples|readings)/.test(sql))read+=results.length;if(/FROM (notes|events) WHERE ts > /.test(sql))listReads++;return {results};},
    run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const keys={TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
const env={DB:wrap(db),...keys};
let now=Date.now()-6*3600e3, n=0;
globalThis.fetch=async url=>{
  if(!String(url).includes('thermoworks'))return new Response('{}');
  const ts=new Date(now).toISOString(); n++;
  const dev=(id,label,vals)=>({id,type:'Signals',label,channels:vals.map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))});
  return new Response(JSON.stringify({devices:[dev('7c:9e:smoker','Signals',[225+n%7,150+n/10,160,165]),dev('7c:9e:oven','Oven',[300+n%5,120+n/8,null,null])]}),{headers:{ETag:'W/"'+now+'"'}});
};
Date.now=()=>now;
const tick=async(e=env)=>{let p;await W.scheduled({},e,{waitUntil:x=>p=x});await p;};
const call=async(path,body,e=env)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),e,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const state=async e=>(await call('/api/state?since='+(now-10*60000),undefined,e)).json();

for(let i=0;i<3;i++){now+=60000;await tick();}
await tool('start_cook',{title:'Long cook',pieces:[{name:'Brisket',cut:'brisket'}]});
await tool('cook_thermometers',{action:'add',device_id:'7c:9e:oven'});
await tool('set_smoker_temp',{temp:225});
for(let i=0;i<180;i++){now+=60000;await tick();}

// First refresh reads the whole history once.
read=0; const first=await state(env); const full=read;
assert.ok(first.others.length>=1,'the second thermometer has a graph');
assert.ok(full>300,'first refresh reads the history ('+full+' rows)');

// Later refreshes only read the newest few minutes, however long the cook has run.
for(let i=0;i<5;i++){now+=60000;await tick();}
read=0; const again=await state(env); const small=read;
assert.ok(small<full/5,'a later refresh reads far less ('+small+' rows, was '+full+')');

// And it shows exactly what a full read shows (a fresh worker has nothing remembered).
const fresh=await state({DB:wrap(db),...keys});
assert.deepEqual(again.others,fresh.others);
assert.deepEqual(again.setpointStats,fresh.setpointStats);

// Notes and alarm history are only read again when one of them changed.
await state(env); listReads=0; await state(env); await state(env);
assert.equal(listReads,0,'unchanged notes and events are not read again');
await tool('add_note',{text:'Spritzed'});
let seen=await state(env); const made=seen.notes.find(x=>x.text==='Spritzed');
assert.ok(made,'a new note shows on the next refresh');
await tool('edit_note',{id:made.id,text:'Spritzed with cider'});
seen=await state(env); assert.ok(seen.notes.some(x=>x.text==='Spritzed with cider')&&!seen.notes.some(x=>x.text==='Spritzed'),'an edited note shows on the next refresh');
await tool('edit_note',{id:made.id,delete:true});
seen=await state(env); assert.ok(!seen.notes.some(x=>x.id===made.id),'a deleted note is gone on the next refresh');
const before=seen.events.length; db.prepare('INSERT INTO events (ts,text) VALUES (?,?)').run(now,'Alarm: test');
assert.equal((await state(env)).events.length,before+1,'a new alarm line shows on the next refresh');
assert.deepEqual((await state(env)).notes,(await state({DB:wrap(db),...keys})).notes,'a remembered list matches a fresh read');

// A new cook start time (for example a backdated start) is read in full again, not served from memory.
await tool('end_cook',{});
now+=60000; await tick();
await tool('start_cook',{title:'Second cook',pieces:[{name:'Ribs',cut:'ribs'}]});
await tool('set_smoker_temp',{temp:250});
for(let i=0;i<10;i++){now+=60000;await tick();}
const a=await state(env), b=await state({DB:wrap(db),...keys});
assert.deepEqual(a.setpointStats,b.setpointStats);
assert.deepEqual(a.others,b.others);
// When Cloudflare's daily allowance is used up, the site says so plainly, with the time it comes back.
const full_db={prepare(){throw Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");},batch(){return this.prepare();}};
const down=await call('/api/state',undefined,{DB:full_db,...keys});
assert.equal(down.status,503);
const said=await down.json();
assert.equal(said.limit,true);assert.match(said.error,/daily limit\. It resets at /);
assert.ok(said.resetAt>now&&said.resetAt-now<=864e5&&new Date(said.resetAt).getUTCHours()===0,'resets at the next midnight UTC');
assert.equal((await call('/',undefined,{DB:full_db,...keys})).status,200,'the page itself still loads');
console.log('reads ok: first refresh',full,'rows, later refresh',small,'rows');
