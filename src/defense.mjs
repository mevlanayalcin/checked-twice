import { ghGet as defaultGhGet } from './gh.mjs';
import { relaySearch as defaultRelaySearch } from './gmail.mjs';
import { chatJSON as defaultChatJSON } from './llm.mjs';
import { putBlob as defaultPutBlob, verifyQuote } from './verifier.mjs';
import { OWNER } from './config.mjs';
import { isPublicSourceKind } from './visibility.mjs';

function isoDate(v, fallback = '2026-01-01') {
  const d = new Date(v || '');
  if (isNaN(d.getTime())) return fallback;
  return d.toISOString().slice(0, 10);
}

const STOP = new Set(`the and for that this with will have from your you our are was were been has had not but they them their there here what when where which who whom how all any can could would should about into over after before more most some such than then too very just also happy please thanks thank regards best dear hi hello yes still need needs make made take taken give given get got send sent share shared check checked follow followed provide provided prepare prepared submit submitted apply applied update updated create created write written reply replied schedule scheduled review reviewed include included add added fix fixed finish finished report reported look confirm investigate test tested case study let us we'll i'll we're i'm`.split(/\s+/));

export function keywords(quote, n = 2) {
  const words = String(quote).toLowerCase().replace(/[^a-z0-9\s@._-]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w));
  const uniq = [...new Set(words)];
  const score = (w) => (w.length >= 8 ? 3 : w.length >= 6 ? 2 : 1) + (/[0-9_.-]/.test(w) ? 3 : 0);
  return uniq.sort((a, b) => score(b) - score(a)).slice(0, n);
}

const repoPrivateCache = new Map();
async function isPrivateRepo(full, ghGetFn = defaultGhGet, cache = repoPrivateCache) {
  if (cache.has(full)) return cache.get(full);
  try {
    const r = await ghGetFn(`/repos/${full}`);
    cache.set(full, !!r.private);
  } catch {
    cache.set(full, true);
  }
  return cache.get(full);
}

function upsertSourceRow(db, s, putBlobFn = defaultPutBlob) {
  const blobSha = putBlobFn(s.text);
  const exists = db.prepare('SELECT id FROM sources WHERE id = ?').get(s.id);
  if (!exists) {
    db.prepare('INSERT INTO sources (id, kind, url, author, created_at, text, blob_sha, meta) VALUES (?,?,?,?,?,?,?,?)')
      .run(s.id, s.kind, s.url || '', s.author || '', s.created_at || '', s.text, blobSha, JSON.stringify(s.meta || {}));
  }
  return blobSha;
}

const DEFENSE_SYSTEM = `You are the Defense in "Checked Twice". Look for evidence that the author (Mevlana Yalcin, GitHub mevlanayalcin) KEPT the promise.
Rules:
- Cite evidence ONLY as an exact, verbatim substring of a candidate's text (copy-paste; same words, punctuation, spacing). 12-220 characters.
- If no candidate clearly shows fulfilment, return "no_evidence" with an empty evidence list.
- Do not invent, paraphrase, or merge text from different candidates.
Return strict JSON only: {"verdict":"kept"|"no_evidence","evidence":[{"id":"<candidate id>","quote":"..."}],"note":"<=120 chars"}`;

