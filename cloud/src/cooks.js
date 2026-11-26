const activeCook = env => env.DB.prepare('SELECT * FROM cooks WHERE ended_at IS NULL').first();
async function startCook(env,title,eat,automatic=false) {
  const now=Date.now();
  if (eat != null && !Number.isFinite(eat)) throw Error('Choose a valid eating time.');
  const r=await env.DB.prepare('INSERT OR IGNORE INTO cooks(title,started_at,eat_at) VALUES(?,?,?)')
    .bind(String(title || 'Untitled cook').slice(0,120),now,eat ?? null).run();
  if (r.meta.changes) await logEvent(env,automatic?'Cook started automatically at '+tstr(now):'Cook started at '+tstr(now),now);
  return activeCook(env);
}
async function endCook(env,id,rating,outcome) {
  if (rating!=null && (!Number.isInteger(rating)||rating<1||rating>5)) throw Error('Choose a rating from 1 to 5.');
  const changed=await env.DB.prepare('UPDATE cooks SET ended_at=?,rating=?,outcome=? WHERE id=? AND ended_at IS NULL')
    .bind(Date.now(),rating??null,String(outcome||'').slice(0,2000),id).run();
  if(!changed.meta.changes)return env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  await kvSet(env,'pitCycle',{blocked:true});
  await kvSet(env,'endPrompt',false);
  return env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
}
function pitCycle(old,reading,active,now) {
  const s={...old}, ts=reading?.ts, value=reading?.value;
  if (!ts || value==null || now-ts>120000) return {blocked:s.blocked};
  if (ts===s.ts) return s;
  if (!s.ts || ts-s.ts>120000) {delete s.hot;delete s.cold;}
  s.ts=ts;
  if (value<=150) {s.blocked=false;delete s.hot;} else s.hot??=ts;
  if (active && value<120) s.cold??=ts; else delete s.cold;
  return s;
}
async function checkCook(env,pit) {
  const active=await activeCook(env);
  const s=pitCycle(await kvGet(env,'pitCycle',{}),pit,active,Date.now());
  if (!active && !s.blocked && s.ts-s.hot>=600000) await startCook(env,'Untitled cook',null,true);
  await kvSet(env,'pitCycle',s);
  await kvSet(env,'endPrompt',!!active && s.ts-s.cold>=1800000);
}
async function cookArchive(env,id) {
  const cook=await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(id).first();
  if (!cook) return null;
  const range=[cook.started_at,cook.ended_at??Date.now()];
  const load=async table=>(await env.DB.prepare('SELECT * FROM '+table+' WHERE ts BETWEEN ? AND ? ORDER BY ts').bind(...range).all()).results;
  const stalls=(await env.DB.prepare('SELECT s.* FROM piece_stalls s JOIN pieces p ON p.id=s.piece_id WHERE p.cook_id=? ORDER BY s.started_at').bind(id).all()).results;
  return {cook,stalls,pieces:await getPieces(env,id),samples:await load('samples'),rows:await load('readings'),notes:await load('notes'),events:await load('events')};
}
