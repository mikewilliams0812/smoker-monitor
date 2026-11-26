// End-to-end tests of the built worker with real SQLite and a synthetic cloud.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';
const db=new DatabaseSync(':memory:');
db.exec("CREATE TABLE readings(ts INTEGER PRIMARY KEY,c1 REAL,c2 REAL,c3 REAL,c4 REAL,alarms TEXT); CREATE TABLE notes(id INTEGER PRIMARY KEY,ts INTEGER NOT NULL,text TEXT NOT NULL,source TEXT); INSERT INTO readings VALUES(42,210,140,NULL,NULL,NULL); INSERT INTO notes VALUES(1,42,'Before upgrade','fixture')");
const DB={prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>db.prepare(sql).get(...args)??null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>{const r=db.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){db.exec('BEGIN');try{for(const q of list)await q.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}};
const env={DB,TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
globalThis.fetch=async()=>new Response(null,{status:304});
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>{const r=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json();return JSON.parse(r.result.content[0].text);};
// A cook that started before it was recorded can be backdated, and its earlier readings belong to it.
const earlier=Date.now()-12*3600e3;
db.prepare('INSERT INTO readings VALUES(?,?,?,?,?,NULL)').run(earlier+60000,225,40,40,40);
const cook=await tool('start_cook',{title:'Brisket',started_at:new Date(earlier).toISOString()});
assert.equal(cook.started_at,earlier);
const archive=await tool('get_cook',{id:cook.id,every_minutes:1});
assert.ok(archive.rows.some(r=>r.ts===earlier+60000),'earlier reading belongs to the backdated cook');
await tool('end_cook',{});
// Future or too-old start times are refused.
for(const t of [Date.now()+60000,Date.now()-4*864e5]){
  const r=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'start_cook',arguments:{title:'x',started_at:new Date(t).toISOString()}}})).json();
  assert.match(JSON.stringify(r),/last 3 days/);
}
console.log('Backdated cook start passed.');
