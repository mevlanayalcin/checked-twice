import { knitSvg } from './knitfont.mjs';
import { ageDays } from './text.mjs';
import {
  isPublicEvidenceRow,
  isPublicGithubUrl,
  isPublicPromise,
  isPublicSourceKind,
  isReasoningTainted,
  parseSearches,
  sanitizeSearchesForPublic,
} from './visibility.mjs';

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const STATE_CLASS = {
  Kept: 'kept', Broken: 'broken', 'Still owed': 'still-owed', Open: 'open', Unclear: 'unclear',
};

export function stateLabel(state, promise, { canSee = true } = {}) {
  if (state === 'Still owed') return `Still owed · no deadline given, ${ageDays(promise.created_at)} days old`;
  if (state === 'Broken') return 'Broken · deadline passed, no evidence found';
  if (state === 'Kept') return 'Kept · quoted evidence';
  if (state === 'Open') {
    if (!canSee) return 'Open · details redacted';
    return promise.deadline_iso ? `Open · due ${String(promise.deadline_iso).slice(0, 10)}` : 'Open · less than 30 days old';
  }
  return 'Unclear · not enough coverage to judge';
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

export function fmtAge(iso) {
  const d = ageDays(iso);
  if (d <= 0) return 'today';
  if (d === 1) return '1 day ago';
  return `${d} days ago`;
}

export function layout({ title, content, owner = false, ugly = false, lastSeen = '', wake = null, nav = '' }) {
  const wakeTxt = wake && wake.n > 0
    ? `woke in <strong>${wake.p50} ms</strong> median (min ${wake.min}, max ${wake.max}, n=${wake.n}, measured from outside)`
    : 'wake latency not measured yet';
  const status = `Sprite: <span class="pill">last seen ${esc(lastSeen)}</span> · ${wakeTxt} · <span class="pill">no API keys on the Sprite</span>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Checked Twice — a Santa on a Fly.io Sprite that lists promises found in your GitHub and sent mail, and checks them twice. No quote, no charge.">
<title>${esc(title)} · Checked Twice</title>
<link rel="stylesheet" href="/static/knit.css?v=3">
</head>
<body class="${ugly ? 'ugly' : ''}">
<a class="skip" href="#ledger">Skip to the ledger</a>
<div class="snow" aria-hidden="true"></div>
<header class="masthead">
  <div class="brand">${knitSvg('CHECKED TWICE', { cell: 9, className: 'knit-word brand-knit', label: 'Checked Twice' })}</div>
  <p class="tagline">A Santa on a Sprite. He lists promises found in your GitHub and sent mail, and checks them twice. <strong>No quote, no charge.</strong></p>
  <p class="statusline">${status}</p>
  <nav class="topnav">
    <a href="/">The ledger</a>
    <a href="/how">How he checks</a>
    ${owner ? '<a href="/logout">Sign out (owner)</a>' : '<a href="/login">Owner sign-in</a>'}
    <button type="button" class="ugly-btn" id="ugly-toggle" aria-pressed="${ugly ? 'true' : 'false'}">Pull the thread</button>
  </nav>
  ${nav}
</header>
<main id="ledger">
${content}
</main>
<footer class="foot">
  <p>Built for Fly.io Hack-mas 2026 · runs on Sprite <code>santa</code> · promises come from GitHub and sent mail through Sprites connectors.</p>
  <p>Every charge quotes its source byte-for-byte or is dropped. Care labels show the SHA-256 of the exact quote. <a href="/how">How he checks</a>.</p>
</footer>
<div class="thread-wrap" aria-hidden="true"><span class="thread-tag">Pull me</span><button type="button" class="thread" id="thread" aria-label="Pull the thread to toggle Ugly Mode" title="Pull the thread (or press U)"></button></div>
<script src="/static/knit.js?v=3" defer></script>
</body>
</html>`;
}

function stitchRow(colorVar, n = 40) {
  const cells = [];
  for (let i = 0; i < n; i++) {
    cells.push(`<svg class="stitch" viewBox="0 0 12 10" width="12" height="10" aria-hidden="true"><path d="M1.5 8.5 Q6 1.5 10.5 8.5" fill="none" stroke="${colorVar}" stroke-width="3" stroke-linecap="round"/></svg>`);
  }
  return `<div class="stitch-row" aria-hidden="true">${cells.join('')}</div>`;
}

function resolveIsPublic(promise) {
  if (typeof promise?.is_public === 'boolean') return promise.is_public;
  return isPublicPromise(promise);
}

export function homePage({ promises, counts, owner = false, wake, lastSeen, dropped, total, lastRound, ugly = false }) {
  const sections = [
    { state: 'Still owed', heading: 'Coal pending', blurb: 'Explicit promises with no deadline given, at least 30 days old, and no fulfilment evidence after an adequate search.' },
    { state: 'Broken', heading: 'Broken', blurb: 'A deadline passed and no evidence of fulfilment was found. Every broken receipt shows exactly what was searched.' },
    { state: 'Open', heading: 'Open', blurb: 'Not due yet, or less than 30 days old with no deadline given.' },
    { state: 'Unclear', heading: 'Unclear', blurb: 'No resolvable deadline and not old enough, or the search coverage was inadequate.' },
    { state: 'Kept', heading: 'Kept', blurb: 'Quoted evidence of fulfilment survived the byte-exact check.' },
  ];
  const byState = {};
  for (const p of promises) (byState[p.state] ||= []).push(p);

  const sweater = `<section class="sweater" aria-label="The year's sweater">
    <h2 class="knit-h">${knitSvg('THE YEAR IN STITCHES', { cell: 6 })}</h2>
    <div class="bands">
      ${(() => { const maxN = Math.max(1, ...['Kept', 'Still owed', 'Broken', 'Open', 'Unclear'].map((x) => counts[x] || 0)); return ['Kept', 'Still owed', 'Broken', 'Open', 'Unclear'].map((st) => {
        const n = counts[st] || 0;
        const cls = STATE_CLASS[st];
        const stitches = Math.max(2, Math.round((n / maxN) * 48));
        return `<div class="band-strip state-${cls}">
          ${stitchRow(`var(--${cls})`, stitches)}
          <div class="band-meta"><span class="band-name">${esc(st)}</span><span class="band-count">${n}</span></div>
        </div>`;
      }).join(''); })()}
    </div>
    <p class="sweater-note">${total} promises pulled from GitHub and sent mail in 2026 · <strong>Dropped charges: ${dropped}</strong> — a quote that did not match its source byte-for-byte never reaches the list. No quote, no charge.</p>
  </section>`;

  const listSections = sections.map(({ state, heading, blurb }) => {
    const rows = (byState[state] || []);
    if (!rows.length) return '';
    const cls = STATE_CLASS[state];
    const items = rows.map((p) => {
      const isPublic = resolveIsPublic(p);
      const canSee = Boolean(owner) || isPublic;
      const quoteTxt = canSee ? p.quote : '— private source · quote redacted —';
      const src = !canSee
        ? ''
        : (isPublicSourceKind(p.kind) && isPublicGithubUrl(p.url)
          ? `<a class="src" href="${esc(p.url)}" rel="noopener">${esc(p.repo || 'github')}</a>`
          : `<span class="src">${esc(p.kind === 'gmail' ? 'email' : (p.kind || 'private'))}</span>`);
      return `<li class="band state-${cls}">
        <span class="band-dot" aria-hidden="true"></span>
        <a class="band-link" href="/receipt/${esc(p.id)}">
          <span class="band-date">${fmtDate(p.created_at)}</span>
          <span class="band-quote${!canSee ? ' redacted' : ''}">“${esc(quoteTxt)}”</span>
          <span class="band-label">${esc(stateLabel(state, p, { canSee }))}</span>
          ${src}
          ${canSee && p.reply_sent_at ? '<span class="sent">Reply sent</span>' : ''}
        </a>
      </li>`;
    }).join('');
    return `<section class="ledger-section state-${cls}" id="sec-${cls}">
      <h2 class="sec-head">${knitSvg(heading, { cell: 6, className: 'knit-word' })}</h2>
      <p class="sec-blurb">${esc(blurb)}</p>
      <ul class="bands-list">${items}</ul>
    </section>`;
  }).join('');

  const empty = promises.length === 0 ? `<section class="empty"><h2>${knitSvg('NO PROMISES YET', { cell: 6 })}</h2><p>Run the rounds to pull promises from GitHub and sent mail.</p></section>` : '';

  const content = `${sweater}
  ${empty || listSections}
  <section class="lastround"><p>Last round: ${esc(lastRound || 'not yet')} · <a href="/how">how the check works</a> · <a href="/api/summary">summary JSON</a></p></section>`;
  return layout({ title: 'The ledger', content, owner, lastSeen, wake, ugly });
}

export function receiptPage({
  promise,
  source,
  searches: providedSearches,
  evidence = [],
  redactedEvidenceCount: providedRedactedCount,
  owner = false,
  wake,
  lastSeen,
  draft = '',
  csrf = '',
  ugly = false,
}) {
  const isPublic = resolveIsPublic(promise);
  const canSee = Boolean(owner) || isPublic;
  const cls = STATE_CLASS[promise.state] || 'unclear';

  // Defense-in-depth: sanitize even if called directly without server projection
  const rawSearches = providedSearches !== undefined ? parseSearches(providedSearches) : parseSearches(promise.searches);
  const searches = owner
    ? rawSearches
    : sanitizeSearchesForPublic(rawSearches, { isPublic });

  const visibleEvidence = owner
    ? evidence
    : (isPublic
      ? evidence.filter((e) => (typeof e?.is_public === 'boolean' ? e.is_public && isPublicGithubUrl(e.url) : isPublicEvidenceRow(e)))
      : []);
  const redactedEvidenceCount = owner
    ? 0
    : (Number.isInteger(providedRedactedCount) && providedRedactedCount >= 0
      ? providedRedactedCount
      : Math.max(0, evidence.length - visibleEvidence.length));

  const reasoningRedacted = owner
    ? false
    : (typeof promise.reasoning_redacted === 'boolean'
      ? promise.reasoning_redacted
      : (!isPublic || isReasoningTainted({ isPublic, rawSearches, evidence, reasoning: promise.reasoning })));
  const visibleReasoning = owner
    ? (promise.reasoning || null)
    : (reasoningRedacted ? null : (promise.reasoning || null));

  const searchRows = searches.length
    ? `<ul class="searches">${searches.map((s) => {
      if (!owner && (!isPublic || s.redacted)) {
        return `<li><code>${esc(s.engine)}</code> · <span class="muted">${esc(s.status || 'checked')} (details redacted)</span></li>`;
      }
      if (!owner) {
        const outcome = s.status === 'unavailable'
          ? '<span class="err">search unavailable</span>'
          : `${s.results ?? 0} results`;
        return `<li><code>${esc(s.engine)}</code> · <code>${esc(s.q || '')}</code> · ${outcome}</li>`;
      }
      return `<li><code>${esc(s.engine)}</code> · <code>${esc(s.q || '')}</code> · ${s.error ? `<span class="err">error: ${esc(s.error)}</span>` : `${s.results ?? 0} results`}</li>`;
    }).join('')}</ul>`
    : '<p class="muted">No searches recorded.</p>';

  const evParts = [];
  if (visibleEvidence.length) {
    evParts.push(`<ul class="evidence">${visibleEvidence.map((e) => {
      const safeUrl = owner ? e.url : (isPublicGithubUrl(e.url) ? e.url : '');
      return `<li><blockquote>“${esc(e.quote || '')}”</blockquote><div class="ev-meta">${e.src_date ? `<strong>${fmtDate(e.src_date)}</strong> · ` : ''}${safeUrl ? `<a href="${esc(safeUrl)}" rel="noopener">${esc(safeUrl)}</a>` : ''} · <code>${esc(e.quote_sha || '')}</code></div></li>`;
    }).join('')}</ul>`);
  }
  if (!owner && redactedEvidenceCount > 0) {
    evParts.push(`<p class="muted">${redactedEvidenceCount} private evidence item${redactedEvidenceCount === 1 ? '' : 's'} redacted on the public view.</p>`);
  }
  const evRows = evParts.length ? evParts.join('') : '<p class="muted">No verified evidence quotes.</p>';

  const makeRight = (owner && isPublic) ? `
    <section class="make-right">
      <h3>Make it right</h3>
      ${promise.reply_sent_at ? `<p><strong>Reply sent</strong> · ${esc(promise.reply_url || '')} · ${fmtDate(promise.reply_sent_at)}</p>` : `
      <form method="post" action="/make-right/${esc(promise.id)}" class="draft-form">
        <input type="hidden" name="csrf" value="${esc(csrf)}">
        <button type="submit" class="btn">Draft a reply</button>
      </form>
      ${draft ? `<form method="post" action="/send-reply/${esc(promise.id)}" class="draft-form">
        <input type="hidden" name="csrf" value="${esc(csrf)}">
        <label for="draft">Approve the exact text to post on GitHub</label>
        <textarea id="draft" name="text" rows="5" required>${esc(draft)}</textarea>
        <button type="submit" class="btn">Approve &amp; post as a GitHub comment</button>
      </form>` : ''}`}
      <p class="muted">Posting a reply sets “Reply sent” — it does not make the promise Kept. Only a later check that finds quotable fulfilment evidence turns it Kept.</p>
    </section>` : '';

  const deadlineHtml = !canSee
    ? '<span class="muted">hidden for private items</span>'
    : (promise.deadline_raw ? `${esc(promise.deadline_raw)} → ${fmtDate(promise.deadline_iso)}` : 'none given');

  const sourceHtml = !canSee
    ? 'private source'
    : (isPublicSourceKind(promise.kind) && isPublicGithubUrl(source?.url)
      ? `<a href="${esc(source.url)}" rel="noopener">${esc(source.url)}</a>`
      : (owner && source?.url
        ? `<a href="${esc(source.url)}" rel="noopener">${esc(promise.kind === 'gmail' ? 'sent email' : (promise.kind || 'source'))}</a>`
        : esc(promise.kind || 'private source')));

  const reasonHtml = visibleReasoning
    ? `<p class="care-reason">Judge: ${esc(visibleReasoning)}</p>`
    : (reasoningRedacted ? '<p class="care-reason muted">Judge: redacted on the public view.</p>' : '');

  const content = `<article class="care-label state-${cls}">
    <div class="care-top">
      <span class="care-verbatim">100% VERBATIM</span>
      <span class="care-state">${esc(promise.state)}</span>
    </div>
    <blockquote class="care-quote">${canSee ? `“${esc(promise.quote)}”` : '— private source · quote redacted on the public view —'}</blockquote>
    <dl class="care-meta">
      <dt>Made</dt><dd>${fmtDate(promise.created_at)} (${fmtAge(promise.created_at)})</dd>
      <dt>Deadline</dt><dd>${deadlineHtml}</dd>
      <dt>Source</dt><dd>${sourceHtml}</dd>
      <dt>SHA-256 of quote</dt><dd>${canSee ? `<code class="sha">${esc(promise.quote_sha)}</code>` : '<span class="muted">hidden for private items</span>'}</dd>
      <dt>Confidence</dt><dd>${promise.confidence != null ? Number(promise.confidence).toFixed(2) : '—'}</dd>
      <dt>Verdict</dt><dd>${esc(stateLabel(promise.state, promise, { canSee }))}</dd>
    </dl>
    ${reasonHtml}
    <h3>What was searched</h3>
    ${searchRows}
    <h3>Evidence</h3>
    ${evRows}
    <p class="care-motto">100% verbatim · check twice · do not tumble-dry</p>
    <div class="speak-row"><button type="button" class="btn speak-btn" data-audio="/speak/${esc(promise.id)}.mp3">Hear Santa read this charge</button><span class="muted speak-note">voice via Deepgram connector</span></div>
  </article>
  ${canSee ? `<p class="rawlink"><a href="/raw/${esc(promise.id)}">Open the raw source (quote highlighted)</a></p>` : ''}
  ${makeRight}`;
  return layout({ title: `Receipt · ${promise.state}`, content, owner, ugly, lastSeen, wake });
}

export function rawPage({ promise, source, owner = false }) {
  const canSee = Boolean(owner) || resolveIsPublic(promise);
  let body;
  if (!canSee || !source) {
    body = '<p class="muted">This is a private source. Sign in as owner to view the raw source.</p>';
  } else {
    const text = source?.text || '';
    const i = text.indexOf(promise.quote);
    const before = i >= 0 ? text.slice(0, i) : text;
    const mid = i >= 0 ? text.slice(i, i + promise.quote.length) : '';
    const after = i >= 0 ? text.slice(i + promise.quote.length) : '';
    body = `<pre class="raw">${esc(before)}<mark>${esc(mid)}</mark>${esc(after)}</pre>
      <p class="muted">Source blob SHA-256: <code>${esc(source?.blob_sha || '')}</code> · quote SHA-256: <code>${esc(promise.quote_sha)}</code></p>`;
  }
  return layout({ title: 'Raw source', content: `<article class="rawwrap"><h2>${knitSvg('THE RAW SOURCE', { cell: 6 })}</h2>${body}<p><a href="/receipt/${esc(promise.id)}">← back to the care label</a></p></article>`, owner });
}

export function howPage({ owner = false, wake, lastSeen }) {
  const content = `<article class="how">
    <h2>${knitSvg('HOW HE CHECKS', { cell: 6 })}</h2>
    <ol class="how-list">
      <li><strong>Prosecutor.</strong> Reads your GitHub activity and your sent mail and pulls out promises you made. Each charge is kept only if its quote is an exact substring of the stored source.</li>
      <li><strong>The verifier.</strong> Hashes the quote with SHA-256 and compares it with the same byte range of the source blob. Anything that does not match byte-for-byte is dropped: <em>No quote, no charge.</em></li>
      <li><strong>Defense.</strong> Picks its own searches — public GitHub issues, PRs and commits for public promises, plus mail for private email promises — and must quote fulfilment evidence byte-for-byte too.</li>
      <li><strong>Judge.</strong> Weighs only verified quotes and reports a confidence plus the evidence that would flip its verdict.</li>
      <li><strong>Verdicts.</strong> Kept (quoted evidence) · Broken (deadline passed, no evidence) · Still owed (no deadline given, 30+ days old, no evidence) · Open (not due) · Unclear (not enough coverage).</li>
    </ol>
    <h3>Connectors</h3>
    <p>GitHub is called through the Sprites GitHub connector and the model through a Sprites Custom API connector; sent mail is read through a second Custom API connector to a read-only relay. No provider API key is stored on the Sprite.</p>
    <h3>Sleep and wake</h3>
    <p>A nightly scheduled automation wakes the Sprite, re-checks the open list, then lets it sleep. Wake latency is measured from outside (${wake && wake.n ? `n=${wake.n}, median ${wake.p50} ms, min ${wake.min}, max ${wake.max}` : 'not measured yet'}). The header shows the gap since the last recorded activity, not a guess at sleep time.</p>
    <h3>Privacy</h3>
    <p>Only verified public GitHub repositories and public GitHub evidence are shown publicly. Private mail and unknown sources appear only as redacted rows; their quotes, deadlines, reasoning, search queries/errors, URLs and hashes are visible only to the signed-in owner. All fetched text is treated as untrusted input.</p>
    <p><a href="/">← back to the ledger</a></p>
  </article>`;
  return layout({ title: 'How he checks', content, owner, wake, lastSeen });
}

export function loginPage({ error = '', csrf }) {
  const content = `<article class="login">
    <h2>${knitSvg('OWNER SIGN-IN', { cell: 6 })}</h2>
    ${error ? `<p class="err">${esc(error)}</p>` : ''}
    <form method="post" action="/login">
      <input type="hidden" name="csrf" value="${esc(csrf)}">
      <label for="pass">Owner passphrase</label>
      <input type="password" id="pass" name="passphrase" required autocomplete="current-password">
      <button type="submit" class="btn">Sign in</button>
    </form>
    <p class="muted">The owner sees full email quotes, hashes and the Make-it-right buttons. The public view is read-only and redacted.</p>
  </article>`;
  return layout({ title: 'Owner sign-in', content });
}

export function notFoundPage() {
  return layout({ title: 'Not found', content: `<article class="how"><h2>${knitSvg('NOT FOUND', { cell: 6 })}</h2><p>Nothing knitted here. <a href="/">Back to the ledger</a>.</p></article>` });
}
