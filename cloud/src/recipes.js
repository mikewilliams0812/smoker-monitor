// Cookbook: recipes built from real cooks. A cook is what happened. A recipe is how to do it again.
// A version is a recipe after a cook taught you something. No AI calls here: the first draft is plain
// math on the cook record, and Claude (through the connector) or the cook edits it afterwards.
//
// One recipe version is saved as one small JSON body (format 1). That same body is what a later
// sharing bridge sends between sites, so nothing in it may name a device, a key or a dial setting.
// Temperatures are the real cooking temperature; each site works out its own dial setting when it shows a step.

const RECIPE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS recipes(id INTEGER PRIMARY KEY AUTOINCREMENT,uid TEXT NOT NULL UNIQUE,title TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT \'private\',version INTEGER NOT NULL DEFAULT 1,card TEXT NOT NULL,origin TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS recipe_versions(recipe_id INTEGER NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,changed TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(recipe_id,version))',
  'CREATE TABLE IF NOT EXISTS recipe_tags(recipe_id INTEGER NOT NULL,kind TEXT NOT NULL,tag TEXT NOT NULL,PRIMARY KEY(recipe_id,kind,tag))',
  'CREATE INDEX IF NOT EXISTS recipe_tags_tag ON recipe_tags(kind,tag)',
  // A cook points at the recipe (and version) it was cooked from, or the recipe that was drafted from it.
  'CREATE TABLE IF NOT EXISTS recipe_cooks(cook_id INTEGER PRIMARY KEY,recipe_id INTEGER NOT NULL,version INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS recipe_cooks_recipe ON recipe_cooks(recipe_id)',
  // One photo per recipe, shrunk in the browser first (under about 270 KB), kept as base64 text. Read only when the picture itself is asked for.
  'CREATE TABLE IF NOT EXISTS recipe_photos(recipe_id INTEGER PRIMARY KEY,mime TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL)',
];
const RECIPE_FORMAT = 1;
const RECIPE_METHODS = ['Smoke','Roast','Grill','Braise','Bake','Fry','Sear','Hold'];
const RECIPE_PROTEINS = ['Beef','Pork','Poultry','Fish','Lamb','Veg','Sides','Dessert'];
const RECIPE_COOKERS = ['Smoker','Oven','Grill','Stovetop','Fryer','Sous vide','Cooler'];
const RECIPE_VISIBILITY = ['private','friends','public'];
// What a step on each cooker usually is, when the recipe does not say.
const COOKER_METHOD = {Smoker:'Smoke',Oven:'Roast',Grill:'Grill',Stovetop:'Braise',Fryer:'Fry',Cooler:'Hold'};
const CUT_PROTEIN = {brisket:'Beef','beef ribs':'Beef','chuck roast':'Beef','round roast':'Beef','tri-tip':'Beef','pork butt':'Pork','pork belly':'Pork',ribs:'Pork','baby back ribs':'Pork',chicken:'Poultry','chicken thighs':'Poultry','turkey breast':'Poultry'};
// USDA floor for poultry. The cookbook never shows a poultry pull below it.
const POULTRY_FLOOR = 165;

