import { chatJSON } from './llm.mjs';
import { STILL_OWED_DAYS } from './config.mjs';
import { ageDays } from './text.mjs';

const JUDGE_SYSTEM = `You are the Judge in "Checked Twice". Weigh only the verified evidence quotes below and say whether the promise was kept.
Mark kept=true ONLY if the verified quotes show the promised outcome itself actually happened — not merely progress, readiness, a plan, an offer, or a related activity.
If the promise has a timing condition (e.g. "before moving #N out of Draft"), kept=true requires that the evidence shows the change happened before that point; the SEARCHES RUN line may carry the timeline date (github-timeline ready_for_review at ...).
Return strict JSON only: {"kept": true|false, "confidence": 0.0-1.0, "reasoning": "<=160 chars", "flip_condition": "<=80 chars: the one piece of evidence that would reverse your verdict"}`;

export async function judgePromise(db, promise, source, { searches = [], evidenceCount = 0, kept = false, note = '', coverageFailed = false } = {}) {
  const evRows = db.prepare('SELECT e.source_id, e.quote, e.url, s.created_at AS src_date FROM evidence e LEFT JOIN sources s ON s.id = e.source_id WHERE e.promise_id = ?').all(promise.id)
    .filter((e) => !(String(promise.quote).includes(e.quote) || String(e.quote).includes(promise.quote)));
  let confidence = 0;
  let reasoning = note || '';
  let flip = '';
  let keptFinal = kept && evRows.length > 0;

  if (evRows.length > 0) {
    try {
      const out = await chatJSON([
        { role: 'system', content: JUDGE_SYSTEM },
        { role: 'user', content: `PROMISE (verbatim, made ${(source?.created_at || promise.created_at || '').slice(0, 10)}):\n"${promise.quote}"\nDEADLINE: ${promise.deadline_iso || 'none'}\nSEARCHES RUN: ${(searches || []).map((x) => `${x.engine}: ${x.q} -> ${x.results ?? x.error ?? ''}${x.at ? ' at ' + x.at : ''}`).join('; ').slice(0, 600)}\nVERIFIED EVIDENCE QUOTES (each with the date of its source):\n${evRows.map((e, i) => `${i + 1}. "${e.quote}" — source dated ${(e.src_date || 'unknown').slice(0, 10)}`).join('\n')}` },
      ], { maxTokens: 400, temperature: 0 });
      keptFinal = out?.kept === true;
      confidence = Math.max(0, Math.min(1, Number(out?.confidence) || 0));
      reasoning = String(out?.reasoning || reasoning).slice(0, 220);
      flip = String(out?.flip_condition || '').slice(0, 120);
    } catch {
      // keep the Defense's judgment if the Judge LLM is unavailable
      confidence = 0.5;
    }
  }

  const now = Date.now();
  const age = ageDays(promise.created_at, now);
  const dl = promise.deadline_iso ? new Date(promise.deadline_iso).getTime() : null;
  let state;
  if (evRows.length > 0 && keptFinal) state = 'Kept';
  else if (coverageFailed) state = 'Unclear';
  else if (dl !== null && dl < now) state = 'Broken';
  else if (dl === null && age >= STILL_OWED_DAYS) state = 'Still owed';
  else state = 'Open';

  const ts = new Date().toISOString();
  db.prepare('UPDATE promises SET state=?, confidence=?, reasoning=?, searches=?, verdict_at=?, updated_at=? WHERE id=?')
    .run(state, confidence, reasoning + (flip ? ` | flip: ${flip}` : ''), JSON.stringify(searches || []), ts, ts, promise.id);
  return { state, confidence, reasoning, flip };
}
