// End to end, with no grill: the real link (pi/smokebook_pifire.py) between a pretend PiFire (pi/mock_pifire.py)
// and the real Smoke Book worker (../worker.js on an in-memory database, served on a local port).
// Needs python3 and Node 22+. Run on its own:  node pi/e2e.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import W from '../worker.js';

const here=p=>fileURLToPath(new URL(p,import.meta.url));
const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){for(const q of list)await q.run();}});
const env={DB:wrap(db),MCP_TOKEN:crypto.randomUUID(),PUSHOVER_USER:'u',PUSHOVER_TOKEN:'t',GRILL_WAIT_MS:8000};
const pushes=[];const realFetch=globalThis.fetch;
globalThis.fetch=async(url,opt={})=>{const u=String(url);if(u.includes('pushover')){pushes.push(opt.body.get('message'));return new Response(JSON.stringify({status:1,receipt:'r'}));}if(u.startsWith('http://127.0.0.1'))return realFetch(url,opt);return new Response('{}');};
const call=async(path,body)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),env,{});
const tool=async(name,args={})=>JSON.parse((await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json()).result.content[0].text);
const notes=()=>db.prepare('SELECT text FROM notes ORDER BY id').all().map(n=>n.text);
const events=()=>db.prepare('SELECT text FROM events ORDER BY id').all().map(n=>n.text);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(what,test,ms=15000)=>{const end=Date.now()+ms;for(;;){const v=await test();if(v)return v;if(Date.now()>end)assert.fail('timed out waiting for: '+what);await sleep(150);}};

// Smoke Book on a local port, so the link reaches it the way it reaches the real site.
const site=http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);
  const r=await W.fetch(new Request('https://example.invalid'+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),env,{});
  res.writeHead(r.status,{'content-type':'application/json'});res.end(await r.text());});
await new Promise(r=>site.listen(0,'127.0.0.1',r));
const sitePort=site.address().port, mockPort=sitePort+1;
const made=await (await call('/api/sources',{kind:'pifire',label:'Tailgater'})).json();

const kids=[];const out=[];
const run=(file,args,extra)=>{const k=spawn('python3',['-u',here(file),...args],{env:{...process.env,...extra}});k.stdout.on('data',d=>out.push(String(d)));k.stderr.on('data',d=>out.push(String(d)));kids.push(k);return k;};
const done=code=>{for(const k of kids)k.kill();try{fs.rmSync(pfDir,{recursive:true,force:true});}catch{}site.close();if(code)console.log(out.join(''));process.exit(code);};
process.on('uncaughtException',e=>{console.error(e);done(1);});process.on('unhandledRejection',e=>{console.error(e);done(1);});

run('./mock_pifire.py',[String(mockPort)],{MOCK_SPEED:'5'});
const M='http://127.0.0.1:'+mockPort;
const mock=async body=>(await realFetch(M+'/mock',body?{method:'POST',body:JSON.stringify(body)}:{})).json();
await until('the pretend PiFire to answer',async()=>{try{return (await mock()).mode==='Stop';}catch{return false;}});
await mock({startup_seconds:15,shutdown_seconds:10});   // 3 and 2 real seconds at MOCK_SPEED 5
// A pretend PiFire install folder for the card backup.
const pfDir=fs.mkdtempSync(path.join(os.tmpdir(),'pifire-'));
fs.writeFileSync(path.join(pfDir,'settings.json'),JSON.stringify({versions:{server:'1.10.10'},globals:{grill_name:'Tailgater'},safety:{reigniteretries:1}}));
fs.writeFileSync(path.join(pfDir,'pelletdb.json'),JSON.stringify({current:{hopper_level:74}}));
const link=()=>run('./smokebook_pifire.py',[],{SMOKEBOOK_ADDRESS:'http://127.0.0.1:'+sitePort+'/ingest/'+made.token,PIFIRE_URL:M,
  LOOK_EVERY:'0.2',ASK_EVERY:'0.4',AUGER_EVERY:'0.1',SEND_RUNNING:'6',SEND_IDLE:'6',CONFIRM_FOR:'3',DOWN_AFTER:'1',STATE_FILE:here('./.e2e-state.json'),PIFIRE_DIR:pfDir,BACKUP_LOOK:'0.5',BACKUP_GAP:'0'});
let agent=link();

// The link reports the idle grill, pellets and all.
let g=await until('the grill to show in Smoke Book',async()=>{const x=await tool('get_grill');return x.linked&&x;});
assert.equal(g.mode,'Stop');assert.equal(g.pellets,74);assert.equal(g.can_control,true);assert.equal(g.max_temp,550);assert.equal(g.version,'1.10.0');

