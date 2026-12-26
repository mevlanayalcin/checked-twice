#!/usr/bin/env node
import { openDb, logEvent, nowIso } from './db.mjs';
import { ingestGithub } from './ingest-github.mjs';
import { ingestGmail } from './ingest-gmail.mjs';
import { runProsecutor } from './prosecutor.mjs';
import { runDefense } from './defense.mjs';
import { judgePromise } from './judge.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

export function stateCounts(db) {
  const rows = db.prepare('SELECT state, COUNT(*) AS n FROM promises GROUP BY state').all();
  const out = {};
  for (const r of rows) out[r.state] = r.n;
  return out;
}

export async function runRound({ skipIngest = false, judgeLimit = 40, proseLimit = 120, forceJudge = false, log = console.log } = {}) {
  const db = openDb();
  const started = nowIso();
  const runId = Number(db.prepare('INSERT INTO runs (started_at) VALUES (?)').run(started).lastInsertRowid);
  const stats = {};
  try {
    if (!skipIngest) {
      try { stats.github = await ingestGithub(db, { log }); } catch (e) { stats.github_error = String(e.message || e).slice(0, 200); log('github ingest error: ' + stats.github_error); }
      try { stats.gmail = await ingestGmail(db, { log }); } catch (e) { stats.gmail_error = String(e.message || e).slice(0, 200); log('gmail ingest error: ' + stats.gmail_error); }
    }
    stats.prosecutor = await runProsecutor(db, { limit: proseLimit, log });

    const staleBefore = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
    const promises = forceJudge
      ? db.prepare(`
          SELECT p.*, s.text AS source_text, s.created_at AS source_created_at, s.kind AS source_kind, s.url AS source_url, s.meta AS source_meta
          FROM promises p JOIN sources s ON s.id = p.source_id
          WHERE p.state != 'Kept'
          ORDER BY p.created_at LIMIT ?`).all(judgeLimit)
      : db.prepare(`
          SELECT p.*, s.text AS source_text, s.created_at AS source_created_at, s.kind AS source_kind, s.url AS source_url, s.meta AS source_meta
          FROM promises p JOIN sources s ON s.id = p.source_id
          WHERE p.state != 'Kept' AND (p.verdict_at IS NULL OR p.verdict_at < ?)
          ORDER BY p.created_at LIMIT ?`).all(staleBefore, judgeLimit);

    let judged = 0, keptN = 0;
    const CONCURRENCY = Number(process.env.TWICE_CONCURRENCY || 4);
    let idx = 0;
    async function worker() {
      for (;;) {
        const my = idx++;
        if (my >= promises.length) return;
        const p = promises[my];
        const source = { created_at: p.source_created_at, kind: p.source_kind, url: p.source_url, meta: p.source_meta };
        try {
          const dres = await runDefense(db, p, source, { log });
          const jres = await judgePromise(db, p, source, dres);
          judged++;
          if (jres.state === 'Kept') keptN++;
        } catch (e) {
          log(`judge error ${p.id}: ${String(e.message || e).slice(0, 120)}`);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, promises.length)) }, () => worker()));
    stats.judged = judged;
    stats.kept = keptN;
    stats.states = stateCounts(db);
    stats.sources = db.prepare('SELECT COUNT(*) AS n FROM sources').get().n;
    stats.promises = db.prepare('SELECT COUNT(*) AS n FROM promises').get().n;
    stats.dropped_charges = Number(db.prepare("SELECT v FROM meta WHERE k='dropped_charges'").get()?.v || 0);
    db.prepare('UPDATE runs SET finished_at=?, stats=? WHERE id=?').run(nowIso(), JSON.stringify(stats), runId);
    logEvent(db, 'round', JSON.stringify(stats));
    log('ROUND STATS ' + JSON.stringify(stats));
    return stats;
  } catch (e) {
    db.prepare('UPDATE runs SET finished_at=?, stats=? WHERE id=?').run(nowIso(), JSON.stringify({ error: String(e.message || e) }), runId);
    throw e;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runRound({
    skipIngest: flag('--skip-ingest'),
    judgeLimit: Number(opt('--judge-limit', 40)),
    proseLimit: Number(opt('--pros-limit', 120)),
    forceJudge: flag('--force'),
  }).catch((e) => { console.error(e); process.exit(1); });
}
