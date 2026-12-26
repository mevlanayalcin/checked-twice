import { LLM_API_KEY, LLM_API_KEY_HEADER, LLM_BASE_URL, LLM_MODEL } from './config.mjs';

function headers() {
  const h = { 'Content-Type': 'application/json' };
  if (LLM_API_KEY) h[LLM_API_KEY_HEADER] = LLM_API_KEY;
  return h;
}

export async function chat(messages, { maxTokens = 1200, temperature = 0.1, timeoutMs = 90000 } = {}) {
  if (!LLM_BASE_URL) throw new Error('LLM_BASE_URL not configured');
  const body = JSON.stringify({ model: LLM_MODEL, messages, max_tokens: maxTokens, temperature });
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${LLM_BASE_URL}/chat/completions`, { method: 'POST', headers: headers(), body, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`LLM HTTP ${res.status}: ${txt.slice(0, 200)}`);
      }
      const j = await res.json();
      const content = j?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('LLM: no content');
      return content;
    } catch (e) {
      clearTimeout(t);
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export function parseJsonLoose(text) {
  if (!text) return null;
  let s = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(s);
  if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch {}
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(s.slice(first, last + 1)); } catch {}
  }
  const fa = s.indexOf('[');
  const la = s.lastIndexOf(']');
  if (fa >= 0 && la > fa) {
    try { return JSON.parse(s.slice(fa, la + 1)); } catch {}
  }
  return null;
}

export async function chatJSON(messages, opts = {}) {
  const text = await chat(messages, opts);
  const j = parseJsonLoose(text);
  if (j === null) throw new Error('LLM: invalid JSON: ' + text.slice(0, 120));
  return j;
}
