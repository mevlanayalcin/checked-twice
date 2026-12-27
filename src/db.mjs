import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BLOB_DIR, DB_PATH, ROOT } from './config.mjs';

export function openDb(dbPath = DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    fs.mkdirSync(BLOB_DIR, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      url TEXT,
      author TEXT,
      created_at TEXT,
      text TEXT NOT NULL,
      blob_sha TEXT NOT NULL,
      meta TEXT,
      prosecuted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS promises (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      quote TEXT NOT NULL,
      quote_sha TEXT NOT NULL,
      deadline_iso TEXT,
      deadline_raw TEXT,
      state TEXT NOT NULL DEFAULT 'Unclear',
      confidence REAL,
      reasoning TEXT,
      searches TEXT,
      verdict_at TEXT,
      created_at TEXT NOT NULL,
      reply_sent_at TEXT,
      reply_url TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      promise_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      source_id TEXT,
      quote TEXT,
      quote_sha TEXT,
      url TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      kind TEXT NOT NULL,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT, finished_at TEXT, stats TEXT
    );
    CREATE TABLE IF NOT EXISTS wake_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT, ms INTEGER, note TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      k TEXT PRIMARY KEY, v TEXT
    );
  `);
  return db;
}

export function logEvent(db, kind, detail = '') {
  db.prepare('INSERT INTO events (ts, kind, detail) VALUES (?, ?, ?)').run(new Date().toISOString(), kind, String(detail).slice(0, 500));
}

export function getMeta(db, k, dflt = null) {
  const r = db.prepare('SELECT v FROM meta WHERE k = ?').get(k);
  return r ? r.v : dflt;
}

export function setMeta(db, k, v) {
  db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
}

export function nowIso() {
  return new Date().toISOString();
}
