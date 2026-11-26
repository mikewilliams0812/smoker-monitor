// Phase 2 tests: questions, cut profiles, plan back, strategy log, summary, migrations.
// Run on its own (it shares worker state otherwise): node cloud/phase2.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

// ---------- unit: detectors and pull-by math ----------
const ctx=vm.createContext({tstr:t=>new Date(t).toISOString().slice(11,16)});
vm.runInContext(fs.readFileSync(new URL('./src/phase2.js',import.meta.url),'utf8'),ctx);
const names={1:'Pit',2:'Round',3:'Flat A',4:'Flat B'};
const T0=Date.UTC(2026,0,1,12), min=60000;
const series=(n,fn)=>Array.from({length:n},(_,i)=>({ts:T0+i*min,...fn(i)}));
// Lid: steady 250, drop to 225 at minute 40, back by minute 45.
let rows=series(60,i=>({c1:i===40||i===41?225:i===42?235:250,c2:160,c3:160,c4:160}));
let found=ctx.detectMoments(rows,names,T0+59*min);
assert.equal(found.filter(q=>q.kind==='lid').length,1,'one lid question');
assert.match(found.find(q=>q.kind==='lid').question,/dropped 25°.*recovered\. What happened\?/);
assert.equal(found.filter(q=>q.kind!=='lid').length,0,'nothing else fires on a lid open');
// No recovery yet: no lid question.
rows=series(45,i=>({c1:i>=40?225:250,c2:160,c3:160,c4:160}));
assert.equal(ctx.detectMoments(rows,names,T0+44*min).filter(q=>q.kind==='lid').length,0);
// Meat jump with a steady pit.
rows=series(30,i=>({c1:250,c2:160,c3:i>=25?170:160,c4:160}));
found=ctx.detectMoments(rows,names,T0+29*min);
assert.equal(found.length,1);assert.equal(found[0].kind,'jump');assert.equal(found[0].channel,3);assert.match(found[0].question,/^Flat A jumped 10°/);
// Pit spike 40° over its 30-min average.
rows=series(40,i=>({c1:i===39?300:250,c2:160,c3:160,c4:160}));
assert.ok(ctx.detectMoments(rows,names,T0+39*min).some(q=>q.kind==='spike'));
// Pit sag: an hour at 250, then 10+ min at 215. Not asked while an alarm is already on.
rows=series(80,i=>({c1:i>=68?215:250,c2:160,c3:160,c4:160}));
assert.ok(ctx.detectMoments(rows,names,T0+79*min).some(q=>q.kind==='sag'));
assert.ok(!ctx.detectMoments(rows,names,T0+79*min,{alarming:true}).some(q=>q.kind==='sag'));
// Dropout: Flat B missing for 3 minutes, then back.
rows=series(20,i=>({c1:250,c2:160,c3:160,c4:i>=10&&i<13?null:160}));
found=ctx.detectMoments(rows,names,T0+19*min);
assert.equal(found.length,1);assert.equal(found[0].kind,'dropout');assert.equal(found[0].channel,4);
// Pull-by: eat at 6 PM, rest 120 → pull by 4 PM. Late, early and on track.
const cook={eat_at:T0+6*3600e3};
assert.equal(ctx.planBack('Brisket',{state:'Cooking',best:T0+4*3600e3},cook,120,203,T0).status,'on track');
assert.equal(ctx.planBack('Brisket',{state:'Cooking',best:T0+4*3600e3},cook,120,203,T0).pullBy,T0+4*3600e3);
assert.equal(ctx.planBack('Brisket',{state:'Cooking',best:T0+5*3600e3},cook,120,203,T0).status,'late');
assert.match(ctx.planBack('Brisket',{state:'Cooking',best:T0+1*3600e3},cook,120,203,T0).advice,/early.*above 140°/);
assert.equal(ctx.planBack('Brisket',{state:'Cooking'},{eat_at:null},120,203,T0),null);

