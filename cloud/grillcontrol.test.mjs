// Changing a grill's set temperature from Smoke Book: the change waits for the helper's next reading, rides back on
// the answer, and the helper's report closes it. No temperature limits; stale changes are dropped.
// Run on its own: node cloud/grillcontrol.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),MCP_TOKEN:crypto.randomUUID()};
let now=Date.now()-3*60*60000;
globalThis.fetch=async()=>new Response('{}');
Date.now=()=>now;
const tick=async()=>{let p;await W.scheduled({},env,{waitUntil:x=>p=x});await p;};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{method:'GET'}),env,{});
const post=async(path,body)=>(await call(path,body)).json();
const tool=async(name,args={})=>{const r=(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result;return {...JSON.parse(r.content[0].text),isError:r.isError};};
const kv=k=>JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k)?.v??'null');
await tick();

const made=await post('/api/sources',{kind:'other',label:'Green Mountain'});
const reading=(setpoint,extra={},can_set=true)=>({probes:{1:setpoint+3,2:140},grill:{setpoint,mode:'Running',can_set},...extra});
const step=async(body)=>{now+=60000;return post(made.path,body);};

// Nothing to send a change to yet.
assert.match((await post('/api/grill/set',{temp:250})).error,/No grill has reported/);

// A helper that only reads: the grill shows, but a change is refused with the reason.
let r=await step(reading(225,{},false));
assert.equal(r.ok,true);assert.equal(r.command,undefined);
let g=(await post('/api/state')).grill??(await (await call('/api/state')).json()).grill;
assert.equal(g.can_set,false);assert.equal(g.command,undefined);
assert.match((await post('/api/grill/set',{temp:250})).error,/only reads/);

// A helper that takes changes. The change waits, then rides back on the next reading, once.
await step(reading(225));
r=await post('/api/grill/set',{temp:250});
assert.equal(r.ok,true);assert.equal(r.status,'waiting');assert.equal(r.setpoint,250);assert.equal(r.from,225);assert.equal(r.by,'web');
const id=r.id;
g=(await (await call('/api/state')).json()).grill;
assert.equal(g.command.status,'waiting');
r=await step(reading(225));
assert.deepEqual(r.command,{id,setpoint:250,units:'F'});
assert.equal(kv('grillControl').command.status,'sent');
// While it is being applied, a second change is held off, and the command is not handed out twice.
assert.match((await post('/api/grill/set',{temp:260})).error,/being applied/);
// The helper reports back with the grill's new setting: done, one note that says who asked, the setting logged once.
now+=3000;r=await post(made.path,reading(250,{command_result:{id,ok:true}})); // inside the 5-second gap: still taken
assert.equal(r.skipped,undefined);
assert.equal(r.command,undefined);
assert.equal(kv('grillControl').command.status,'done');
let notes=db.prepare("SELECT text FROM notes WHERE text LIKE '%250%'").all();
assert.equal(notes.length,1,'one line in the cook log, not two');
assert.equal(notes[0].text,'Grill: set to 250° from Smoke Book (on the site)');
assert.equal(db.prepare('SELECT temp,source FROM setpoints ORDER BY ts DESC').get().temp,250);
g=(await (await call('/api/state')).json()).grill;
assert.equal(g.setpoint,250);assert.equal(g.command.status,'done');

// No limits on the number beyond a sane one: the cook decides.
await step(reading(250));
assert.equal((await post('/api/grill/set',{temp:450})).ok,true);
assert.equal((await post('/api/grill/set',{temp:165})).setpoint,165,'a new ask replaces one still waiting');
assert.match((await post('/api/grill/set',{temp:'hot'})).error,/Enter a temperature/);
assert.match((await post('/api/grill/set',{temp:5000})).error,/Enter a temperature/);

// Claude can ask too, and the log says so. A failed change carries the helper's reason.
r=await tool('change_grill_temp',{temp:200});
assert.equal(r.ok,true);assert.equal(r.by,'claude');
r=await step(reading(250));
assert.equal(r.command.setpoint,200);
now+=7000;await post(made.path,reading(250,{command_result:{id:r.command.id,ok:false,error:'The grill still says 250.'}}));
let c=kv('grillControl').command;
assert.equal(c.status,'failed');assert.equal(c.error,'The grill still says 250.');
assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE text LIKE '%did not change to 200%'").get().n,1);
assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE text LIKE '%to 200° (by Claude)%'").get().n,1);

// A helper can add a short fact to the cook-log line (PiFire switches to Hold mode when its set temp changes).
await step(reading(250));
r=await post('/api/grill/set',{temp:265});
r=await step(reading(250));const id2=r.command.id;
now+=7000;await post(made.path,reading(265,{command_result:{id:id2,ok:true,note:'PiFire went from Smoke to Hold mode'}}));
assert.equal(db.prepare("SELECT text FROM notes WHERE text LIKE 'Grill: set to 265%'").get().text,'Grill: set to 265° from Smoke Book (on the site). PiFire went from Smoke to Hold mode');
await step(reading(250));

// A change the helper does not pick up within 5 minutes is dropped, not applied late.
await step(reading(250));
await post('/api/grill/set',{temp:275});
now+=6*60000;r=await post(made.path,reading(250));
assert.equal(r.command,undefined,'a stale change is never handed over');
assert.equal(kv('grillControl').command.status,'expired');

// Sent but never confirmed: it says so instead of staying "sent" forever, and a new change can go.
await step(reading(250));
await post('/api/grill/set',{temp:240});
r=await step(reading(250));assert.equal(r.command.setpoint,240);
now+=6*60000;await post(made.path,reading(250));
assert.equal(kv('grillControl').command.status,'unconfirmed');
assert.equal((await post('/api/grill/set',{temp:240})).ok,true);

// A report for some other change is ignored. A helper that stops taking changes gets nothing.
r=await step(reading(250,{command_result:{id:12345,ok:true}}));
assert.equal(r.command.setpoint,240);
await step(reading(250));
now+=6*60000;await post(made.path,reading(250));   // let it lapse
await step(reading(250));await post('/api/grill/set',{temp:230});
r=await step(reading(250,{},false));
assert.equal(r.command,undefined);assert.equal(kv('grillControl').command.status,'failed');

// A grill that has gone quiet cannot be sent a change. Removing the address clears any change.
now+=20*60000;
assert.match((await post('/api/grill/set',{temp:230})).error,/No grill has reported/);
await step(reading(250));await post('/api/grill/set',{temp:230});
assert.equal((await post('/api/sources/delete',{id:made.id})).ok,true);
assert.equal(kv('grillControl').command,null);

// The connector lists the tool, and the pages carry the control.
const tools=(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/list'})).json()).result.tools;
assert.ok(tools.some(t=>t.name==='change_grill_temp'));
assert.match(await (await call('/thermometers')).text(),/data-grillset/);
assert.match(await (await call('/phone')).text(),/grillset/);
console.log('grill control ok');
