// Public page and device lock tests. Run on its own: node cloud/access.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import W from '../worker.js';
const db=new DatabaseSync(':memory:');
const wrap=dd=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>dd.prepare(sql).get(...args)??null,all:async()=>({results:dd.prepare(sql).all(...args)}),run:async()=>{const r=dd.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){dd.exec('BEGIN');try{for(const q of list)await q.run();dd.exec('COMMIT');}catch(e){dd.exec('ROLLBACK');throw e;}}});
const PIN='482193';
const env={DB:wrap(db),TW_API_KEY:crypto.randomUUID(),MCP_TOKEN:crypto.randomUUID(),ADMIN_PIN:PIN};
globalThis.fetch=async()=>new Response(null,{status:304});
const call=(path,{body,pin,cookie,method}={})=>W.fetch(new Request('https://example.invalid'+path,{method:method||(body?'POST':'GET'),headers:{...(pin?{'x-pin':pin}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined}),env,{});
const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];

// Off by default: everything is as it was, and the public page lists only public recipes.
assert.equal((await call('/')).status,200);assert.match(await (await call('/')).text(),/__smokerBoot/);
assert.equal((await call('/api/state')).status,200);
const mk=async(title,visibility)=>(await (await call('/api/recipes',{pin:PIN,body:{recipe:{title,cut:'brisket',steps:[{title:'On',cooker:'Smoker',cook_temp:250}]},visibility}})).json());
const pub=await mk('Public brisket','public'),priv=await mk('Secret brisket','private'),fr=await mk('Friends brisket','friends');
let book=await (await call('/api/public')).json();
assert.deepEqual(book.recipes.map(r=>r.title),['Public brisket']);assert.equal(book.on,false);assert.equal(book.unlocked,false);assert.equal(book.lock,true);
assert.equal(book.recipes[0].id,undefined,'no database ids on the public page');
const one=await (await call('/api/public/recipes/'+pub.uid)).json();assert.equal(one.title,'Public brisket');assert.equal(one.dials,undefined);assert.equal(one.id,undefined);
assert.equal((await call('/api/public/recipes/'+priv.uid)).status,404);assert.equal((await call('/api/public/recipes/'+fr.uid)).status,404);
assert.match(await (await call('/public')).text(),/api\/unlock/);

// Turning it on needs the PIN. The device that turns it on is remembered.
assert.equal((await call('/api/access',{body:{public:true}})).status,401);
const on=await call('/api/access',{pin:PIN,body:{public:true}});assert.equal(on.status,200);
const owner=cookieOf(on);assert.match(owner,/^sb_dev=[0-9a-f]{32}\.[0-9a-f]{64}$/);assert.match(on.headers.get('set-cookie'),/HttpOnly; SameSite=Lax; Secure/);

// A visitor: the front page is the public page, app pages go there, the data is closed.
const front=await call('/');assert.equal(front.status,200);const html=await front.text();assert.ok(!html.includes('__smokerBoot'));assert.match(html,/api\/public/);
for(const p of ['/phone','/cooks','/log','/thermometers','/cookbook']){const r=await call(p);assert.equal(r.status,302,p);assert.equal(r.headers.get('location'),'/');}
for(const p of ['/api/state','/api/cooks','/api/cooks/1','/api/recipes','/api/recipes/'+priv.id,'/api/thermometers','/api/access']){const r=await call(p);assert.equal(r.status,401,p);assert.equal((await r.json()).locked,true);}
assert.equal((await call('/api/notes',{body:{text:'hi'}})).status,401);
assert.equal((await call('/api/public')).status,200);assert.equal((await call('/icon.svg')).status,200);assert.equal((await call('/manifest.webmanifest')).status,200);
// Thermometer senders and the connector keep working.
assert.notEqual((await call('/ingest/nope',{body:{}})).status,401);
assert.equal((await call('/mcp/'+env.MCP_TOKEN,{body:{jsonrpc:'2.0',id:1,method:'ping'}})).status,200);
assert.equal((await call('/mcp/wrong',{body:{jsonrpc:'2.0',id:1,method:'ping'}})).status,404);

// The owner's device, and a script that sends the PIN header, are let in.
assert.equal((await call('/api/state',{cookie:owner})).status,200);assert.match(await (await call('/',{cookie:owner})).text(),/__smokerBoot/);
assert.equal((await call('/api/state',{pin:PIN})).status,200);
assert.equal((await call('/api/notes',{cookie:owner,body:{text:'no PIN prompt on a remembered device'}})).status,200);
assert.equal((await (await call('/api/public',{cookie:owner})).json()).unlocked,true);
// A made-up or tampered cookie is not.
assert.equal((await call('/api/state',{cookie:'sb_dev='+'a'.repeat(32)+'.'+'b'.repeat(64)})).status,401);
assert.equal((await call('/api/state',{cookie:owner.slice(0,-1)+(owner.endsWith('0')?'1':'0')})).status,401);

// Unlocking: wrong PINs count down, then a wait. The right PIN does not work during the wait.
let r=await call('/api/unlock',{body:{pin:'0000'}});assert.equal(r.status,401);assert.equal((await r.json()).tries_left,4);
r=await call('/api/unlock',{body:{pin:PIN}});assert.equal(r.status,200);const second=cookieOf(r);assert.equal((await call('/api/state',{cookie:second})).status,200);
for(let i=0;i<4;i++)assert.equal((await call('/api/unlock',{body:{pin:'1'}})).status,401);
r=await call('/api/unlock',{body:{pin:'1'}});assert.equal(r.status,429);const wait=(await r.json()).wait_until;assert.ok(wait>Date.now()+4*60000&&wait<Date.now()+6*60000);
assert.equal((await call('/api/unlock',{body:{pin:PIN}})).status,429,'locked out while waiting');
assert.equal((await call('/api/state',{cookie:owner})).status,200,'devices already in are not affected');
// After the wait, the next round waits longer.
db.prepare("UPDATE kv SET v=json_set(v,'$.until',1) WHERE k='unlockTries'").run();
for(let i=0;i<4;i++)assert.equal((await call('/api/unlock',{body:{pin:'1'}})).status,401);
const w2=(await (await call('/api/unlock',{body:{pin:'1'}})).json()).wait_until;assert.ok(w2>Date.now()+25*60000);
db.prepare("UPDATE kv SET v=json_set(v,'$.until',1) WHERE k='unlockTries'").run();
assert.equal((await call('/api/unlock',{body:{pin:PIN}})).status,200);assert.equal(db.prepare("SELECT v FROM kv WHERE k='unlockTries'").get().v,'{}');

// Locking a device, changing the PIN, and turning the page off.
assert.match((await call('/api/lock',{method:'POST'})).headers.get('set-cookie'),/sb_dev=; Path=\/; Max-Age=0/);
env.ADMIN_PIN='999999';assert.equal((await call('/api/state',{cookie:owner})).status,401,'a new PIN signs every device out');
env.ADMIN_PIN=PIN;assert.equal((await call('/api/state',{cookie:owner})).status,200);
assert.equal((await call('/api/access',{cookie:owner,body:{public:false}})).status,200);
assert.equal((await call('/api/state')).status,200);assert.match(await (await call('/')).text(),/__smokerBoot/);
// No PIN set: it cannot be turned on, and nothing is ever locked.
const env2={...env,DB:wrap(new DatabaseSync(':memory:'))};delete env2.ADMIN_PIN;
const c2=(path,body)=>W.fetch(new Request('https://example.invalid'+path,body?{method:'POST',body:JSON.stringify(body)}:{}),env2,{});
r=await c2('/api/access',{public:true});assert.equal(r.status,400);assert.match((await r.json()).error,/Set a PIN first/);
assert.equal((await c2('/api/state')).status,200);assert.equal((await c2('/api/unlock',{pin:''})).status,400);
console.log('access ok');
