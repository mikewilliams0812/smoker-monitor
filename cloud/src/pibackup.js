// Card backup: the PiFire Pi's own settings, kept on this site.
//
// Why. The grill's Pi runs from a memory card, and the owner turns the grill off at its power switch (owner, 2026-12-03),
// which can corrupt the card. The plan has two halves:
//   1. One whole-card image, made once after setup, kept on the owner's computer and cloud drive (too big for this site).
//   2. The things that change after that image (PiFire's settings.json and pelletdb.json, plus a few small files that
//      say how the Pi was set up), sent here by the link whenever they change and once a day. This file is that half.
// A dead card is then: flash the image, run pi/restore-settings.sh, which pulls the newest backup from here.
//
// How it travels. Like everything from the Pi, the link calls OUT with its PiFire address as the only credential:
//   POST /ingest/<token>/backup   {files: {name: text}, info: {...}}   (pi/smokebook_pifire.py, send_backup)
//   GET  /ingest/<token>/backup   the newest one, for pi/restore-settings.sh
// The owner sees and downloads them on Smokers > Upkeep (GET /api/pibackup/download?id=).
//
// Rules kept here:
//   - PiFire's settings can hold the owner's own notification keys, so a backup is never shown in /api/state, never in a
//     public route, never through the bridge, and the table is closed to query_db (connector.js deny list).
//   - Unchanged files are not saved twice: the same content only moves `checked_at` (one write a day).
//   - The last PIBACKUP_KEEP different backups are kept per Pi, so a bad setting can be rolled back past.
const PIBACKUP_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS pi_backups(id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL, at INTEGER NOT NULL, checked_at INTEGER NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL, info TEXT, files TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS pi_backups_source ON pi_backups(source_id, at)',
];
const PIBACKUP_KEEP = 10;
const PIBACKUP_MAX = 1500000;     // bytes of file text in one backup. D1 allows 2 MB a row; PiFire's files are about 60 KB.
const PIBACKUP_FILES = 20;
const PIBACKUP_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\/-]{0,79}$/;

// Checks what the link sent. Returns {files, info, size} or throws with words for the link's log.
function cleanBackup(body) {
  const f = body && typeof body.files === 'object' && !Array.isArray(body.files) ? body.files : null;
  if (!f) throw Error('Send {"files": {"settings.json": "..."}}.');
  const names = Object.keys(f).sort();
  if (!names.length) throw Error('No files in the backup.');
  if (names.length > PIBACKUP_FILES) throw Error(`At most ${PIBACKUP_FILES} files.`);
  const files = {};
  let size = 0;
  for (const n of names) {
    if (!PIBACKUP_NAME.test(n) || n.includes('..')) throw Error('A file name is not allowed: ' + String(n).slice(0, 80));
    if (typeof f[n] !== 'string') throw Error('Each file must be text: ' + n);
    files[n] = f[n];
    size += new TextEncoder().encode(f[n]).length;
  }
  if (size > PIBACKUP_MAX) throw Error('The backup is too big (' + Math.round(size / 1000) + ' KB, the most is ' + PIBACKUP_MAX / 1000 + ' KB).');
  const i = body.info && typeof body.info === 'object' ? body.info : {};
  const str = (v, n) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null;
  const info = { pifire: str(i.pifire, 40), link: str(i.link, 20), host: str(i.host, 60), reason: str(i.reason, 40),
    list: names.map(n => ({ name: n, size: new TextEncoder().encode(files[n]).length })) };
  return { files, info, size };
}
async function backupHash(files) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(files))));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function backupSource(env, token) {
  if (!/^[0-9a-f]{48}$/.test(token || '')) return null;
  return env.DB.prepare('SELECT id,kind,label FROM sources WHERE token_hash=?').bind(await tokenHash(token)).first();
}
// POST /ingest/<token>/backup
async function ingestBackup(env, token, body, now = Date.now()) {
  const s = await backupSource(env, token);
  if (!s) return { status: 404, error: 'Not found' };
  let b;
  try { b = cleanBackup(body); } catch (e) { return { status: 400, error: e.message }; }
  const hash = await backupHash(b.files);
  const last = await env.DB.prepare('SELECT id,hash FROM pi_backups WHERE source_id=? ORDER BY at DESC LIMIT 1').bind(s.id).first();
  if (last && last.hash === hash) {
    await env.DB.prepare('UPDATE pi_backups SET checked_at=? WHERE id=?').bind(now, last.id).run();
    return { status: 200, ok: true, stored: false, same_as: last.id };
  }
  const r = await env.DB.prepare('INSERT INTO pi_backups(source_id,at,checked_at,hash,size,info,files) VALUES(?,?,?,?,?,?,?)')
    .bind(s.id, now, now, hash, b.size, JSON.stringify(b.info), JSON.stringify(b.files)).run();
  // Keep the newest few different ones.
  await env.DB.prepare('DELETE FROM pi_backups WHERE source_id=? AND id NOT IN (SELECT id FROM pi_backups WHERE source_id=? ORDER BY at DESC LIMIT ?)').bind(s.id, s.id, PIBACKUP_KEEP).run();
  // Only the first one goes in the log: later ones follow every settings change, and the Upkeep tab lists them.
  if (!last) await logEvent(env, `${s.label}: first card backup saved`, now);
  return { status: 200, ok: true, stored: true, id: r.meta.last_row_id };
}
// GET /ingest/<token>/backup: the newest one, files and all (pi/restore-settings.sh).
async function latestBackup(env, token) {
  const s = await backupSource(env, token);
  if (!s) return { status: 404, error: 'Not found' };
  const row = await env.DB.prepare('SELECT id,at,checked_at,info,files FROM pi_backups WHERE source_id=? ORDER BY at DESC LIMIT 1').bind(s.id).first();
  if (!row) return { status: 404, error: 'No backup from this Pi yet.' };
  return { status: 200, ok: true, id: row.id, at: row.at, checked_at: row.checked_at, info: JSON.parse(row.info || '{}'), files: JSON.parse(row.files) };
}
// For the Smokers page: what is kept for one Pi, newest first. No file contents.
async function backupSummary(env, sourceId) {
  if (sourceId == null) return null;
  const rows = (await env.DB.prepare('SELECT id,at,checked_at,size,info FROM pi_backups WHERE source_id=? ORDER BY at DESC LIMIT ?').bind(sourceId, PIBACKUP_KEEP).all()).results;
  return rows.map(r => { const i = JSON.parse(r.info || '{}'); return { id: r.id, at: r.at, checked_at: r.checked_at, size: r.size, pifire: i.pifire || null, files: i.list || [] }; });
}
// GET /api/pibackup/download?id=  The owner's copy, as one file.
async function backupDownload(env, id) {
  const row = await env.DB.prepare('SELECT b.id,b.at,b.info,b.files,s.label FROM pi_backups b LEFT JOIN sources s ON s.id=b.source_id WHERE b.id=?').bind(Number(id) || 0).first();
  if (!row) return null;
  const day = new Date(row.at).toISOString().slice(0, 10);
  const body = JSON.stringify({ smoke_book_card_backup: 1, from: row.label, at: new Date(row.at).toISOString(), info: JSON.parse(row.info || '{}'), files: JSON.parse(row.files) }, null, 2);
  return new Response(body, { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="pifire-backup-${day}-${row.id}.json"`, 'cache-control': 'no-store' } });
}
