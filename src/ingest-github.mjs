import { ghGet } from './gh.mjs';
import { putBlob, sha256Hex } from './verifier.mjs';
import { OWNER } from './config.mjs';

const YEAR = '2026-01-01..2026-12-31';

async function upsertSource(db, s) {
  const blobSha = putBlob(s.text);
  const exists = db.prepare('SELECT id FROM sources WHERE id = ?').get(s.id);
  if (exists) {
    db.prepare('UPDATE sources SET url=?, author=?, created_at=?, text=?, blob_sha=?, meta=? WHERE id=?')
      .run(s.url, s.author, s.created_at, s.text, blobSha, JSON.stringify(s.meta || {}), s.id);
    return false;
  }
  db.prepare('INSERT INTO sources (id, kind, url, author, created_at, text, blob_sha, meta) VALUES (?,?,?,?,?,?,?,?)')
    .run(s.id, 'github', s.url, s.author, s.created_at, s.text, blobSha, JSON.stringify(s.meta || {}));
  return true;
}

export async function ingestGithub(db, { log = () => {} } = {}) {
  const owner = OWNER;
  const repoPrivate = new Map();
  async function isPrivateRepo(full) {
    if (repoPrivate.has(full)) return repoPrivate.get(full);
    try {
      const r = await ghGet(`/repos/${full}`);
      repoPrivate.set(full, !!r.private);
    } catch {
      repoPrivate.set(full, true); // fail closed: if we cannot verify public, treat as private
    }
    return repoPrivate.get(full);
  }

  let added = 0, seen = 0;

  // 1) issues + PRs authored by the owner in 2026
  let page = 1;
  while (page <= 10) {
    const r = await ghGet(`/search/issues?q=${encodeURIComponent(`author:${owner} created:${YEAR}`)}&per_page=100&page=${page}`);
    const items = r.items || [];
    for (const it of items) {
      const repo = (it.repository_url || '').split('/repos/')[1];
      if (!repo || (await isPrivateRepo(repo))) continue;
      seen++;
      const kind = it.pull_request ? 'pr' : 'issue';
      const text = `${it.title || ''}\n\n${it.body || ''}`.trim();
      const ok = await upsertSource(db, {
        id: `gh:${repo}#${it.number}`,
        url: it.html_url,
        author: it.user?.login || '',
        created_at: it.created_at,
        text,
        meta: { type: kind, repo, number: it.number, title: it.title || '', state: it.state },
      });
      if (ok) added++;
    }
    if (items.length < 100) break;
    page++;
  }

  // 2) comments by the owner in 2026
  page = 1;
  const commentThreads = new Map();
  while (page <= 10) {
    const r = await ghGet(`/search/issues?q=${encodeURIComponent(`commenter:${owner} updated:${YEAR}`)}&per_page=100&page=${page}`);
    const items = r.items || [];
    for (const it of items) commentThreads.set(`${it.repository_url.split('/repos/')[1]}#${it.number}`, it);
    if (items.length < 100) break;
    page++;
  }
  for (const [key, it] of commentThreads) {
    const repo = key.split('#')[0];
    const num = key.split('#')[1];
    if (await isPrivateRepo(repo)) continue;
    for (const [kindPath, metaType] of [['issues', 'issue_comment'], ['pulls', 'review_comment']]) {
      let comments = [];
      try {
        comments = await ghGet(`/repos/${repo}/${kindPath}/${num}/comments?per_page=100`);
      } catch {
        continue;
      }
      if (!Array.isArray(comments)) continue;
      for (const c of comments) {
        if ((c.user?.login || '') !== owner) continue;
        const at = c.created_at || '';
        if (!at.startsWith('2026')) continue;
        seen++;
        const ok = await upsertSource(db, {
          id: `gh:${repo}#${num}#c${c.id}`,
          url: c.html_url,
          author: c.user?.login || '',
          created_at: at,
          text: c.body || '',
          meta: { type: metaType, repo, number: Number(num), title: it.title || '' },
        });
        if (ok) added++;
      }
    }
  }

  // 3) commits authored by the owner in 2026
  page = 1;
  while (page <= 10) {
    const r = await ghGet(`/search/commits?q=${encodeURIComponent(`author:${owner} author-date:${YEAR}`)}&per_page=100&page=${page}`);
    const items = r.items || [];
    for (const it of items) {
      const repo = it.repository?.full_name;
      if (!repo || (await isPrivateRepo(repo))) continue;
      const sha = it.sha || '';
      const msg = it.commit?.message || '';
      if (!msg.trim()) continue;
      seen++;
      const ok = await upsertSource(db, {
        id: `gh:${repo}@${sha.slice(0, 12)}`,
        url: it.html_url,
        author: it.author?.login || owner,
        created_at: it.commit?.author?.date || '',
        text: msg,
        meta: { type: 'commit', repo, sha },
      });
      if (ok) added++;
    }
    if (items.length < 100) break;
    page++;
  }

  log(`github ingest: seen=${seen} added=${added}`);
  return { seen, added };
}
