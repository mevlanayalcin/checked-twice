import { GH_API_BASE, GH_TOKEN, OWNER } from './config.mjs';

function headers() {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'checked-twice',
  };
  if (GH_TOKEN) h.Authorization = `Bearer ${GH_TOKEN}`;
  return h;
}

export async function ghGet(path, { timeoutMs = 25000, retries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${GH_API_BASE}${path}`, { headers: headers(), signal: ctrl.signal });
      const text = await res.text();
      if ((res.status === 403 || res.status === 429) && /rate limit|secondary/i.test(text) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 20000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`GitHub ${res.status} ${path}: ${text.slice(0, 160)}`);
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(t);
    }
  }
}

export async function ghPost(path, body, { timeoutMs = 25000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${GH_API_BASE}${path}`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub POST ${res.status} ${path}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(t);
  }
}

export function ownerLogin() {
  return OWNER;
}
