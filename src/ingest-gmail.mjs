import { GMAIL_RELAY_TOKEN, GMAIL_RELAY_URL } from './config.mjs';
import { putBlob } from './verifier.mjs';

const GMAIL_CANDIDATE_QUERY = 'in:sent after:2026/01/01 before:2027/01/01 {I will "I\'ll" "we will" "we\'ll" "will send" "will share" "will follow" "will do" "will check" "will get back" "will provide" "will prepare" "will submit" "will apply" "will update" "happy to" "tomorrow" "next week" "by Friday" "by Monday"}';

async function relay(path, params) {
  const qs = new URLSearchParams(params || {}).toString();
  const headers = { Accept: 'application/json' };
  if (GMAIL_RELAY_TOKEN) headers.Authorization = `Bearer ${GMAIL_RELAY_TOKEN}`;
  const res = await fetch(`${GMAIL_RELAY_URL}${path}${qs ? '?' + qs : ''}`, { headers });
  const text = await res.text();
  if (!res.ok) throw new Error(`relay ${res.status} ${path}: ${text.slice(0, 140)}`);
  return text ? JSON.parse(text) : null;
}

function upsertGmailSource(db, m) {
  const text = String(m.body || m.snippet || '').trim();
  const blobSha = putBlob(text);
  const meta = { type: 'email', threadId: m.threadId || '', to: m.to || '', subject: m.subject || '', date: m.date || '' };
  const exists = db.prepare('SELECT id FROM sources WHERE id = ?').get(`gm:${m.id}`);
  if (exists) {
    db.prepare('UPDATE sources SET url=?, author=?, created_at=?, text=?, blob_sha=?, meta=? WHERE id=?')
      .run(`https://mail.google.com/mail/u/0/#sent/${m.id}`, 'me', m.date || '', text, blobSha, JSON.stringify(meta), `gm:${m.id}`);
    return false;
  }
  db.prepare('INSERT INTO sources (id, kind, url, author, created_at, text, blob_sha, meta) VALUES (?,?,?,?,?,?,?,?)')
    .run(`gm:${m.id}`, 'gmail', `https://mail.google.com/mail/u/0/#sent/${m.id}`, 'me', m.date || '', text, blobSha, JSON.stringify(meta));
  return true;
}

// Fetch candidate sent messages (promise-pattern query) via the relay: ids first, then bodies.
export async function ingestGmail(db, { limit = 0, log = () => {} } = {}) {
  const idr = await relay('/ids', { q: GMAIL_CANDIDATE_QUERY });
  let ids = idr?.ids || [];
  if (limit > 0) ids = ids.slice(0, limit);
  log(`gmail candidates: ${ids.length} (total ${idr?.total ?? ids.length})`);
  let added = 0, fetched = 0, skipped = 0;
  for (const id of ids) {
    const exists = db.prepare('SELECT id FROM sources WHERE id = ?').get(`gm:${id}`);
    if (exists) { skipped++; continue; }
    try {
      const m = await relay('/get', { id });
      if (upsertGmailSource(db, m)) added++;
      fetched++;
    } catch (e) {
      log(`gmail get ${id} failed: ${String(e.message || e).slice(0, 120)}`);
    }
  }
  log(`gmail ingest: candidates=${ids.length} fetched=${fetched} added=${added} already=${skipped}`);
  return { candidates: ids.length, fetched, added };
}

export { GMAIL_CANDIDATE_QUERY };
