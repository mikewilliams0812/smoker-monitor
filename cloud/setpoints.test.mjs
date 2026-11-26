// Smoker setpoint tests: stats math, recording changes, graph data, questions, summary, migration.
// Run on its own (it shares worker state otherwise): node cloud/setpoints.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

// ---------- unit: stats ----------
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('./src/setpoints.js',import.meta.url),'utf8'),ctx);
const min=60000, T0=Date.UTC(2026,0,1,4);
// 2 h at 180: climbs from 150 for 10 min, then sits 204–210. Then 1 h at 225: climbs for 15 min, then 223–231.
const rows=[];
for(let i=0;i<120;i++)rows.push({ts:T0+i*min,c1:i<10?150+i*5:207+(i%2?3:-3)});
for(let i=0;i<60;i++)rows.push({ts:T0+(120+i)*min,c1:i<15?207+i:227+(i%2?4:-4)});
const pts=[{id:1,ts:T0,temp:180},{id:2,ts:T0+120*min,temp:225}];
const out=ctx.setpointStats(rows,pts,T0+180*min);
assert.equal(out.segments.length,2);
const s180=out.by_setting.find(g=>g.temp===180), s225=out.by_setting.find(g=>g.temp===225);
assert.equal(s180.minutes,120);assert.equal(s180.stats.average,207);assert.equal(s180.stats.offset,27,'180 runs 27° hot');
assert.equal(s180.stats.low,204);assert.equal(s180.stats.high,210);assert.equal(s180.stats.swing,3);
assert.equal(s180.stats.near_pct,0,'never within 15° of 180');
assert.equal(out.segments[0].reached_after_min,5,'150→180 gets within 5° at minute 5');
assert.equal(s225.stats.average,227);assert.equal(s225.stats.near_pct,100);
assert.equal(out.segments[1].reached_after_min,13);
assert.ok(s225.stats.readings<60,'the climb is left out');
assert.match(ctx.setpointLine(s180),/^Set to 180°: ran 27° hot on average \(207°\)\. .*Within 15° of the setting 0% of the time\.$/);
assert.match(ctx.setpointLine(s225),/ran right on the setting|ran 2° hot/);
// Same setting twice in one cook groups together.
const twice=ctx.setpointStats(rows,[{id:1,ts:T0,temp:225},{id:2,ts:T0+60*min,temp:180},{id:3,ts:T0+120*min,temp:225}],T0+180*min);
assert.equal(twice.by_setting.find(g=>g.temp===225).stretches,2);
assert.equal(ctx.setpointStats([],[],T0).by_setting.length,0);

