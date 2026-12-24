import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config.mjs';

export const db = new DatabaseSync(path.join(DATA_DIR, 'data.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, source TEXT NOT NULL, native_id TEXT NOT NULL,
  title TEXT, first_text TEXT, last_text TEXT, last_role TEXT, cwd TEXT, branch TEXT, model TEXT, url TEXT,
  created_at INTEGER, updated_at INTEGER, message_count INTEGER DEFAULT 0,
  turn TEXT, tasks_done INTEGER, tasks_total INTEGER,
  done_at INTEGER, pinned INTEGER DEFAULT 0, note TEXT
);
CREATE INDEX IF NOT EXISTS chats_updated ON chats(updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  chat_id TEXT NOT NULL, mid TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER,
  PRIMARY KEY (chat_id, mid)
);
CREATE INDEX IF NOT EXISTS messages_order ON messages(chat_id, seq);
CREATE TABLE IF NOT EXISTS usage (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, source TEXT NOT NULL, chat_id TEXT, model TEXT, ts INTEGER NOT NULL,
  input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_ts ON usage(ts);
CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, offset INTEGER NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, state TEXT);
CREATE TABLE IF NOT EXISTS limits (
  provider TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, used REAL, left_text TEXT, resets_at INTEGER,
  checked_at INTEGER NOT NULL, origin TEXT NOT NULL, PRIMARY KEY (provider, key)
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, repo TEXT, cf_account TEXT, cf_kind TEXT, cf_name TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT, seats TEXT NOT NULL, rounds INTEGER NOT NULL, lead TEXT NOT NULL,
  context_chats TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, stage TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL, stage TEXT,
  text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, error TEXT, activity TEXT, tokens INTEGER, detail TEXT,
  created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS room_messages_room ON room_messages(room_id, id);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, state TEXT NOT NULL, text TEXT NOT NULL, after_seq INTEGER NOT NULL,
  parts TEXT NOT NULL DEFAULT '[]', error TEXT, gone INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS turns_chat ON turns(chat_id, id);
CREATE TABLE IF NOT EXISTS replaced (chat_id TEXT NOT NULL, mid TEXT NOT NULL, PRIMARY KEY (chat_id, mid)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
`);
// Columns that came later, for a database an older version made. project: its project at claude.ai. exported_at: how new the export was that a chat came from. archived: what that export said. read_to: what stood at its end when you last saw it.
const has = new Set(db.prepare('PRAGMA table_info(chats)').all().map((c) => c.name));
for (const [name, type] of [['project', 'TEXT'], ['exported_at', 'INTEGER'], ['archived', 'INTEGER'], ['read_to', 'TEXT']]) if (!has.has(name)) db.exec(`ALTER TABLE chats ADD COLUMN ${name} ${type}`);

const cache = new Map();
/** Prepared statement, cached by its SQL. */
export function q(sql) {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
}

let depth = 0;
export function tx(fn) {
  if (depth) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export const kvGet = (key) => {
  const r = q('SELECT value FROM kv WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : null;
};
export const kvSet = (key, value) =>
  q('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