export async function runDefense(db, promise, source, {
  log = () => {},
  ghGet = defaultGhGet,
  relaySearch = defaultRelaySearch,
  chatJSON = defaultChatJSON,
  putBlob = defaultPutBlob,
  repoCache = ghGet === defaultGhGet ? repoPrivateCache : new Map(),
} = {}) {
  const kw = keywords(promise.quote);
  const kwq = kw.join(' ');
  const since = isoDate(source?.created_at || promise.created_at);
  const searches = [];
  const candidates = [];
  const seen = new Set();
  let coverageFailed = false;
  const sourceKind = source?.kind ?? promise?.kind;
  const allowPrivateMailSearch = sourceKind === 'gmail';

  let smeta = {};
  try { smeta = typeof source?.meta === 'string' ? JSON.parse(source.meta || '{}') : (source?.meta || {}); } catch {}

  const addCandidate = (c) => {
    if (seen.has(c.id) || !c.text || c.text.length < 10) return;
    if (c.id === promise.source_id) return; // never treat the promise's own source as evidence
    seen.add(c.id);
    candidates.push(c);
  };

  // 0) Later comments in the SAME GitHub thread (where a follow-up usually lands)
  if (smeta.repo && smeta.number && !(await isPrivateRepo(smeta.repo, ghGet, repoCache))) {
    try {
      const comments = await ghGet(`/repos/${smeta.repo}/issues/${smeta.number}/comments?per_page=100`);
      const later = (Array.isArray(comments) ? comments : []).filter((c) => (c.user?.login || '') === OWNER && (c.created_at || '') > (source?.created_at || promise.created_at || ''));
      searches.push({ engine: 'github-thread', q: `${smeta.repo}#${smeta.number} comments after the promise`, results: later.length });
      for (const c of later) {
        addCandidate({
          id: `gh:${smeta.repo}#${smeta.number}#c${c.id}`, kind: 'github', url: c.html_url, date: c.created_at,
          text: c.body || '', title: `re: ${smeta.title || ''}`.slice(0, 90),
          meta: { type: 'issue_comment', repo: smeta.repo, number: smeta.number, title: smeta.title || '' },
        });
      }
    } catch (e) {
      searches.push({ engine: 'github-thread', q: `${smeta.repo}#${smeta.number}`, error: String(e.message || e).slice(0, 120) });
    }
  }

  // 0b) GitHub PR timeline: when did it leave Draft? (for "before moving #N out of Draft" promises)
  if (smeta.repo && smeta.number && /draft/i.test(promise.quote) && !(await isPrivateRepo(smeta.repo, ghGet, repoCache))) {
    try {
      const tl = await ghGet(`/repos/${smeta.repo}/issues/${smeta.number}/timeline?per_page=100`);
      const ready = (Array.isArray(tl) ? tl : []).filter((e) => e.event === 'ready_for_review');
      searches.push({ engine: 'github-timeline', q: 'ready_for_review', results: ready.length, at: ready[0]?.created_at || null });
    } catch (e) {
      searches.push({ engine: 'github-timeline', q: 'ready_for_review', error: String(e.message || e).slice(0, 120) });
    }
  }

  // 1) GitHub issues / PRs by the author after the promise date
  try {
    const q = `author:${OWNER} ${kwq} created:>=${since}`;
    const r = await ghGet(`/search/issues?q=${encodeURIComponent(q)}&per_page=5`);
    const items = r.items || [];
    searches.push({ engine: 'github-issues', q, results: items.length });
    for (const it of items) {
      const repo = (it.repository_url || '').split('/repos/')[1];
      if (!repo || (await isPrivateRepo(repo, ghGet, repoCache))) continue;
      addCandidate({
        id: `gh:${repo}#${it.number}`, kind: 'github', url: it.html_url, date: it.created_at,
        text: `${it.title || ''}\n\n${it.body || ''}`.trim(), title: it.title || '', meta: { type: it.pull_request ? 'pr' : 'issue', repo, number: it.number, title: it.title || '' },
      });
    }
  } catch (e) {
    coverageFailed = true;
    searches.push({ engine: 'github-issues', q: kwq, error: String(e.message || e).slice(0, 120) });
  }

  // 2) GitHub commits by the author after the promise date (only if the issue/PR search found nothing)
  if (candidates.length === 0) {
    try {
      const q = `author:${OWNER} ${kwq} author-date:>=${since}`;
      const r = await ghGet(`/search/commits?q=${encodeURIComponent(q)}&per_page=5`);
      const items = r.items || [];
      searches.push({ engine: 'github-commits', q, results: items.length });
      for (const it of items) {
        const repo = it.repository?.full_name;
        if (!repo || (await isPrivateRepo(repo, ghGet, repoCache))) continue;
        const sha = it.sha || '';
        addCandidate({
          id: `gh:${repo}@${sha.slice(0, 12)}`, kind: 'github', url: it.html_url, date: it.commit?.author?.date || '',
          text: it.commit?.message || '', title: (it.commit?.message || '').split('\n')[0].slice(0, 80), meta: { type: 'commit', repo, sha },
        });
      }
    } catch (e) {
      coverageFailed = true;
      searches.push({ engine: 'github-commits', q: kwq, error: String(e.message || e).slice(0, 120) });
    }
  }

  // 3) Gmail search (sent + received) — NEVER attach private Gmail candidates to public GitHub promises
  if (allowPrivateMailSearch && kw.length > 0) {
    try {
      const r = await relaySearch({ q: kwq, after: since, limit: 3 });
      const msgs = r.messages || [];
      searches.push({ engine: 'gmail', q: kwq, results: msgs.length });
      for (const m of msgs) {
        addCandidate({
          id: `gm:${m.id}`, kind: 'gmail', url: `https://mail.google.com/mail/u/0/#sent/${m.id}`, date: m.date || '',
          text: m.body || m.snippet || '', title: m.subject || '', meta: { type: 'email', threadId: m.threadId || '', to: m.to || '', subject: m.subject || '', date: m.date || '' },
        });
      }
    } catch (e) {
      coverageFailed = true;
      searches.push({ engine: 'gmail', q: kwq, error: String(e.message || e).slice(0, 120) });
    }
  }

  let kept = false, note = '';
  const evidence = [];
  if (candidates.length > 0) {
    const candText = candidates.map((c) => `[${c.id}] (${(c.date || '').slice(0, 10)}) ${c.text.replace(/\s+/g, ' ').slice(0, 900)}`).join('\n');
    try {
      const out = await chatJSON([
        { role: 'system', content: DEFENSE_SYSTEM },
        { role: 'user', content: `PROMISE (verbatim, made ${isoDate(source?.created_at)}):\n"${promise.quote}"\n\nCANDIDATES:\n${candText.slice(0, 9000)}` },
      ], { maxTokens: 500, temperature: 0 });
      kept = out?.verdict === 'kept';
      note = String(out?.note || '').slice(0, 160);
      for (const ev of out?.evidence || []) {
        const c = candidates.find((x) => x.id === ev.id);
        if (!c) continue;
        if (!allowPrivateMailSearch && !isPublicSourceKind(c.kind)) continue;
        const quote = String(ev.quote || '').trim();
        if (promise.quote.includes(quote) || quote.includes(promise.quote)) continue; // self-quote is not evidence
        const v = verifyQuote(c.text, quote);
        if (!v.ok) continue;
        evidence.push({ source_id: c.id, quote, quote_sha: v.sha, url: c.url, candidate: c });
      }
    } catch (e) {
      coverageFailed = true;
      searches.push({ engine: 'defense-llm', error: String(e.message || e).slice(0, 120) });
    }
  }

  // persist evidence (only verified quotes)
  db.prepare('DELETE FROM evidence WHERE promise_id = ?').run(promise.id);
  for (const ev of evidence) {
    const c = ev.candidate;
    upsertSourceRow(db, { id: c.id, kind: c.kind, url: c.url, author: c.kind === 'gmail' ? 'me' : OWNER, created_at: c.date, text: c.text, meta: c.meta }, putBlob);
    db.prepare('INSERT INTO evidence (promise_id, kind, source_id, quote, quote_sha, url, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(promise.id, 'support', ev.source_id, ev.quote, ev.quote_sha, ev.url, new Date().toISOString());
  }
  log(`defense ${promise.id.slice(0, 6)}: candidates=${candidates.length} evidence=${evidence.length} kept=${kept}${coverageFailed ? ' COVERAGE_FAILED' : ''}`);
  return { searches, evidenceCount: evidence.length, kept, note, coverageFailed };
}
