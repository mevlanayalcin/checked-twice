import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BLOB_DIR } from './config.mjs';

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function putBlob(text) {
  const sha = sha256Hex(text);
  const file = path.join(BLOB_DIR, sha + '.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, text, 'utf8');
  return sha;
}

export function getBlob(sha) {
  const file = path.join(BLOB_DIR, sha + '.txt');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

// Byte-exact verbatim check: the quote must be an exact substring of the source text
// and its SHA-256 must equal the SHA-256 of that exact slice of the stored blob.
export function verifyQuote(sourceText, quote) {
  if (typeof quote !== 'string' || quote.length < 8) return { ok: false, reason: 'too_short' };
  const start = sourceText.indexOf(quote);
  if (start < 0) return { ok: false, reason: 'not_substring' };
  const slice = sourceText.slice(start, start + quote.length);
  if (slice !== quote) return { ok: false, reason: 'slice_mismatch' };
  const sliceSha = sha256Hex(slice);
  const quoteSha = sha256Hex(quote);
  if (sliceSha !== quoteSha) return { ok: false, reason: 'hash_mismatch' };
  return { ok: true, start, end: start + quote.length, sha: quoteSha };
}

export function shortSha(sha) {
  return sha ? sha.slice(0, 8) + '…' : '';
}
