#!/usr/bin/env node
// Measures real wake latency from OUTSIDE the Sprite (run on the dev box, not on the Sprite).
// Protocol (no polling): wait idle longer than the idle timeout -> confirm sleeping out-of-band
// with `fly sprites info` (no HTTP) -> send ONE timed HTTPS request -> record -> repeat n times.
// Reports median + min/max (no p95 claim at n=20).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const FLY = process.env.FLY_BIN || `${process.env.HOME}/.fly/bin/fly`;
const URL = process.argv[2] || 'https://http--santa--default--mevlana.sprites.app/healthz';
const N = Number(process.argv[3] || 20);
const IDLE_WAIT_MS = Number(process.argv[4] || 75000);
const OUT = process.argv[5] || `${process.env.HOME}/twice/wake_samples.json`;

function status() {
  try {
    const out = execFileSync(FLY, ['sprites', 'info', '-o', 'personal', 'santa'], { encoding: 'utf8', timeout: 30000 });
    const m = /^Status:\s+(\S+)/m.exec(out);
    return m ? m[1] : 'unknown';
  } catch (e) {
    return 'error';
  }
}
async function timedGet() {
  const t0 = performance.now();
  const res = await fetch(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now(), { headers: { 'Cache-Control': 'no-cache' } });
  await res.text();
  return { ms: Math.round(performance.now() - t0), http: res.status };
}

const samples = [];
for (let i = 1; i <= N; i++) {
  let st = status();
  let waited = 0;
  while (st === 'running' && waited < 300000) {
    await new Promise((r) => setTimeout(r, 15000));
    waited += 15000;
    st = status();
  }
  await new Promise((r) => setTimeout(r, 4000));
  const st2 = status();
  const t = await timedGet();
  const rec = { i, sleepState: st, stateAfterInfo: st2, ms: t.ms, http: t.http };
  samples.push(rec);
  console.log(JSON.stringify(rec));
  await new Promise((r) => setTimeout(r, IDLE_WAIT_MS));
}
const sorted = samples.map((s) => s.ms).sort((a, b) => a - b);
const n = sorted.length;
const stats = { n, p50: sorted[Math.floor((n - 1) / 2)], min: sorted[0], max: sorted[n - 1], samples };
fs.writeFileSync(OUT, JSON.stringify(stats, null, 1));
console.log('STATS', JSON.stringify({ n: stats.n, p50: stats.p50, min: stats.min, max: stats.max }));