// ---------- pure helpers (tested on their own) ----------
function recipeLength(min){
  if(!Number.isFinite(min)||min<=0)return null;
  return min<120?'Under 2 hours':min<360?'Half day':min<720?'All day':'Overnight';
}
function recipeProtein(cut){
  const c=String(cut||'').toLowerCase();
  if(CUT_PROTEIN[c])return CUT_PROTEIN[c];
  if(/brisket|beef|steak|rib ?roast|prime rib|tri.?tip|chuck|round|burger/.test(c))return 'Beef';
  if(/pork|belly|butt|shoulder|ham|bacon|sausage|spare|baby back/.test(c))return 'Pork';
  if(/chicken|turkey|duck|wing|thigh|poultry/.test(c))return 'Poultry';
  if(/salmon|fish|trout|shrimp|tuna|cod/.test(c))return 'Fish';
  if(/lamb/.test(c))return 'Lamb';
  return '';
}
// Clean one recipe body. Throws a plain sentence when something is wrong. Everything typed is cut to a sane length.
function cleanRecipe(input){
  if(!input||typeof input!=='object')throw Error('Send a recipe.');
  const text=(v,n)=>String(v??'').replace(/\s+/g,' ').trim().slice(0,n);
  const para=(v,n)=>String(v??'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim().slice(0,n);
  const num=(v,lo,hi,what)=>{if(v==null||v==='')return null;const x=Number(v);if(!Number.isFinite(x)||x<lo||x>hi)throw Error('Enter a valid '+what+'.');return Math.round(x*10)/10;};
  const pick=(v,list)=>{const hit=list.find(x=>x.toLowerCase()===String(v??'').trim().toLowerCase());return hit||'';};
  const list=(v,max)=>Array.isArray(v)?v.slice(0,max):[];
  const title=text(input.title,120);
  if(!title)throw Error('Give the recipe a name.');
  const steps=list(input.steps,40).map(s=>({title:text(s?.title,120),text:para(s?.text,1500),cooker:pick(s?.cooker,RECIPE_COOKERS),
    cook_temp:num(s?.cook_temp,32,900,'cooking temperature'),meat_temp:num(s?.meat_temp,32,400,'meat temperature'),
    minutes:num(s?.minutes,0,20160,'time'),time_note:text(s?.time_note,60),tip:para(s?.tip,800)})).filter(s=>s.title||s.text);
  const m=input.meta||{};
  const meta={prep_min:num(m.prep_min,0,20160,'prep time'),cook_min:num(m.cook_min,0,20160,'cook time'),rest_min:num(m.rest_min,0,20160,'rest time'),
    pellets:text(m.pellets,60),feeds:text(m.feeds,30),doneness:text(m.doneness,40)};
  const cut=text(input.cut,60);
  const cookers=[...new Set(steps.map(s=>s.cooker).filter(Boolean))];
  let methods=[...new Set(list(input.methods,8).map(x=>pick(x,RECIPE_METHODS)).filter(Boolean))];
  if(!methods.length)methods=[...new Set(cookers.map(c=>COOKER_METHOD[c]).filter(Boolean))];
  const protein=pick(input.protein,RECIPE_PROTEINS)||recipeProtein(cut)||recipeProtein(title);
  const tags=[...new Set(list(input.tags,12).map(t=>text(t,30)).filter(Boolean))];
  const need=list(input.need,8).map(g=>({group:text(g?.group,60),items:list(g?.items,30).map(i=>({name:text(i?.name,120),amount:text(i?.amount,60)})).filter(i=>i.name)})).filter(g=>g.items.length);
  const pieces=list(input.pieces,12).map(p=>({name:text(p?.name,100),cut:Object.hasOwn(REST,p?.cut)?p.cut:'other',weight_lb:num(p?.weight_lb,0,200,'weight'),
    target:num(p?.target,32,400,'target'),probe_tender_start:num(p?.probe_tender_start,32,400,'start-probing temperature'),
    wrap_plan:['none','foil boat','foil','paper'].includes(p?.wrap_plan)?p.wrap_plan:'none',planned_rest:num(p?.planned_rest,0,1440,'rest'),rub:text(p?.rub,300)})).filter(p=>p.name);
  const sz=input.seasoning||{}, seasoning={};
  for(const k of SEASONING_KEYS){const v=k==='notes'?para(sz[k],600):text(sz[k],300);if(v)seasoning[k]=v;}
  if(protein==='Poultry')for(const s of steps)if(s.meat_temp!=null&&s.meat_temp<POULTRY_FLOOR&&/pull|done|off|serve|finish/i.test(s.title))
    throw Error('Poultry is not pulled below '+POULTRY_FLOOR+'°. Raise the meat temperature on "'+s.title+'".');
  return {format:RECIPE_FORMAT,title,by:text(input.by,60),summary:para(input.summary,1000),methods,protein,cut,cookers,tags,meta,
    before:para(input.before,2000),seasoning,need,steps,pieces,next_time:para(input.next_time,1000)};
}
// How it was seasoned. On a recipe it is one small record; on a cook each piece carries the same fields (seasoned_when for "when").
const SEASONING_KEYS=['rub','binder','brine','injection','spritz','sauce','when','notes'];
const PIECE_SEASONING={rub:'rub',binder:'binder',brine:'brine',injection:'injection',spritz:'spritz',sauce:'sauce',when:'seasoned_when'};
const pieceSeasoning=p=>Object.fromEntries(Object.entries(PIECE_SEASONING).map(([k,col])=>[k,p?.[col]||'']).filter(x=>x[1]));
// Works on any cook, running or finished, so seasoning can be written down before, during or after.
async function setPieceSeasoning(env,id,fields){
  const piece=await env.DB.prepare('SELECT id,name FROM pieces WHERE id=?').bind(id).first();
  if(!piece)throw Error('That piece was not found.');
  const clean=v=>String(v??'').replace(/\s+/g,' ').trim().slice(0,300)||null;
  const cols=Object.entries(PIECE_SEASONING).filter(([k])=>fields&&fields[k]!==undefined);
  if(!cols.length)throw Error('Nothing to save.');
  await env.DB.prepare('UPDATE pieces SET '+cols.map(([,c])=>c+'=?').join(',')+' WHERE id=?').bind(...cols.map(([k])=>clean(fields[k])),id).run();
  return {ok:true,id,name:piece.name,seasoning:pieceSeasoning(await env.DB.prepare('SELECT * FROM pieces WHERE id=?').bind(id).first())};
}
// The small record the cookbook list shows. Kept on the recipe row, so the list is one row per recipe.
function recipeCard(body){
  const stepMin=body.steps.reduce((a,s)=>a+(s.minutes||0),0);
  const cookMin=body.meta.cook_min??(stepMin||null);
  const temps=[...new Set(body.steps.filter(s=>s.cook_temp!=null).map(s=>s.cook_temp))];
  return {by:body.by,seasoned:[body.seasoning?.rub,body.seasoning?.brine,body.seasoning?.injection].filter(Boolean).join(' · ').slice(0,120),summary:body.summary.slice(0,220),methods:body.methods,protein:body.protein,cut:body.cut,cookers:body.cookers,tags:body.tags,
    length:recipeLength(cookMin),cook_min:cookMin,cook_temps:temps.slice(0,3),steps:body.steps.length};
}
function recipeTagRows(card){
  const rows=[];
  for(const x of card.methods)rows.push(['method',x]);
  if(card.protein)rows.push(['protein',card.protein]);
  if(card.cut)rows.push(['cut',card.cut]);
  for(const x of card.cookers)rows.push(['cooker',x]);
  if(card.length)rows.push(['length',card.length]);
  for(const x of card.tags)rows.push(['own',x]);
  return rows;
}
// Which dial setting gets this smoker closest to a real cooking temperature. profile is one smoker's saved settings.
// Returns null when nothing is known or the closest setting is more than 25° away.
function dialFor(profile,cookTemp){
  let best=null;
  for(const [setting,p] of Object.entries(profile||{})){
    const e=smokerExpect(p,Number(setting));
    if(!e||!Number.isFinite(e.average))continue;
    const gap=Math.abs(e.average-cookTemp);
    if(!best||gap<best.gap)best={setting:Number(setting),runs:Math.round(e.average),gap};
  }
  return best&&best.gap<=25?{setting:best.setting,runs:best.runs}:null;
}

// ---------- storage ----------
const recipeUid=()=>[...crypto.getRandomValues(new Uint8Array(12))].map(b=>b.toString(16).padStart(2,'0')).join('');
async function listRecipes(env,{visibility}={}){
  const rows=(await env.DB.prepare('SELECT r.id,r.uid,r.title,r.visibility,r.version,r.card,r.origin,r.created_at,r.updated_at,p.updated_at AS photo FROM recipes r LEFT JOIN recipe_photos p ON p.recipe_id=r.id'+(visibility?' WHERE r.visibility=?':'')+' ORDER BY r.updated_at DESC LIMIT 500').bind(...(visibility?[visibility]:[])).all()).results;
  const counts=new Map((await env.DB.prepare('SELECT rc.recipe_id AS id,COUNT(*) AS cooks,AVG(c.rating) AS rating FROM recipe_cooks rc LEFT JOIN cooks c ON c.id=rc.cook_id GROUP BY rc.recipe_id').all()).results.map(r=>[r.id,r]));
  return rows.map(r=>{let card={},origin=null;try{card=JSON.parse(r.card);}catch{}try{origin=r.origin?JSON.parse(r.origin):null;}catch{}
    const c=counts.get(r.id);
    return {id:r.id,uid:r.uid,title:r.title,visibility:r.visibility,version:r.version,...card,origin,photo:r.photo||null,cooks:c?.cooks||0,rating:c?.rating!=null?Math.round(c.rating*10)/10:null,created_at:r.created_at,updated_at:r.updated_at};});
}
async function getRecipe(env,id,version=null){
  const r=await env.DB.prepare('SELECT * FROM recipes WHERE id=?').bind(id).first();
  if(!r)return null;
  const v=await env.DB.prepare('SELECT * FROM recipe_versions WHERE recipe_id=? AND version=?').bind(id,version??r.version).first();
  if(!v)return null;
  let body;try{body=JSON.parse(v.body);}catch{return null;}
  const versions=(await env.DB.prepare('SELECT version,changed,created_at FROM recipe_versions WHERE recipe_id=? ORDER BY version DESC LIMIT 50').bind(id).all()).results;
  const cooks=(await env.DB.prepare('SELECT c.*,rc.version AS recipe_version FROM recipe_cooks rc JOIN cooks c ON c.id=rc.cook_id WHERE rc.recipe_id=? ORDER BY c.started_at DESC LIMIT 50').bind(id).all()).results
    .map(c=>({id:c.id,title:c.title,started_at:c.started_at,ended_at:c.ended_at,rating:c.rating,outcome:c.outcome||'',next_time:c.next_time||'',recipe_version:c.recipe_version}));
  // Dial hints are this site's own: the recipe stores the real temperature, the smoker in use says what to set.
  const book=await smokerBook(env), smoker=activeSmoker(book);
  const dials=body.steps.map(s=>s.cooker==='Smoker'&&s.cook_temp!=null?dialFor(smoker.profile,s.cook_temp):null);
  let origin=null;try{origin=r.origin?JSON.parse(r.origin):null;}catch{}
  const photo=(await env.DB.prepare('SELECT updated_at FROM recipe_photos WHERE recipe_id=?').bind(id).first())?.updated_at||null;
  return {id:r.id,uid:r.uid,title:r.title,visibility:r.visibility,photo,version:v.version,latest:r.version,changed:v.changed||'',origin,recipe:body,card:recipeCard(body),
    versions,cooks,smoker:smoker.name,dials,created_at:r.created_at,updated_at:r.updated_at};
}
// Create a recipe, or save a new version of one. A save that changes nothing in the body keeps the version number.
async function saveRecipe(env,{id=null,recipe,changed='',visibility,origin=null,cook_id=null}){
  const body=cleanRecipe(recipe), card=recipeCard(body), now=Date.now(), text=JSON.stringify(body);
  if(visibility!=null&&!RECIPE_VISIBILITY.includes(visibility))throw Error('Choose Only you, Friends or Public.');
  let version=1;
  if(id==null){
    const r=await env.DB.prepare('INSERT INTO recipes(uid,title,visibility,version,card,origin,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(recipeUid(),body.title,visibility||'private',1,JSON.stringify(card),origin?JSON.stringify(origin).slice(0,2000):null,now,now).run();
    id=r.meta.last_row_id;
    await env.DB.prepare('INSERT INTO recipe_versions(recipe_id,version,body,changed,created_at) VALUES(?,?,?,?,?)').bind(id,1,text,String(changed||'').slice(0,500)||null,now).run();
  }else{
    const old=await env.DB.prepare('SELECT * FROM recipes WHERE id=?').bind(id).first();
    if(!old)throw Error('That recipe was not found.');
    const last=await env.DB.prepare('SELECT body FROM recipe_versions WHERE recipe_id=? AND version=?').bind(id,old.version).first();
    version=old.version;
    if(last?.body!==text){
      version=old.version+1;
      await env.DB.prepare('INSERT INTO recipe_versions(recipe_id,version,body,changed,created_at) VALUES(?,?,?,?,?)').bind(id,version,text,String(changed||'').slice(0,500)||null,now).run();
    }
    await env.DB.prepare('UPDATE recipes SET title=?,visibility=?,version=?,card=?,updated_at=? WHERE id=?').bind(body.title,visibility||old.visibility,version,JSON.stringify(card),now,id).run();
  }
  await env.DB.batch([env.DB.prepare('DELETE FROM recipe_tags WHERE recipe_id=?').bind(id),
    ...recipeTagRows(card).map(([k,t])=>env.DB.prepare('INSERT OR IGNORE INTO recipe_tags(recipe_id,kind,tag) VALUES(?,?,?)').bind(id,k,t))]);
  if(cook_id!=null)await linkRecipeCook(env,id,cook_id,version);
  return getRecipe(env,id);
}
async function linkRecipeCook(env,id,cookId,version=null){
  const r=await env.DB.prepare('SELECT version FROM recipes WHERE id=?').bind(id).first();
  if(!r)throw Error('That recipe was not found.');
  if(!await env.DB.prepare('SELECT id FROM cooks WHERE id=?').bind(cookId).first())throw Error('That cook was not found.');
  await env.DB.prepare('INSERT INTO recipe_cooks(cook_id,recipe_id,version) VALUES(?,?,?) ON CONFLICT(cook_id) DO UPDATE SET recipe_id=excluded.recipe_id,version=excluded.version').bind(cookId,id,version??r.version).run();
  return {ok:true};
}
async function setRecipeVisibility(env,id,visibility){
  if(!RECIPE_VISIBILITY.includes(visibility))throw Error('Choose Only you, Friends or Public.');
  const r=await env.DB.prepare('UPDATE recipes SET visibility=?,updated_at=? WHERE id=?').bind(visibility,Date.now(),id).run();
  if(!r.meta.changes)throw Error('That recipe was not found.');
  return getRecipe(env,id);
}
async function deleteRecipe(env,id){
  const r=await env.DB.prepare('SELECT title FROM recipes WHERE id=?').bind(id).first();
  if(!r)throw Error('That recipe was not found.');
  await env.DB.batch([env.DB.prepare('DELETE FROM recipe_tags WHERE recipe_id=?').bind(id),env.DB.prepare('DELETE FROM recipe_cooks WHERE recipe_id=?').bind(id),env.DB.prepare('DELETE FROM recipe_photos WHERE recipe_id=?').bind(id),
    env.DB.prepare('DELETE FROM recipe_versions WHERE recipe_id=?').bind(id),env.DB.prepare('DELETE FROM recipes WHERE id=?').bind(id)]);
  await logEvent(env,'Recipe deleted: '+r.title);
  return {ok:true};
}

// data is a data: URL from the browser (JPEG, PNG or WebP), already shrunk. Anything bigger than the cap is refused, not stored.
const PHOTO_MAX=380000;
async function saveRecipePhoto(env,id,data){
  const m=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data||''));
  if(!m)throw Error('Send a JPEG, PNG or WebP photo.');
  if(m[2].length>PHOTO_MAX)throw Error('That photo is too big. Pick a smaller one.');
  if(!await env.DB.prepare('SELECT id FROM recipes WHERE id=?').bind(id).first())throw Error('That recipe was not found.');
  const now=Date.now();
  await env.DB.prepare('INSERT INTO recipe_photos(recipe_id,mime,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(recipe_id) DO UPDATE SET mime=excluded.mime,data=excluded.data,updated_at=excluded.updated_at').bind(id,m[1],m[2],now).run();
  return {ok:true,photo:now};
}
async function recipePhoto(env,uid){
  const row=await env.DB.prepare('SELECT p.mime,p.data FROM recipe_photos p JOIN recipes r ON r.id=p.recipe_id WHERE r.uid=?').bind(String(uid)).first();
  if(!row)return null;
  const bin=atob(row.data),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return new Response(bytes,{headers:{'content-type':row.mime,'cache-control':'public, max-age=31536000, immutable'}});
}

