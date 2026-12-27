import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, logEvent, getMeta, setMeta, nowIso } from './db.mjs';
import { OWNER, OWNER_PASSPHRASE, SESSION_SECRET, DEEPGRAM_TTS_URL, DEEPGRAM_API_KEY, ROOT } from './config.mjs';
import { homePage, receiptPage, rawPage, howPage, loginPage, notFoundPage } from './ui.mjs';
import { chat as defaultChat } from './llm.mjs';
import { ghGet as defaultGhGet, ghPost as defaultGhPost } from './gh.mjs';
import { sha256Hex } from './verifier.mjs';
import {
  isPublicPromise,
  projectHomePromise,
  projectReceiptForViewer,
  projectRawForViewer,
  projectSpeakForViewer,
} from './visibility.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isHttps(c) {
  return (c.req.header('x-forwarded-proto') || '').includes('https') || (c.req.header('host') || '').endsWith('.sprites.app') || (c.req.header('host') || '').includes('sslip.io');
}

function setNoStore(c) {
  c.header('Cache-Control', 'private, no-store');
  c.header('Vary', 'Cookie');
}

function lastSeen(db) {
  const a = db.prepare('SELECT MAX(ts) AS t FROM events').get()?.t;
  const b = db.prepare('SELECT MAX(finished_at) AS t FROM runs').get()?.t;
  const t = [a, b].filter(Boolean).sort().pop();
  if (!t) return 'never';
  const mins = Math.floor((Date.now() - new Date(t).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${mins % 60}m ago`;
  return `${Math.floor(h / 24)} days ago`;
}

function wakeStats(db) {
  const rows = db.prepare('SELECT ms FROM wake_samples ORDER BY ms').all().map((r) => r.ms).filter((n) => Number.isFinite(n));
  if (!rows.length) return { n: 0 };
  const n = rows.length;
  const p50 = rows[Math.floor((n - 1) / 2)];
  return { n, p50, min: rows[0], max: rows[n - 1] };
}

function summary(db) {
  const counts = {};
  for (const r of db.prepare('SELECT state, COUNT(*) AS n FROM promises GROUP BY state').all()) counts[r.state] = r.n;
  const total = db.prepare('SELECT COUNT(*) AS n FROM promises').get().n;
  const sources = db.prepare('SELECT COUNT(*) AS n FROM sources').get().n;
  const dropped = Number(getMeta(db, 'dropped_charges', '0'));
  const lastRound = db.prepare('SELECT finished_at, stats FROM runs ORDER BY id DESC LIMIT 1').get();
  return { total, counts, sources, dropped, lastRound: lastRound?.finished_at || null };
}

export function createApp(db, {
  ownerName = OWNER,
  ownerPassphrase = OWNER_PASSPHRASE,
  sessionSecret = SESSION_SECRET,
  deepgramTtsUrl = DEEPGRAM_TTS_URL,
  deepgramApiKey = DEEPGRAM_API_KEY,
  audioDir = path.join(ROOT, 'audio'),
  fetchImpl = globalThis.fetch,
  chat = defaultChat,
  ghGet = defaultGhGet,
  ghPost = defaultGhPost,
} = {}) {
  const app = new Hono();
  const authConfigured = Boolean(ownerPassphrase && sessionSecret);
  const ownerToken = authConfigured ? sha256Hex(`${sessionSecret}:owner`) : '';
  const csrfToken = sessionSecret ? sha256Hex(`${sessionSecret}:csrf`) : sha256Hex(crypto.randomBytes(16).toString('hex'));

  function isOwner(c) {
    if (!authConfigured) return false;
    const cookie = getCookie(c, 'twice_owner');
    if (!cookie) return false;
    return safeEqual(cookie, ownerToken);
  }
  function requireOwner(c) {
    if (!isOwner(c)) {
      setNoStore(c);
      return c.text('owner only', 403);
    }
    return null;
  }

  function staticFile(c, name, type) {
    const file = path.join(__dirname, 'static', name);
    if (!fs.existsSync(file)) return c.text('not found', 404);
    c.header('Content-Type', type);
    c.header('Cache-Control', 'public, max-age=60');
    return c.body(fs.readFileSync(file));
  }

  app.get('/static/knit.css', (c) => staticFile(c, 'knit.css', 'text/css; charset=utf-8'));
  app.get('/static/knit.js', (c) => staticFile(c, 'knit.js', 'text/javascript; charset=utf-8'));

  app.get('/healthz', (c) => c.text('ok'));

  app.get('/api/summary', (c) => {
    const s = summary(db);
    return c.json({ ...s, wake: wakeStats(db), lastSeen: lastSeen(db), owner: ownerName });
  });

  app.get('/wake.json', (c) => c.json(wakeStats(db)));

  app.get('/', (c) => {
    const owner = isOwner(c);
    c.header('Vary', 'Cookie');
    if (owner) c.header('Cache-Control', 'private, no-store');
    const ugly = c.req.query('ugly') === '1';
    const rows = db.prepare(`
      SELECT p.id, p.source_id, p.state, p.quote, p.created_at, p.reply_sent_at, p.reply_url, p.deadline_iso, p.deadline_raw, p.confidence,
             s.kind, s.url, s.meta
      FROM promises p JOIN sources s ON s.id = p.source_id
      ORDER BY CASE p.state WHEN 'Still owed' THEN 0 WHEN 'Broken' THEN 1 WHEN 'Open' THEN 2 WHEN 'Unclear' THEN 3 ELSE 4 END, p.created_at DESC`).all();
    const promises = rows.map((r) => projectHomePromise(r, { owner }));
    const s = summary(db);
    const html = homePage({
      promises, counts: s.counts, owner, wake: wakeStats(db), lastSeen: lastSeen(db),
      dropped: s.dropped, total: s.total, lastRound: s.lastRound, ugly,
    });
    return c.html(html);
  });

  app.get('/how', (c) => {
    const owner = isOwner(c);
    c.header('Vary', 'Cookie');
    if (owner) c.header('Cache-Control', 'private, no-store');
    return c.html(howPage({ owner, wake: wakeStats(db), lastSeen: lastSeen(db) }));
  });

  app.get('/receipt/:id', (c) => {
    const owner = isOwner(c);
    setNoStore(c);
    const p = db.prepare(`SELECT p.*, s.kind, s.url AS source_url, s.meta AS source_meta, s.blob_sha AS source_blob_sha, s.created_at AS source_created_at
      FROM promises p JOIN sources s ON s.id = p.source_id WHERE p.id = ?`).get(c.req.param('id'));
    if (!p) return c.html(notFoundPage(), 404);
    const rawEvidence = db.prepare(`SELECT e.id, e.promise_id, e.kind, e.source_id, e.quote, e.quote_sha, e.url, e.created_at,
      s.kind AS source_kind, s.url AS evidence_source_url, s.created_at AS src_date
      FROM evidence e LEFT JOIN sources s ON s.id = e.source_id
      WHERE e.promise_id = ? ORDER BY e.id`).all(p.id);
    const draft = owner ? getMeta(db, `draft:${p.id}`, '') : '';
    const view = projectReceiptForViewer({ promise: p, evidence: rawEvidence, owner, draft });
    return c.html(receiptPage({
      promise: view.promise,
      source: view.source,
      searches: view.searches,
      evidence: view.evidence,
      redactedEvidenceCount: view.redactedEvidenceCount,
      owner,
      wake: wakeStats(db),
      lastSeen: lastSeen(db),
      draft: view.draft,
      csrf: owner ? csrfToken : '',
      ugly: c.req.query('ugly') === '1',
    }));
  });

  app.get('/raw/:id', (c) => {
    const owner = isOwner(c);
    setNoStore(c);
    const p = db.prepare(`SELECT p.*, s.kind, s.url AS source_url, s.text AS source_text, s.blob_sha AS source_blob_sha, s.created_at AS source_created_at
      FROM promises p JOIN sources s ON s.id = p.source_id WHERE p.id = ?`).get(c.req.param('id'));
    if (!p) return c.html(notFoundPage(), 404);
    const view = projectRawForViewer({ promise: p, owner });
    if (!view.allowed) return c.html(rawPage({ promise: view.promise, source: null, owner: false }), 403);
    return c.html(rawPage({ promise: view.promise, source: view.source, owner }));
  });

  app.get('/login', (c) => {
    setNoStore(c);
    return c.html(loginPage({ csrf: csrfToken }));
  });

  app.post('/login', async (c) => {
    setNoStore(c);
    const body = await c.req.parseBody();
    if (!safeEqual(String(body.csrf || ''), csrfToken)) return c.html(loginPage({ error: 'Bad CSRF token.', csrf: csrfToken }), 400);
    if (authConfigured && safeEqual(String(body.passphrase || ''), ownerPassphrase)) {
      setCookie(c, 'twice_owner', ownerToken, { httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge: 60 * 60 * 24 * 30 });
      logEvent(db, 'owner_login', 'ok');
      return c.redirect('/');
    }
    logEvent(db, 'owner_login', 'fail');
    return c.html(loginPage({ error: 'Wrong passphrase.', csrf: csrfToken }), 401);
  });

  app.get('/logout', (c) => {
    setNoStore(c);
    deleteCookie(c, 'twice_owner', { path: '/' });
    return c.redirect('/');
  });

  // Make it right — draft a GitHub reply (owner only, public GitHub promises only)
  app.post('/make-right/:id', async (c) => {
    const guard = requireOwner(c); if (guard) return guard;
    setNoStore(c);
    const body = await c.req.parseBody();
    if (!safeEqual(String(body.csrf || ''), csrfToken)) return c.text('bad csrf', 400);
    const p = db.prepare(`SELECT p.*, s.kind, s.url AS source_url, s.meta AS source_meta FROM promises p JOIN sources s ON s.id = p.source_id WHERE p.id = ?`).get(c.req.param('id'));
    if (!p || !isPublicPromise(p)) return c.text('not a GitHub promise', 400);
    let meta = {};
    try { meta = JSON.parse(p.source_meta || '{}'); } catch {}
    const target = meta.repo && meta.number ? `${meta.repo}#${meta.number}` : (p.source_url || 'GitHub');
    let draft;
    try {
      draft = await chat([
        { role: 'system', content: 'You write short, honest GitHub comments for the author (Mevlana Yalcin, GitHub mevlanayalcin). No fluff, no emoji, no corporate speak. Max 360 characters. Return only the comment text.' },
        { role: 'user', content: `Write a GitHub comment to close the loop on this promise the author made on ${String(p.created_at).slice(0, 10)} at ${target}:\n"${p.quote}"\nThe promise is currently "${p.state}". Acknowledge it briefly, say what happens next or what was done, and keep it concrete.` },
      ], { maxTokens: 300, temperature: 0.4 });
      draft = String(draft || '').trim().replace(/^```.*\n?|```$/g, '').trim().slice(0, 500);
    } catch (e) {
      return c.text('draft failed: ' + String(e.message || e).slice(0, 160), 502);
    }
    setMeta(db, `draft:${p.id}`, draft);
    logEvent(db, 'make_right_draft', p.id);
    return c.redirect(`/receipt/${p.id}#make-right`);
  });

  // Approve & post the exact text as a GitHub comment (idempotent via hidden marker)
  app.post('/send-reply/:id', async (c) => {
    const guard = requireOwner(c); if (guard) return guard;
    setNoStore(c);
    const body = await c.req.parseBody();
    if (!safeEqual(String(body.csrf || ''), csrfToken)) return c.text('bad csrf', 400);
    const p = db.prepare(`SELECT p.*, s.kind, s.url AS source_url, s.meta AS source_meta FROM promises p JOIN sources s ON s.id = p.source_id WHERE p.id = ?`).get(c.req.param('id'));
    if (!p || !isPublicPromise(p)) return c.text('not a GitHub promise', 400);
    const text = String(body.text || '');
    const draft = getMeta(db, `draft:${p.id}`, '');
    if (!draft || text !== draft) return c.text('Text must exactly match the approved draft.', 400);
    let meta = {};
    try { meta = JSON.parse(p.source_meta || '{}'); } catch {}
    const { repo, number } = meta;
    if (!repo || !number) return c.text('missing repo/number', 400);
    const marker = `<!-- checked-twice:${p.id} -->`;
    const comments = await ghGet(`/repos/${repo}/issues/${number}/comments?per_page=100`);
    const already = (comments || []).find((x) => (x.body || '').includes(marker));
    if (already) {
      db.prepare('UPDATE promises SET reply_sent_at = COALESCE(reply_sent_at, ?), reply_url = COALESCE(reply_url, ?) WHERE id = ?').run(already.created_at || nowIso(), already.html_url || '', p.id);
      return c.redirect(`/receipt/${p.id}`);
    }
    const posted = await ghPost(`/repos/${repo}/issues/${number}/comments`, { body: `${text}\n\n${marker}` });
    db.prepare('UPDATE promises SET reply_sent_at = ?, reply_url = ? WHERE id = ?').run(nowIso(), posted?.html_url || '', p.id);
    logEvent(db, 'reply_sent', `${p.id} ${posted?.html_url || ''}`);
    return c.redirect(`/receipt/${p.id}`);
  });

  // Santa reads the charge aloud (Deepgram TTS through the connector gateway; audio only after a click).
  app.get('/speak/:id', async (c) => {
    const id = c.req.param('id').replace(/\.mp3$/, '');
    const owner = isOwner(c);
    c.header('Vary', 'Cookie');
    const p = db.prepare(`SELECT p.*, s.kind, s.url AS source_url FROM promises p JOIN sources s ON s.id = p.source_id WHERE p.id = ?`).get(id);
    if (!p) return c.text('not found', 404);
    if (!deepgramTtsUrl) return c.text('tts not configured', 503);
    const { isPublic, line } = projectSpeakForViewer({ promise: p, owner });
    const audioSha = sha256Hex(line).slice(0, 24);
    const audioFile = path.join(audioDir, audioSha + '.mp3');
    if (!fs.existsSync(audioFile)) {
      const headers = { 'Content-Type': 'application/json' };
      if (deepgramApiKey) headers.Authorization = `Token ${deepgramApiKey}`;
      const res = await fetchImpl(deepgramTtsUrl, { method: 'POST', headers, body: JSON.stringify({ text: line.slice(0, 900) }) });
      if (!res.ok) return c.text('tts failed: ' + (await res.text()).slice(0, 120), 502);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(audioFile), { recursive: true });
      fs.writeFileSync(audioFile, buf);
      logEvent(db, 'tts', `${p.id} ${buf.length}b`);
    }
    c.header('Content-Type', 'audio/mpeg');
    c.header('Cache-Control', isPublic ? 'public, max-age=3600' : 'private, no-store');
    return c.body(fs.readFileSync(audioFile));
  });

  app.notFound((c) => c.html(notFoundPage(), 404));
  return app;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();
if (isMain) {
  const db = openDb();
  const app = createApp(db);
  const port = Number(process.env.PORT || 8080);
  serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => console.log(`checked-twice listening on :${port}`));
}
