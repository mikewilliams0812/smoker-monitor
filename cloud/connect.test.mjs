// The Connect box: sign in to MEATER or FireBoard once, keep only a locked token, read the account every minute.
// Run on its own: node cloud/connect.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';

const db=new DatabaseSync(':memory:');
const wrap=d=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>d.prepare(sql).get(...args)??null,all:async()=>({results:d.prepare(sql).all(...args)}),run:async()=>{const r=d.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}};}});
  return make();
},async batch(list){d.exec('BEGIN');try{for(const q of list)await q.run();d.exec('COMMIT');}catch(e){d.exec('ROLLBACK');throw e;}}});
const base={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID()};
const env={...base,VAULT_KEY:crypto.randomUUID()};
const PASS='pw-'+crypto.randomUUID(), MEATER_TOKEN='jwt-'+crypto.randomUUID(), FB_TOKEN='fbk-'+crypto.randomUUID();
let now=Date.now()-60*60000, meater={status:200,online:true}, calls={meaterLogin:0,meaterRead:0,fbRead:0}, fbAgent=null;
globalThis.fetch=async (url,opt={})=>{
  url=String(url); const h=new Headers(opt.headers||{});
  if(url.includes('thermoworks')){const ts=new Date(now).toISOString();return new Response(JSON.stringify({devices:[{id:'7c:9e:smoker',type:'Signals',label:'Signals',channels:[228,150,160,165].map((v,i)=>({number:i+1,enabled:true,value:v,units:'F',lastTelemetrySaved:ts}))}]}),{headers:{ETag:'W/"'+now+'"'}});}
  if(url==='https://public-api.cloud.meater.com/v1/login'){calls.meaterLogin++;const b=JSON.parse(opt.body);
    return b.password===PASS?Response.json({status:'OK',statusCode:200,data:{token:MEATER_TOKEN,userId:'u1'}}):Response.json({status:'401 Unauthorized',statusCode:401},{status:401});}
  if(url==='https://public-api.cloud.meater.com/v1/devices'){calls.meaterRead++;
    if(meater.status!==200)return Response.json({statusCode:meater.status},{status:meater.status});
    assert.equal(h.get('authorization'),'Bearer '+MEATER_TOKEN);
    return Response.json({status:'OK',statusCode:200,data:{devices:[
      {id:'abcdef0123456789',temperature:{internal:60,ambient:120},cook:{id:'c1',name:'Brisket',state:'Started',temperature:{target:95,peak:60},time:{elapsed:100,remaining:-1}},updated_at:Math.floor((meater.online?now:now-30*60000)/1000)},
      {id:'ffff00001111aaaa',temperature:{internal:20,ambient:20},cook:null,updated_at:Math.floor((now-40*60000)/1000)}]}});}
  if(url==='https://fireboard.io/api/rest-auth/login/'){fbAgent=h.get('user-agent');const b=JSON.parse(opt.body);assert.ok(b.username);return b.password===PASS?Response.json({key:FB_TOKEN}):Response.json({non_field_errors:['no']},{status:400});}
  if(url==='https://fireboard.io/api/v1/devices.json'){calls.fbRead++;assert.equal(h.get('authorization'),'Token '+FB_TOKEN);assert.ok(h.get('user-agent'));
    return Response.json([{id:7,uuid:'u-u-i-d',title:'Back porch FireBoard',hardware_id:'HW123456',channels:[{channel:1,channel_label:'Pit'},{channel:2,channel_label:'Butt'}],
      latest_temps:[{channel:1,temp:250,degreetype:2},{channel:2,temp:70,degreetype:1}]}]);}
  return new Response('{}');
};
Date.now=()=>now;
const tick=async(e=env)=>{let p;await W.scheduled({},e,{waitUntil:x=>p=x});await p;};
const call=async(path,body,e=env)=>W.fetch(new Request('https://example.invalid'+path,body!==undefined?{method:'POST',body:JSON.stringify(body)}:{}),e,{});
const over=async(e=env)=>(await call('/api/thermometers',undefined,e)).json();
for(let i=0;i<2;i++){now+=60000;await tick();}

// Without the one-time lock nothing is sent anywhere and nothing is saved.
let r=await call('/api/connections',{brand:'meater',email:'cook@example.invalid',password:PASS},base);
assert.equal(r.status,400);assert.match((await r.json()).error,/VAULT_KEY/);assert.equal(calls.meaterLogin,0);
assert.equal((await over(base)).vault,false);assert.equal((await over()).vault,true);

// A wrong password is refused in plain words, and never echoed.
r=await call('/api/connections',{brand:'meater',email:'cook@example.invalid',password:'wrong-one'});
assert.equal(r.status,400);let t=await r.text();assert.match(t,/did not accept/);assert.equal(t.includes('wrong-one'),false);
assert.equal((await call('/api/connections',{brand:'nope',email:'a@example.invalid',password:'x'})).status,400);
assert.equal((await call('/api/connections',{brand:'meater',email:'',password:''})).status,400);
assert.equal((await over()).connections.length,0);