// ---------- draft a recipe from a cook ----------
// Plain math on the record: the pieces, the smoker setting changes with what the pit really ran at, the wrap and
// pull marks, and the notes. It is a starting point to edit, not a finished recipe.
function draftFromCook({cook,pieces,setpoints,stats,notes,by=''}){
  const end=cook.ended_at??Date.now();
  const mins=ms=>Math.max(0,Math.round(ms/60000));
  const ranAt=temp=>{const g=stats?.by_setting?.find(x=>x.temp===temp);return g?.stats?Math.round(g.stats.average/5)*5:temp;};
  const events=[];
  const firstOn=Math.min(...pieces.map(p=>p.on_at||cook.started_at),cook.started_at);
  events.push({ts:cook.started_at-1,step:{title:'Season and prep',text:pieces.map(p=>{const z=pieceSeasoning(p),said=[z.binder&&'binder: '+z.binder,z.rub,z.brine&&'brine: '+z.brine,z.injection&&'injected with '+z.injection,z.when].filter(Boolean).join(', ');return p.name+(said?': '+said:'')}).join('. ')||'Trim and season the meat.',cooker:''}});
  const pts=(setpoints||[]).map(p=>p.ts<cook.started_at?{...p,ts:cook.started_at}:p).filter(p=>p.ts<=end);
  pts.forEach((p,i)=>{
    const until=pts[i+1]?.ts??end;
    events.push({ts:p.ts,step:{title:i?'Change the heat':'Get the smoker going',text:i?'Change the smoker setting.':'Bring the smoker up before the meat goes on.',cooker:'Smoker',cook_temp:ranAt(p.temp),minutes:i?mins(until-p.ts):null}});
  });
  for(const p of pieces){
    const on=p.on_at||firstOn;
    events.push({ts:on+1,step:{title:p.name+' on',text:'Put a probe in the thickest part.',cooker:'Smoker',cook_temp:pts.length?ranAt([...pts].reverse().find(x=>x.ts<=on+60000)?.temp??pts[0].temp):null}});
    if(p.wrapped_at)events.push({ts:p.wrapped_at,step:{title:'Wrap '+p.name,text:'Wrap in '+(p.wrap_plan&&p.wrap_plan!=='none'?p.wrap_plan:'foil or paper')+'.',cooker:'Smoker',meat_temp:p.wrap_at_temp??null}});
    if(p.pulled_at)events.push({ts:p.pulled_at-2,step:{title:'Start probing '+p.name,text:'Start checking for tender. A probe should slide in like butter.',cooker:'Smoker',meat_temp:p.probe_tender_start}},
      {ts:p.pulled_at,step:{title:'Pull '+p.name,text:'Pull when it is probe tender.',cooker:'Smoker',meat_temp:p.pulled_temp!=null?Math.round(p.pulled_temp):p.target}});
    else events.push({ts:end-1,step:{title:'Pull '+p.name,text:'Pull when it is probe tender.',cooker:'Smoker',meat_temp:p.target}});
  }
  const rest=Math.max(0,...pieces.map(p=>p.planned_rest||0));
  events.push({ts:end+1,step:{title:'Rest and serve',text:'Rest, then slice.',cooker:'',minutes:rest||null}});
  events.sort((a,b)=>a.ts-b.ts);
  // Each note becomes a "From the cook" tip on the step it happened during. Setting-change notes repeat the step, so they are left out.
  const kept=(notes||[]).filter(n=>!/^(Smoker set to|Grill: set)/i.test(n.text));
  events.forEach((e,i)=>{
    const stop=events[i+1]?.ts??Infinity;
    const said=kept.filter(n=>n.ts>=e.ts&&n.ts<stop).map(n=>n.text.trim().replace(/[.\s]*$/,'.')).join(' ');
    if(said)e.step.tip=said.slice(0,800);
  });
  const main=pieces[0];
  return {title:cook.title,by,summary:'',cut:main?(main.cut==='other'?main.name:main.cut[0].toUpperCase()+main.cut.slice(1)):'',
    tags:[],meta:{cook_min:mins(end-firstOn),rest_min:rest||null},
    before:'Drafted from the cook on '+new Date(cook.started_at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:TZ})+'. Edit anything that should be done differently next time.',
    need:[{group:'The meat',items:pieces.map(p=>({name:p.name,amount:p.weight_lb?p.weight_lb+' lb':''}))},
      ...(pieces.some(p=>p.rub)?[{group:'Rub',items:[...new Set(pieces.map(p=>p.rub).filter(Boolean))].map(r=>({name:r,amount:'to cover'}))}]:[])],
    seasoning:(()=>{const out={};for(const k of Object.keys(PIECE_SEASONING)){const all=[...new Set(pieces.map(p=>pieceSeasoning(p)[k]).filter(Boolean))];if(all.length)out[k]=all.join('; ').slice(0,300);}return out;})(),
    steps:events.map(e=>e.step),
    pieces:pieces.map(p=>({name:p.name,cut:p.cut,weight_lb:p.weight_lb,target:p.target,probe_tender_start:p.probe_tender_start,wrap_plan:p.wrap_plan,planned_rest:p.planned_rest,rub:p.rub||''})),
    next_time:cook.next_time||''};
}
// Draft and save a private recipe from a cook. A cook that already has a recipe returns that one (pass fresh to draft another).
async function recipeFromCook(env,cookId,{fresh=false}={}){
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(cookId).first();
  if(!cook)throw Error('That cook was not found.');
  if(!fresh){const had=await env.DB.prepare('SELECT recipe_id FROM recipe_cooks WHERE cook_id=?').bind(cookId).first();if(had){const r=await getRecipe(env,had.recipe_id);if(r)return {...r,existing:true};}}
  const end=cook.ended_at??Date.now();
  const pieces=await getPieces(env,cookId);
  const setpoints=await listSetpoints(env,cook.started_at,end);
  let stats=null;try{stats=await cookSetpointStats(env,cook);}catch{}
  const notes=(await env.DB.prepare('SELECT ts,text FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts,id LIMIT 300').bind(cook.started_at,end).all()).results;
  const by=(await kvGet(env,'cookbook',{})).name||'';
  const saved=await saveRecipe(env,{recipe:draftFromCook({cook,pieces,setpoints,stats,notes,by}),changed:'Drafted from the cook "'+cook.title+'".',cook_id:cookId});
  await logEvent(env,'Recipe drafted from a cook: '+saved.title);
  return saved;
}
// Start a cook from a recipe: same name, the recipe's pieces with their targets, no probes. The cook is linked to the version it follows.
async function cookRecipe(env,id,eat=null){
  const r=await getRecipe(env,id);
  if(!r)throw Error('That recipe was not found.');
  if(await activeCook(env))throw Error('Finish the cook that is running first.');
  const cook=await startCook(env,r.title,eat);
  // Empty numbers are left out, so the cut's own defaults fill them in.
  const pieces=r.recipe.pieces.map(p=>({...Object.fromEntries(Object.entries(p).filter(([,v])=>v!=null&&v!=='')),probes:[]}));
  if(pieces.length)await savePieces(env,cook,pieces);
  // The recipe's seasoning is filled in on each piece, so the cook starts with it written down.
  const z=r.recipe.seasoning||{};
  for(const [k,col] of Object.entries(PIECE_SEASONING))if(z[k])await env.DB.prepare(`UPDATE pieces SET ${col}=? WHERE cook_id=? AND (${col} IS NULL OR ${col}='')`).bind(z[k].slice(0,300),cook.id).run();
  await linkRecipeCook(env,id,cook.id,r.version);
  return {ok:true,cook,pieces:pieces.length,recipe_id:id,version:r.version};
}
// The name recipes are signed with ("By Mike"). One small kv row.
async function cookbookProfile(env,set){
  const cur=await kvGet(env,'cookbook',{});
  if(set){cur.name=String(set.name??cur.name??'').replace(/\s+/g,' ').trim().slice(0,60);await kvSet(env,'cookbook',cur);}
  return {name:cur.name||''};
}
const RECIPE_TOOLS=[
  ['list_recipes','List the cookbook: each recipe with its tags (how it was cooked, what it is, cut, cooker, length), version, how many cooks are behind it and who can see it.',{}],
  ['get_recipe','Return one recipe: the steps with real cooking temperatures and meat-temperature triggers, what you need, the cooks behind it, its versions, and the dial setting this smoker needs for each smoker step. version is optional (default: latest).',{id:integerArg,version:integerArg},['id']],
  ['recipe_from_cook','Draft a recipe from a saved cook (plain math on its pieces, setting changes, wrap and pull marks and notes) and save it as a private recipe. Returns the recipe so you can improve it with save_recipe. A cook that already has a recipe returns that one unless fresh is true.',{cook_id:integerArg,fresh:{type:'boolean'}},['cook_id']],
  ['save_recipe','Create a recipe, or save a new version of one (pass id). recipe: {title, by, summary, cut, protein, methods[], tags[] (the cook\'s own, like Thanksgiving), meta:{prep_min,cook_min,rest_min,pellets,feeds,doneness}, before, seasoning:{rub,binder,brine,injection,spritz,sauce,when (like "the night before"),notes}, need:[{group,items:[{name,amount}]}], steps:[{title,text,cooker (Smoker, Oven, Grill, Stovetop, Fryer, Sous vide, Cooler),cook_temp (the REAL cooking temperature, not the dial),meat_temp,minutes,time_note,tip (what really happened at this step)}], pieces:[{name,cut,weight_lb,target,probe_tender_start,wrap_plan,planned_rest,rub}], next_time}. changed: one line on what changed and why. visibility: private, friends or public. Roasts: store the doneness wanted and a pull step 5 to 10° under it, because a roast keeps rising as it rests.',
    {id:integerArg,recipe:{type:'object'},changed:stringArg,visibility:{enum:RECIPE_VISIBILITY},cook_id:integerArg},['recipe']],
  ['set_seasoning','Write down how a piece was seasoned, on the running cook or a past one. Any of: rub (rub or seasoning), binder, brine (brine or marinade), injection, spritz (spritz or mop), sauce (sauce or glaze), when (when it went on, like "the night before"). An empty string clears one. Use it whenever the cook mentions seasoning.',{piece_id:integerArg,rub:stringArg,binder:stringArg,brine:stringArg,injection:stringArg,spritz:stringArg,sauce:stringArg,when:stringArg},['piece_id']],
  ['cook_recipe','Start a new cook from a recipe: same name and pieces with their targets, no probes assigned. eat_at is optional (ISO).',{id:integerArg,eat_at:stringArg},['id']],
].map(([name,description,properties,required=[]])=>({name,description,inputSchema:{...objectSchema(properties),required}}));
async function recipeTool(env,name,a){
  if(name==='list_recipes')return {recipes:await listRecipes(env)};
  if(name==='get_recipe')return (await getRecipe(env,Number(a.id),a.version==null?null:Number(a.version)))||{error:'That recipe was not found.'};
  if(name==='recipe_from_cook')return recipeFromCook(env,Number(a.cook_id),{fresh:!!a.fresh});
  if(name==='save_recipe')return saveRecipe(env,{id:a.id==null?null:Number(a.id),recipe:a.recipe,changed:a.changed,visibility:a.visibility,cook_id:a.cook_id==null?null:Number(a.cook_id)});
  if(name==='set_seasoning'){const {piece_id,...fields}=a;return setPieceSeasoning(env,Number(piece_id),fields);}
  if(name==='cook_recipe')return cookRecipe(env,Number(a.id),a.eat_at?parseTime(a.eat_at):null);
  return {error:'unknown tool '+name};
}
