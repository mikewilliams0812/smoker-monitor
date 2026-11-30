// The bridge: sharing between separate Smoke Book sites. There is no hub. Two sites connect once by swapping an
// invite code, and from then on they talk straight to each other with signed requests.
//  - Nothing leaves a site on its own. Sharing is marking a recipe, a cook or an idea "Friends" (or "Public").
//  - The feed only updates when the owner presses Refresh: one request to each friend, then nothing until the next press.
//  - A smoke ring (the like), a comment or a reply is one request to the site that owns the post, sent when it is tapped.
//  - Every post lives on its owner's site, and so does everything said about it. That site is the one place that
//    holds the thread, so two friends of the owner see each other's comments there even if they are not connected.
//  - Marking something Friends, or a new comment, sends the people involved one small ping, so their badge lights up.
//    Nothing is checked in the background.
// What crosses the bridge is the small format-1 bodies only: no devices, no keys, no dial settings, no database ids.
const BRIDGE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS friends(id INTEGER PRIMARY KEY AUTOINCREMENT,pair TEXT NOT NULL UNIQUE,name TEXT NOT NULL,url TEXT,key TEXT NOT NULL,status TEXT NOT NULL,badge INTEGER NOT NULL DEFAULT 0,badge_text TEXT,created_at INTEGER NOT NULL,refreshed_at INTEGER,error TEXT,photo TEXT,photo_v INTEGER,profile TEXT,avatar INTEGER)',
  // What friends have shared, as of the last Refresh. data holds the post and its thread (likes and comments) as last seen.
  'CREATE TABLE IF NOT EXISTS feed_items(friend_id INTEGER NOT NULL,kind TEXT NOT NULL,uid TEXT NOT NULL,title TEXT NOT NULL,data TEXT NOT NULL,at INTEGER NOT NULL,liked INTEGER NOT NULL DEFAULT 0,saved_recipe_id INTEGER,PRIMARY KEY(friend_id,kind,uid))',
  // Smoke rings and comments on this site's own posts. friend_id 0 is the owner (replying on their own post).
  'CREATE TABLE IF NOT EXISTS likes(kind TEXT NOT NULL,uid TEXT NOT NULL,friend_id INTEGER NOT NULL,at INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(kind,uid,friend_id))',
  'CREATE TABLE IF NOT EXISTS comments(uid TEXT PRIMARY KEY,kind TEXT NOT NULL,item_uid TEXT NOT NULL,friend_id INTEGER NOT NULL,parent TEXT,text TEXT NOT NULL,at INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS comments_item ON comments(kind,item_uid)',
  // spark is the small graph shown on a shared cook's card, worked out once and kept.
  'CREATE TABLE IF NOT EXISTS cook_shares(cook_id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE,visibility TEXT NOT NULL,updated_at INTEGER NOT NULL,spark TEXT,spark_at INTEGER)',
  'CREATE TABLE IF NOT EXISTS ideas(id INTEGER PRIMARY KEY AUTOINCREMENT,uid TEXT NOT NULL UNIQUE,text TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT \'private\',at INTEGER NOT NULL)',
  // A private link to one cook or recipe. Whoever has the link and its PIN can look; nobody else. The PIN is kept as typed so the owner can read it out again.
  'CREATE TABLE IF NOT EXISTS share_links(token TEXT PRIMARY KEY,kind TEXT NOT NULL,ref INTEGER NOT NULL,pin TEXT NOT NULL,created_at INTEGER NOT NULL,opens INTEGER NOT NULL DEFAULT 0,opened_at INTEGER,tries INTEGER NOT NULL DEFAULT 0,locked_until INTEGER,UNIQUE(kind,ref))',
  'CREATE TABLE IF NOT EXISTS profile_photo(id INTEGER PRIMARY KEY CHECK(id=1),uid TEXT NOT NULL,mime TEXT NOT NULL,data TEXT NOT NULL,updated_at INTEGER NOT NULL)',
];
const BRIDGE_FORMAT = 1;
const NOT_FRIEND = 'Not a friend of this Smoke Book.';
const LIKE_NAME = 'smoke ring';
const INVITE_DAYS = 7, BRIDGE_SKEW = 5 * 60000, MAX_FRIENDS = 20, COMMENT_MAX = 500, THREAD_MAX = 200;
const UID = /^[0-9a-f]{24}$/, KINDS = ['recipe', 'cook', 'idea'];
const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => decodeURIComponent(escape(atob(String(s).replace(/-/g, '+').replace(/_/g, '/'))));
// Only ordinary https sites. No addresses by number, no localhost: a pasted code must not make this site call inside a home network.
function friendUrl(u) {
  let x; try { x = new URL(String(u)); } catch { throw Error('That code does not hold a site address.'); }
  if (x.protocol !== 'https:' || x.username || x.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x.hostname)) throw Error('A friend\'s Smoke Book has to be an https address.');
  return x.origin;
}
async function bridgeSign(key, method, path, time, body) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(method + '\n' + path + '\n' + time + '\n' + (body || ''))));
}
// One signed request to a friend's site.
async function bridgeCall(friend, method, path, body, wait = 8000) {
  const time = Date.now(), text = body === undefined ? '' : JSON.stringify(body);
  let res;
  try {
    res = await fetch(friend.url + path, { method, headers: { 'content-type': 'application/json', 'x-sb-pair': friend.pair, 'x-sb-time': String(time), 'x-sb-sign': await bridgeSign(friend.key, method, path, time, text) }, body: text || undefined, signal: AbortSignal.timeout(wait), redirect: 'error' });
  } catch { throw Error('Could not reach ' + friend.name + '\'s Smoke Book.'); }
  const out = await res.json().catch(() => null);
  if (res.status === 403) throw Error(out?.error && out.error !== NOT_FRIEND ? out.error : path === '/bridge/v1/accept' ? 'That invite is no longer good. Ask ' + friend.name + ' for a new code.' : friend.name + '\'s Smoke Book no longer has you as a friend.');
  if (!res.ok || !out) throw Error(out?.error || friend.name + '\'s Smoke Book could not answer (' + res.status + ').');
  return out;
}
// Who is calling? Returns the friend row, or null when the signature, the time or the pairing is wrong.
async function bridgeAuth(req, env, url, text, allowPending = false) {
  const pair = req.headers.get('x-sb-pair') || '', time = Number(req.headers.get('x-sb-time')), sign = req.headers.get('x-sb-sign') || '';
  if (!/^[0-9a-f]{24}$/.test(pair) || !Number.isFinite(time) || Math.abs(Date.now() - time) > BRIDGE_SKEW) return null;
  const f = await env.DB.prepare('SELECT * FROM friends WHERE pair=?').bind(pair).first();
  if (!f || (f.status !== 'connected' && !(allowPending && f.status === 'pending'))) return null;
  return sameText(sign, await bridgeSign(f.key, req.method, url.pathname + url.search, time, text)) ? f : null;
}