// ---------- end to end on a database that already holds a Phase 1 cook ----------
const db=new DatabaseSync(':memory:');
const now0=Date.now();
db.exec(`CREATE TABLE readings(ts INTEGER PRIMARY KEY,c1 REAL,c2 REAL,c3 REAL,c4 REAL,alarms TEXT);
CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,text TEXT NOT NULL,source TEXT);
CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,text TEXT NOT NULL);
CREATE TABLE cooks(id INTEGER PRIMARY KEY,title TEXT NOT NULL,started_at INTEGER NOT NULL,ended_at INTEGER,eat_at INTEGER,notes TEXT,rating INTEGER CHECK(rating BETWEEN 1 AND 5),outcome TEXT);
CREATE TABLE pieces(id INTEGER PRIMARY KEY,cook_id INTEGER NOT NULL,name TEXT NOT NULL,cut TEXT NOT NULL,weight_lb REAL,thickness_in REAL,target REAL NOT NULL DEFAULT 203,probe_tender_start REAL NOT NULL DEFAULT 195,wrap_plan TEXT,notes TEXT,planned_rest INTEGER);
CREATE TABLE piece_probes(piece_id INTEGER NOT NULL,device_id TEXT NOT NULL,channel INTEGER NOT NULL,spot TEXT,PRIMARY KEY(piece_id,device_id,channel));
CREATE TABLE piece_stalls(piece_id INTEGER NOT NULL,started_at INTEGER NOT NULL,start_temp REAL,ended_at INTEGER,end_temp REAL,duration_ms INTEGER,PRIMARY KEY(piece_id,started_at));`);
const start=now0-3*3600e3;
db.prepare('INSERT INTO cooks(id,title,started_at) VALUES(7,?,?)').run('Thanksgiving',start);
db.prepare("INSERT INTO pieces(id,cook_id,name,cut,wrap_plan,planned_rest) VALUES(11,7,'Brisket','brisket','none',120)").run();
db.prepare("INSERT INTO piece_probes VALUES(11,'rack',3,'Flat A')").run();
db.prepare('INSERT INTO piece_stalls VALUES(11,?,155,?,168,?)').run(start+3600e3,start+2*3600e3,3600e3);
db.prepare("INSERT INTO notes(ts,text,source) VALUES(?,?,'web')").run(start+60000,'Put it on');
// The last 70 minutes: steady pit with a lid open 20 minutes ago.
for(let i=70;i>=0;i--){const ts=now0-i*min,c1=i===20||i===19?222:250;db.prepare('INSERT INTO readings VALUES(?,?,160,170,166,NULL)').run(ts,c1);}
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
globalThis.fetch=async()=>new Response(null,{status:304});
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const json=async(path,body)=>{const r=await call(path,body);const out=await r.json();assert.equal(r.status,200,JSON.stringify(out));return out;};
const tool=async(name,args={})=>{const r=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json();return JSON.parse(r.result.content[0].text);};
const raw=async(name,args={})=>(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:2,method:'tools/call',params:{name,arguments:args}})).json()).result;
const tick=async()=>{let done;await W.scheduled({},env,{waitUntil:p=>done=p});await done;};

