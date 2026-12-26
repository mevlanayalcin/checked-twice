// Text helpers: quoted-block stripping and simple deadline resolution (UTC, against message timestamp).

export function stripQuoted(text) {
  let t = String(text || '').replace(/\r/g, '');
  // cut forwarded blocks
  t = t.replace(/^-{2,}\s*Forwarded message\s*-{2,}[\s\S]*$/im, '');
  const lines = t.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^>/.test(line.trim())) continue;
    if (/^\s*On .+wrote:\s*$/i.test(line)) break;
    if (/^\s*On .+wrote:/i.test(line) && line.length < 300) break;
    if (/tarihinde şunu yazdı/i.test(line)) break;
    if (/^-{2,}\s*$/i.test(line.trim()) || /^--\s*$/.test(line)) break;
    if (/^\s*Sent from my /i.test(line)) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function looksLikePromiseCandidate(text) {
  const clean = stripQuoted(text);
  if (clean.length < 20) return false;
  return /\b(i will|i'll|we will|we'll|will (send|share|follow|do|check|get back|provide|prepare|submit|apply|update|create|write|reply|schedule|review|include|add|fix|finish|report|look|confirm|investigate|test|be)|happy to|promise|commit|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|eod|end of)|tomorrow|next week|next month|end of (the )?(week|month)|asap)\b/i.test(clean);
}

const WD = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function endOfDayUtc(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59)).toISOString();
}

// Resolve a deadline phrase against the source timestamp (UTC). Returns ISO string or null.
export function resolveDeadline(raw, createdAtIso) {
  if (!raw) return null;
  const base = new Date(createdAtIso || Date.now());
  if (isNaN(base.getTime())) return null;
  const s = String(raw).toLowerCase().trim();
  const addDays = (n) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() + n); return d; };

  if (/\btomorrow\b/.test(s)) return endOfDayUtc(addDays(1));
  if (/\b(today|eod|end of day|tonight)\b/.test(s)) return endOfDayUtc(base);

  for (const [name, idx] of Object.entries(WD)) {
    if (new RegExp(`\\b${name}\\b`).test(s)) {
      let delta = (idx - base.getUTCDay() + 7) % 7;
      if (delta === 0) delta = 7;
      if (/\bnext\b/.test(s)) delta += 7;
      return endOfDayUtc(addDays(delta));
    }
  }
  if (/\bnext week\b/.test(s)) {
    const d = new Date(base);
    const dow = d.getUTCDay();
    const daysToSunday = (7 - dow) % 7;
    d.setUTCDate(d.getUTCDate() + daysToSunday + 7);
    return endOfDayUtc(d);
  }
  if (/\b(end of (the )?week|eow|this week)\b/.test(s)) {
    const d = new Date(base);
    const daysToSunday = (7 - d.getUTCDay()) % 7;
    d.setUTCDate(d.getUTCDate() + daysToSunday);
    return endOfDayUtc(d);
  }
  if (/\bnext month\b/.test(s)) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 2, 0, 23, 59, 59));
    return d.toISOString();
  }
  if (/\bend of (the )?month\b/.test(s)) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0, 23, 59, 59));
    return d.toISOString();
  }
  let m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), MONTHS[m[1]], Number(m[2]), 23, 59, 59));
    if (d.getTime() < base.getTime()) d.setUTCFullYear(d.getUTCFullYear() + 1);
    return d.toISOString();
  }
  m = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), MONTHS[m[2]], Number(m[1]), 23, 59, 59));
    if (d.getTime() < base.getTime()) d.setUTCFullYear(d.getUTCFullYear() + 1);
    return d.toISOString();
  }
  m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59)).toISOString();
  return null;
}

export function ageDays(createdAtIso, now = Date.now()) {
  const t = new Date(createdAtIso).getTime();
  if (isNaN(t)) return 0;
  return Math.floor((now - t) / 86400000);
}