// Sign in. The probe that is online shows up at once; the one that has been off for 40 minutes does not.
r=await (await call('/api/connections',{brand:'meater',label:'Kitchen MEATER',email:'cook@example.invalid',password:PASS})).json();
assert.equal(r.ok,true);assert.equal(r.devices,1);
let o=await over();
assert.equal(o.connections.length,1);assert.equal(o.connections[0].label,'Kitchen MEATER');assert.ok(o.connections[0].last_ok);
now+=60000;await tick();o=await over();
const m=o.devices.find(d=>d.source==='MEATER');
assert.ok(m,'the MEATER probe is in the device list');assert.equal(m.name,'MEATER · Brisket');assert.equal(m.live,true);
assert.deepEqual(m.probes.map(p=>[p.channel,p.name,p.value]),[[1,'Ambient',248],[2,'Meat',140]],'Celsius became Fahrenheit');
assert.equal(o.devices.filter(d=>d.source==='MEATER').length,1);

// Nothing secret is stored in the clear or sent to a browser.
const everything=JSON.stringify(db.prepare('SELECT * FROM connections').all())+JSON.stringify(db.prepare('SELECT * FROM kv').all())+JSON.stringify(db.prepare('SELECT * FROM events').all())+JSON.stringify(db.prepare('SELECT * FROM sources').all());
for(const secret of [PASS,MEATER_TOKEN,'cook@example.invalid'])assert.equal(everything.includes(secret),false,'not stored in the clear');
const shown=JSON.stringify(o)+JSON.stringify(r)+await (await call('/api/state')).text();
for(const secret of [PASS,MEATER_TOKEN,db.prepare('SELECT secret FROM connections').get().secret])assert.equal(shown.includes(secret),false,'not sent to a browser');

// Claude cannot read the saved tokens either.
const asked=await (await call('/mcp/'+env.MCP_TOKEN,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'query_db',arguments:{sql:'SELECT * FROM connections'}}})).text();
assert.equal(asked.includes(db.prepare('SELECT secret FROM connections').get().secret),false);assert.match(asked,/read-only cook data/);

// A different lock cannot open it: the connection reports a problem and the rest keeps running.
const other={...base,VAULT_KEY:crypto.randomUUID()};
now+=60000;await tick(other);
assert.match((await over(other)).connections[0].last_error,/Could not read MEATER/);
assert.equal((await over(other)).thermoworks.ok,true);

// After a failure it rests for five minutes, then recovers on its own.
const before=calls.meaterRead;
for(let i=0;i<3;i++){now+=60000;await tick();}
assert.equal(calls.meaterRead,before,'no calls while resting');
now+=3*60000;await tick();
assert.equal(calls.meaterRead,before+1);assert.equal((await over()).connections[0].last_error,null);

// MEATER signs the connection out: plain words, and a rest between tries.
meater.status=401;now+=60000;await tick();
assert.match((await over()).connections[0].last_error,/signed this connection out/);
meater.status=200;now+=6*60000;await tick();
assert.equal((await over()).connections[0].last_error,null);

// A probe that goes offline stops being fed, so it turns Idle instead of showing an old number as new.
meater.online=false;for(let i=0;i<7;i++){now+=60000;await tick();}
assert.equal((await over()).devices.find(d=>d.source==='MEATER').live,false);
meater.online=true;

// FireBoard: channel names come across, Celsius channels are converted, and every call carries a User-Agent.
r=await (await call('/api/connections',{brand:'fireboard',email:'cook@example.invalid',password:PASS})).json();
assert.equal(r.ok,true);assert.equal(r.devices,1);assert.ok(fbAgent);
now+=60000;await tick();o=await over();
const f=o.devices.find(d=>d.source==='FireBoard');
assert.equal(f.name,'Back porch FireBoard');
assert.deepEqual(f.probes.map(p=>[p.channel,p.name,p.value]),[[1,'Pit',250],[2,'Butt',158]]);
assert.equal(JSON.stringify(db.prepare('SELECT * FROM connections').all()).includes(FB_TOKEN),false);

// Removing the account removes its saved token and its thermometers.
const src=o.connections.find(c=>c.brand==='fireboard').source_id;
assert.equal((await (await call('/api/sources/delete',{id:src})).json()).ok,true);
o=await over();
assert.equal(o.connections.length,1);assert.equal(o.devices.some(d=>d.source==='FireBoard'),false);
assert.equal(db.prepare("SELECT COUNT(*) n FROM connections WHERE brand='fireboard'").get().n,0);

// The page offers both brands.
const page=await (await call('/thermometers')).text();
assert.match(page,/data-connect/);assert.match(page,/VAULT_KEY/);
console.log('connect tests passed');