let state=await json('/api/state');
// Migration kept the Phase 1 cook, piece, stall and note, and added the new columns.
assert.equal(state.cook.id,7);assert.equal(state.pieces[0].name,'Brisket');
assert.equal(db.prepare('SELECT COUNT(*) n FROM piece_stalls').get().n,1);
assert.ok(db.prepare('PRAGMA table_info(pieces)').all().some(c=>c.name==='wrapped_at'));
assert.ok(db.prepare('PRAGMA table_info(cooks)').all().some(c=>c.name==='summary'));
assert.equal(state.cutProfiles.brisket.rest_min,120);
// The lid open becomes one question, and stays one question on the next minute.
await tick();await tick();
let qs=await tool('list_questions');
assert.equal(qs.filter(q=>q.kind==='lid').length,1);
const lid=qs.find(q=>q.kind==='lid');assert.ok(lid.options.includes('Opened lid'));
state=await json('/api/state');
assert.equal(state.questions.length,qs.length);
assert.ok(!state.notes.some(n=>n.text.includes('What happened')),'open questions are not on the graph');
// Answering adds a note at the moment it refers to.
await json('/api/questions/answer',{id:lid.id,answer:'Opened lid'});
const note=db.prepare("SELECT * FROM notes WHERE source='question'").get();
assert.equal(note.ts,lid.ts);assert.equal(note.text,'Opened lid');
assert.equal((await tool('list_questions')).filter(q=>q.id===lid.id).length,0);
// A moment already explained in a note is not asked about.
db.prepare('DELETE FROM questions').run();db.prepare("DELETE FROM notes WHERE source='question'").run();
db.prepare("INSERT INTO notes(ts,text,source) VALUES(?,?,'web')").run(lid.ts+60000,'Checked the bark');
await tick();
assert.equal((await tool('list_questions')).filter(q=>q.kind==='lid').length,0);
// Dismissing hides it without a note.
db.prepare("DELETE FROM notes WHERE text='Checked the bark'").run();db.prepare('DELETE FROM questions').run();
await tick();const again=(await tool('list_questions')).find(q=>q.kind==='lid');
assert.equal((await tool('dismiss_question',{id:again.id})).ok,true);
assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE source='question'").get().n,0);
// Cut profiles: edits survive a fresh migration on the same database.
await tool('update_cut_profile',{cut:'brisket',rest_min:90,stall_min_h:3});
const env2={...env,DB:wrap(db)};
await W.fetch(new Request('https://example.invalid/api/state'),env2,{});
const profiles=await tool('get_cut_profiles');
assert.equal(profiles.find(p=>p.cut==='brisket').rest_min,90);assert.equal(profiles.find(p=>p.cut==='brisket').stall_min_h,3);
const refused=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'update_cut_profile',arguments:{cut:'brisket',stall_min_h:9}}})).json();
assert.equal(refused.result.isError,true);assert.match(refused.result.content[0].text,/shortest stall/);
// New pieces take their defaults from the profile; strategy fields are kept when a later save omits them.
const t=Date.now();db.prepare("INSERT OR REPLACE INTO kv(k,v) VALUES('deviceHealth',?)").run(JSON.stringify({devices:[{id:'rack',name:'Signals',signals:true,vals:{1:250,2:160,3:170,4:166},times:{1:t,2:t,3:t,4:t}}]}));
let pieces=await tool('set_pieces',{pieces:[{id:11,name:'Brisket',cut:'brisket',rub:'SPG',probes:[{device_id:'rack',channel:3,spot:'Flat A'}]},{name:'Belly',cut:'pork belly',probes:[]}]});
assert.ok(Math.abs(pieces.find(p=>p.name==='Belly').on_at-Date.now())<5000,'a new piece goes on now');
assert.equal(pieces.find(p=>p.id===11).on_at,null,'an existing piece keeps its start');
assert.equal((await raw('set_pieces',{pieces:[{name:'X',cut:'other',on_at:new Date(Date.now()+3600e3).toISOString(),probes:[]}]})).isError,true);
assert.equal(pieces.find(p=>p.name==='Belly').planned_rest,30);assert.equal(pieces.find(p=>p.name==='Belly').target,200);
pieces=await tool('set_pieces',{pieces:pieces.map(({id,name,cut,probes})=>({id,name,cut,probes:probes.map(({device_id,channel,spot})=>({device_id,channel,spot}))}))});
assert.equal(pieces.find(p=>p.id===11).rub,'SPG');
// Wrapped now writes a note.
const wrapped=await tool('mark_wrapped',{piece_id:11,method:'paper'});
assert.match(wrapped.note,/^Wrapped Brisket in paper/);
// edit_cook sets the eating time used for pull-by.
const edited=await tool('edit_cook',{eat_at:new Date(Date.now()+6*3600e3).toISOString()});assert.ok(edited.eat_at>Date.now());
assert.equal(edited.title,'Thanksgiving');
// Pulled and served are their own moments.
const past=await tool('mark_pulled',{piece_id:11,time:new Date(Date.now()-30*60000).toISOString()});
assert.ok(Math.abs(past.pulled_at-(Date.now()-30*60000))<5000,'pulled at the given time');
assert.equal((await raw('mark_pulled',{piece_id:11,time:new Date(Date.now()+3600e3).toISOString()})).isError,true);
assert.match((await tool('mark_pulled',{piece_id:11})).note,/^Pulled Brisket/);
assert.equal((await tool('mark_served')).ok,true);
// The probe moves on to the belly; the brisket remembers it used it.
let moved=await tool('set_pieces',{pieces:(await tool('get_settings')).pieces.map(({id,name,cut,wrap_plan,probes})=>({id,name,cut,wrap_plan,probes:name==='Belly'?[{device_id:'rack',channel:3,spot:'Middle'}]:[]}))});
assert.deepEqual(moved.find(p=>p.id===11).past_probes.map(x=>x.channel),[3]);assert.equal(moved.find(p=>p.id===11).probes.length,0);
moved=await tool('set_pieces',{pieces:moved.map(({id,name,cut,wrap_plan,probes})=>({id,name,cut,wrap_plan,probes:probes.map(({device_id,channel,spot})=>({device_id,channel,spot}))}))});
assert.deepEqual(moved.find(p=>p.id===11).past_probes.map(x=>x.channel),[3],'kept on a later save');
assert.equal((await tool('answer_question',{id:again.id,answer:'x'})).status,'dismissed');
// End-of-cook summary.
const ended=await tool('end_cook',{rating:5,outcome:'Juicy'});
assert.match(ended.summary,/^THE RESULT\nThanksgiving · /);
assert.match(ended.summary,/★★★★★ 5\/5\n"Juicy"/);
assert.match(ended.summary,/Cook time: 3 h/);
assert.match(ended.summary,/BRISKET \(brisket\)[\s\S]*Stall started: 155°[\s\S]*Stall duration: 1 h/);
assert.match(ended.summary,/Wrapped: paper at/);assert.match(ended.summary,/Rub: SPG/);
assert.match(ended.summary,/Pulled: .* at 170°/);assert.match(ended.summary,/Actual rest: /);
assert.equal((await tool('get_cook',{id:7})).cook.summary,ended.summary);
console.log('Phase 2 passed.');