// ---------- connecting ----------
async function listFriends(env) {
  return (await env.DB.prepare('SELECT id,name,url,status,badge,badge_text,created_at,refreshed_at,error,photo,photo_v,profile,avatar FROM friends ORDER BY id').all()).results
    .map(({ photo, photo_v, profile, ...f }) => { let p = {}; try { p = JSON.parse(profile || '{}'); } catch {} return { ...f, avatar: guyNumber(f.avatar), photo: personPhoto(f.url, photo, photo_v), bio: p.bio || '', place: p.place || '', stats: p.stats || null }; });
}
async function inviteFriend(env, origin, label) {
  const me = (await cookbookProfile(env)).name;
  if (!me) throw Error('Add your name first, so your friend knows who is inviting them.');
  if ((await listFriends(env)).length >= MAX_FRIENDS) throw Error('This Smoke Book has room for ' + MAX_FRIENDS + ' friends.');
  const pair = recipeUid(), key = hex(crypto.getRandomValues(new Uint8Array(32)));
  const name = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Invited friend';
  await env.DB.prepare('INSERT INTO friends(pair,name,key,status,created_at) VALUES(?,?,?,?,?)').bind(pair, name, key, 'pending', Date.now()).run();
  // The code holds the key, so it goes to the friend by text or in person, never through this site.
  return { code: 'sb1.' + b64u(JSON.stringify({ u: friendUrl(origin), n: me, p: pair, k: key })), name, expires_in_days: INVITE_DAYS };
}
async function acceptInvite(env, origin, code) {
  const me = (await cookbookProfile(env)).name;
  if (!me) throw Error('Add your name first, so your friend knows who accepted.');
  let c; try { c = JSON.parse(unb64u(String(code || '').trim().replace(/^sb1\./, ''))); } catch { throw Error('That is not a Smoke Book invite code. Copy the whole code and try again.'); }
  if (!/^[0-9a-f]{24}$/.test(c?.p || '') || !/^[0-9a-f]{64}$/.test(c?.k || '')) throw Error('That is not a Smoke Book invite code. Copy the whole code and try again.');
  const url = friendUrl(c.u), mine = friendUrl(origin);
  if (url === mine) throw Error('That is your own invite code. Send it to your friend.');
  if (await env.DB.prepare('SELECT id FROM friends WHERE pair=? OR (url=? AND status=?)').bind(c.p, url, 'connected').first()) throw Error('You are already connected to that Smoke Book.');
  if ((await listFriends(env)).length >= MAX_FRIENDS) throw Error('This Smoke Book has room for ' + MAX_FRIENDS + ' friends.');
  const friend = { pair: c.p, key: c.k, url, name: String(c.n || 'Friend').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Friend' };
  await bridgeCall(friend, 'POST', '/bridge/v1/accept', { name: me, url: mine, me: await meCard(env) });
  await env.DB.prepare('INSERT INTO friends(pair,name,url,key,status,created_at) VALUES(?,?,?,?,?,?)').bind(friend.pair, friend.name, url, friend.key, 'connected', Date.now()).run();
  await logEvent(env, 'Connected to ' + friend.name + '\'s Smoke Book');
  return { ok: true, name: friend.name };
}
async function removeFriend(env, id) {
  const f = await env.DB.prepare('SELECT name FROM friends WHERE id=?').bind(id).first();
  if (!f) throw Error('That friend was not found.');
  await env.DB.batch([env.DB.prepare('DELETE FROM feed_items WHERE friend_id=?').bind(id), env.DB.prepare('DELETE FROM likes WHERE friend_id=?').bind(id), env.DB.prepare('DELETE FROM comments WHERE friend_id=?').bind(id), env.DB.prepare('DELETE FROM friends WHERE id=?').bind(id)]);
  await logEvent(env, 'Friend removed: ' + f.name);
  return { ok: true };
}

// ---------- profile: who this cook is, and their numbers ----------
// The default faces: three little guys, numbered 1 to 3. 0 means none picked, and the page picks one from the name.
const guyNumber = v => [1, 2, 3].includes(Number(v)) ? Number(v) : 0;
const personPhoto = (url, uid, v) => url && UID.test(uid || '') ? url + '/profile-photo/' + uid + '?v=' + (Number(v) || 0) : null;
// A photo address that came from another site is only kept if it is exactly a profile photo on a plain https site.
function cleanPhotoUrl(u) {
  const m = /^(https:\/\/[^/?#]+)\/profile-photo\/([0-9a-f]{24})\?v=(\d{1,16})$/.exec(String(u || ''));
  if (!m) return null;
  try { return friendUrl(m[1]) === m[1] ? m[0] : null; } catch { return null; }
}
// The stats board: counted from the cook log each time it is shown. The cooks, pieces and recipes tables are small
// (a row per cook, not per reading), so this costs a few hundred row reads at most, and only on the Friends page.
async function profileStats(env) {
  const c = await env.DB.prepare('SELECT COUNT(*) AS n,SUM(ended_at-started_at) AS ms,MAX(ended_at-started_at) AS longest,AVG(rating) AS rating FROM cooks WHERE ended_at IS NOT NULL').first();
  const p = await env.DB.prepare('SELECT SUM(weight_lb) AS lb,COUNT(*) AS n FROM pieces').first();
  const cut = await env.DB.prepare("SELECT cut,COUNT(*) AS n FROM pieces WHERE cut<>'other' GROUP BY cut ORDER BY n DESC,cut LIMIT 1").first();
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes').first();
  const stats = { cooks: c?.n || 0, hours: Math.round((c?.ms || 0) / 360000) / 10, pounds: Math.round((p?.lb || 0) * 10) / 10, pieces: p?.n || 0,
    longest_hours: Math.round((c?.longest || 0) / 360000) / 10, avg_rating: c?.rating ? Math.round(c.rating * 10) / 10 : null, top_cut: cut?.cut || '', recipes: r?.n || 0 };
  return stats;
}
const profileText = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
async function saveProfile(env, set) {
  const cur = await kvGet(env, 'cookbook', {});
  if (set.name !== undefined) { const name = profileText(set.name, 60); if (!name) throw Error('Type your name.'); cur.name = name; }
  if (set.bio !== undefined) cur.bio = profileText(set.bio, 200);
  if (set.place !== undefined) cur.place = profileText(set.place, 60);
  if (set.cooker !== undefined) cur.cooker = profileText(set.cooker, 60);
  if (set.public_stats !== undefined) cur.public_stats = !!set.public_stats;
  if (set.avatar !== undefined) cur.avatar = guyNumber(set.avatar);
  if (set.share_cooks !== undefined) cur.share_cooks = set.share_cooks === 'private' ? 'private' : 'friends';
  await kvSet(env, 'cookbook', cur);
  return myProfile(env);
}
async function myPhoto(env) { return env.DB.prepare('SELECT uid,updated_at FROM profile_photo WHERE id=1').first(); }
// This cook's profile as their own pages show it. origin is this site's address, for the photo.
async function myProfile(env, origin = '') {
  const cur = await kvGet(env, 'cookbook', {}), ph = await myPhoto(env);
  return { name: cur.name || '', bio: cur.bio || '', place: cur.place || '', cooker: cur.cooker || '', public_stats: cur.public_stats !== false, avatar: guyNumber(cur.avatar), share_cooks: cur.share_cooks === 'private' ? 'private' : 'friends',
    photo: ph ? origin + '/profile-photo/' + ph.uid + '?v=' + ph.updated_at : null, stats: await profileStats(env) };
}
// The small card that travels with every like and comment, so the other site can show a name and a face.
async function meCard(env) { const ph = await myPhoto(env), cur = await kvGet(env, 'cookbook', {}); return { name: cur.name || '', avatar: guyNumber(cur.avatar), photo: ph ? { uid: ph.uid, v: ph.updated_at } : null }; }
async function saveProfilePhoto(env, data) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) throw Error('Send a JPEG, PNG or WebP photo.');
  if (m[2].length > 380000) throw Error('That photo is too big. Pick a smaller one.');
  const now = Date.now();
  await env.DB.prepare('INSERT INTO profile_photo(id,uid,mime,data,updated_at) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET mime=excluded.mime,data=excluded.data,updated_at=excluded.updated_at').bind(recipeUid(), m[1], m[2], now).run();
  return { ok: true };
}
async function removeProfilePhoto(env) { await env.DB.prepare('DELETE FROM profile_photo WHERE id=1').run(); return { ok: true }; }
async function profilePhoto(env, uid) {
  const row = await env.DB.prepare('SELECT mime,data FROM profile_photo WHERE id=1 AND uid=?').bind(String(uid)).first();
  if (!row) return null;
  const bin = atob(row.data), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { 'content-type': row.mime, 'cache-control': 'public, max-age=31536000, immutable' } });
}

