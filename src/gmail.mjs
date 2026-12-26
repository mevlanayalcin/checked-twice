import { GMAIL_RELAY_TOKEN, GMAIL_RELAY_URL } from './config.mjs';

function headers() {
  const h = { Accept: 'application/json' };
  if (GMAIL_RELAY_TOKEN) h.Authorization = `Bearer ${GMAIL_RELAY_TOKEN}`;
  return h;
}

async function relayGet(path, params) {
  if (!GMAIL_RELAY_URL) throw new Error('GMAIL_RELAY_URL not configured');
  const qs = new URLSearchParams(params || {}).toString();
  const url = `${GMAIL_RELAY_URL}${path}${qs ? '?' + qs : ''}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, { headers: headers(), signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`Gmail relay ${res.status} ${path}: ${text.slice(0, 160)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}

export async function relaySent({ after, before, limit = 100, page = 0 }) {
  return relayGet('/sent', { after, before, limit, page });
}

export async function relayThread({ id, limit = 50 }) {
  return relayGet('/thread', { id, limit });
}

export async function relaySearch({ q, after, before, limit = 25 }) {
  const p = { q, limit };
  if (after) p.after = after;
  if (before) p.before = before;
  return relayGet('/search', p);
}
