import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.TWICE_ROOT || path.join(process.env.HOME || '.', 'twice');

// Load ROOT/.env before reading the remaining settings (dev only; the Sprite uses connector gateways).
{
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
    }
  }
}

export const BLOB_DIR = path.join(ROOT, 'blobs');
export const DB_PATH = process.env.TWICE_DB || path.join(ROOT, 'ledger.db');

export const OWNER = process.env.TWICE_OWNER || 'mevlanayalcin';
export const OWNER_EMAIL = process.env.TWICE_OWNER_EMAIL || 'mevlanayalcin@gmail.com';

// LLM: on the Sprite this is the Custom API connector gateway (no key on disk).
export const LLM_BASE_URL = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
export const LLM_API_KEY = process.env.LLM_API_KEY || '';
export const LLM_API_KEY_HEADER = process.env.LLM_API_KEY_HEADER || 'api-key';
export const LLM_MODEL = process.env.LLM_MODEL || 'DeepSeek-V4.1-Flash-1017';

// GitHub: on the Sprite this is the GitHub connector gateway (no token on disk).
export const GH_API_BASE = (process.env.GH_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
export const GH_TOKEN = process.env.GH_TOKEN || '';

// Gmail relay: on the Sprite this is the Custom API connector gateway (no key on disk).
export const GMAIL_RELAY_URL = (process.env.GMAIL_RELAY_URL || '').replace(/\/+$/, '');
export const GMAIL_RELAY_TOKEN = process.env.GMAIL_RELAY_TOKEN || '';

export const DEEPGRAM_TTS_URL = process.env.DEEPGRAM_TTS_URL || '';
export const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY || '';

export const OWNER_PASSPHRASE = process.env.TWICE_PASSPHRASE || '';
export const SESSION_SECRET = process.env.TWICE_SESSION_SECRET || '';

export const YEAR_START = '2026-01-01T00:00:00Z';
export const YEAR_END = '2027-01-01T00:00:00Z';
export const STILL_OWED_DAYS = 30;
