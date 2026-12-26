import { chatJSON } from './llm.mjs';
import { sha256Hex, verifyQuote } from './verifier.mjs';
import { looksLikePromiseCandidate, resolveDeadline, stripQuoted } from './text.mjs';
import { getMeta, logEvent, nowIso, setMeta } from './db.mjs';

const SYSTEM = `You are the Prosecutor in "Checked Twice". You extract commitments the author made in the text below.
A commitment is a statement in which the author (Mevlana Yalcin — GitHub login "mevlanayalcin", email mevlanayalcin@gmail.com) promises to do something in the future: e.g. "I'll send the deck", "we will apply", "happy to do the case study", "will share once live".
Rules:
- ONLY promises made by the author. Ignore requests, questions, statements of fact, completed actions, and anything written by someone else.
- Each quote MUST be an exact, verbatim substring of the text (copy-paste; keep the same words, punctuation and spacing). Keep each quote one sentence or clause, 12-220 characters.
- deadline_raw: the deadline phrase as written (e.g. "by Friday", "tomorrow", "next week"), or null if none. Do not invent deadlines.
- If there are no commitments, return {"promises":[]}.
Return strict JSON only: {"promises":[{"quote":"...","deadline_raw":null}]}`;

export async function prosecuteSource(db, source, { log = () => {} } = {}) {
  const clean = stripQuoted(source.text);
  if (!looksLikePromiseCandidate(clean)) return { added: 0, dropped: 0, skipped: true };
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
  const rows = db.prepare(`SELECT id, kind, url, created_at, text FROM sources WHERE prosecuted_at IS NULL ORDER BY created_at`).all();
  const candidates = [];
  const skip = db.prepare('UPDATE sources SET prosecuted_at = ? WHERE id = ?');
  for (const s of rows) {
    if (looksLikePromiseCandidate(s.text)) candidates.push(s);
    else skip.run(nowIso(), s.id);
  }
  const batch = candidates.slice(0, limit);
  let added = 0, dropped = 0, processed = 0;
  for (const s of batch) {
    const r = await prosecuteSource(db, s, { log });
    processed++;
    added += r.added || 0;
    dropped += r.dropped || 0;
  }
  log(`prosecutor: candidates=${candidates.length} processed=${processed} added=${added} dropped=${dropped}`);
  return { candidates: candidates.length, processed, added, dropped };
}
