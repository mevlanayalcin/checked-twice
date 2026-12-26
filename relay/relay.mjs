// Gmail read-only relay for Checked Twice.
// Holds the Gmail OAuth token off the Sprite; exposes fixed read-only endpoints behind a bearer secret.
// Logs contain no message bodies. Gmail API calls are throttled (Total Query Cost quota).
import http from 'node:http';
import fs from 'node:fs';

const PORT = Number(process.env.RELAY_PORT || 8787);
const HOST = process.env.RELAY_HOST || '127.0.0.1';
const SECRET = process.env.RELAY_SECRET || '';
const CRED_PATH = process.env.GMAIL_CREDENTIALS || '/home/ubuntu/hackmas/relay/gmail.json';
const MAX_BODY_CHARS = 8000;

if (!SECRET) { console.error('RELAY_SECRET missing'); process.exit(1); }
const creds = JSON.parse(fs.readFileSync(CRED_PATH, 'utf8'));

let tokenCache = { token: '', exp: 0 };
async function accessToken() {
  if (tokenCache.token && Date.now() < tokenCache.exp - 60000) return tokenCache.token;
  const body = new URLSearchParams({
    client_id: creds.client_id, client_secret: creds.client_secret,
    refresh_token: creds.refresh_token, grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body });
  if (!res.ok) throw new Error(`oauth ${res.status}`);
  const j = await res.json();
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

// Simple token-bucket: each message.get costs ~5 quota units, limit 250 units/min/user.
// Pace GET calls to <= 40 per minute (200 units) with a small burst.
let tokens = 10;
const MAX_TOKENS = 12;
let lastRefill = Date.now();
async function pace() {
  for (;;) {
    const now = Date.now();
    const add = ((now - lastRefill) / 60000) * 40;
    if (add > 0) { tokens = Math.min(MAX_TOKENS, tokens + add); lastRefill = now; }
    if (tokens >= 1) { tokens -= 1; return; }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function gapi(path, { isGet = false, retries = 4 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (isGet) await pace();
    const tok = await accessToken();
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    if (res.status === 403 && /quota|rate/i.test(text) && attempt < retries) {
      await new Promise((r) => setTimeout(r, 15000 * (attempt + 1)));
      continue;
    }
    throw new Error(`gmail ${res.status}: ${text.slice(0, 140)}`);
  }
  throw new Error('gmail quota retries exhausted');
}

function b64(s) { return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }

function extractText(payload) {
  const parts = [];
  (function walk(p) {
    if (!p) return;
    const mt = p.mimeType || '';
    if (mt === 'text/plain' && p.body?.data) parts.push(b64(p.body.data));
    else if (mt === 'text/html' && p.body?.data && parts.length === 0) {
      parts.push(b64(p.body.data).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' '));
    }
    for (const c of p.parts || []) walk(c);
  })(payload);
  return parts.join('\n').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function parseMessage(m, { withBody = true } = {}) {
  const hdr = {};
  for (const h of m.payload?.headers || []) hdr[h.name.toLowerCase()] = h.value;
  const body = withBody ? extractText(m.payload).slice(0, MAX_BODY_CHARS) : '';
  return {
    id: m.id, threadId: m.threadId, date: hdr.date || '', to: hdr.to || '', from: hdr.from || '',
    subject: hdr.subject || '', snippet: m.snippet || '', body,
  };
}

const listCache = new Map();
const msgCache = new Map();
async function getMessageCached(id) {
  const hit = msgCache.get(id);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.msg;
  const m = await gapi(`/messages/${id}?format=full`, { isGet: true });
  const parsed = parseMessage(m);
  msgCache.set(id, { at: Date.now(), msg: parsed });
  return parsed;
}
async function listIds(q, max = 500) {
  const hit = listCache.get(q);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ids;
  const ids = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ q, maxResults: '500' });
    if (pageToken) params.set('pageToken', pageToken);
    const r = await gapi(`/messages?${params}`);
    for (const m of r.messages || []) ids.push(m.id);
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < max);
  listCache.set(q, { at: Date.now(), ids });
  return ids;
}

function gdate(d) { return String(d || '').replace(/-/g, '/'); }

async function handle(url, res) {
  const p = url.pathname;
  if (p === '/healthz') return send(res, 200, { ok: true });
  if (p === '/ids') {
    const q = (url.searchParams.get('q') || '').slice(0, 400);
    if (!q.trim()) return send(res, 400, { error: 'q required' });
    const ids = await listIds(q);
    return send(res, 200, { q, total: ids.length, ids });
  }
  if (p === '/get') {
    const id = url.searchParams.get('id') || '';
    if (!/^[a-f0-9]{10,24}$/i.test(id)) return send(res, 400, { error: 'bad id' });
    return send(res, 200, await getMessageCached(id));
  }
  if (p === '/sent') {
    const after = gdate(url.searchParams.get('after') || '2026-01-01');
    const before = gdate(url.searchParams.get('before') || '2027-01-01');
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 100)));
    const page = Math.max(0, Number(url.searchParams.get('page') || 0));
    const ids = await listIds(`in:sent after:${after} before:${before}`);
    const slice = ids.slice(page * limit, page * limit + limit);
    const messages = [];
    for (const id of slice) messages.push(await getMessageCached(id));
    return send(res, 200, { total: ids.length, page, limit, hasMore: (page + 1) * limit < ids.length, messages });
  }
  if (p === '/thread') {
    const id = url.searchParams.get('id') || '';
    if (!/^[a-f0-9]{6,24}$/i.test(id)) return send(res, 400, { error: 'bad id' });
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const t = await gapi(`/threads/${id}?format=full`);
    return send(res, 200, { id, messages: (t.messages || []).slice(0, limit).map((m) => parseMessage(m)) });
  }
  if (p === '/search') {
    const q = (url.searchParams.get('q') || '').slice(0, 300);
    if (!q.trim()) return send(res, 400, { error: 'q required' });
    const after = url.searchParams.get('after');
    const before = url.searchParams.get('before');
    let full = q;
    if (after) full += ` after:${gdate(after)}`;
    if (before) full += ` before:${gdate(before)}`;
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit') || 15)));
    const ids = (await listIds(full, 200)).slice(0, limit);
    const messages = [];
    for (const id of ids) messages.push(await getMessageCached(id));
    return send(res, 200, { q: full, total: ids.length, messages });
  }
  return send(res, 404, { error: 'not found' });
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  let status = 500;
  try {
    if (req.method !== 'GET') { status = 405; return send(res, 405, { error: 'method not allowed' }); }
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${SECRET}`) { status = 401; return send(res, 401, { error: 'unauthorized' }); }
    const url = new URL(req.url, 'http://localhost');
    status = 200;
    await handle(url, res);
  } catch (e) {
    status = 500;
    if (!res.headersSent) send(res, 500, { error: String(e.message || e).slice(0, 160) });
  } finally {
    console.log(JSON.stringify({ ts: new Date().toISOString(), method: req.method, path: (req.url || '').split('?')[0], status, ms: Date.now() - t0 }));
  }
});
server.listen(PORT, HOST, () => console.log(`relay listening on ${HOST}:${PORT}`));
