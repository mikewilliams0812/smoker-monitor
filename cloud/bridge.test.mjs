// Bridge tests: two separate Smoke Book sites, each with its own database, talking to each other.
// Run on its own: node cloud/bridge.test.mjs
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import W from '../worker.js';
const wrap=dd=>({prepare(sql){
  const make=(args=[])=>({bind:(...v)=>make(v),first:async()=>dd.prepare(sql).get(...args)??null,all:async()=>({results:dd.prepare(sql).all(...args)}),run:async()=>{const r=dd.prepare(sql).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
  return make();
},async batch(list){dd.exec('BEGIN');try{for(const q of list)await q.run();dd.exec('COMMIT');}catch(e){dd.exec('ROLLBACK');throw e;}}});
const site=(host,pin)=>{const db=new DatabaseSync(':memory:');return {host,db,pin,env:{DB:wrap(db),TW_API_KEY:crypto.randomUUID(),ADMIN_PIN:pin},jobs:[]}};
const MIKE=site('mike.example.com','111222'),DAD=site('dad.example.com','333444'),SITES={[MIKE.host]:MIKE,[DAD.host]:DAD};
// Every request one site makes to another goes through here, so the test can count them.
let calls=[];
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input.url),s=SITES[url.hostname];
  if(!s)return new Response(null,{status:304});
  calls.push((init.method||'GET')+' '+url.hostname+url.pathname);
  return W.fetch(new Request(url,{method:init.method,headers:init.headers,body:init.body}),s.env,{waitUntil:p=>s.jobs.push(p)});
};
const call=async(s,path,{body,pin=true,method,headers}={})=>{const r=await W.fetch(new Request('https://'+s.host+path,{method:method||(body?'POST':'GET'),headers:{...(pin?{'x-pin':s.pin}:{}),...headers},body:body?JSON.stringify(body):undefined}),s.env,{waitUntil:p=>s.jobs.push(p)});await Promise.all(s.jobs.splice(0));return r};
const j=async(s,path,o)=>(await call(s,path,o)).json();
const recipeBody=title=>({title,cut:'brisket',summary:'Low and slow.',steps:[{title:'On',cooker:'Smoker',cook_temp:250,text:'Fat side up.'},{title:'Rest',cooker:'Cooler',minutes:60}]});

// Nothing is shared and nobody is called before anyone connects.
assert.deepEqual((await j(MIKE,'/api/feed')).friends,[]);
assert.equal((await j(MIKE,'/api/friends/invite',{body:{name:'Dad'}})).error,'Add your name first, so your friend knows who is inviting them.');
await j(MIKE,'/api/recipes/profile',{body:{name:'Mike'}});await j(DAD,'/api/recipes/profile',{body:{name:'Dad'}});
assert.equal((await call(MIKE,'/api/friends/invite',{body:{name:'Dad'},pin:false})).status,401,'inviting needs the PIN');

// Connect: Mike makes a code, Dad pastes it. One request, and both sides are connected.
const inv=await j(MIKE,'/api/friends/invite',{body:{name:'Dad'}});assert.match(inv.code,/^sb1\.[A-Za-z0-9_-]+$/);
assert.equal((await j(MIKE,'/api/friends/accept',{body:{code:inv.code}})).error,'That is your own invite code. Send it to your friend.');
assert.match((await j(DAD,'/api/friends/accept',{body:{code:'sb1.nonsense'}})).error,/not a Smoke Book invite code/);
calls=[];
const acc=await j(DAD,'/api/friends/accept',{body:{code:inv.code}});assert.equal(acc.name,'Mike');assert.deepEqual(calls,['POST mike.example.com/bridge/v1/accept']);
let mf=await j(MIKE,'/api/feed'),df=await j(DAD,'/api/feed');
assert.equal(mf.friends[0].status,'connected');assert.equal(mf.friends[0].name,'Dad');assert.equal(mf.friends[0].url,'https://dad.example.com');assert.equal(mf.friends[0].badge,1);
assert.equal(df.friends[0].name,'Mike');assert.equal(df.friends[0].url,'https://mike.example.com');
assert.ok(!JSON.stringify(mf).includes('"key"')&&!JSON.stringify(df).includes('"key"'),'the shared key never reaches a page');
const key=MIKE.db.prepare('SELECT key,pair FROM friends').get();assert.ok(!JSON.stringify(mf).includes(key.key));
// A code works once.
assert.match((await j(DAD,'/api/friends/accept',{body:{code:inv.code}})).error,/already connected/);

// Only a signed request from a friend gets in. Wrong signature, old time, unknown pairing, changed body: all refused.
const sign=(k,method,path,time,body='')=>createHmac('sha256',k).update(method+'\n'+path+'\n'+time+'\n'+body).digest('hex');
const raw=(path,{pair=key.pair,time=Date.now(),sig,method='GET',body}={})=>call(MIKE,path,{pin:false,method,body,headers:{'x-sb-pair':pair,'x-sb-time':String(time),'x-sb-sign':sig??sign(key.key,method,path,time,body?JSON.stringify(body):'')}});
assert.equal((await raw('/bridge/v1/feed')).status,200);
assert.equal((await call(MIKE,'/bridge/v1/feed',{pin:false})).status,403);
assert.equal((await call(MIKE,'/bridge/v1/feed')).status,403,'the PIN is not a way in to the bridge');
assert.equal((await raw('/bridge/v1/feed',{sig:'0'.repeat(64)})).status,403);
assert.equal((await raw('/bridge/v1/feed',{time:Date.now()-6*60000})).status,403,'an old request cannot be replayed');
assert.equal((await raw('/bridge/v1/feed',{pair:'a'.repeat(24)})).status,403);
assert.equal((await raw('/bridge/v1/feed',{sig:sign(key.key,'GET','/bridge/v1/ping',Date.now())})).status,403,'a signature for one address does not open another');
{const t=Date.now();assert.equal((await raw('/bridge/v1/ping',{method:'POST',time:t,body:{text:'changed'},sig:sign(key.key,'POST','/bridge/v1/ping',t,JSON.stringify({text:'original'}))})).status,403);}
assert.equal((await raw('/bridge/v1/accept',{method:'POST',body:{name:'Mallory',url:'https://evil.example.com'}})).status,403,'a used invite cannot be accepted again');

// Sharing. A private recipe stays home. Marking one Friends sends each friend one small note, nothing more.
const secret=await j(MIKE,'/api/recipes',{body:{recipe:recipeBody('Secret rub brisket')}});
calls=[];
const shared=await j(MIKE,'/api/recipes',{body:{recipe:recipeBody('Thanksgiving brisket'),visibility:'friends'}});
assert.deepEqual(calls,['POST dad.example.com/bridge/v1/ping']);
df=await j(DAD,'/api/feed');assert.equal(df.items.length,0,'a note lights the badge; it does not fetch');assert.equal(df.friends[0].badge,1);assert.match(df.friends[0].badge_text,/Mike shared a recipe: Thanksgiving brisket/);
assert.equal((await j(DAD,'/api/feed/badge')).badge,1);assert.equal((await j(DAD,'/api/state')).friendsBadge,1);
// Opening the Friends page calls nobody.
calls=[];await j(DAD,'/api/feed');await call(DAD,'/feed');assert.deepEqual(calls,[]);
// Refresh: one request per friend.
const ref=await j(DAD,'/api/feed/refresh',{body:{}});assert.deepEqual(calls,['GET mike.example.com/bridge/v1/feed']);
assert.deepEqual(ref.feed.items.map(i=>i.title),['Thanksgiving brisket']);assert.equal(ref.feed.friends[0].badge,0);assert.equal(ref.feed.items[0].friend,'Mike');
assert.ok(!JSON.stringify(ref).includes('Secret rub'));assert.equal(ref.feed.items[0].data.id,undefined);
assert.equal((await call(DAD,'/api/feed/refresh',{body:{},pin:false})).status,401);

// Open it: the real cooking temperature travels, the dial hint is worked out for Dad's own smoker.
const open=await j(DAD,'/api/feed/item',{body:{friend:df.friends[0].id,kind:'recipe',uid:shared.uid}});
assert.equal(open.title,'Thanksgiving brisket');assert.equal(open.recipe.steps[0].cook_temp,250);assert.equal(open.friend,'Mike');assert.equal(open.dials.length,2);
assert.match((await j(DAD,'/api/feed/item',{body:{friend:df.friends[0].id,kind:'recipe',uid:secret.uid}})).error,/not shared/);
// Save to my cookbook: a copy of Dad's own, with where it came from. Saving twice does not make two.
const kept=await j(DAD,'/api/feed/save',{body:{friend:df.friends[0].id,uid:shared.uid}});
assert.equal(kept.title,'Thanksgiving brisket');assert.equal(kept.origin.name,'Mike');assert.equal(kept.visibility,'private');assert.notEqual(kept.uid,shared.uid);
assert.equal((await j(DAD,'/api/feed/save',{body:{friend:df.friends[0].id,uid:shared.uid}})).id,kept.id);
assert.equal((await j(DAD,'/api/recipes')).recipes.length,1);
// Dad's take: his edit is version 2 of his copy. Mike's recipe is untouched.
const take=await j(DAD,'/api/recipes',{body:{id:kept.id,recipe:{...kept.recipe,next_time:'Wrap earlier.'},changed:'Wrap earlier'}});assert.equal(take.version,2);assert.equal(take.origin.name,'Mike');
assert.equal((await j(MIKE,'/api/recipes/'+shared.id)).version,1);

// Stamps and comments: one request each, and they show up on Mike's side.
calls=[];
const fid=df.friends[0].id;
let re=await j(DAD,'/api/feed/react',{body:{friend:fid,kind:'recipe',uid:shared.uid,stamp:'Save me a plate',comment:'  Bringing   rolls. '}});
assert.deepEqual(calls,['POST mike.example.com/bridge/v1/react']);assert.equal(re.stamp,'Save me a plate');assert.equal(re.comment,'Bringing rolls.');
assert.match((await j(DAD,'/api/feed/react',{body:{friend:fid,kind:'recipe',uid:shared.uid,stamp:'Like'}})).error,/Choose one of the stamps/);
assert.equal((await j(MIKE,'/api/state')).friendsBadge>=1,true);
mf=await j(MIKE,'/api/feed');assert.equal(mf.new_reactions,1);
assert.deepEqual(mf.mine.find(m=>m.uid===shared.uid).reactions.map(({name,stamp,comment})=>({name,stamp,comment})),[{name:'Dad',stamp:'Save me a plate',comment:'Bringing rolls.'}]);
assert.equal((await j(MIKE,'/api/feed')).new_reactions,0,'seen once it has been shown');
// A stamp on something that is not shared is refused by Mike's site itself.
{const t=Date.now(),body={kind:'recipe',uid:secret.uid,stamp:'Smoke ring'};assert.equal((await raw('/bridge/v1/react',{method:'POST',time:t,body})).status,404);}
// Taking it back.
await j(DAD,'/api/feed/react',{body:{friend:fid,kind:'recipe',uid:shared.uid,stamp:null,comment:''}});
assert.equal((await j(MIKE,'/api/feed')).mine.find(m=>m.uid===shared.uid).reactions.length,0);

// A cook: friends get the graph, the pieces and the notes. The public page gets no notes. A private cook is not there at all.
const t0=Date.now()-6*3600e3;
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at,ended_at,rating,outcome) VALUES(1,?,?,?,5,?)').run('Sunday ribs',t0,t0+5*3600e3,'Best yet');
MIKE.db.prepare('INSERT INTO cooks(id,title,started_at,ended_at) VALUES(2,?,?,?)').run('Private test cook',t0-864e5,t0-864e5+3600e3);
MIKE.db.prepare('INSERT INTO pieces(id,cook_id,name,cut,weight_lb,target) VALUES(1,1,?,?,?,?)').run('Rack 1','ribs',3,203);
for(let i=0;i<60;i++)MIKE.db.prepare('INSERT INTO readings(ts,c1,c2) VALUES(?,?,?)').run(t0+i*5*60000,225+i%7,100+i);
MIKE.db.prepare('INSERT INTO notes(ts,text,source) VALUES(?,?,?)').run(t0+3600e3,'Spritzed, lid open 1 min','web');
calls=[];
const cs=await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'friends'}});assert.equal(cs.visibility,'friends');assert.deepEqual(calls,['POST dad.example.com/bridge/v1/ping']);
assert.match((await j(MIKE,'/api/cooks/share',{body:{id:99,visibility:'friends'}})).error,/not found/);
const ref2=await j(DAD,'/api/feed/refresh',{body:{}});const ck=ref2.feed.items.find(i=>i.kind==='cook');
assert.equal(ck.title,'Sunday ribs');assert.equal(ck.data.pieces[0].name,'Rack 1');assert.ok(!JSON.stringify(ref2).includes('Private test cook'));
const fullCook=await j(DAD,'/api/feed/item',{body:{friend:fid,kind:'cook',uid:ck.uid}});
assert.equal(fullCook.notes[0].text,'Spritzed, lid open 1 min');assert.ok(fullCook.rows.length>20&&fullCook.rows.length<=31);assert.equal(fullCook.pieces[0].target,203);assert.equal(fullCook.id,undefined);
assert.equal((await call(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).status,404,'a Friends cook is not public');
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'public'}});
const pubCook=await j(MIKE,'/api/public/cooks/'+ck.uid,{pin:false});assert.equal(pubCook.title,'Sunday ribs');assert.deepEqual(pubCook.notes,[]);assert.ok(pubCook.rows.length>20);
assert.deepEqual((await j(MIKE,'/api/public',{pin:false})).cooks.map(c=>c.title),['Sunday ribs']);
await j(MIKE,'/api/cooks/share',{body:{id:1,visibility:'private'}});
assert.equal((await call(MIKE,'/api/public/cooks/'+ck.uid,{pin:false})).status,404);
assert.match((await j(DAD,'/api/feed/item',{body:{friend:fid,kind:'cook',uid:ck.uid}})).error,/not shared any more/);
assert.ok(!(await j(DAD,'/api/feed/refresh',{body:{}})).feed.items.some(i=>i.kind==='cook'),'unshared things leave the feed on the next Refresh');

