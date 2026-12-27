import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate TWICE_ROOT / TWICE_DB before importing app modules so tests never touch live state.
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'checked-twice-synth-'));
process.env.TWICE_ROOT = TMP_ROOT;
process.env.TWICE_DB = ':memory:';
process.env.TWICE_OWNER = 'synthowner';
process.env.TWICE_PASSPHRASE = 'synth-passphrase-not-real';
process.env.TWICE_SESSION_SECRET = 'synth-session-secret-not-real';

const { openDb } = await import('../src/db.mjs');
const { createApp } = await import('../src/server.mjs');
const { sha256Hex } = await import('../src/verifier.mjs');
const { runDefense } = await import('../src/defense.mjs');
const { homePage, receiptPage, rawPage } = await import('../src/ui.mjs');
const {
  isPublicSourceKind,
  isPublicGithubUrl,
  isPublicPromise,
  isPublicEvidenceRow,
  sanitizeSearchesForPublic,
  projectHomePromise,
  projectReceiptForViewer,
} = await import('../src/visibility.mjs');

test.after(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

// Pure synthetic canaries — zero real Gmail or live DB data.
const C = {
  gmailPromiseQuote: 'SYNTH_GMAIL_QUOTE_101 I will email the board packet before Friday',
  gmailRawText: 'Header line\nSYNTH_GMAIL_QUOTE_101 I will email the board packet before Friday\nSecret recipient SYNTH_RECIPIENT_909@example.invalid',
  gmailDeadlineRaw: 'SYNTH_DEADLINE_RAW_202 before Alice review',
  gmailDeadlineIso: '2026-12-31T23:59:59.000Z',
  gmailReasoning: 'SYNTH_GMAIL_REASON_303 private inbox thread confirmed follow-up | flip: SYNTH_GMAIL_FLIP_404',
  gmailSearchQ: 'SYNTH_SEARCH_Q_505 acme-merger',
  gmailSearchErr: 'SYNTH_SEARCH_ERR_606 relay 502 internal-host',
  gmailEvQuote: 'SYNTH_GMAIL_EV_QUOTE_707 attached the signed board packet',
  gmailEvUrl: 'https://mail.google.com/mail/u/0/#sent/1a2b3c4d5e6f7081',
  gmailLinkedGhUrl: 'https://github.com/synthowner/secret-link/issues/99',
  ghPublicQuote: 'SYNTH_GH_PUBLIC_QUOTE_111 I will add regression tests for the public parser',
  ghPublicRaw: 'PR body: SYNTH_GH_PUBLIC_QUOTE_111 I will add regression tests for the public parser.',
  ghPublicUrl: 'https://github.com/synthowner/demo-public/issues/42',
  ghPublicEvQuote: 'SYNTH_GH_EV_QUOTE_222 Added parser regression tests in commit abc',
  ghPublicEvUrl: 'https://github.com/synthowner/demo-public/issues/42#issuecomment-777',
  ghTaintedReasoning: 'SYNTH_TAINTED_REASON_808 corroborated by private email to Bob | flip: SYNTH_TAINTED_FLIP_809',
  ghCleanReasoning: 'SYNTH_CLEAN_GH_REASON_901 Verified via public GitHub comment | flip: SYNTH_CLEAN_FLIP_902',
  ghRawErr: 'SYNTH_GH_RAW_ERR_333 http://sprite.internal/gateway/secret-path',
  unknownQuote: 'SYNTH_UNKNOWN_KIND_QUOTE_444 private slack commitment',
  unknownReasoning: 'SYNTH_UNKNOWN_REASON_445 slack thread summary',
  unknownUrl: 'https://slack.example.invalid/archives/C123/p999',
  spoofedGhQuote: 'SYNTH_SPOOFED_GH_QUOTE_555 github kind with non-github url',
};

function seedSyntheticDb() {
  const db = openDb(':memory:');
  const now = '2026-12-20T12:00:00.000Z';

  const insSrc = db.prepare(
    'INSERT INTO sources (id, kind, url, author, created_at, text, blob_sha, meta) VALUES (?,?,?,?,?,?,?,?)'
  );
  const insProm = db.prepare(
    `INSERT INTO promises (id, source_id, quote, quote_sha, deadline_iso, deadline_raw, state, confidence, reasoning, searches, verdict_at, created_at, reply_sent_at, reply_url, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const insEv = db.prepare(
    'INSERT INTO evidence (promise_id, kind, source_id, quote, quote_sha, url, created_at) VALUES (?,?,?,?,?,?,?)'
  );

  // 1) Private Gmail promise with Gmail + GitHub evidence and rich private searches/errors
  insSrc.run('gm:aa11bb22cc33dd44', 'gmail', 'https://mail.google.com/mail/u/0/#sent/aa11bb22cc33dd44', 'me', '2026-12-10T10:00:00.000Z', C.gmailRawText, sha256Hex(C.gmailRawText), JSON.stringify({ type: 'email', to: 'SYNTH_RECIPIENT_909@example.invalid' }));
  insSrc.run('gm:1a2b3c4d5e6f7081', 'gmail', C.gmailEvUrl, 'me', '2026-12-12T10:00:00.000Z', C.gmailEvQuote, sha256Hex(C.gmailEvQuote), JSON.stringify({ type: 'email' }));
  insSrc.run('gh:synthowner/secret-link#99', 'github', C.gmailLinkedGhUrl, 'synthowner', '2026-12-13T10:00:00.000Z', 'Linked public comment', sha256Hex('Linked public comment'), JSON.stringify({ repo: 'synthowner/secret-link', number: 99 }));
  insProm.run(
    'prom-gmail-1',
    'gm:aa11bb22cc33dd44',
    C.gmailPromiseQuote,
    sha256Hex(C.gmailPromiseQuote),
    C.gmailDeadlineIso,
    C.gmailDeadlineRaw,
    'Open',
    0.82,
    C.gmailReasoning,
    JSON.stringify([
      { engine: 'github-issues', q: `author:synthowner ${C.gmailSearchQ}`, results: 1 },
      { engine: 'gmail', q: C.gmailSearchQ, error: C.gmailSearchErr },
    ]),
    now,
    '2026-12-10T10:00:00.000Z',
    null,
    null,
    now
  );
  insEv.run('prom-gmail-1', 'support', 'gm:1a2b3c4d5e6f7081', C.gmailEvQuote, sha256Hex(C.gmailEvQuote), C.gmailEvUrl, now);
  insEv.run('prom-gmail-1', 'support', 'gh:synthowner/secret-link#99', 'Linked public comment', sha256Hex('Linked public comment'), C.gmailLinkedGhUrl, now);

  // 2) Public GitHub promise contaminated with mixed GitHub + private Gmail evidence + Gmail search + raw GH error
  insSrc.run('gh:synthowner/demo-public#42', 'github', C.ghPublicUrl, 'synthowner', '2026-12-01T10:00:00.000Z', C.ghPublicRaw, sha256Hex(C.ghPublicRaw), JSON.stringify({ repo: 'synthowner/demo-public', number: 42 }));
  insSrc.run('gh:synthowner/demo-public#42#c777', 'github', C.ghPublicEvUrl, 'synthowner', '2026-12-05T10:00:00.000Z', C.ghPublicEvQuote, sha256Hex(C.ghPublicEvQuote), JSON.stringify({ repo: 'synthowner/demo-public', number: 42 }));
  insProm.run(
    'prom-gh-mixed',
    'gh:synthowner/demo-public#42',
    C.ghPublicQuote,
    sha256Hex(C.ghPublicQuote),
    '2026-12-25T23:59:59.000Z',
    'by Dec 25',
    'Kept',
    0.91,
    C.ghTaintedReasoning,
    JSON.stringify([
      { engine: 'github-thread', q: 'synthowner/demo-public#42 comments after the promise', results: 1 },
      { engine: 'github-issues', q: 'author:synthowner parser created:>=2026-12-01', error: C.ghRawErr },
      { engine: 'gmail', q: C.gmailSearchQ, results: 1 },
    ]),
    now,
    '2026-12-01T10:00:00.000Z',
    null,
    null,
    now
  );
  insEv.run('prom-gh-mixed', 'support', 'gh:synthowner/demo-public#42#c777', C.ghPublicEvQuote, sha256Hex(C.ghPublicEvQuote), C.ghPublicEvUrl, now);
  insEv.run('prom-gh-mixed', 'support', 'gm:1a2b3c4d5e6f7081', C.gmailEvQuote, sha256Hex(C.gmailEvQuote), C.gmailEvUrl, now);
  // Orphaned evidence row (no matching source row => source_kind is NULL => must fail closed)
  insEv.run('prom-gh-mixed', 'support', 'orphan:999', 'SYNTH_ORPHAN_EV_QUOTE_778', sha256Hex('SYNTH_ORPHAN_EV_QUOTE_778'), 'https://github.com/synthowner/demo-public/issues/999', now);

  // 3) Public GitHub promise tainted ONLY by non-zero Gmail search hit (0 evidence rows)
  insSrc.run('gh:synthowner/demo-public#43', 'github', 'https://github.com/synthowner/demo-public/issues/43', 'synthowner', '2026-12-02T10:00:00.000Z', 'Public promise #43 text', sha256Hex('Public promise #43 text'), JSON.stringify({ repo: 'synthowner/demo-public', number: 43 }));
  insProm.run(
    'prom-gh-search-tainted',
    'gh:synthowner/demo-public#43',
    'Public promise #43 text',
    sha256Hex('Public promise #43 text'),
    null,
    null,
    'Open',
    0.4,
    'SYNTH_GMAIL_HIT_NOTE_810 email mentioned delaying rollout',
    JSON.stringify([
      { engine: 'github-issues', q: 'author:synthowner rollout', results: 0 },
      { engine: 'gmail', q: 'SYNTH_GMAIL_Q_811', results: 2 },
    ]),
    now,
    '2026-12-02T10:00:00.000Z',
    null,
    null,
    now
  );

  // 4) Clean public GitHub promise (legacy gmail results:0 search entry, zero private evidence)
  insSrc.run('gh:synthowner/demo-public#44', 'github', 'https://github.com/synthowner/demo-public/issues/44', 'synthowner', '2026-12-03T10:00:00.000Z', 'Clean public promise #44 text', sha256Hex('Clean public promise #44 text'), JSON.stringify({ repo: 'synthowner/demo-public', number: 44 }));
  insProm.run(
    'prom-gh-clean',
    'gh:synthowner/demo-public#44',
    'Clean public promise #44 text',
    sha256Hex('Clean public promise #44 text'),
    '2026-12-30T23:59:59.000Z',
    'by Dec 30',
    'Kept',
    0.95,
    C.ghCleanReasoning,
    JSON.stringify([
      { engine: 'github-thread', q: 'synthowner/demo-public#44 comments after the promise', results: 1 },
      { engine: 'gmail', q: 'legacy-zero-hit', results: 0 },
    ]),
    now,
    '2026-12-03T10:00:00.000Z',
    null,
    null,
    now
  );
  insEv.run('prom-gh-clean', 'support', 'gh:synthowner/demo-public#42#c777', C.ghPublicEvQuote, sha256Hex(C.ghPublicEvQuote), C.ghPublicEvUrl, now);

  // 5) Unknown source kind ("slack") — must fail closed as private
  insSrc.run('sl:C123:999', 'slack', C.unknownUrl, 'me', '2026-12-04T10:00:00.000Z', C.unknownQuote, sha256Hex(C.unknownQuote), JSON.stringify({ channel: 'C123' }));
  insProm.run(
    'prom-unknown-kind',
    'sl:C123:999',
    C.unknownQuote,
    sha256Hex(C.unknownQuote),
    '2026-12-29T23:59:59.000Z',
    'SYNTH_UNKNOWN_DL_446',
    'Open',
    0.5,
    C.unknownReasoning,
    JSON.stringify([{ engine: 'slack-search', q: 'SYNTH_UNKNOWN_Q_447', results: 1 }]),
    now,
    '2026-12-04T10:00:00.000Z',
    null,
    null,
    now
  );

  // 6) Spoofed kind="github" with non-GitHub URL — must fail closed as private
  insSrc.run('gh:spoof#1', 'github', 'https://mail.google.com/mail/u/0/#sent/spoof1', 'me', '2026-12-04T10:00:00.000Z', C.spoofedGhQuote, sha256Hex(C.spoofedGhQuote), '{}');
  insProm.run(
    'prom-spoofed-gh',
    'gh:spoof#1',
    C.spoofedGhQuote,
    sha256Hex(C.spoofedGhQuote),
    null,
    null,
    'Open',
    0.5,
    'SYNTH_SPOOFED_REASON_556',
    '[]',
    now,
    '2026-12-04T10:00:00.000Z',
    null,
    null,
    now
  );

  return db;
}

function makeTestApp(db, overrides = {}) {
  const spokenTexts = [];
  const audioDir = fs.mkdtempSync(path.join(TMP_ROOT, 'audio-'));
  const app = createApp(db, {
    ownerName: 'synthowner',
    ownerPassphrase: 'synth-passphrase-not-real',
    sessionSecret: 'synth-session-secret-not-real',
    deepgramTtsUrl: 'http://tts.invalid/v1/speak',
    deepgramApiKey: '',
    audioDir,
    fetchImpl: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      spokenTexts.push(body.text);
      return new Response(Buffer.from('ID3SYNTH'), { status: 200 });
    },
    ...overrides,
  });
  return { app, spokenTexts };
}

async function loginAsOwner(app) {
  const loginGet = await app.request('/login');
  assert.equal(loginGet.status, 200);
  const html = await loginGet.text();
  const m = /name="csrf"\s+value="([^"]+)"/.exec(html);
  assert.ok(m, 'login page must contain csrf token');
  const csrf = m[1];
  const form = new URLSearchParams({ csrf, passphrase: 'synth-passphrase-not-real' });
  const res = await app.request('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  assert.equal(res.status, 302);
  const setCookie = res.headers.get('set-cookie') || '';
  const cm = /twice_owner=([^;]+)/.exec(setCookie);
  assert.ok(cm, 'login must set twice_owner cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  return { cookie: `twice_owner=${cm[1]}`, csrf };
}

test('fail-closed visibility predicates & idempotent search sanitization', () => {
  assert.equal(isPublicSourceKind('github'), true);
  assert.equal(isPublicSourceKind('gmail'), false);
  assert.equal(isPublicSourceKind('slack'), false);
  assert.equal(isPublicSourceKind(''), false);
  assert.equal(isPublicSourceKind(null), false);
  assert.equal(isPublicSourceKind(undefined), false);

  assert.equal(isPublicGithubUrl('https://github.com/org/repo/issues/1'), true);
  assert.equal(isPublicGithubUrl('https://mail.google.com/mail/u/0/#sent/123'), false);
  assert.equal(isPublicGithubUrl('http://github.com/org/repo/issues/1'), false);
  assert.equal(isPublicGithubUrl('https://user:pass@github.com/org/repo/issues/1'), false);
  assert.equal(isPublicGithubUrl('https://github.com/'), false);
  assert.equal(isPublicGithubUrl('javascript:alert(1)'), false);

  assert.equal(isPublicPromise({ kind: 'github', source_id: 'gh:a/b#1', source_url: 'https://github.com/a/b/issues/1' }), true);
  assert.equal(isPublicPromise({ kind: 'github', source_id: 'gm:123', source_url: 'https://github.com/a/b/issues/1' }), false);
  assert.equal(isPublicPromise({ kind: 'github', source_id: 'gh:a/b#1', source_url: 'https://mail.google.com/mail/u/0/#sent/123' }), false);
  assert.equal(isPublicPromise({ kind: 'slack', source_id: 'sl:1', source_url: 'https://github.com/a/b/issues/1' }), false);

  assert.equal(isPublicEvidenceRow({ source_kind: 'github', source_id: 'gh:a/b#1', url: 'https://github.com/a/b/issues/1' }), true);
  assert.equal(isPublicEvidenceRow({ source_kind: 'gmail', source_id: 'gm:123', url: 'https://mail.google.com/mail/u/0/#sent/123' }), false);
  assert.equal(isPublicEvidenceRow({ source_kind: null, source_id: 'gh:a/b#1', url: 'https://github.com/a/b/issues/1' }), false);
  assert.equal(isPublicEvidenceRow({ source_kind: 'github', source_id: 'gm:123', url: 'https://github.com/a/b/issues/1' }), false);

  // Idempotency check across error/ok statuses for both private and public searches
  const rawPrivate = [
    { engine: 'github-issues', q: 'secret-q', results: 2 },
    { engine: 'gmail', q: 'secret-q', error: 'secret-err' },
  ];
  const oncePriv = sanitizeSearchesForPublic(rawPrivate, { isPublic: false });
  const twicePriv = sanitizeSearchesForPublic(oncePriv, { isPublic: false });
  assert.deepEqual(twicePriv, oncePriv);
  assert.equal(oncePriv[0].engine, 'github');
  assert.equal(oncePriv[0].status, 'checked');
  assert.equal(oncePriv[1].engine, 'private-source');
  assert.equal(oncePriv[1].status, 'unavailable');

  const rawPublic = [
    { engine: 'github-issues', q: 'author:x foo', error: 'RAW_ERR' },
    { engine: 'gmail', q: 'should-drop', results: 1 },
  ];
  const oncePub = sanitizeSearchesForPublic(rawPublic, { isPublic: true });
  const twicePub = sanitizeSearchesForPublic(oncePub, { isPublic: true });
  assert.deepEqual(twicePub, oncePub);
  assert.equal(oncePub.length, 1);
  assert.equal(oncePub[0].status, 'unavailable');
  assert.equal(oncePub[0].results, null);
});

test('public GET / redacts private Gmail, unknown, and spoofed sources with strict DTO allowlist', async () => {
  const db = seedSyntheticDb();
  const { app } = makeTestApp(db);

  const res = await app.request('/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('vary') || '', /Cookie/i);
  const html = await res.text();

  // Public GitHub promises appear
  assert.match(html, new RegExp(C.ghPublicQuote));
  assert.match(html, /Clean public promise #44 text/);

  // Zero private or unknown leakage on homepage
  for (const forbidden of [
    C.gmailPromiseQuote,
    C.gmailDeadlineRaw,
    '2026-12-31',
    C.gmailReasoning,
    C.gmailSearchQ,
    C.gmailEvUrl,
    C.unknownQuote,
    '2026-12-29',
    C.unknownUrl,
    C.spoofedGhQuote,
    'SYNTH_RECIPIENT_909',
  ]) {
    assert.doesNotMatch(html, new RegExp(forbidden.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `GET / leaked: ${forbidden}`);
  }
});

test('public GET /receipt/:id on private Gmail promise leaks ZERO quote, deadline_raw, reasoning, searches q/error, evidence url/hash', async () => {
  const db = seedSyntheticDb();
  const { app } = makeTestApp(db);

  const res = await app.request('/receipt/prom-gmail-1');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /no-store/i);
  assert.match(res.headers.get('vary') || '', /Cookie/i);
  const html = await res.text();

  const forbidden = [
    C.gmailPromiseQuote,
    sha256Hex(C.gmailPromiseQuote),
    C.gmailDeadlineRaw,
    '2026-12-31',
    C.gmailReasoning,
    'SYNTH_GMAIL_REASON_303',
    'SYNTH_GMAIL_FLIP_404',
    C.gmailSearchQ,
    C.gmailSearchErr,
    C.gmailEvQuote,
    sha256Hex(C.gmailEvQuote),
    C.gmailEvUrl,
    'mail.google.com',
    C.gmailLinkedGhUrl,
    'Linked public comment',
    'SYNTH_RECIPIENT_909',
    '/raw/prom-gmail-1',
    '/make-right/prom-gmail-1',
  ];
  for (const secret of forbidden) {
    assert.doesNotMatch(html, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `Private receipt leaked: ${secret}`);
  }
  assert.match(html, /hidden for private items/i);
  assert.match(html, /2 private evidence items redacted on the public view/i);
});

test('public GET /receipt/:id on public GitHub promise blocks private Gmail & orphaned evidence, tainted reasoning, Gmail search, and raw errors', async () => {
  const db = seedSyntheticDb();
  const { app } = makeTestApp(db);

  // Mixed evidence public GitHub promise
  const res = await app.request('/receipt/prom-gh-mixed');
  assert.equal(res.status, 200);
  const html = await res.text();

  // Public GitHub promise + public GitHub evidence remain visible
  assert.match(html, new RegExp(C.ghPublicQuote));
  assert.match(html, new RegExp(sha256Hex(C.ghPublicQuote)));
  assert.match(html, new RegExp(C.ghPublicEvQuote));
  assert.match(html, new RegExp(C.ghPublicEvUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(html, new RegExp(sha256Hex(C.ghPublicEvQuote)));
  assert.match(html, /2 private evidence items redacted on the public view/i);
  assert.match(html, /search unavailable/i);

  // Private Gmail evidence, orphaned evidence, tainted reasoning, Gmail search, and raw error MUST NOT leak
  for (const secret of [
    C.gmailEvQuote,
    sha256Hex(C.gmailEvQuote),
    C.gmailEvUrl,
    'mail.google.com',
    'SYNTH_ORPHAN_EV_QUOTE_778',
    sha256Hex('SYNTH_ORPHAN_EV_QUOTE_778'),
    C.ghTaintedReasoning,
    'SYNTH_TAINTED_REASON_808',
    'SYNTH_TAINTED_FLIP_809',
    C.gmailSearchQ,
    C.ghRawErr,
    'sprite.internal',
  ]) {
    assert.doesNotMatch(html, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `Mixed public receipt leaked: ${secret}`);
  }

  // Public GitHub promise tainted ONLY by Gmail search results > 0
  const resTaint = await app.request('/receipt/prom-gh-search-tainted');
  assert.equal(resTaint.status, 200);
  const htmlTaint = await resTaint.text();
  assert.doesNotMatch(htmlTaint, /SYNTH_GMAIL_HIT_NOTE_810/);
  assert.doesNotMatch(htmlTaint, /SYNTH_GMAIL_Q_811/);
  assert.match(htmlTaint, /Judge: redacted on the public view/i);

  // Clean public GitHub promise (only legacy gmail results:0) keeps its clean GitHub reasoning and drops gmail search row
  const resClean = await app.request('/receipt/prom-gh-clean');
  assert.equal(resClean.status, 200);
  const htmlClean = await resClean.text();
  assert.match(htmlClean, /SYNTH_CLEAN_GH_REASON_901/);
  assert.match(htmlClean, /SYNTH_CLEAN_FLIP_902/);
  assert.doesNotMatch(htmlClean, /legacy-zero-hit/);
});

test('unknown source kinds and spoofed GitHub rows fail closed on /receipt, /raw, /speak', async () => {
  const db = seedSyntheticDb();
  const { app, spokenTexts } = makeTestApp(db);

  for (const id of ['prom-unknown-kind', 'prom-spoofed-gh']) {
    const rec = await app.request(`/receipt/${id}`);
    assert.equal(rec.status, 200);
    const recHtml = await rec.text();
    assert.doesNotMatch(recHtml, /SYNTH_UNKNOWN|SYNTH_SPOOFED|slack\.example|mail\.google\.com/);

    const raw = await app.request(`/raw/${id}`);
    assert.equal(raw.status, 403);
    const rawHtml = await raw.text();
    assert.doesNotMatch(rawHtml, /SYNTH_UNKNOWN|SYNTH_SPOOFED/);

    const spk = await app.request(`/speak/${id}.mp3`);
    assert.equal(spk.status, 200);
    assert.match(spk.headers.get('cache-control') || '', /private,\s*no-store/i);
  }
  assert.equal(spokenTexts.length, 1, 'identical generic redacted TTS line should hit content-addressed cache');
  assert.equal(spokenTexts[0], 'A private promise. Open. No quote, no charge.');
  assert.doesNotMatch(spokenTexts[0], /SYNTH|UNKNOWN|SPOOFED/);
});

test('public /raw, /speak, /api/summary, /how, /wake.json, /healthz enforce privacy & cache headers', async () => {
  const db = seedSyntheticDb();
  const { app, spokenTexts } = makeTestApp(db);

  // Private /raw -> 403
  const rawPriv = await app.request('/raw/prom-gmail-1');
  assert.equal(rawPriv.status, 403);
  assert.match(rawPriv.headers.get('cache-control') || '', /no-store/i);
  const rawPrivHtml = await rawPriv.text();
  assert.doesNotMatch(rawPrivHtml, /SYNTH_GMAIL_QUOTE_101|SYNTH_RECIPIENT_909/);

  // Public /raw -> 200 with highlighted quote
  const rawPub = await app.request('/raw/prom-gh-clean');
  assert.equal(rawPub.status, 200);
  const rawPubHtml = await rawPub.text();
  assert.match(rawPubHtml, /<mark>Clean public promise #44 text<\/mark>/);

  // Private /speak -> redacted line + private, no-store
  const spkPriv = await app.request('/speak/prom-gmail-1.mp3');
  assert.equal(spkPriv.status, 200);
  assert.match(spkPriv.headers.get('cache-control') || '', /private,\s*no-store/i);
  assert.equal(spokenTexts[0], 'A private promise. Open. No quote, no charge.');

  // Public /speak -> speaks quote + public cache
  const spkPub = await app.request('/speak/prom-gh-clean.mp3');
  assert.equal(spkPub.status, 200);
  assert.match(spkPub.headers.get('cache-control') || '', /public/i);
  assert.match(spokenTexts[1], /Clean public promise 44 text\. Verdict: Kept\./);

  // Summary/health/how contain zero private canaries
  for (const route of ['/healthz', '/wake.json', '/api/summary', '/how']) {
    const r = await app.request(route);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.doesNotMatch(body, /SYNTH_GMAIL|SYNTH_UNKNOWN|SYNTH_SPOOFED|SYNTH_RECIPIENT/);
  }
});

test('owner auth rejects empty SESSION_SECRET forged cookies and invalid passphrases', async () => {
  const db = seedSyntheticDb();

  // Empty SESSION_SECRET must fail closed even if attacker sends sha256(":owner")
  const { app: noSecretApp } = makeTestApp(db, { sessionSecret: '' });
  const forgedCookie = `twice_owner=${sha256Hex(':owner')}`;
  const forgedRec = await noSecretApp.request('/receipt/prom-gmail-1', {
    headers: { Cookie: forgedCookie },
  });
  assert.equal(forgedRec.status, 200);
  assert.doesNotMatch(await forgedRec.text(), /SYNTH_GMAIL_QUOTE_101/);

  const forgedPost = await noSecretApp.request('/make-right/prom-gh-clean', {
    method: 'POST',
    headers: { Cookie: forgedCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'csrf=anything',
  });
  assert.equal(forgedPost.status, 403);

  // Wrong passphrase returns 401
  const { app } = makeTestApp(db);
  const loginGet = await app.request('/login');
  const csrf = /name="csrf"\s+value="([^"]+)"/.exec(await loginGet.text())[1];
  const badLogin = await app.request('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf, passphrase: 'wrong-password' }).toString(),
  });
  assert.equal(badLogin.status, 401);
});

test('owner non-regression: authenticated owner sees full Gmail receipt, raw source, speak audio (no-store), and Make-it-right', async () => {
  const db = seedSyntheticDb();
  const { app, spokenTexts } = makeTestApp(db);
  const { cookie, csrf } = await loginAsOwner(app);

  // Owner homepage
  const home = await app.request('/', { headers: { Cookie: cookie } });
  assert.equal(home.status, 200);
  assert.match(home.headers.get('cache-control') || '', /private,\s*no-store/i);
  const homeHtml = await home.text();
  assert.match(homeHtml, new RegExp(C.gmailPromiseQuote));
  assert.match(homeHtml, /Sign out \(owner\)/);

  // Owner private Gmail receipt sees full details
  const rec = await app.request('/receipt/prom-gmail-1', { headers: { Cookie: cookie } });
  assert.equal(rec.status, 200);
  assert.match(rec.headers.get('cache-control') || '', /private,\s*no-store/i);
  const recHtml = await rec.text();
  assert.match(recHtml, new RegExp(C.gmailPromiseQuote));
  assert.match(recHtml, new RegExp(sha256Hex(C.gmailPromiseQuote)));
  assert.match(recHtml, new RegExp(C.gmailDeadlineRaw));
  assert.match(recHtml, /SYNTH_GMAIL_REASON_303/);
  assert.match(recHtml, new RegExp(C.gmailSearchQ));
  assert.match(recHtml, new RegExp(C.gmailSearchErr));
  assert.match(recHtml, new RegExp(C.gmailEvQuote));
  assert.match(recHtml, new RegExp(C.gmailEvUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(recHtml, /\/raw\/prom-gmail-1/);

  // Owner mixed GitHub receipt sees Make-it-right + full evidence + full reasoning
  const mixed = await app.request('/receipt/prom-gh-mixed', { headers: { Cookie: cookie } });
  assert.equal(mixed.status, 200);
  const mixedHtml = await mixed.text();
  assert.match(mixedHtml, /Make it right/);
  assert.match(mixedHtml, /SYNTH_TAINTED_REASON_808/);
  assert.match(mixedHtml, new RegExp(C.gmailEvQuote));

  // Owner /raw on private Gmail returns 200 + private, no-store
  const raw = await app.request('/raw/prom-gmail-1', { headers: { Cookie: cookie } });
  assert.equal(raw.status, 200);
  assert.match(raw.headers.get('cache-control') || '', /private,\s*no-store/i);
  const rawHtml = await raw.text();
  assert.match(rawHtml, new RegExp(C.gmailPromiseQuote));
  assert.match(rawHtml, /SYNTH_RECIPIENT_909/);

  // Owner /speak on private Gmail speaks quote but MUST stay private, no-store (never public cache)
  const spk = await app.request('/speak/prom-gmail-1.mp3', { headers: { Cookie: cookie } });
  assert.equal(spk.status, 200);
  assert.match(spk.headers.get('cache-control') || '', /private,\s*no-store/i);
  assert.match(spokenTexts[0], /SYNTHGMAILQUOTE101 I will email the board packet before Friday/);

  // Owner cannot trigger /make-right on private or spoofed sources
  for (const id of ['prom-gmail-1', 'prom-unknown-kind', 'prom-spoofed-gh']) {
    const r = await app.request(`/make-right/${id}`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf }).toString(),
    });
    assert.equal(r.status, 400);
  }

  // Logout clears cookie
  const logout = await app.request('/logout', { headers: { Cookie: cookie } });
  assert.equal(logout.status, 302);
  assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/i);
});

test('DTO allowlist strips extra columns and direct ui.mjs calls enforce defense-in-depth', () => {
  const extraHome = projectHomePromise({
    id: 'p1',
    source_id: 'gm:1',
    kind: 'gmail',
    state: 'Open',
    quote: 'SECRET_Q',
    created_at: '2026-12-01T00:00:00Z',
    deadline_raw: 'SECRET_DL',
    deadline_iso: '2026-12-31T00:00:00Z',
    url: 'https://mail.google.com/mail/u/0/#sent/1',
    meta: '{}',
    unexpected_secret_col: 'LEAK_ME_NOT',
  }, { owner: false });
  assert.equal('unexpected_secret_col' in extraHome, false);
  assert.equal(extraHome.quote, null);
  assert.equal(extraHome.deadline_raw, null);
  assert.equal(extraHome.deadline_iso, null);

  const extraRec = projectReceiptForViewer({
    promise: {
      id: 'p1',
      source_id: 'gm:1',
      kind: 'gmail',
      state: 'Open',
      quote: 'SECRET_Q',
      quote_sha: 'deadbeef',
      created_at: '2026-12-01T00:00:00Z',
      deadline_raw: 'SECRET_DL',
      deadline_iso: '2026-12-31T00:00:00Z',
      reasoning: 'SECRET_REASON',
      searches: JSON.stringify([{ engine: 'gmail', q: 'SECRET_SEARCH_Q', error: 'SECRET_ERR' }]),
      source_url: 'https://mail.google.com/mail/u/0/#sent/1',
      unexpected_col: 'LEAK_ME_NOT',
    },
    evidence: [{ source_id: 'gm:2', source_kind: 'gmail', quote: 'SECRET_EV', quote_sha: 'cafebabe', url: 'https://mail.google.com/mail/u/0/#sent/2' }],
    owner: false,
    draft: 'SECRET_DRAFT',
  });
  assert.equal('unexpected_col' in extraRec.promise, false);
  assert.equal(extraRec.draft, '');
  assert.deepEqual(extraRec.evidence, []);

  // Direct ui.mjs call with raw unprojected objects still fails closed
  const rawHtml = receiptPage({
    promise: {
      id: 'p1',
      source_id: 'gm:1',
      kind: 'gmail',
      state: 'Open',
      quote: 'DIRECT_UI_SECRET_QUOTE',
      quote_sha: 'directsecretsha',
      created_at: '2026-12-01T00:00:00Z',
      deadline_raw: 'DIRECT_UI_DEADLINE',
      deadline_iso: '2026-12-31T00:00:00Z',
      reasoning: 'DIRECT_UI_REASON',
      searches: JSON.stringify([{ engine: 'gmail', q: 'DIRECT_UI_Q', error: 'DIRECT_UI_ERR' }]),
      source_url: 'https://mail.google.com/mail/u/0/#sent/1',
    },
    source: { url: 'https://mail.google.com/mail/u/0/#sent/1' },
    evidence: [{ source_id: 'gm:2', source_kind: 'gmail', quote: 'DIRECT_UI_EV', quote_sha: 'directevsha', url: 'https://mail.google.com/mail/u/0/#sent/2' }],
    owner: false,
  });
  for (const s of ['DIRECT_UI_SECRET_QUOTE', 'directsecretsha', 'DIRECT_UI_DEADLINE', 'DIRECT_UI_REASON', 'DIRECT_UI_Q', 'DIRECT_UI_ERR', 'DIRECT_UI_EV', 'directevsha', 'mail.google.com']) {
    assert.doesNotMatch(rawHtml, new RegExp(s));
  }

  const directHome = homePage({
    promises: [{ id: 'p2', source_id: 'sl:1', kind: 'slack', state: 'Open', quote: 'DIRECT_HOME_SECRET', deadline_iso: '2026-12-31', created_at: '2026-12-01T00:00:00Z', url: 'https://slack.invalid/1' }],
    counts: { Open: 1 },
    owner: false,
    total: 1,
    dropped: 0,
  });
  assert.doesNotMatch(directHome, /DIRECT_HOME_SECRET|2026-12-31|slack\.invalid/);

  const directRaw = rawPage({
    promise: { id: 'p2', source_id: 'sl:1', kind: 'slack', quote: 'DIRECT_RAW_SECRET', quote_sha: 'abc' },
    source: { text: 'DIRECT_RAW_SECRET full text', blob_sha: 'def' },
    owner: false,
  });
  assert.doesNotMatch(directRaw, /DIRECT_RAW_SECRET/);
});

test('runDefense never queries private Gmail for public GitHub promises, but still queries Gmail for Gmail promises', async () => {
  const db = openDb(':memory:');
  let relayCalls = 0;
  const mockRelaySearch = async () => {
    relayCalls++;
    return {
      messages: [{
        id: '998877665544',
        threadId: 't1',
        date: '2026-12-10T10:00:00Z',
        to: 'a@example.invalid',
        subject: 'Follow-up',
        body: 'Completed the synthetic parser tests and verified everything.',
      }],
    };
  };
  const mockGhGet = async (p) => {
    if (p.startsWith('/repos/synthowner/demo-public/issues/')) return [];
    if (p === '/repos/synthowner/demo-public') return { private: false };
    if (p === '/repos/synthowner/private-repo') return { private: true };
    if (p.startsWith('/search/issues')) return { items: [] };
    if (p.startsWith('/search/commits')) return { items: [] };
    throw new Error(`unexpected ghGet ${p}`);
  };
  const mockChatJSON = async () => ({
    verdict: 'kept',
    evidence: [{ id: 'gm:998877665544', quote: 'Completed the synthetic parser tests and verified everything.' }],
    note: 'Matched synthetic follow-up',
  });

  // 1) Public GitHub promise -> relaySearch MUST NOT be called
  const ghRes = await runDefense(
    db,
    { id: 'def-gh-1', source_id: 'gh:synthowner/demo-public#10', quote: 'I will complete the synthetic parser tests soon', created_at: '2026-12-01T00:00:00Z' },
    { kind: 'github', created_at: '2026-12-01T00:00:00Z', meta: JSON.stringify({ repo: 'synthowner/demo-public', number: 10 }) },
    { ghGet: mockGhGet, relaySearch: mockRelaySearch, chatJSON: mockChatJSON, putBlob: (t) => sha256Hex(t) }
  );
  assert.equal(relayCalls, 0, 'public GitHub promise must never query private Gmail');
  assert.equal(ghRes.searches.some((s) => s.engine === 'gmail'), false);
  const ghEv = db.prepare('SELECT * FROM evidence WHERE promise_id = ?').all('def-gh-1');
  assert.equal(ghEv.length, 0);

  // 2) Unknown source kind -> fail closed, relaySearch MUST NOT be called
  await runDefense(
    db,
    { id: 'def-unk-1', source_id: 'sl:C1:1', quote: 'I will complete the synthetic parser tests soon', created_at: '2026-12-01T00:00:00Z' },
    { kind: 'slack', created_at: '2026-12-01T00:00:00Z', meta: '{}' },
    { ghGet: mockGhGet, relaySearch: mockRelaySearch, chatJSON: mockChatJSON, putBlob: (t) => sha256Hex(t) }
  );
  assert.equal(relayCalls, 0, 'unknown source kind must fail closed and never query Gmail');

  // 3) Private Gmail promise -> relaySearch IS called and persists Gmail evidence
  const gmRes = await runDefense(
    db,
    { id: 'def-gm-1', source_id: 'gm:111122223333', quote: 'I will complete the synthetic parser tests soon', created_at: '2026-12-01T00:00:00Z' },
    { kind: 'gmail', created_at: '2026-12-01T00:00:00Z', meta: '{}' },
    { ghGet: mockGhGet, relaySearch: mockRelaySearch, chatJSON: mockChatJSON, putBlob: (t) => sha256Hex(t) }
  );
  assert.equal(relayCalls, 1, 'private Gmail promise should still search Gmail');
  assert.equal(gmRes.evidenceCount, 1);
  const gmEv = db.prepare('SELECT * FROM evidence WHERE promise_id = ?').all('def-gm-1');
  assert.equal(gmEv.length, 1);
  assert.equal(gmEv[0].source_id, 'gm:998877665544');
});