// Card backup: the link sends PiFire's settings and pellet list; the newest comes back for restore-settings.sh.
const backups=()=>db.prepare('SELECT id,size,info FROM pi_backups ORDER BY id').all();
await until('the first card backup',async()=>backups().length===1);
let bk=await (await call('/ingest/'+made.token+'/backup')).json();
assert.deepEqual(Object.keys(bk.files).filter(n=>!n.startsWith('setup/')).sort(),['pelletdb.json','settings.json']);
assert.equal(JSON.parse(bk.files['settings.json']).safety.reigniteretries,1);assert.equal(bk.info.pifire,'1.10.10');
await sleep(1500);assert.equal(backups().length,1,'unchanged files are not saved twice');
fs.writeFileSync(path.join(pfDir,'settings.json'),JSON.stringify({versions:{server:'1.10.10'},globals:{grill_name:'Tailgater'},safety:{reigniteretries:2}}));
await until('the changed settings to be backed up',async()=>backups().length===2);
bk=await (await call('/ingest/'+made.token+'/backup')).json();assert.equal(JSON.parse(bk.files['settings.json']).safety.reigniteretries,2);
assert.equal((await call('/ingest/'+'0'.repeat(48)+'/backup')).status,404,'a wrong address gets nothing');
const dl=await call('/api/pibackup/download?id='+bk.id);assert.match(dl.headers.get('content-disposition'),/pifire-backup-/);assert.equal((await dl.json()).files['settings.json'],bk.files['settings.json']);
const sp=await (await call('/api/smokers/page')).json();assert.ok(sp.backups===null||Array.isArray(sp.backups));
assert.ok(!JSON.stringify(await (await call('/api/state')).json()).includes('reigniteretries'),'backups never ride on /api/state');
const q=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'query_db',arguments:{sql:'SELECT files FROM pi_backups'}}})).json();
assert.match(q.result.content[0].text,/Only read-only cook data/,'query_db cannot read backups');

// A set temperature on a grill that is off is refused by the link, in plain words. Nothing reaches PiFire.
let r=await tool('set_grill_temp',{temp:225,reason:'test'});
assert.equal(r.ok,false);assert.match(r.error,/The grill is not running \(Stop\)\. Start it first\./);
assert.deepEqual((await mock()).calls,[]);

// Remote start at 225 with the yes: PiFire runs its own startup, then the link moves it to Hold 225.
r=await tool('start_grill',{temp:225,confirmed:true,reason:'Mike said go'});
assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.grill.mode,'Startup');
assert.deepEqual((await mock()).calls,['mode/startup']);
assert.equal(notes().at(-1),'Grill: started by Claude, going to 225° (Mike said go)');
await until('startup to finish at Hold 225',async()=>{const m=await mock();return m.mode==='Hold'&&m.psp===225;});
g=await until('Smoke Book to show Hold 225',async()=>{const x=await tool('get_grill');return x.mode==='Hold'&&x.setpoint===225&&x;});
assert.ok(g.grill_temp>0);
assert.ok(events().some(e=>/startup finished/.test(e)));
assert.equal(db.prepare("SELECT COUNT(*) n FROM samples WHERE device_id LIKE 'push:%'").get().n>0,true,'the grill probe is saved as a thermometer');

// Claude bumps the temperature on its own judgment. PiFire gets it, the cook log gets one note.
r=await tool('set_grill_temp',{temp:250,reason:'pushing through the stall'});
assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.grill.setpoint,250);
assert.equal((await mock()).psp,250);
assert.equal(notes().at(-1),'Grill: set to 250° by Claude (pushing through the stall)');

// Somebody uses the grill's own buttons: Smoke Book shows it within seconds, marked "at the grill".
await mock({press:'hold',value:275});
await until('the local change to show',async()=>(await tool('get_grill')).setpoint===275);
assert.equal(notes().at(-1),'Grill: set to 275° at the grill');
assert.equal(db.prepare('SELECT temp FROM setpoints ORDER BY id DESC').get().temp,275);

// Pellet tracking: the link's auger clock counts seconds the auger is on, and Smoke Book keeps a running total.
const pel=()=>JSON.parse(db.prepare("SELECT v FROM kv WHERE k='pellets'").get()?.v||'{}');
await until('auger seconds to reach Smoke Book',async()=>(pel().live?.total_s||0)>0.5);
assert.equal(pel().live.pifire_gps,0.3,'PiFire\'s own grams-per-second setting comes along');
assert.ok(db.prepare('SELECT COUNT(*) n FROM pellet_log').get().n>0,'a pellet log row is saved');

