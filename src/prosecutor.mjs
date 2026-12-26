import { chatJSON } from './llm.mjs';
import { sha256Hex, verifyQuote } from './verifier.mjs';
import { looksLikePromiseCandidate, resolveDeadline, stripQuoted } from './text.mjs';
import { getMeta, logEvent, nowIso, setMeta } from './db.mjs';
import { OWNER } from './config.mjs';

const SYSTEM = `You are the Prosecutor in "Checked Twice". You extract commitments the author made in the text below.
A commitment is a statement in which the author (Mevlana Yalcin — GitHub login "mevlanayalcin", email mevlanayalcin@gmail.com) promises to do something in the future, or a deliverable the author committed to ship.

INCLUDE:
- Personal promises to do something: "I'll add a test before moving #2822 out of Draft", "we will send the report", "we'll spin up the stack once the quota is raised".
- Deliverables listed in an issue or PR that the author opened (its Scope / plan / checklist items are commitments the author made).

EXCLUDE (do NOT extract):
- Policies and assurances: "I will only use my own test resources", "I will keep both under the tagging rules", "we will comply".
- Courtesy or conditional offers with no deliverable: "happy to follow up if needed", "we'll reach out if anything comes up", "let me know if you need anything", "I'll reply right away".
- Requests, questions, statements of fact, completed actions, and anything written by someone else.

Rules:
- Each quote MUST be an exact, verbatim substring of the text (copy-paste; keep the same words, punctuation and spacing). Keep each quote one sentence or clause, 12-220 characters.
- deadline_raw: the deadline phrase as written (e.g. "by Friday", "tomorrow", "before Dec 20"), or null if none. Do not invent deadlines.
- If there are no commitments, return {"promises":[]}.
Return strict JSON only: {"promises":[{"quote":"...","deadline_raw":null}]}`;

export async function prosecuteSource(db, source, { log = () => {} } = {}) {
  const clean = stripQuoted(source.text);
  let out;
  try {
    out = await chatJSON([
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `SOURCE KIND: ${source.kind}\nSOURCE DATE: ${source.created_at}\n\nTEXT:\n"""\n${clean.slice(0, 6000)}\n"""` },
    ], { maxTokens: 800, temperature: 0 });
  } catch (e) {
    log(`prosecutor error ${source.id}: ${String(e.message || e).slice(0, 120)}`);
    return { added: 0, dropped: 0, error: true };
  }
  const items = Array.isArray(out?.promises) ? out.promises : [];
  let added = 0, dropped = 0;
  const ins = db.prepare(`INSERT OR IGNORE INTO promises (id, source_id, quote, quote_sha, deadline_iso, deadline_raw, state, created_at, updated_at)
                          VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const it of items) {
    let quote = String(it?.quote || '').trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
    if (!quote) continue;
    const v = verifyQuote(source.text, quote);
    if (!v.ok) {
      dropped++;
      const n = Number(getMeta(db, 'dropped_charges', '0')) + 1;
      setMeta(db, 'dropped_charges', String(n));
      continue;
    }
    const deadlineRaw = it.deadline_raw ? String(it.deadline_raw).slice(0, 80) : null;
    const deadlineIso = deadlineRaw ? resolveDeadline(deadlineRaw, source.created_at) : null;
    const id = sha256Hex(`${source.id}|${quote}`).slice(0, 16);
    const r = ins.run(id, source.id, quote, v.sha, deadlineIso, deadlineRaw, 'Unclear', source.created_at || nowIso(), nowIso());
    if (r.changes > 0) added++;
  }
  db.prepare('UPDATE sources SET prosecuted_at = ? WHERE id = ?').run(nowIso(), source.id);
  if (added || dropped) log(`prosecutor ${source.id}: +${added} promises, dropped ${dropped}`);
  return { added, dropped };
}

export async function runProsecutor(db, { limit = 200, log = () => {} } = {}) {
  const rows = db.prepare(`SELECT id, kind, url, author, created_at, text, meta FROM sources WHERE prosecuted_at IS NULL ORDER BY created_at`).all();
  const candidates = [];
  const skip = db.prepare('UPDATE sources SET prosecuted_at = ? WHERE id = ?');
  for (const s of rows) {
    let meta = {};
    try { meta = JSON.parse(s.meta || '{}'); } catch {}
    const isAuthoredIssue = meta.type === 'issue' && (s.author || '') === OWNER && (s.text || '').length > 60;
    if (looksLikePromiseCandidate(s.text) || isAuthoredIssue) candidates.push(s);
    else skip.run(nowIso(), s.id);
  }
  const batch = candidates.slice(0, limit);
  let added = 0, dropped = 0, processed = 0;
  let idx = 0;
  const CONC = Number(process.env.TWICE_PROSEC_CONCURRENCY || 4);
  async function worker() {
    for (;;) {
      const my = idx++;
      if (my >= batch.length) return;
      try {
        const r = await prosecuteSource(db, batch[my], { log });
        processed++;
        added += r.added || 0;
        dropped += r.dropped || 0;
      } catch (e) {
        log(`prosecutor worker error: ${String(e.message || e).slice(0, 100)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONC, Math.max(1, batch.length)) }, () => worker()));
  log(`prosecutor: candidates=${candidates.length} processed=${processed} added=${added} dropped=${dropped}`);
  return { candidates: candidates.length, processed, added, dropped };
}