// Ideas for Smoke Book: shared as words only. Nothing is applied anywhere.
await j(DAD,'/api/ideas',{body:{text:'Show the pellet level on the phone'}});
assert.ok(!(await j(MIKE,'/api/feed/refresh',{body:{}})).feed.items.length,'a private idea stays home');
const idea=(await j(DAD,'/api/feed')).ideas[0];
await j(DAD,'/api/ideas',{body:{id:idea.id,text:idea.text,visibility:'friends'}});
mf=(await j(MIKE,'/api/feed/refresh',{body:{}})).feed;assert.deepEqual(mf.items.map(i=>[i.kind,i.friend,i.data.text]),[['idea','Dad','Show the pellet level on the phone']]);
assert.match((await j(DAD,'/api/ideas',{body:{text:'x',visibility:'public'}})).error,/only you, or for friends/);

// With Mike's public page on and the lock up, the bridge still works for friends and stays shut for everyone else.
await j(MIKE,'/api/access',{body:{public:true}});
assert.equal((await call(MIKE,'/feed',{pin:false})).status,302);assert.equal((await call(MIKE,'/api/feed',{pin:false})).status,401);
assert.equal((await call(MIKE,'/bridge/v1/feed',{pin:false})).status,403);
assert.equal((await j(DAD,'/api/feed/refresh',{body:{}})).friends[0].ok,true);