// Smoke Plus and P-mode.
r=await tool('grill_command',{action:'smoke_plus',on:true,reason:'more smoke early'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal((await mock()).s_plus,true);
r=await tool('grill_command',{action:'p_mode',value:4,reason:'fire was running hot in Smoke'});assert.equal(r.ok,true);assert.equal((await mock()).p_mode,4);

// RULE 3: the link dies (Wi-Fi, Pi, anything). PiFire holds its last setting, untouched.
agent.kill();await sleep(500);
const held=await mock();assert.equal(held.mode,'Hold');assert.equal(held.psp,275);
r=await tool('grill_command',{action:'smoke',reason:'asked while the Pi was offline'});   // waits, never picked up
assert.equal(r.pending,true);
await sleep(1000);assert.equal((await mock()).mode,'Hold','nothing changed at the grill');
// It comes back inside 5 minutes: the waiting change is delivered then.
agent=link();
await until('the waiting change to land',async()=>(await mock()).mode==='Smoke');
await until('its note',async()=>notes().at(-1)==='Grill: Smoke mode by Claude (asked while the Pi was offline)');

// RULE 4: the grill runs away past PiFire's max. PiFire stops itself; Smoke Book rings the phone.
await mock({press:'hold',value:450});await mock({temp:530});
await until('the link to see it running hot',async()=>(await tool('get_grill')).grill_temp===530,20000);pushes.length=0;
await mock({temp:562});
await until('PiFire to trip Error',async()=>(await mock()).mode==='Error');
await until('the phone alarm',async()=>pushes.length>0);
assert.match(pushes[0],/PiFire stopped with an error \(too hot: last read 5\d\d, max 550\)/);
g=await tool('get_grill');assert.equal(g.mode,'Error');
// Stop clears the error; then a normal shutdown is refused because it is already off.
await mock({temp:null});
r=await tool('grill_command',{action:'stop',reason:'clearing the error'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal((await mock()).mode,'Stop');
r=await tool('grill_command',{action:'shutdown',reason:'x'});assert.equal(r.ok,false);assert.match(r.error,/already off/);

// From the site (the Smoker control buttons): start with the yes, then shut down; PiFire finishes on its own.
r=await (await call('/api/grill/command',{action:'start',confirmed:true})).json();assert.equal(r.ok,true);
await until('startup from the site',async()=>(await mock()).mode==='Startup');
await until('its note',async()=>notes().at(-1)==='Grill: started from Smoke Book, going to Smoke');
r=await (await call('/api/grill/command',{action:'shutdown'})).json();assert.equal(r.ok,true);
await until('shutdown to finish',async()=>(await mock()).mode==='Stop');
await until('Smoke Book to show it off',async()=>events().at(-1)==='Grill: shutdown finished, the grill is off');

// PiFire itself stops answering while a fire is on: the link keeps running, says so, and the phone rings.
r=await (await call('/api/grill/command',{action:'start',confirmed:true})).json();
await until('a fire',async()=>(await tool('get_grill')).mode==='Startup');pushes.length=0;
await mock({down:true});
await until('the alarm that PiFire went quiet',async()=>pushes.some(p=>/PiFire stopped answering on the Pi while the fire was on/.test(p)));
r=await tool('set_grill_temp',{temp:225,reason:'x'});assert.match(r.error,/No grill controller is linked for control/);
await mock({down:false});
await until('PiFire back',async()=>events().some(e=>/PiFire is answering again/.test(e)));

// Turn off the Pi: refused by the link while a fire is on; with the grill off it sends a last backup, then PiFire's
// /api/cmd/shutdown (the knob's Power Menu > Shutdown).
await until('Smoke Book to show the fire again',async()=>['Startup','Smoke','Hold'].includes((await tool('get_grill')).mode));
r=await tool('grill_command',{action:'pi_off',confirmed:true,reason:'x'});assert.equal(r.ok,false);assert.match(r.error,/fire is still on/);
r=await tool('grill_command',{action:'stop',reason:'done for the day'});assert.equal(r.ok,true,JSON.stringify(r));
const before=backups().length;fs.writeFileSync(path.join(pfDir,'pelletdb.json'),JSON.stringify({current:{hopper_level:40}}));
r=await (await call('/api/grill/command',{action:'pi_off',confirmed:true})).json();assert.equal(r.ok,true,JSON.stringify(r));
await until('the Pi to be told to shut down',async()=>(await mock()).calls.includes('cmd/shutdown'));
await until('its note',async()=>/^Grill: Pi turned off from Smoke Book/.test(notes().at(-1)));
assert.ok(backups().length>before,'a last backup went out first');

console.log('grill link end to end: all checks passed');
done(0);