// ---------- what this site shares ----------
// The small graph on a shared cook's card: about 40 points of the pit and the hottest meat probe.
async function cookSpark(env, cook) {
  const end = cook.ended_at ?? Date.now(), step = Math.max(60000, Math.ceil((end - cook.started_at) / 40));
  const rows = (await env.DB.prepare('SELECT MIN(ts) AS ts,AVG(c1) AS c1,MAX(c2) AS c2,MAX(c3) AS c3,MAX(c4) AS c4 FROM readings WHERE ts BETWEEN ? AND ? GROUP BY CAST((ts-?)/? AS INTEGER) ORDER BY ts LIMIT 60').bind(cook.started_at, end, cook.started_at, step).all()).results;
  if (rows.length < 3) return null;
  const r = v => v == null ? null : Math.round(v);
  return { t0: rows[0].ts, t1: rows[rows.length - 1].ts, pit: rows.map(x => r(x.c1)), meat: rows.map(x => { const m = [x.c2, x.c3, x.c4].filter(v => v != null); return m.length ? r(Math.max(...m)) : null; }) };
}
async function setCookShare(env, cookId, visibility, detail) {
  if (!RECIPE_VISIBILITY.includes(visibility)) throw Error('Choose Only you, Friends or Public.');
  const cook = await env.DB.prepare('SELECT id,title,started_at,ended_at FROM cooks WHERE id=?').bind(cookId).first();
  if (!cook) throw Error('That cook was not found.');
  const spark = visibility === 'private' ? null : await cookSpark(env, cook), now = Date.now();
  await env.DB.prepare('INSERT INTO cook_shares(cook_id,uid,visibility,updated_at,spark,spark_at) VALUES(?,?,?,?,?,?) ON CONFLICT(cook_id) DO UPDATE SET visibility=excluded.visibility,updated_at=excluded.updated_at,spark=COALESCE(excluded.spark,spark),spark_at=excluded.spark_at')
    .bind(cookId, recipeUid(), visibility, now, spark ? JSON.stringify(spark) : null, now).run();
  // The public copy leaves out notes and the AI review unless the owner switches them on for this cook.
  if (detail != null) await env.DB.prepare('UPDATE cook_shares SET detail=? WHERE cook_id=?').bind(detail ? 1 : 0, cookId).run();
  const row = await env.DB.prepare('SELECT uid,detail FROM cook_shares WHERE cook_id=?').bind(cookId).first();
  publicReplayCache.delete(env.DB); // a cook made private stops being public right away
  return { ok: true, id: cookId, title: cook.title, visibility, uid: row.uid, detail: !!row.detail };
}
// A cook that ends becomes a post for friends on its own, unless the owner turned that off or already chose for this cook.
// Returns the cook's title when it was shared just now.
async function autoShareCook(env, cookId) {
  if ((await kvGet(env, 'cookbook', {})).share_cooks === 'private') return null;
  if (await env.DB.prepare('SELECT cook_id FROM cook_shares WHERE cook_id=?').bind(cookId).first()) return null;
  return (await setCookShare(env, cookId, 'friends')).title;
}
async function saveIdea(env, { id = null, text, visibility = 'private' }) {
  const t = String(text || '').replace(/[ \t]+/g, ' ').trim().slice(0, 1000);
  if (!t) throw Error('Type the idea first.');
  if (!['private', 'friends'].includes(visibility)) throw Error('An idea is for only you, or for friends.');
  if (id == null) await env.DB.prepare('INSERT INTO ideas(uid,text,visibility,at) VALUES(?,?,?,?)').bind(recipeUid(), t, visibility, Date.now()).run();
  else await env.DB.prepare('UPDATE ideas SET text=?,visibility=? WHERE id=?').bind(t, visibility, id).run();
  return { ok: true, text: t, visibility };
}
// Is this thing shared with friends right now? Returns its title, or null.
async function sharedTitle(env, kind, uid) {
  if (!KINDS.includes(kind) || !UID.test(uid || '')) return null;
  const q = kind === 'recipe' ? "SELECT title FROM recipes WHERE uid=? AND visibility IN ('friends','public')"
    : kind === 'cook' ? "SELECT c.title FROM cook_shares s JOIN cooks c ON c.id=s.cook_id WHERE s.uid=? AND s.visibility IN ('friends','public')"
    : "SELECT substr(text,1,60) AS title FROM ideas WHERE uid=? AND visibility='friends'";
  return (await env.DB.prepare(q).bind(uid).first())?.title ?? null;
}
// The thread on each of this site's posts, as one viewer sees it. viewer is a friend's id, or 0 for the owner.
async function attachThreads(env, items, viewer, origin) {
  if (!items.length) return items;
  const friends = (await env.DB.prepare('SELECT id,name,url,photo,photo_v,avatar FROM friends').all()).results, me = await myProfile(env, origin);
  const who = id => { if (!id) return { name: me.name, photo: me.photo, avatar: me.avatar }; const f = friends.find(x => x.id === id); return { name: f?.name || 'Friend', photo: f ? personPhoto(f.url, f.photo, f.photo_v) : null, avatar: guyNumber(f?.avatar) }; };
  const likes = (await env.DB.prepare('SELECT kind,uid,friend_id,at FROM likes ORDER BY at LIMIT 2000').all()).results;
  const comments = (await env.DB.prepare('SELECT uid,kind,item_uid,friend_id,parent,text,at FROM comments ORDER BY at LIMIT 2000').all()).results;
  for (const it of items) {
    it.likes = likes.filter(l => l.kind === it.kind && l.uid === it.uid).map(l => ({ ...who(l.friend_id), mine: l.friend_id === viewer }));
    it.liked = it.likes.some(l => l.mine);
    it.comments = comments.filter(c => c.kind === it.kind && c.item_uid === it.uid).slice(-THREAD_MAX).map(c => ({ uid: c.uid, parent: c.parent || null, ...who(c.friend_id), text: c.text, at: c.at, mine: c.friend_id === viewer, owner: c.friend_id === 0 }));
  }
  return items;
}
async function threadOf(env, kind, uid, viewer, origin) { const [it] = await attachThreads(env, [{ kind, uid }], viewer, origin); return { likes: it.likes, liked: it.liked, comments: it.comments }; }
// Everything this site shares at a level, newest first. With a viewer, each post carries its thread.
async function sharedItems(env, levels, limit = 60, viewer = null, origin = '') {
  const marks = levels.map(() => '?').join(',');
  const recipes = (await env.DB.prepare(`SELECT r.uid,r.title,r.version,r.card,r.updated_at,p.updated_at AS photo FROM recipes r LEFT JOIN recipe_photos p ON p.recipe_id=r.id WHERE r.visibility IN (${marks}) ORDER BY r.updated_at DESC LIMIT ?`).bind(...levels, limit).all()).results
    .map(r => { let card = {}; try { card = JSON.parse(r.card); } catch {} return { kind: 'recipe', uid: r.uid, title: r.title, at: r.updated_at, data: { ...card, version: r.version, photo: r.photo || null } }; });
  const cooks = (await env.DB.prepare(`SELECT s.uid,s.updated_at,s.spark,s.spark_at,c.id,c.title,c.started_at,c.ended_at,c.rating,c.outcome FROM cook_shares s JOIN cooks c ON c.id=s.cook_id WHERE s.visibility IN (${marks}) ORDER BY c.started_at DESC LIMIT ?`).bind(...levels, limit).all()).results;
  const pieces = cooks.length ? (await env.DB.prepare(`SELECT cook_id,name,cut,weight_lb,pulled_temp FROM pieces WHERE cook_id IN (${cooks.map(() => '?').join(',')}) ORDER BY id`).bind(...cooks.map(c => c.id)).all()).results : [];
  const cookItems = [];
  for (const c of cooks) {
    let spark = null; try { spark = JSON.parse(c.spark || 'null'); } catch {}
    // The small graph is redone when the cook has ended since it was drawn, or every half hour while it runs.
    if (!spark || (c.ended_at ? (c.spark_at || 0) < c.ended_at : Date.now() - (c.spark_at || 0) > 30 * 60000)) {
      spark = await cookSpark(env, c);
      await env.DB.prepare('UPDATE cook_shares SET spark=?,spark_at=? WHERE uid=?').bind(spark ? JSON.stringify(spark) : null, Date.now(), c.uid).run();
    }
    const mine = pieces.filter(p => p.cook_id === c.id);
    cookItems.push({ kind: 'cook', uid: c.uid, title: c.title, at: Math.max(c.updated_at, c.ended_at || c.started_at),
      data: { started_at: c.started_at, ended_at: c.ended_at, rating: c.rating, outcome: c.outcome || '', pounds: Math.round(mine.reduce((a, p) => a + (p.weight_lb || 0), 0) * 10) / 10,
        pieces: mine.map(({ name, cut, weight_lb, pulled_temp }) => ({ name, cut, weight_lb, pulled_temp })), spark } });
  }
  const ideas = levels.includes('friends') ? (await env.DB.prepare("SELECT uid,text,at FROM ideas WHERE visibility='friends' ORDER BY at DESC LIMIT ?").bind(limit).all()).results
    .map(i => ({ kind: 'idea', uid: i.uid, title: i.text.slice(0, 80), at: i.at, data: { text: i.text } })) : [];
  const items = [...recipes, ...cookItems, ...ideas].sort((a, b) => b.at - a.at).slice(0, limit);
  return viewer == null ? items : attachThreads(env, items, viewer, origin);
}
// A shared cook in full: the pieces, the notes and a graph thinned to one point every 10 minutes.
async function sharedCook(env, uid, levels, withNotes = true) {
  const s = await env.DB.prepare(`SELECT c.*,s.detail AS share_detail FROM cook_shares s JOIN cooks c ON c.id=s.cook_id WHERE s.uid=? AND s.visibility IN (${levels.map(() => '?').join(',')})`).bind(String(uid), ...levels).first();
  // withNotes 'detail' means: only if the owner switched notes on for the public copy of this cook.
  return s ? cookBody(env, s, uid, withNotes === 'detail' ? !!s.share_detail : withNotes) : null;
}
async function cookBody(env, s, uid, withNotes) {
  const end = s.ended_at ?? Date.now();
  const rows = (await env.DB.prepare('SELECT MIN(ts) AS ts,c1,c2,c3,c4 FROM readings WHERE ts BETWEEN ? AND ? GROUP BY CAST((ts-?)/600000 AS INTEGER) ORDER BY ts LIMIT 400').bind(s.started_at, end, s.started_at).all()).results;
  const pieces = (await env.DB.prepare('SELECT name,cut,weight_lb,target,wrap_plan,rub,binder,brine,injection,spritz,sauce,seasoned_when,pulled_at,pulled_temp FROM pieces WHERE cook_id=? ORDER BY id').bind(s.id).all()).results;
  // Timed notes go to friends. The public page leaves them out: they are written for the cook, not for everyone.
  const notes = withNotes ? (await env.DB.prepare('SELECT ts,text FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts,id LIMIT 200').bind(s.started_at, end).all()).results : [];
  return { format: BRIDGE_FORMAT, uid, title: s.title, started_at: s.started_at, ended_at: s.ended_at, rating: s.rating, outcome: s.outcome || '', next_time: s.next_time || '', pieces, notes, rows };
}
// A shared cook as the Past Cook view needs it (format 2): every reading, the pieces and their probes, the settings
// changes, and for friends the notes, the log and the reviews. It is the same body the owner's own past cook loads,
// with what must stay home taken out: database ids are renumbered from 1, thermometer ids become d1, d2, and the
// settings carry only the probe names and limits. The public copy also leaves out notes, the log, the AI review and
// the "next time" line, which are written for the cook and their friends.
const REPLAY_FORMAT = 2;
// The public copy keeps each probe's name and target but not the owner's alarm limits, and leaves out what was typed about a piece.
const pubCh = ch => Object.fromEntries(Object.entries(ch || {}).map(([k, c]) => [k, { name: c.name, role: c.role, on: c.on, target: c.target ?? null, hardLow: null, low: null, high: null, hardHigh: null }]));
const PUBLIC_PIECE_BLANK = { notes: '', rub: null, binder: null, brine: null, injection: null, spritz: null, sauce: null, seasoned_when: null };
async function sharedReplay(env, uid, levels, full) {
  if (!UID.test(uid || '')) return null;
  const s = await env.DB.prepare(`SELECT cook_id,detail FROM cook_shares WHERE uid=? AND visibility IN (${levels.map(() => '?').join(',')})`).bind(uid, ...levels).first();
  return s ? replayBody(env, s.cook_id, full, !!s.detail) : null;
}
// full: everything a friend gets. detail: the public copy with the owner's notes and reviews switched on (still no log, limits or seasoning).
async function replayBody(env, cookId, full, detail = false) {
  const d = await replayData(env, cookId);
  if (!d) return null;
  const words = full || detail;
  const dev = new Map(), devId = id => { if (id == null) return null; if (!dev.has(id)) dev.set(id, 'd' + (dev.size + 1)); return dev.get(id); };
  devId(d.primaryId);
  const pid = new Map(d.pieces.map((p, i) => [p.id, i + 1]));
  const probe = pc => x => ({ ...x, id: undefined, piece_id: pc, device_id: devId(x.device_id) });
  const { id, notes, review, review_at, summary, ...cook } = d.cook;
  const S = d.settings || {};
  const quiet = t => !/smoke book|friend|invite|pin\b|key\b/i.test(t);
  return {
    format: REPLAY_FORMAT, by: (await cookbookProfile(env)).name,
    cook: { ...cook, id: 0, ...(words ? { notes, review, review_at, summary } : {}) },
    start: d.start, end: d.end,
    settings: { ch: full ? S.ch : pubCh(S.ch), sustainMin: S.sustainMin, staleMin: S.staleMin, flameout: S.flameout, v4: S.v4, health: S.health },
    primaryId: devId(d.primaryId), primaryLabel: 'Smoker', pit: d.pit ? { device_id: devId(d.pit.device_id), channel: d.pit.channel } : null,
    devices: d.devices.map((x, i) => { const label = full ? x.label : 'Thermometer ' + (i + 1); return { id: devId(x.id), name: label, signals: x.signals, label }; }),
    rows: d.rows, samples: d.samples.map(([a, ch, t, v]) => [devId(a), ch, t, v]),
    pieces: d.pieces.map(p => ({ ...p, ...(full ? {} : PUBLIC_PIECE_BLANK), id: pid.get(p.id), cook_id: 0, probes: p.probes.map(probe(pid.get(p.id))), past_probes: (p.past_probes || []).map(probe(pid.get(p.id))) })),
    notes: words ? d.notes.map((n, i) => ({ ...n, id: i + 1 })) : [], events: full ? d.events.filter(e => quiet(e.text)).map((e, i) => ({ ...e, id: i + 1 })) : [],
    setpoints: d.setpoints.map((p, i) => ({ ...p, id: i + 1 })), setpointStats: d.setpointStats,
    smoker: d.smoker ? { active: 1, name: d.smoker.name, list: [{ id: 1, name: d.smoker.name }], profile: full ? d.smoker.profile : [] } : null,
    cutProfiles: d.cutProfiles, pinRequired: false,
  };
}
// A replay that came from another site is rebuilt value by value before a page here draws it. Words are kept only under
// the keys that hold words (the pages escape those); anything else has to be a number, a yes or no, or a short plain token.
const REPLAY_TEXT = new Set(['title', 'name', 'text', 'outcome', 'next_time', 'review', 'summary', 'notes', 'label', 'cut', 'rub', 'binder', 'brine', 'injection', 'spritz', 'sauce', 'seasoned_when', 'wrap_plan', 'by', 'note']);
function cleanReplay(v, key = '', depth = 0) {
  if (v == null || typeof v === 'boolean') return v ?? null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return REPLAY_TEXT.has(key) ? v.slice(0, 6000) : /^[\w .,:+\/-]{0,80}$/.test(v) ? v : null;
  if (depth > 6) return null;
  if (Array.isArray(v)) return v.slice(0, 30000).map(x => cleanReplay(x, key, depth + 1));
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => /^[\w -]{1,40}$/.test(k)).slice(0, 200).map(([k, x]) => [k, cleanReplay(x, k, depth + 1)]));
  return null;
}
// A friend's shared cook, fetched from their site when it is opened in the Past Cook view. One request.
async function feedReplay(env, friendId, uid) {
  const f = await feedFriend(env, friendId);
  if (!UID.test(uid || '')) throw Error('That cook was not found.');
  const d = cleanReplay(await bridgeCall(f, 'GET', '/bridge/v1/replay/' + uid, undefined, 15000));
  if (!d || !d.cook || !Array.isArray(d.rows) || !Array.isArray(d.samples) || !Array.isArray(d.pieces)) throw Error(f.name + '\'s Smoke Book runs an older version that cannot show the whole cook yet.');
  for (const k of ['notes', 'events', 'setpoints', 'devices']) if (!Array.isArray(d[k])) d[k] = [];
  d.cook.id = 0; d.pinRequired = false;
  d.shared = { kind: 'friend', name: f.name, back: '/feed#cook-' + f.id + '-' + uid, home: '/feed' };
  return d;
}
// ---------- private links with a PIN ----------
// For someone with no Smoke Book of their own: a link to one cook or one recipe, plus a six digit PIN.
// The link works for that one thing only, five wrong PINs start a wait, and the owner can turn it off.
const SHARE_TRIES = 5, SHARE_WAIT = 15 * 60000;
async function shareTarget(env, kind, id) {
  if (kind !== 'cook' && kind !== 'recipe') throw Error('Only a cook or a recipe can be shared.');
  const row = kind === 'cook'
    ? await env.DB.prepare('SELECT c.id,c.title,c.ended_at,s.visibility,s.uid,s.detail FROM cooks c LEFT JOIN cook_shares s ON s.cook_id=c.id WHERE c.id=?').bind(id).first()
    : await env.DB.prepare('SELECT id,title,visibility,uid FROM recipes WHERE id=?').bind(id).first();
  if (!row) throw Error(kind === 'cook' ? 'That cook was not found.' : 'That recipe was not found.');
  return row;
}
// Everything the Share page shows for one cook or recipe.
async function shareState(env, kind, id) {
  const t = await shareTarget(env, kind, id);
  const link = await env.DB.prepare('SELECT token,pin,opens,opened_at,created_at FROM share_links WHERE kind=? AND ref=?').bind(kind, id).first();
  return { kind, id, title: t.title, visibility: t.visibility || 'private', uid: t.visibility === 'public' ? t.uid : null, detail: !!t.detail, link: link || null, by: (await cookbookProfile(env)).name || '' };
}
async function createShareLink(env, kind, id) {
  await shareTarget(env, kind, id);
  const pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  await env.DB.prepare('INSERT OR IGNORE INTO share_links(token,kind,ref,pin,created_at) VALUES(?,?,?,?,?)').bind(recipeUid(), kind, id, pin, Date.now()).run();
  return shareState(env, kind, id);
}
async function removeShareLink(env, kind, id) {
  await env.DB.prepare('DELETE FROM share_links WHERE kind=? AND ref=?').bind(kind, id).run();
  return shareState(env, kind, id);
}
// A visitor opening a private link. view 'replay' asks for the whole cook (the full Past Cook view).
async function openShareLink(env, token, pin, view) {
  const gone = { status: 404, body: { error: 'That link is not on any more. Ask for a new one.' } };
  if (!UID.test(token || '')) return gone;
  const l = await env.DB.prepare('SELECT * FROM share_links WHERE token=?').bind(token).first();
  if (!l) return gone;
  const now = Date.now();
  if (l.locked_until && now < l.locked_until) return { status: 429, body: { error: 'Too many wrong tries. Try again at ' + tstr(l.locked_until) + '.' } };
  if (!sameText(String(pin ?? ''), l.pin)) {
    const n = l.tries + 1, lock = n >= SHARE_TRIES;
    await env.DB.prepare('UPDATE share_links SET tries=?,locked_until=? WHERE token=?').bind(lock ? 0 : n, lock ? now + SHARE_WAIT : null, token).run();
    return lock ? { status: 429, body: { error: 'Too many wrong tries. Try again at ' + tstr(now + SHARE_WAIT) + '.' } } : { status: 401, body: { error: 'That PIN did not work.', tries_left: SHARE_TRIES - n, pin: true } };
  }
  await env.DB.prepare('UPDATE share_links SET tries=0,locked_until=NULL,opens=opens+1,opened_at=? WHERE token=?').bind(now, token).run();
  const by = (await cookbookProfile(env)).name || '';
  let body = null;
  if (l.kind === 'recipe') body = await recipePublicBody(env, l.ref);
  else if (view === 'replay') { body = await replayBody(env, l.ref, true); if (body) body.shared = { kind: 'public', name: by, back: '/public#s-' + token, home: '/public#s-' + token }; }
  else { const c = await env.DB.prepare('SELECT * FROM cooks WHERE id=?').bind(l.ref).first(); body = c && await cookBody(env, c, null, true); }
  return body ? { status: 200, body: { kind: l.kind, by, ...body } } : gone;
}
// The public copy is the same for every visitor, so it is kept for five minutes: a busy public page costs no extra reads.
const publicReplayCache = new WeakMap();
async function publicReplay(env, uid) {
  const m = publicReplayCache.get(env.DB) || new Map(); publicReplayCache.set(env.DB, m);
  const hit = m.get(uid); if (hit && Date.now() - hit.at < 5 * 60000) return hit.d;
  const d = await sharedReplay(env, uid, ['public'], false);
  if (d) d.shared = { kind: 'public', name: d.by, back: '/public#c-' + uid, home: '/public' };
  if (m.size > 20) m.clear();
  m.set(uid, { at: Date.now(), d });
  return d;
}
// One small ping to some friends. Their site only lights a badge; it does not fetch anything.
async function pingFriends(env, friends, text) {
  await Promise.all(friends.map(f => bridgeCall(f, 'POST', '/bridge/v1/ping', { text: String(text).slice(0, 120) }).catch(() => null)));
}
async function announceShare(env, text) {
  await pingFriends(env, (await env.DB.prepare("SELECT * FROM friends WHERE status='connected'").all()).results, text);
}
// Everyone who has liked or commented on a post, except one person: they are told there is something new on it.
async function pingThread(env, kind, uid, except, text) {
  const ids = new Set([...(await env.DB.prepare('SELECT DISTINCT friend_id FROM comments WHERE kind=? AND item_uid=?').bind(kind, uid).all()).results,
    ...(await env.DB.prepare('SELECT friend_id FROM likes WHERE kind=? AND uid=?').bind(kind, uid).all()).results].map(r => r.friend_id).filter(id => id && id !== except));
  if (!ids.size) return;
  await pingFriends(env, (await env.DB.prepare("SELECT * FROM friends WHERE status='connected'").all()).results.filter(f => ids.has(f.id)), text);
}