// A friend's site that is down: Refresh says so plainly and keeps what it had.
const realFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('down')};
const down=await j(DAD,'/api/feed/refresh',{body:{}});assert.equal(down.friends[0].ok,false);assert.match(down.friends[0].error,/Could not reach Mike/);assert.equal(down.feed.items.length,1);
globalThis.fetch=realFetch;

// Remove a friend: their site can no longer read anything, and is told so in plain words.
const dadRow=(await j(MIKE,'/api/feed')).friends[0];
await j(MIKE,'/api/friends/remove',{body:{id:dadRow.id}});
const gone=await j(DAD,'/api/feed/refresh',{body:{}});assert.equal(gone.friends[0].ok,false);assert.match(gone.friends[0].error,/no longer has you as a friend/);
assert.equal((await raw('/bridge/v1/feed')).status,403);

// Invite codes can only point at ordinary https sites, and an old invite stops working.
const code=o=>'sb1.'+Buffer.from(JSON.stringify(o)).toString('base64url');
for(const u of ['http://dad.example.com','https://192.168.1.10','https://localhost','https://dad.example.com:8443','https://user@dad.example.com','ftp://dad.example.com'])
  assert.match((await j(DAD,'/api/friends/accept',{body:{code:code({u,n:'X',p:'a'.repeat(24),k:'b'.repeat(64)})}})).error,/https address|site address/,u);
const inv2=await j(MIKE,'/api/friends/invite',{body:{name:'Brother'}});
MIKE.db.prepare("UPDATE friends SET created_at=? WHERE status='pending'").run(Date.now()-8*864e5);
await j(DAD,'/api/friends/remove',{body:{id:(await j(DAD,'/api/feed')).friends[0].id}});
assert.match((await j(DAD,'/api/friends/accept',{body:{code:inv2.code}})).error,/more than 7 days old/);
assert.equal((await j(DAD,'/api/feed')).friends.length,0,'a failed connect leaves nothing behind');
console.log('bridge ok');
