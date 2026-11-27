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
const realFetch=globalThis.fetch, realNow=Date.now, realRandom=Math.random;
const start=Date.UTC(2026,0,1,12);let now=start,pit=160,status=200,flat=155,point=167;
Date.now=()=>now;
const payload=(id,type,values)=>({id,type,channels:values.map((value,i)=>({number:i+1,value,units:'F',lastTelemetrySaved:new Date(now).toISOString()})),battery:85,wifiSignal:-64});
globalThis.fetch=async()=>status===200?Response.json({devices:[payload('rack','Signals',[pit,flat,161,170]),payload('spare','DOT',[point])]}):new Response(null,{status});
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const json=async(path,body)=>{const r=await call(path,body);const result=await r.json();assert.equal(r.status,200,JSON.stringify(result));return result;};
const tool=async(name,args={})=>(await json('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).result;
const tick=async()=>{let done;await W.scheduled({},env,{waitUntil:p=>done=p});await done;};
try{
  const manifest=await json('/manifest.webmanifest');
  assert.equal(manifest.name,'Smoke Book');assert.equal(manifest.short_name,'Smoke Book');
  for(const path of ['/','/log','/cooks']){
    const page=await (await call(path)).text();assert.match(page,/<title>[^<]*Smoke Book[^<]*<\/title>/);
    assert.match(page,/<h1>Smoke Book|class="eyebrow">Smoke Book/);   // the name sits above the page title since the desktop cleanup
  }
  await json('/api/state');assert.equal(db.prepare('SELECT c1 FROM readings WHERE ts=42').get().c1,210);assert.equal(db.prepare('SELECT text FROM notes WHERE id=1').get().text,'Before upgrade');
  Math.random=()=>.5;
  for(let i=0;i<10;i++){await tick();now+=60000;}
  assert.equal((await json('/api/state')).cook,null);
  await tick();let state=await json('/api/state');assert.equal(state.cook.title,'Untitled cook');assert.ok(state.events.find(e=>e.text.startsWith('Cook started automatically at ')));
  Math.random=realRandom;
  const pieces=await json('/api/pieces',{pieces:[{name:'Brisket',cut:'brisket',probes:[{device_id:'rack',channel:2,spot:'flat'},{device_id:'spare',channel:1,spot:'point'}]}]});
  assert.equal(pieces[0].planned_rest,120);now+=60000;await tick();state=await json('/api/state');assert.equal(state.pieces[0].spread,12);assert.equal(state.pieces[0].low.spot,'flat');
  flat=null;
  for(let i=0;i<=30;i++){point=165+i;now+=60000;await tick();}
  state=await json('/api/state');
  const surviving=state.pieces[0];
  assert.equal(surviving.stale,false);assert.equal(surviving.low.spot,'point');
  assert.equal(surviving.spots.find(s=>s.spot==='flat').value,null);
  assert.ok(surviving.estimate.window);assert.ok(state.alarms['piece/'+surviving.id+'/tender']);
  point=203;now+=60000;await tick();
  assert.ok((await json('/api/state')).alarms['piece/'+surviving.id+'/target']);
  status=304;
  for(let i=0;i<10;i++){now+=60000;await tick();}
  state=await json('/api/state');assert.equal(state.staleDevices.length,2);assert.equal(state.devices[0].battery,85);assert.ok(state.alarms['signal/rack']);assert.ok(state.pieces[0].stale);
  status=503;for(let i=0;i<5;i++){now+=60000;await tick();}
  state=await json('/api/state');assert.ok(state.alarms.service);assert.equal(Object.keys(state.alarms).filter(k=>k.startsWith('signal/')).length,0);
  status=200;pit=115;for(let i=0;i<=30;i++){now+=60000;await tick();}
  state=await json('/api/state');assert.equal(state.endPrompt,true);assert.equal(state.cook.ended_at,null);assert.ok(state.events.find(e=>e.text.startsWith('Signal back at')));
  const archive=await json('/api/cooks/'+state.cook.id);assert.equal(archive.pieces.length,1);assert.ok(archive.samples.length);
  assert.equal((await tool('query_db',{sql:'DELETE FROM notes'})).isError,true);
  assert.equal((await tool('get_estimates')).isError,false);
  const queryRows=JSON.parse((await tool('query_db',{sql:'SELECT a.ts FROM samples a CROSS JOIN samples b'})).content[0].text);
  assert.equal(queryRows.length,2000);
  const ended=JSON.parse((await tool('end_cook',{rating:4,outcome:'Good'})).content[0].text);assert.equal(ended.rating,4);
  const viaTool=JSON.parse((await tool('get_cook',{id:ended.id})).content[0].text);
  const path='/api/cooks/'+ended.id;
  const viaHttp=await json(path+'?every_minutes=5');
  assert.deepEqual(viaTool,viaHttp);
  assert.equal(viaTool.every_minutes,5);assert.equal(viaTool.capped,false);
  assert.equal((await json(path+'?every_minutes=0')).every_minutes,1);
  assert.ok((await json(path)).rows.length>viaTool.rows.length);
  const keys=viaTool.samples.map(s=>[s.device_id,s.channel,Math.floor((s.ts-ended.started_at)/300000)].join('/'));
  assert.equal(keys.length,new Set(keys).size);
  // More than 3,000 minutes with overlapping probe histories.
  const longStart=start-10*86400000,longEnd=longStart+3300*60000;
  const longId=Number(db.prepare('INSERT INTO cooks(title,started_at,ended_at) VALUES(?,?,?)').run('Fixture',longStart,longEnd).lastInsertRowid);
  const insert=db.prepare('INSERT INTO readings(ts,c1) VALUES(?,?)'),sample=db.prepare('INSERT INTO samples VALUES(?,?,?,?)');
  for(let m=0;m<3300;m++){
    const ts=longStart+m*60000;insert.run(ts,200);sample.run('one',1,ts,155);sample.run('two',1,ts,165);
  }
  const capped=JSON.parse((await tool('get_cook',{id:longId,every_minutes:1})).content[0].text);
  assert.equal(capped.capped,true);assert.match(capped.message,/3,000/);
  assert.equal(capped.rows.length+capped.samples.length+1,3000);
  assert.equal(capped.row_count,3000);
  assert.deepEqual(await json('/api/cooks/'+longId+'?every_minutes=1'),capped);
  const smaller=JSON.parse((await tool('get_cook',{id:longId})).content[0].text);
  assert.equal(smaller.rows.length,660);assert.equal(smaller.samples.length,1320);assert.equal(smaller.capped,false);
  const saved=db.prepare('SELECT COUNT(*) AS n FROM readings WHERE ts BETWEEN ? AND ?').get(ended.started_at,ended.ended_at).n;
  Math.random=()=>0;now+=61*86400000;await tick();assert.equal(db.prepare('SELECT COUNT(*) AS n FROM readings WHERE ts BETWEEN ? AND ?').get(ended.started_at,ended.ended_at).n,saved);assert.equal(db.prepare('SELECT * FROM readings WHERE ts=42').get(),undefined);
  assert.equal((await json('/api/state')).cook,null);assert.equal(db.prepare('SELECT text FROM notes WHERE id=1').get().text,'Before upgrade');
  await json('/api/settings',{ch:{1:{low:215,high:290}}});
  async function pitMinute(value){
    now+=60000;pit=value;await tick();
    return (await json('/api/state')).alarms;
  }
  for(const value of [260,255,250,245,240,235,230,225,220,215]) await pitMinute(value);
  assert.ok((await pitMinute(205)).fire,'The fall from 260°F to 205°F triggers fire-out.');
  for(const value of [203,207,203,207,203,207,203,207,203]){
    assert.ok((await pitMinute(value)).fire,'Wobbles below range keep fire-out active while the ten-minute drop exceeds 5°F.');
  }
  const holding=await pitMinute(207);
  assert.equal(holding.fire,undefined,'A full ten minutes holding below range clears fire-out.');
  assert.ok(holding.ch1,'The separate low-pit alarm still applies.');
  for(const value of [203,207,203,207,203,207])assert.equal((await pitMinute(value)).fire,undefined);
  console.log('Worker integration passed: migration, lifecycle, retention, device health, pieces and connector.');
}finally{Date.now=realNow;globalThis.fetch=realFetch;Math.random=realRandom;db.close();}