// ---------- end to end on a database that already holds a cook ----------
const db=new DatabaseSync(':memory:');
const now0=Date.now(), start=now0-3*3600e3;
db.exec(`CREATE TABLE readings(ts INTEGER PRIMARY KEY,c1 REAL,c2 REAL,c3 REAL,c4 REAL,alarms TEXT);
CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT,ts INTEGER NOT NULL,text TEXT NOT NULL,source TEXT);
CREATE TABLE cooks(id INTEGER PRIMARY KEY,title TEXT NOT NULL,started_at INTEGER NOT NULL,ended_at INTEGER,eat_at INTEGER,notes TEXT,rating INTEGER,outcome TEXT);`);
db.prepare('INSERT INTO cooks(id,title,started_at) VALUES(3,?,?)').run('Overnight',start);
// Pit at ~207 for the first 2 h (set 180), then ~228 (set 225), 60 min ago.
for(let i=180;i>=0;i--){const ts=now0-i*min;db.prepare('INSERT INTO readings VALUES(?,?,150,160,165,NULL)').run(ts,i>60?207+(i%2?2:-2):i>50?207+(60-i)*2:228+(i%2?2:-2));}
db.prepare("INSERT INTO notes(ts,text,source) VALUES(?,?,'claude')").run(now0-60*min,'Turned the Traeger up to 225');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
globalThis.fetch=async()=>new Response(null,{status:304});
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const json=async(path,body)=>{const r=await call(path,body);const o=await r.json();assert.equal(r.status,200,JSON.stringify(o));return o;};
const raw=async(name,args={})=>(await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result;
const tool=async(name,args={})=>JSON.parse((await raw(name,args)).content[0].text);

let state=await json('/api/state');
assert.equal(state.cook.id,3,'the running cook survives the migration');
assert.deepEqual(state.setpoints,[]);
// Backfill: 180 at the start (pin added), 225 an hour ago (a note already says it, so no second pin).
const a=await tool('set_smoker_temp',{temp:180,time:new Date(start).toISOString()});
assert.equal(a.ok,true);assert.equal(a.note_added,true);
const b=await tool('set_smoker_temp',{temp:225,time:new Date(now0-60*min).toISOString()});
assert.equal(b.note_added,false,'nearby note already mentions 225');
assert.equal((await tool('set_smoker_temp',{temp:225,time:new Date(now0-60*min).toISOString()})).duplicate,true,'same change twice is kept once');
assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE source='setpoint'").get().n,1);
assert.equal(db.prepare('SELECT cook_id FROM setpoints WHERE id=?').get(a.id).cook_id,3);
// Refuses nonsense.
assert.equal((await raw('set_smoker_temp',{temp:20})).isError,true);
assert.equal((await raw('set_smoker_temp',{temp:225,time:new Date(now0+3600e3).toISOString()})).isError,true);
// Dashboard data: setting line and stats.
state=await json('/api/state');
assert.deepEqual(state.setpoints.map(p=>p.temp),[180,225]);
const by=Object.fromEntries(state.setpointStats.by_setting.map(g=>[g.temp,g]));
assert.equal(Math.round(by[180].stats.average),207);assert.equal(Math.round(by[180].stats.offset),27);
assert.equal(Math.round(by[225].stats.average),228);assert.ok(by[225].stats.near_pct>=95);
// get_status and get_smoker_stats.
assert.equal((await tool('get_status')).smokerSetting.temp,225);
const stats=await tool('get_smoker_stats');
assert.equal(stats.current,225);assert.equal(stats.lines.length,2);assert.match(stats.lines[0],/^Set to 180°: ran 27° hot/);
// A pit spike right after a setting change is not asked about.
db.prepare('DELETE FROM readings WHERE ts>?').run(now0-5*min);
const t=Date.now();
for(let i=4;i>=1;i--)db.prepare('INSERT OR REPLACE INTO readings VALUES(?,228,150,160,165,NULL)').run(t-i*min);
db.prepare('INSERT OR REPLACE INTO readings VALUES(?,290,150,160,165,NULL)').run(t);
await tool('set_smoker_temp',{temp:275,time:new Date(t-10*min).toISOString()});
let done;await W.scheduled({},env,{waitUntil:p=>done=p});await done;
assert.equal(db.prepare("SELECT COUNT(*) n FROM questions WHERE kind='spike'").get().n,0,'spike after a setting change is already explained');
// Removing a wrong change removes its pin too.
const extra=await tool('set_smoker_temp',{temp:300});
assert.equal((await tool('delete_smoker_temp',{id:extra.id})).ok,true);
assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE text='Set the smoker to 300°'").get().n,0);
// Website route.
assert.equal((await json('/api/setpoint',{temp:250,time:null})).temp,250);
assert.equal((await call('/api/setpoint',{temp:'abc'})).status,400);
// Cook history and the end-of-cook summary include the settings.
const arch=await json('/api/cooks/3');
assert.ok(arch.setpoints.length>=3);assert.ok(arch.smoker.lines.some(l=>l.startsWith('Set to 180°')));
const ended=await tool('end_cook',{rating:4});
assert.match(ended.summary,/SMOKER SETTINGS\n.*set to 180° for /);
assert.match(ended.summary,/Set to 180°: ran 27° hot on average/);
// Comparing across cooks.
const all=await tool('get_smoker_stats',{all_cooks:true});
assert.ok(all.by_setting.some(g=>g.temp===180&&g.stats));
console.log('Setpoints passed.');
