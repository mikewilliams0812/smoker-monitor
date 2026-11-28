// The bridge: sharing between separate Smoke Book sites. There is no hub. Two sites connect once by swapping an
// invite code, and from then on they talk straight to each other with signed requests.
//  - Nothing leaves a site on its own. Sharing is marking a recipe, a cook or an idea "Friends" (or "Public").
//  - The feed only updates when the owner presses Refresh: one request to each friend, then nothing until the next press.
//  - A stamp or a comment is one request to that friend, sent when it is tapped.
//  - Marking something Friends sends each friend one small "something new" ping, so their badge lights up. No checking in the background.
// What crosses the bridge is the small format-1 bodies only: no devices, no keys, no dial settings, no database ids.
const BRIDGE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS friends(id INTEGER PRIMARY KEY AUTOINCREMENT,pair TEXT NOT NULL UNIQUE,name TEXT NOT NULL,url TEXT,key TEXT NOT NULL,status TEXT NOT NULL,badge INTEGER NOT NULL DEFAULT 0,badge_text TEXT,created_at INTEGER NOT NULL,refreshed_at INTEGER,error TEXT)',
  // What friends have shared, as of the last Refresh. my_stamp and my_comment are what this site said back.
  'CREATE TABLE IF NOT EXISTS feed_items(friend_id INTEGER NOT NULL,kind TEXT NOT NULL,uid TEXT NOT NULL,title TEXT NOT NULL,data TEXT NOT NULL,at INTEGER NOT NULL,my_stamp TEXT,my_comment TEXT,saved_recipe_id INTEGER,PRIMARY KEY(friend_id,kind,uid))',
  // What friends said about this site's shared things.
  'CREATE TABLE IF NOT EXISTS reactions(kind TEXT NOT NULL,uid TEXT NOT NULL,friend_id INTEGER NOT NULL,stamp TEXT,comment TEXT,at INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(kind,uid,friend_id))',
  'CREATE TABLE IF NOT EXISTS cook_shares(cook_id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE,visibility TEXT NOT NULL,updated_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS ideas(id INTEGER PRIMARY KEY AUTOINCREMENT,uid TEXT NOT NULL UNIQUE,text TEXT NOT NULL,visibility TEXT NOT NULL DEFAULT \'private\',at INTEGER NOT NULL)',
];
const BRIDGE_FORMAT = 1;
const NOT_FRIEND = 'Not a friend of this Smoke Book.';
const STAMPS = ['Save me a plate', 'Smoke ring', 'Stealing this', "I'd drive over for that", 'Call for pizza'];
const INVITE_DAYS = 7, BRIDGE_SKEW = 5 * 60000, MAX_FRIENDS = 20;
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
async function bridgeCall(friend, method, path, body) {
  const time = Date.now(), text = body === undefined ? '' : JSON.stringify(body);
  let res;
  try {
    res = await fetch(friend.url + path, { method, headers: { 'content-type': 'application/json', 'x-sb-pair': friend.pair, 'x-sb-time': String(time), 'x-sb-sign': await bridgeSign(friend.key, method, path, time, text) }, body: text || undefined, signal: AbortSignal.timeout(8000), redirect: 'error' });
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
  return (await env.DB.prepare('SELECT id,name,url,status,badge,badge_text,created_at,refreshed_at,error FROM friends ORDER BY id').all()).results;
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
  await bridgeCall(friend, 'POST', '/bridge/v1/accept', { name: me, url: mine });
  await env.DB.prepare('INSERT INTO friends(pair,name,url,key,status,created_at) VALUES(?,?,?,?,?,?)').bind(friend.pair, friend.name, url, friend.key, 'connected', Date.now()).run();
  await logEvent(env, 'Connected to ' + friend.name + '\'s Smoke Book');
  return { ok: true, name: friend.name };
}
async function removeFriend(env, id) {
  const f = await env.DB.prepare('SELECT name FROM friends WHERE id=?').bind(id).first();
  if (!f) throw Error('That friend was not found.');
  await env.DB.batch([env.DB.prepare('DELETE FROM feed_items WHERE friend_id=?').bind(id), env.DB.prepare('DELETE FROM reactions WHERE friend_id=?').bind(id), env.DB.prepare('DELETE FROM friends WHERE id=?').bind(id)]);
  await logEvent(env, 'Friend removed: ' + f.name);
  return { ok: true };
}

// ---------- what this site shares ----------
async function setCookShare(env, cookId, visibility) {
  if (!RECIPE_VISIBILITY.includes(visibility)) throw Error('Choose Only you, Friends or Public.');
  const cook = await env.DB.prepare('SELECT id,title FROM cooks WHERE id=?').bind(cookId).first();
  if (!cook) throw Error('That cook was not found.');
  await env.DB.prepare('INSERT INTO cook_shares(cook_id,uid,visibility,updated_at) VALUES(?,?,?,?) ON CONFLICT(cook_id) DO UPDATE SET visibility=excluded.visibility,updated_at=excluded.updated_at').bind(cookId, recipeUid(), visibility, Date.now()).run();
  return { ok: true, id: cookId, title: cook.title, visibility };
}
async function saveIdea(env, { id = null, text, visibility = 'private' }) {
  const t = String(text || '').replace(/[ \t]+/g, ' ').trim().slice(0, 1000);
  if (!t) throw Error('Type the idea first.');
  if (!['private', 'friends'].includes(visibility)) throw Error('An idea is for only you, or for friends.');
  if (id == null) await env.DB.prepare('INSERT INTO ideas(uid,text,visibility,at) VALUES(?,?,?,?)').bind(recipeUid(), t, visibility, Date.now()).run();
  else await env.DB.prepare('UPDATE ideas SET text=?,visibility=? WHERE id=?').bind(t, visibility, id).run();
  return { ok: true, text: t, visibility };
}
// Everything this site shares at a level, newest first, each with what friends said about it.
async function sharedItems(env, levels, limit = 60) {
  const marks = levels.map(() => '?').join(',');
  const recipes = (await env.DB.prepare(`SELECT r.uid,r.title,r.version,r.card,r.updated_at,p.updated_at AS photo FROM recipes r LEFT JOIN recipe_photos p ON p.recipe_id=r.id WHERE r.visibility IN (${marks}) ORDER BY r.updated_at DESC LIMIT ?`).bind(...levels, limit).all()).results
    .map(r => { let card = {}; try { card = JSON.parse(r.card); } catch {} return { kind: 'recipe', uid: r.uid, title: r.title, at: r.updated_at, data: { ...card, version: r.version, photo: r.photo || null } }; });
  const cooks = (await env.DB.prepare(`SELECT s.uid,s.updated_at,c.id,c.title,c.started_at,c.ended_at,c.rating,c.outcome FROM cook_shares s JOIN cooks c ON c.id=s.cook_id WHERE s.visibility IN (${marks}) ORDER BY c.started_at DESC LIMIT ?`).bind(...levels, limit).all()).results;
  const pieces = cooks.length ? (await env.DB.prepare(`SELECT cook_id,name,cut,weight_lb FROM pieces WHERE cook_id IN (${cooks.map(() => '?').join(',')}) ORDER BY id`).bind(...cooks.map(c => c.id)).all()).results : [];
  const cookItems = cooks.map(c => ({ kind: 'cook', uid: c.uid, title: c.title, at: Math.max(c.updated_at, c.ended_at || c.started_at),
    data: { started_at: c.started_at, ended_at: c.ended_at, rating: c.rating, outcome: c.outcome || '', pieces: pieces.filter(p => p.cook_id === c.id).map(({ name, cut, weight_lb }) => ({ name, cut, weight_lb })) } }));
  const ideas = levels.includes('friends') ? (await env.DB.prepare("SELECT uid,text,at FROM ideas WHERE visibility='friends' ORDER BY at DESC LIMIT ?").bind(limit).all()).results
    .map(i => ({ kind: 'idea', uid: i.uid, title: i.text.slice(0, 80), at: i.at, data: { text: i.text } })) : [];
  const items = [...recipes, ...cookItems, ...ideas].sort((a, b) => b.at - a.at).slice(0, limit);
  const said = items.length ? (await env.DB.prepare('SELECT x.kind,x.uid,x.stamp,x.comment,x.at,f.name FROM reactions x JOIN friends f ON f.id=x.friend_id ORDER BY x.at LIMIT 500').all()).results : [];
  for (const it of items) it.reactions = said.filter(x => x.kind === it.kind && x.uid === it.uid).map(({ name, stamp, comment, at }) => ({ name, stamp, comment, at }));
  return items;
}
// A shared cook in full: the pieces, the notes and a graph thinned to one point every 10 minutes.
async function sharedCook(env, uid, levels, withNotes = true) {
  const s = await env.DB.prepare(`SELECT c.* FROM cook_shares s JOIN cooks c ON c.id=s.cook_id WHERE s.uid=? AND s.visibility IN (${levels.map(() => '?').join(',')})`).bind(String(uid), ...levels).first();
  if (!s) return null;
  const end = s.ended_at ?? Date.now();
  const rows = (await env.DB.prepare('SELECT MIN(ts) AS ts,c1,c2,c3,c4 FROM readings WHERE ts BETWEEN ? AND ? GROUP BY CAST((ts-?)/600000 AS INTEGER) ORDER BY ts LIMIT 400').bind(s.started_at, end, s.started_at).all()).results;
  const pieces = (await env.DB.prepare('SELECT name,cut,weight_lb,target,wrap_plan,rub,binder,brine,injection,spritz,sauce,seasoned_when,pulled_at,pulled_temp FROM pieces WHERE cook_id=? ORDER BY id').bind(s.id).all()).results;
  // Timed notes go to friends. The public page leaves them out: they are written for the cook, not for everyone.
  const notes = withNotes ? (await env.DB.prepare('SELECT ts,text FROM notes WHERE ts BETWEEN ? AND ? ORDER BY ts,id LIMIT 200').bind(s.started_at, end).all()).results : [];
  return { format: BRIDGE_FORMAT, uid, title: s.title, started_at: s.started_at, ended_at: s.ended_at, rating: s.rating, outcome: s.outcome || '', next_time: s.next_time || '', pieces, notes, rows };
}
// Tell each friend, once, that something new was shared. Their site only lights a badge; it does not fetch anything.
async function announceShare(env, text) {
  const friends = (await env.DB.prepare("SELECT * FROM friends WHERE status='connected'").all()).results;
  await Promise.all(friends.map(f => bridgeCall(f, 'POST', '/bridge/v1/ping', { text: String(text).slice(0, 120) }).catch(() => null)));
}

// ---------- the feed on this site ----------
async function refreshFeed(env) {
  const friends = (await env.DB.prepare("SELECT * FROM friends WHERE status='connected'").all()).results, now = Date.now();
  const results = await Promise.all(friends.map(async f => {
    try {
      const feed = await bridgeCall(f, 'GET', '/bridge/v1/feed');
      const items = (Array.isArray(feed.items) ? feed.items : []).slice(0, 60).filter(i => ['recipe', 'cook', 'idea'].includes(i?.kind) && /^[0-9a-f]{24}$/.test(i.uid || ''));
      const keep = new Set(items.map(i => i.kind + ':' + i.uid));
      const old = (await env.DB.prepare('SELECT kind,uid FROM feed_items WHERE friend_id=?').bind(f.id).all()).results;
      await env.DB.batch([
        ...old.filter(o => !keep.has(o.kind + ':' + o.uid)).map(o => env.DB.prepare('DELETE FROM feed_items WHERE friend_id=? AND kind=? AND uid=?').bind(f.id, o.kind, o.uid)),
        ...items.map(i => env.DB.prepare('INSERT INTO feed_items(friend_id,kind,uid,title,data,at) VALUES(?,?,?,?,?,?) ON CONFLICT(friend_id,kind,uid) DO UPDATE SET title=excluded.title,data=excluded.data,at=excluded.at')
          .bind(f.id, i.kind, i.uid, String(i.title || '').slice(0, 200), JSON.stringify({ ...(i.data || {}), reactions: (i.reactions || []).slice(0, 40) }).slice(0, 20000), Number(i.at) || now)),
        env.DB.prepare('UPDATE friends SET badge=0,badge_text=NULL,refreshed_at=?,error=NULL,name=? WHERE id=?').bind(now, String(feed.name || f.name).slice(0, 60), f.id),
      ]);
      badgeCache.delete(env.DB);
      return { name: f.name, ok: true, items: items.length };
    } catch (e) {
      await env.DB.prepare('UPDATE friends SET error=? WHERE id=?').bind(String(e.message).slice(0, 200), f.id).run();
      return { name: f.name, ok: false, error: e.message };
    }
  }));
  return { ok: true, friends: results, feed: await feedView(env) };
}
// What the Friends page shows. Reads this site's own database only: opening the page calls nobody.
async function feedView(env) {
  const friends = await listFriends(env);
  const items = (await env.DB.prepare('SELECT * FROM feed_items ORDER BY at DESC LIMIT 120').all()).results.map(i => {
    let data = {}; try { data = JSON.parse(i.data); } catch {}
    return { friend_id: i.friend_id, friend: friends.find(f => f.id === i.friend_id)?.name || 'Friend', kind: i.kind, uid: i.uid, title: i.title, at: i.at, data, my_stamp: i.my_stamp, my_comment: i.my_comment, saved_recipe_id: i.saved_recipe_id };
  });
  const mine = await sharedItems(env, ['friends', 'public']);
  const fresh = (await env.DB.prepare('SELECT COUNT(*) AS n FROM reactions WHERE seen=0').first())?.n || 0;
  if (fresh) await env.DB.prepare('UPDATE reactions SET seen=1 WHERE seen=0').run();
  badgeCache.delete(env.DB);
  const ideas = (await env.DB.prepare('SELECT id,text,visibility,at FROM ideas ORDER BY at DESC LIMIT 100').all()).results;
  const cooks = (await env.DB.prepare('SELECT c.id,c.title,c.started_at,c.ended_at,s.visibility FROM cooks c LEFT JOIN cook_shares s ON s.cook_id=c.id ORDER BY c.started_at DESC LIMIT 30').all()).results;
  return { name: (await cookbookProfile(env)).name, stamps: STAMPS, friends, items, mine, new_reactions: fresh, ideas, cooks };
}
// The count is remembered for five minutes, so showing the badge on the dashboard adds no reads to a page refresh.
const badgeCache = new WeakMap();
async function friendBadge(env) {
  const hit = badgeCache.get(env.DB);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.n;
  const r = await env.DB.prepare("SELECT COALESCE(SUM(badge),0) AS n FROM friends WHERE status='connected'").first();
  const x = await env.DB.prepare('SELECT COUNT(*) AS n FROM reactions WHERE seen=0').first();
  const n = (r?.n || 0) + (x?.n || 0);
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
  const f = await feedFriend(env, friendId);
  if (!/^[0-9a-f]{24}$/.test(uid || '') || !['recipe', 'cook'].includes(kind)) throw Error('That item was not found.');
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
// A stamp, a comment, or both, on something a friend shared. Sending an empty stamp and comment takes it back.
async function reactToFriend(env, friendId, kind, uid, stamp, comment) {
  const f = await feedFriend(env, friendId);
  const s = stamp == null || stamp === '' ? null : STAMPS.includes(stamp) ? stamp : (() => { throw Error('Choose one of the stamps.'); })();
  const c = String(comment || '').replace(/\s+/g, ' ').trim().slice(0, 300) || null;
  if (!await env.DB.prepare('SELECT 1 FROM feed_items WHERE friend_id=? AND kind=? AND uid=?').bind(friendId, kind, uid).first()) throw Error('That item is no longer in your feed. Press Refresh.');
  await bridgeCall(f, 'POST', '/bridge/v1/react', { kind, uid, stamp: s, comment: c });
  await env.DB.prepare('UPDATE feed_items SET my_stamp=?,my_comment=? WHERE friend_id=? AND kind=? AND uid=?').bind(s, c, friendId, kind, uid).run();
  return { ok: true, stamp: s, comment: c };
}

// ---------- requests from a friend's site ----------
async function bridgeRoute(req, env, url) {
  const p = url.pathname, text = req.method === 'POST' ? await req.text() : '';
  if (text.length > 20000) return json({ error: 'Too much.' }, 413);
  await ensureSchema(env);
  const accept = p === '/bridge/v1/accept';
  const f = await bridgeAuth(req, env, url, text, accept);
  badgeCache.delete(env.DB);
  if (!f) return json({ error: NOT_FRIEND }, 403);
  let body = {}; if (text) { try { body = JSON.parse(text); } catch { return json({ error: 'Bad request.' }, 400); } }
  if (accept && req.method === 'POST') {
    if (f.status !== 'pending') return json({ error: 'That invite was already used.' }, 403);
    if (Date.now() - f.created_at > INVITE_DAYS * 864e5) return json({ error: 'That invite is more than ' + INVITE_DAYS + ' days old. Ask for a new one.' }, 403);
    let their; try { their = friendUrl(body.url); } catch (e) { return json({ error: e.message }, 400); }
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || f.name;
    await env.DB.prepare("UPDATE friends SET status='connected',url=?,name=?,badge=1,badge_text=? WHERE id=?").bind(their, name, name + ' accepted your invite.', f.id).run();
    await logEvent(env, name + ' connected their Smoke Book');
    return json({ ok: true, name: (await cookbookProfile(env)).name });
  }
  if (p === '/bridge/v1/feed' && req.method === 'GET') return json({ format: BRIDGE_FORMAT, name: (await cookbookProfile(env)).name, items: await sharedItems(env, ['friends', 'public']) });
  if (p.startsWith('/bridge/v1/recipe/') && req.method === 'GET') {
    const row = await env.DB.prepare("SELECT id FROM recipes WHERE uid=? AND visibility IN ('friends','public')").bind(p.slice(18)).first();
    const r = row && await getRecipe(env, row.id);
    return r ? json({ format: BRIDGE_FORMAT, uid: r.uid, version: r.version, photo: r.photo, recipe: r.recipe }) : json({ error: 'That recipe is not shared any more.' }, 404);
  }
  if (p.startsWith('/bridge/v1/cook/') && req.method === 'GET') { const c = await sharedCook(env, p.slice(16), ['friends', 'public']); return c ? json(c) : json({ error: 'That cook is not shared any more.' }, 404); }
  if (p === '/bridge/v1/react' && req.method === 'POST') {
    const kind = ['recipe', 'cook', 'idea'].includes(body.kind) ? body.kind : null, uid = /^[0-9a-f]{24}$/.test(body.uid || '') ? body.uid : null;
    const stamp = STAMPS.includes(body.stamp) ? body.stamp : null, comment = String(body.comment || '').replace(/\s+/g, ' ').trim().slice(0, 300) || null;
    if (!kind || !uid || !(await sharedItems(env, ['friends', 'public'], 500)).some(i => i.kind === kind && i.uid === uid)) return json({ error: 'That is not shared any more.' }, 404);
    if (!stamp && !comment) await env.DB.prepare('DELETE FROM reactions WHERE kind=? AND uid=? AND friend_id=?').bind(kind, uid, f.id).run();
    else await env.DB.prepare('INSERT INTO reactions(kind,uid,friend_id,stamp,comment,at,seen) VALUES(?,?,?,?,?,?,0) ON CONFLICT(kind,uid,friend_id) DO UPDATE SET stamp=excluded.stamp,comment=excluded.comment,at=excluded.at,seen=0').bind(kind, uid, f.id, stamp, comment, Date.now()).run();
    return json({ ok: true });
  }
  if (p === '/bridge/v1/ping' && req.method === 'POST') {
    await env.DB.prepare('UPDATE friends SET badge=MIN(badge+1,99),badge_text=? WHERE id=?').bind(f.name + ' ' + (String(body.text || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'shared something new') + '.', f.id).run();
    return json({ ok: true });
  }
  return json({ error: 'Not found.' }, 404);
}