// ---------- the feed on this site ----------
// A thread as another site sent it: trimmed, and with only safe photo addresses kept.
function cleanThread(t) {
  const person = p => ({ name: profileText(p?.name, 60) || 'Friend', photo: cleanPhotoUrl(p?.photo), avatar: guyNumber(p?.avatar) });
  const comments = (Array.isArray(t?.comments) ? t.comments : []).filter(c => UID.test(c?.uid || '')).slice(-THREAD_MAX)
    .map(c => ({ uid: c.uid, parent: UID.test(c.parent || '') ? c.parent : null, ...person(c), text: String(c.text || '').slice(0, COMMENT_MAX), at: Number(c.at) || 0, mine: !!c.mine, owner: !!c.owner }));
  const likes = (Array.isArray(t?.likes) ? t.likes : []).slice(0, 100).map(l => ({ ...person(l), mine: !!l.mine }));
  return { likes, liked: likes.some(l => l.mine), comments };
}
async function storeThread(env, friendId, kind, uid, thread) {
  const row = await env.DB.prepare('SELECT data FROM feed_items WHERE friend_id=? AND kind=? AND uid=?').bind(friendId, kind, uid).first();
  if (!row) return;
  let data = {}; try { data = JSON.parse(row.data); } catch {}
  await env.DB.prepare('UPDATE feed_items SET data=?,liked=? WHERE friend_id=? AND kind=? AND uid=?').bind(JSON.stringify({ ...data, likes: thread.likes, comments: thread.comments }).slice(0, 60000), thread.liked ? 1 : 0, friendId, kind, uid).run();
}
async function refreshFeed(env, origin) {
  const friends = (await env.DB.prepare("SELECT * FROM friends WHERE status='connected'").all()).results, now = Date.now();
  const results = await Promise.all(friends.map(async f => {
    try {
      const feed = await bridgeCall(f, 'GET', '/bridge/v1/feed');
      const items = (Array.isArray(feed.items) ? feed.items : []).slice(0, 60).filter(i => KINDS.includes(i?.kind) && UID.test(i.uid || ''));
      const keep = new Set(items.map(i => i.kind + ':' + i.uid));
      const old = (await env.DB.prepare('SELECT kind,uid FROM feed_items WHERE friend_id=?').bind(f.id).all()).results;
      const p = feed.profile || {}, photo = UID.test(p.photo?.uid || '') ? p.photo : null;
      const st = p.stats && typeof p.stats === 'object' ? Object.fromEntries(['cooks', 'hours', 'pounds', 'pieces', 'longest_hours', 'avg_rating', 'recipes'].map(k => [k, Number(p.stats[k]) || 0]).concat([['top_cut', profileText(p.stats.top_cut, 30)]])) : null;
      await env.DB.batch([
        ...old.filter(o => !keep.has(o.kind + ':' + o.uid)).map(o => env.DB.prepare('DELETE FROM feed_items WHERE friend_id=? AND kind=? AND uid=?').bind(f.id, o.kind, o.uid)),
        ...items.map(i => { const t = cleanThread(i); return env.DB.prepare('INSERT INTO feed_items(friend_id,kind,uid,title,data,at,liked) VALUES(?,?,?,?,?,?,?) ON CONFLICT(friend_id,kind,uid) DO UPDATE SET title=excluded.title,data=excluded.data,at=excluded.at,liked=excluded.liked')
          .bind(f.id, i.kind, i.uid, String(i.title || '').slice(0, 200), JSON.stringify({ ...(i.data || {}), likes: t.likes, comments: t.comments }).slice(0, 60000), Number(i.at) || now, t.liked ? 1 : 0); }),
        env.DB.prepare('UPDATE friends SET badge=0,badge_text=NULL,refreshed_at=?,error=NULL,name=?,photo=?,photo_v=?,avatar=?,profile=? WHERE id=?')
          .bind(now, profileText(feed.name || p.name, 60) || f.name, photo?.uid || null, Number(photo?.v) || null, guyNumber(p.avatar), JSON.stringify({ bio: profileText(p.bio, 200), place: profileText(p.place, 60), cooker: profileText(p.cooker, 60), stats: st }), f.id),
      ]);
      badgeCache.delete(env.DB);
      return { name: f.name, ok: true, items: items.length };
    } catch (e) {
      await env.DB.prepare('UPDATE friends SET error=? WHERE id=?').bind(String(e.message).slice(0, 200), f.id).run();
      return { name: f.name, ok: false, error: e.message };
    }
  }));
  return { ok: true, friends: results, feed: await feedView(env, origin) };
}
// What the Friends page shows. Reads this site's own database only: opening the page calls nobody.
async function feedView(env, origin = '') {
  const friends = await listFriends(env), me = await myProfile(env, origin);
  const theirs = (await env.DB.prepare('SELECT * FROM feed_items ORDER BY at DESC LIMIT 120').all()).results.map(i => {
    let data = {}; try { data = JSON.parse(i.data); } catch {}
    const { likes = [], comments = [], ...rest } = data, f = friends.find(x => x.id === i.friend_id);
    return { friend_id: i.friend_id, friend: f?.name || 'Friend', photo: f?.photo || null, avatar: f?.avatar || 0, site: f?.url || null, kind: i.kind, uid: i.uid, title: i.title, at: i.at, data: rest, likes, liked: !!i.liked, comments, saved_recipe_id: i.saved_recipe_id };
  });
  // This cook's own posts sit in the same feed, so they can read and answer what friends said.
  const ids = new Map((await env.DB.prepare("SELECT id,uid FROM recipes WHERE visibility IN ('friends','public')").all()).results.map(r => [r.uid, r.id]));
  const cookIds = new Map((await env.DB.prepare("SELECT cook_id,uid FROM cook_shares WHERE visibility IN ('friends','public')").all()).results.map(r => [r.uid, r.cook_id]));
  const mine = (await sharedItems(env, ['friends', 'public'], 60, 0, origin)).map(i => ({ friend_id: 0, friend: me.name || 'You', photo: me.photo, avatar: me.avatar, site: origin, ...i, saved_recipe_id: null, own_recipe_id: i.kind === 'recipe' ? ids.get(i.uid) || null : null, own_cook_id: i.kind === 'cook' ? cookIds.get(i.uid) || null : null }));
  const fresh = ((await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE seen=0').first())?.n || 0) + ((await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE seen=0').first())?.n || 0);
  if (fresh) await env.DB.batch([env.DB.prepare('UPDATE likes SET seen=1 WHERE seen=0'), env.DB.prepare('UPDATE comments SET seen=1 WHERE seen=0')]);
  badgeCache.delete(env.DB);
  const ideas = (await env.DB.prepare('SELECT id,text,visibility,at FROM ideas ORDER BY at DESC LIMIT 100').all()).results;
  const cooks = (await env.DB.prepare('SELECT c.id,c.title,c.started_at,c.ended_at,s.visibility,s.uid,s.detail FROM cooks c LEFT JOIN cook_shares s ON s.cook_id=c.id ORDER BY c.started_at DESC LIMIT 30').all()).results;
  return { name: me.name, me, like: LIKE_NAME, friends, items: [...theirs, ...mine].sort((a, b) => b.at - a.at), new_activity: fresh, ideas, cooks };
}
// The count is remembered for five minutes, so showing the badge on the dashboard adds no reads to a page refresh.
const badgeCache = new WeakMap();
async function friendBadge(env) {
  const hit = badgeCache.get(env.DB);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.n;
  const r = await env.DB.prepare("SELECT COALESCE(SUM(badge),0) AS n FROM friends WHERE status='connected'").first();
  const x = await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE seen=0').first(), y = await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE seen=0 AND friend_id<>0').first();
  const n = (r?.n || 0) + (x?.n || 0) + (y?.n || 0);
  badgeCache.set(env.DB, { at: Date.now(), n });
  return n;
}
async function feedFriend(env, id) {
  const f = await env.DB.prepare("SELECT * FROM friends WHERE id=? AND status='connected'").bind(id).first();
  if (!f) throw Error('That friend is not connected.');
  return f;
}
// Open one shared thing in full. One request to that friend, made when it is tapped.
async function feedItem(env, friendId, kind, uid) {
  if (!UID.test(uid || '') || !['recipe', 'cook'].includes(kind)) throw Error('That item was not found.');
  if (!friendId && kind === 'cook') { const c = await sharedCook(env, uid, ['friends', 'public']); if (!c) throw Error('That cook is not shared any more.'); return { friend: (await cookbookProfile(env)).name || 'You', kind, ...c }; }
  const f = await feedFriend(env, friendId);
  const got = await bridgeCall(f, 'GET', '/bridge/v1/' + kind + '/' + uid);
  if (kind === 'cook') return { friend: f.name, kind, ...got };
  const body = cleanRecipe(got.recipe), book = await smokerBook(env), smoker = activeSmoker(book);
  const row = await env.DB.prepare('SELECT saved_recipe_id FROM feed_items WHERE friend_id=? AND kind=? AND uid=?').bind(f.id, 'recipe', uid).first();
  // The dial hints are this site's own: a friend's recipe is shown with what to set on the smoker here.
  return { friend: f.name, friend_id: f.id, kind, uid, title: body.title, version: Number(got.version) || 1, recipe: body, card: recipeCard(body), photo: got.photo ? f.url + '/recipe-photo/' + uid + '?v=' + Number(got.photo) : null,
    smoker: smoker.name, dials: body.steps.map(s => s.cooker === 'Smoker' && s.cook_temp != null ? dialFor(smoker.profile, s.cook_temp) : null), saved_recipe_id: row?.saved_recipe_id || null };
}
// Save a friend's recipe into this cookbook. It keeps their name; later edits here are this cook's own take on it.
async function saveFromFriend(env, friendId, uid) {
  const it = await feedItem(env, friendId, 'recipe', uid);
  if (it.saved_recipe_id && await env.DB.prepare('SELECT id FROM recipes WHERE id=?').bind(it.saved_recipe_id).first()) return { ...(await getRecipe(env, it.saved_recipe_id)), existing: true };
  const f = await feedFriend(env, friendId);
  const saved = await saveRecipe(env, { recipe: it.recipe, changed: 'Saved from ' + f.name + '\'s Smoke Book (their version ' + it.version + ').', origin: { name: f.name, uid, version: it.version } });
  await env.DB.prepare('UPDATE feed_items SET saved_recipe_id=? WHERE friend_id=? AND kind=? AND uid=?').bind(saved.id, friendId, 'recipe', uid).run();
  return saved;
}
const commentText = t => String(t ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, COMMENT_MAX);
// A reply hangs under a top comment. A reply to a reply joins the same top comment, so threads stay one level deep.
async function commentParent(env, kind, uid, parent) {
  if (!parent) return null;
  const p = UID.test(parent) ? await env.DB.prepare('SELECT uid,parent FROM comments WHERE uid=? AND kind=? AND item_uid=?').bind(parent, kind, uid).first() : null;
  if (!p) throw Error('That comment is gone.');
  return p.parent || p.uid;
}
// Write a comment on one of this site's own posts. who is the friend's id, or 0 for the owner.
async function addComment(env, kind, uid, who, text, parent) {
  const title = await sharedTitle(env, kind, uid);
  if (title == null) throw Error('That is not shared any more.');
  const t = commentText(text); if (!t) throw Error('Type a comment first.');
  if (((await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE kind=? AND item_uid=?').bind(kind, uid).first())?.n || 0) >= THREAD_MAX) throw Error('That thread is full.');
  await env.DB.prepare('INSERT INTO comments(uid,kind,item_uid,friend_id,parent,text,at,seen) VALUES(?,?,?,?,?,?,?,?)').bind(recipeUid(), kind, uid, who, await commentParent(env, kind, uid, parent), t, Date.now(), who ? 0 : 1).run();
  badgeCache.delete(env.DB);
  return title;
}
// A smoke ring, a comment or a reply on something in the feed. friendId 0 means one of this site's own posts.
async function likeItem(env, origin, friendId, kind, uid, on) {
  if (!friendId) throw Error('That one is yours. Friends give it a ' + LIKE_NAME + '.');
  const f = await feedFriend(env, friendId);
  const thread = cleanThread(await bridgeCall(f, 'POST', '/bridge/v1/like', { kind, uid, on: !!on, me: await meCard(env) }));
  await storeThread(env, friendId, kind, uid, thread);
  return { ok: true, ...thread };
}
async function commentItem(env, origin, ctx, friendId, kind, uid, text, parent) {
  if (!friendId) {
    const title = await addComment(env, kind, uid, 0, text, parent);
    const job = pingThread(env, kind, uid, 0, 'replied on "' + title + '"').catch(() => null); if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
    return { ok: true, ...(await threadOf(env, kind, uid, 0, origin)) };
  }
  const f = await feedFriend(env, friendId);
  if (!commentText(text)) throw Error('Type a comment first.');
  const thread = cleanThread(await bridgeCall(f, 'POST', '/bridge/v1/comment', { kind, uid, text: commentText(text), parent: parent || null, me: await meCard(env) }));
  await storeThread(env, friendId, kind, uid, thread);
  return { ok: true, ...thread };
}
// Take a comment back. On your own post you can remove anyone's; on a friend's post only your own.
async function deleteComment(env, origin, friendId, kind, uid, comment) {
  if (!friendId) {
    await env.DB.prepare('DELETE FROM comments WHERE (uid=? OR parent=?) AND kind=? AND item_uid=?').bind(String(comment), String(comment), kind, uid).run();
    return { ok: true, ...(await threadOf(env, kind, uid, 0, origin)) };
  }
  const f = await feedFriend(env, friendId);
  const thread = cleanThread(await bridgeCall(f, 'POST', '/bridge/v1/comment/delete', { kind, uid, comment }));
  await storeThread(env, friendId, kind, uid, thread);
  return { ok: true, ...thread };
}

// ---------- requests from a friend's site ----------
async function bridgeRoute(req, env, url, ctx) {
  const p = url.pathname, text = req.method === 'POST' ? await req.text() : '';
  if (text.length > 20000) return json({ error: 'Too much.' }, 413);
  await ensureSchema(env);
  const accept = p === '/bridge/v1/accept';
  const f = await bridgeAuth(req, env, url, text, accept);
  badgeCache.delete(env.DB);
  if (!f) return json({ error: NOT_FRIEND }, 403);
  let body = {}; if (text) { try { body = JSON.parse(text); } catch { return json({ error: 'Bad request.' }, 400); } }
  const later = job => { const j = job.catch(() => null); if (ctx && ctx.waitUntil) ctx.waitUntil(j); return j; };
  // Whoever writes tells us their current name and photo, so their comments show the right face.
  if (body.me && !accept) {
    const ph = UID.test(body.me.photo?.uid || '') ? body.me.photo : null, name = profileText(body.me.name, 60) || f.name;
    if (name !== f.name || (ph?.uid || null) !== f.photo || (Number(ph?.v) || null) !== f.photo_v || guyNumber(body.me.avatar) !== guyNumber(f.avatar)) await env.DB.prepare('UPDATE friends SET name=?,photo=?,photo_v=?,avatar=? WHERE id=?').bind(name, ph?.uid || null, Number(ph?.v) || null, guyNumber(body.me.avatar), f.id).run();
    f.name = name;
  }
  if (accept && req.method === 'POST') {
    if (f.status !== 'pending') return json({ error: 'That invite was already used.' }, 403);
    if (Date.now() - f.created_at > INVITE_DAYS * 864e5) return json({ error: 'That invite is more than ' + INVITE_DAYS + ' days old. Ask for a new one.' }, 403);
    let their; try { their = friendUrl(body.url); } catch (e) { return json({ error: e.message }, 400); }
    const name = profileText(body.name, 60) || f.name, ph = UID.test(body.me?.photo?.uid || '') ? body.me.photo : null;
    await env.DB.prepare("UPDATE friends SET status='connected',url=?,name=?,photo=?,photo_v=?,avatar=?,badge=1,badge_text=? WHERE id=?").bind(their, name, ph?.uid || null, Number(ph?.v) || null, guyNumber(body.me?.avatar), name + ' accepted your invite.', f.id).run();
    await logEvent(env, name + ' connected their Smoke Book');
    return json({ ok: true, name: (await cookbookProfile(env)).name });
  }
  const origin = url.origin;
  if (p === '/bridge/v1/feed' && req.method === 'GET') {
    const me = await myProfile(env), ph = await myPhoto(env);
    return json({ format: BRIDGE_FORMAT, name: me.name, profile: { name: me.name, bio: me.bio, place: me.place, cooker: me.cooker, avatar: me.avatar, photo: ph ? { uid: ph.uid, v: ph.updated_at } : null, stats: me.stats }, items: await sharedItems(env, ['friends', 'public'], 60, f.id, origin) });
  }
  if (p.startsWith('/bridge/v1/recipe/') && req.method === 'GET') {
    const row = await env.DB.prepare("SELECT id FROM recipes WHERE uid=? AND visibility IN ('friends','public')").bind(p.slice(18)).first();
    const r = row && await getRecipe(env, row.id);
    return r ? json({ format: BRIDGE_FORMAT, uid: r.uid, version: r.version, photo: r.photo, recipe: r.recipe }) : json({ error: 'That recipe is not shared any more.' }, 404);
  }
  if (p.startsWith('/bridge/v1/cook/') && req.method === 'GET') { const c = await sharedCook(env, p.slice(16), ['friends', 'public']); return c ? json(c) : json({ error: 'That cook is not shared any more.' }, 404); }
  if (p.startsWith('/bridge/v1/replay/') && req.method === 'GET') { const c = await sharedReplay(env, p.slice(18), ['friends', 'public'], true); return c ? json(c) : json({ error: 'That cook is not shared any more.' }, 404); }
  if (req.method === 'POST' && ['/bridge/v1/like', '/bridge/v1/comment', '/bridge/v1/comment/delete'].includes(p)) {
    const kind = body.kind, uid = body.uid, title = await sharedTitle(env, kind, uid);
    if (title == null) return json({ error: 'That is not shared any more.' }, 404);
    if (p === '/bridge/v1/like') {
      if (body.on) await env.DB.prepare('INSERT OR IGNORE INTO likes(kind,uid,friend_id,at,seen) VALUES(?,?,?,?,0)').bind(kind, uid, f.id, Date.now()).run();
      else await env.DB.prepare('DELETE FROM likes WHERE kind=? AND uid=? AND friend_id=?').bind(kind, uid, f.id).run();
    } else if (p === '/bridge/v1/comment') {
      try { await addComment(env, kind, uid, f.id, body.text, body.parent); } catch (e) { return json({ error: e.message }, 400); }
      // The others in the conversation get one small ping. The owner sees it on their own badge.
      later(pingThread(env, kind, uid, f.id, 'has a new comment on "' + title + '"'));
    } else {
      // Only your own comment, and the replies under it go with it.
      const c = UID.test(body.comment || '') ? await env.DB.prepare('SELECT uid FROM comments WHERE uid=? AND kind=? AND item_uid=? AND friend_id=?').bind(body.comment, kind, uid, f.id).first() : null;
      if (!c) return json({ error: 'That comment is not yours to remove.' }, 403);
      await env.DB.prepare('DELETE FROM comments WHERE uid=? OR parent=?').bind(c.uid, c.uid).run();
    }
    return json(await threadOf(env, kind, uid, f.id, origin));
  }
  if (p === '/bridge/v1/ping' && req.method === 'POST') {
    await env.DB.prepare('UPDATE friends SET badge=MIN(badge+1,99),badge_text=? WHERE id=?').bind(f.name + ' ' + (profileText(body.text, 120) || 'shared something new') + '.', f.id).run();
    return json({ ok: true });
  }
  return json({ error: 'Not found.' }, 404);
}
