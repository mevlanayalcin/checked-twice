// Fail-closed public visibility rules and DTO allowlists for Checked Twice.
// Only verified public GitHub promises and verified public GitHub evidence may appear on public routes.

export const PUBLIC_SOURCE_KINDS = Object.freeze(new Set(['github']));
export const PUBLIC_SEARCH_ENGINES = Object.freeze(new Set([
  'github-thread',
  'github-timeline',
  'github-issues',
  'github-commits',
]));

const PUBLIC_GH_PATH_RE = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/.*)?$/;
const PRIVATE_REF_RE = /mail\.google\.com|\bgm:[a-f0-9]{6,}/i;

export function isPublicSourceKind(kind) {
  return typeof kind === 'string' && PUBLIC_SOURCE_KINDS.has(kind);
}

export function isPublicGithubUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (u.hostname !== 'github.com') return false;
    if (u.username || u.password) return false;
    return PUBLIC_GH_PATH_RE.test(u.pathname);
  } catch {
    return false;
  }
}

export function isPublicPromise(promise) {
  if (!promise || typeof promise !== 'object') return false;
  if (!isPublicSourceKind(promise.kind)) return false;
  if (typeof promise.source_id !== 'string' || !promise.source_id.startsWith('gh:')) return false;
  const url = promise.source_url !== undefined ? promise.source_url : promise.url;
  return isPublicGithubUrl(url);
}

export function isPublicEvidenceRow(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (!isPublicSourceKind(ev.source_kind)) return false;
  if (typeof ev.source_id !== 'string' || !ev.source_id.startsWith('gh:')) return false;
  if (!isPublicGithubUrl(ev.url)) return false;
  if (ev.evidence_source_url && !isPublicGithubUrl(ev.evidence_source_url)) return false;
  return true;
}

export function parseSearches(raw) {
  if (Array.isArray(raw)) return raw.filter((x) => x && typeof x === 'object');
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === 'object') : [];
  } catch {
    return [];
  }
}

export function sanitizeSearchesForPublic(rawSearches, { isPublic = false } = {}) {
  const list = parseSearches(rawSearches);
  if (!isPublic) {
    return list.map((s) => {
      const eng = String(s.engine || '');
      const isGh = eng === 'github' || PUBLIC_SEARCH_ENGINES.has(eng);
      const hasErr = Boolean(s.error) || s.status === 'unavailable';
      return {
        engine: isGh ? 'github' : 'private-source',
        q: null,
        results: null,
        status: hasErr ? 'unavailable' : 'checked',
        at: null,
        redacted: true,
      };
    });
  }
  const out = [];
  for (const s of list) {
    const engine = String(s.engine || '');
    if (!PUBLIC_SEARCH_ENGINES.has(engine)) continue;
    const hasErr = Boolean(s.error) || s.status === 'unavailable';
    const num = Number(s.results);
    out.push({
      engine,
      q: typeof s.q === 'string' && !PRIVATE_REF_RE.test(s.q) ? s.q : '',
      results: hasErr ? null : (Number.isFinite(num) ? num : 0),
      status: hasErr ? 'unavailable' : 'ok',
      at: engine === 'github-timeline' && typeof s.at === 'string' ? s.at : null,
      redacted: false,
    });
  }
  return out;
}

export function isReasoningTainted({ isPublic, rawSearches = [], evidence = [], reasoning = '' }) {
  if (!isPublic) return true;
  if (Array.isArray(evidence) && evidence.some((ev) => !isPublicEvidenceRow(ev))) return true;
  const list = parseSearches(rawSearches);
  for (const s of list) {
    const engine = String(s.engine || '');
    if (PUBLIC_SEARCH_ENGINES.has(engine)) continue;
    if (engine === 'defense-llm') continue;
    // Fail-closed: any non-public search engine that returned hits or non-zero/unknown results taints LLM output.
    const num = Number(s.results);
    if (Boolean(s.at) || (Number.isFinite(num) && num > 0) || (!s.error && s.results !== 0 && s.results !== undefined && s.results !== null)) {
      return true;
    }
  }
  if (typeof reasoning === 'string' && PRIVATE_REF_RE.test(reasoning)) return true;
  return false;
}

function safeRepoLabel(metaRaw) {
  let meta = {};
  try {
    meta = typeof metaRaw === 'string' ? JSON.parse(metaRaw || '{}') : (metaRaw || {});
  } catch {}
  if (typeof meta.repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(meta.repo)) {
    const num = meta.number != null && /^\d+$/.test(String(meta.number)) ? `#${meta.number}` : '';
    return `${meta.repo}${num}`;
  }
  return 'github';
}

export function projectHomePromise(row, { owner = false } = {}) {
  const isPublic = isPublicPromise(row);
  if (owner) {
    return {
      id: row.id,
      state: row.state,
      quote: row.quote,
      created_at: row.created_at,
      reply_sent_at: row.reply_sent_at || null,
      reply_url: row.reply_url || null,
      deadline_iso: row.deadline_iso || null,
      deadline_raw: row.deadline_raw || null,
      confidence: row.confidence ?? null,
      kind: row.kind,
      is_public: isPublic,
      url: row.url || '',
      repo: isPublic ? safeRepoLabel(row.meta) : (row.kind === 'github' ? safeRepoLabel(row.meta) : ''),
    };
  }
  if (!isPublic) {
    return {
      id: row.id,
      state: row.state,
      quote: null,
      created_at: row.created_at,
      reply_sent_at: null,
      reply_url: null,
      deadline_iso: null,
      deadline_raw: null,
      confidence: row.confidence ?? null,
      kind: 'private',
      is_public: false,
      url: '',
      repo: '',
    };
  }
  return {
    id: row.id,
    state: row.state,
    quote: row.quote,
    created_at: row.created_at,
    reply_sent_at: row.reply_sent_at || null,
    reply_url: isPublicGithubUrl(row.reply_url) ? row.reply_url : null,
    deadline_iso: row.deadline_iso || null,
    deadline_raw: row.deadline_raw || null,
    confidence: row.confidence ?? null,
    kind: 'github',
    is_public: true,
    url: row.url,
    repo: safeRepoLabel(row.meta),
  };
}

export function projectReceiptForViewer({ promise, evidence = [], owner = false, draft = '' }) {
  const isPublic = isPublicPromise(promise);
  const rawSearches = parseSearches(promise.searches);

  if (owner) {
    return {
      canSee: true,
      isPublic,
      promise: {
        id: promise.id,
        state: promise.state,
        quote: promise.quote,
        quote_sha: promise.quote_sha,
        created_at: promise.created_at,
        deadline_iso: promise.deadline_iso || null,
        deadline_raw: promise.deadline_raw || null,
        confidence: promise.confidence ?? null,
        reasoning: promise.reasoning || null,
        reasoning_redacted: false,
        kind: promise.kind,
        is_public: isPublic,
        reply_sent_at: promise.reply_sent_at || null,
        reply_url: promise.reply_url || null,
      },
      source: { url: promise.source_url || '' },
      searches: rawSearches.map((s) => ({
        engine: String(s.engine || ''),
        q: typeof s.q === 'string' ? s.q : '',
        results: s.results ?? null,
        error: s.error ? String(s.error) : null,
        at: typeof s.at === 'string' ? s.at : null,
        redacted: false,
      })),
      evidence: evidence.map((e) => ({
        quote: e.quote || '',
        quote_sha: e.quote_sha || '',
        url: e.url || '',
        src_date: e.src_date || null,
        source_kind: e.source_kind || null,
        is_public: isPublicEvidenceRow(e),
      })),
      redactedEvidenceCount: 0,
      draft: draft || '',
    };
  }

  if (!isPublic) {
    return {
      canSee: false,
      isPublic: false,
      promise: {
        id: promise.id,
        state: promise.state,
        quote: null,
        quote_sha: null,
        created_at: promise.created_at,
        deadline_iso: null,
        deadline_raw: null,
        confidence: promise.confidence ?? null,
        reasoning: null,
        reasoning_redacted: Boolean(promise.reasoning),
        kind: 'private',
        is_public: false,
        reply_sent_at: null,
        reply_url: null,
      },
      source: { url: null },
      searches: sanitizeSearchesForPublic(rawSearches, { isPublic: false }),
      evidence: [],
      redactedEvidenceCount: evidence.length,
      draft: '',
    };
  }

  const publicEvidence = evidence
    .filter(isPublicEvidenceRow)
    .map((e) => ({
      quote: e.quote || '',
      quote_sha: e.quote_sha || '',
      url: e.url,
      src_date: e.src_date || null,
      is_public: true,
    }));
  const redactedEvidenceCount = evidence.length - publicEvidence.length;
  const tainted = isReasoningTainted({
    isPublic: true,
    rawSearches,
    evidence,
    reasoning: promise.reasoning,
  });

  return {
    canSee: true,
    isPublic: true,
    promise: {
      id: promise.id,
      state: promise.state,
      quote: promise.quote,
      quote_sha: promise.quote_sha,
      created_at: promise.created_at,
      deadline_iso: promise.deadline_iso || null,
      deadline_raw: promise.deadline_raw || null,
      confidence: promise.confidence ?? null,
      reasoning: tainted ? null : (promise.reasoning || null),
      reasoning_redacted: Boolean(promise.reasoning) && tainted,
      kind: 'github',
      is_public: true,
      reply_sent_at: promise.reply_sent_at || null,
      reply_url: isPublicGithubUrl(promise.reply_url) ? promise.reply_url : null,
    },
    source: { url: promise.source_url },
    searches: sanitizeSearchesForPublic(rawSearches, { isPublic: true }),
    evidence: publicEvidence,
    redactedEvidenceCount,
    draft: '',
  };
}

export function projectRawForViewer({ promise, owner = false }) {
  const isPublic = isPublicPromise(promise);
  if (!owner && !isPublic) {
    return {
      allowed: false,
      isPublic: false,
      promise: { id: promise.id, kind: 'private', is_public: false },
      source: null,
    };
  }
  return {
    allowed: true,
    isPublic,
    promise: {
      id: promise.id,
      kind: owner ? promise.kind : 'github',
      is_public: isPublic,
      quote: promise.quote,
      quote_sha: promise.quote_sha,
    },
    source: {
      text: promise.source_text || '',
      blob_sha: promise.source_blob_sha || '',
    },
  };
}

export function projectSpeakForViewer({ promise, owner = false }) {
  const isPublic = isPublicPromise(promise);
  const canSee = owner || isPublic;
  const clean = (t) => String(t || '').replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim();
  const line = canSee
    ? `${clean(promise.quote)}. Verdict: ${promise.state}. No quote, no charge.`
    : `A private promise. ${promise.state}. No quote, no charge.`;
  return { isPublic, canSee, line };
}
