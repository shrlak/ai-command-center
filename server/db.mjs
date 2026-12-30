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
CREATE TABLE IF NOT EXISTS steps (
  n INTEGER PRIMARY KEY, chat_id TEXT NOT NULL, mid TEXT NOT NULL, after INTEGER NOT NULL, text TEXT NOT NULL, detail TEXT, ts INTEGER, UNIQUE (chat_id, mid)
);
CREATE INDEX IF NOT EXISTS steps_order ON steps(chat_id, after);
CREATE TABLE IF NOT EXISTS readings (provider TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, used REAL NOT NULL, resets_at INTEGER NOT NULL, PRIMARY KEY (provider, key, at)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS schedule (id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL, setup TEXT NOT NULL, days TEXT, time TEXT NOT NULL, next_at INTEGER, paused INTEGER NOT NULL DEFAULT 0, last_at INTEGER, last_room TEXT, missed_at INTEGER, error TEXT, created_at INTEGER NOT NULL);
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
CREATE TABLE IF NOT EXISTS cloud (
  id TEXT PRIMARY KEY, title TEXT, repo TEXT, lo INTEGER, hi INTEGER, place INTEGER, missed INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, stale INTEGER NOT NULL DEFAULT 0,
  loaded_at INTEGER, took INTEGER, cut INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS queue (
  id TEXT PRIMARY KEY, n REAL NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, setup TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL, room TEXT, provider TEXT, error TEXT,
  tries INTEGER NOT NULL DEFAULT 0, tried TEXT, saved TEXT, chain TEXT, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS saved (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL, setup TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, last_at INTEGER, last_room TEXT, next TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_runs (room TEXT PRIMARY KEY, saved TEXT NOT NULL, chain TEXT NOT NULL, queued INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, folder TEXT NOT NULL, pattern TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '[]', last_at INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS labels (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chat_labels (chat_id TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY (chat_id, label)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS chat_labels_label ON chat_labels(label);
CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, chat TEXT NOT NULL, at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', done_at INTEGER, told_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reminders_open ON reminders(chat) WHERE done_at IS NULL;
CREATE TABLE IF NOT EXISTS stars (id TEXT PRIMARY KEY, chat TEXT NOT NULL, message TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS stars_chat ON stars(chat, message);
CREATE TABLE IF NOT EXISTS snippets (id TEXT PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS decks (id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT, message TEXT, state TEXT NOT NULL, error TEXT, provider TEXT, wanted INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY, deck TEXT NOT NULL, n INTEGER NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL,
  due_at INTEGER, days REAL NOT NULL DEFAULT 0, ease REAL NOT NULL DEFAULT 2.5, seen INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS cards_deck ON cards(deck, n);
CREATE TABLE IF NOT EXISTS bibs (doi TEXT PRIMARY KEY, bib TEXT NOT NULL, at INTEGER NOT NULL);
`);
// steps: what an AI did between its messages, after: the message it came after. detail: what a helper answered.
// cloud: what is known about the chats of Claude Code in the cloud. repo: null as long as nobody knows, empty if it has none. lo to hi: when something last happened there, as far as the list says.
// place: where it stands in the newest list. missed: how often it wasn't there although it should be. gone: 1 archived or deleted there, 2 no chat of the cloud. stale: there may be more in it than what's here.
// loaded_at: when its messages were last fetched, took: how long that took. cut: the part before Claude's last summary is missing.
// chat_labels, reminders, stars, decks.source: a chat by its id, a group as “room:<its id>”. stars: the text is a copy, so it outlives the chat. reminders: told_at: when you heard of it.
// cards: due_at: null until you've seen it once. days: how long it rests now. ease: by how much that grows. bibs: BibTeX entries that doi.org gave.
// queue: n: its place. tries: how often it was started again after the app was closed in the middle. tried: which AIs ran out while working on it, and until when. saved, chain: the saved task it comes from, and those before it.
// saved_runs: groups a saved task started that aren't done yet, or whose follow-up hasn't started. watches: the folder a saved task looks after, by its id. seen: the files that were already there.
// schedule: waits_from: it was due then, and waits until there's enough left.
// Columns that came later, for a database an older version made.
// chats: project: its project at claude.ai or chatgpt.com, by name. project_key: the same project for certain, like “claude:<its id>”. placed: you chose that one yourself. repo: the repository its folder belongs to,
// like “owner/name” (GitHub) or “gitlab.com/owner/name”. exported_at: how new the export was that a chat came from. archived: what that export said.
// model, level: what it was last written with, as the tool notes it.
// read_to: what stood at its end when you last saw it, or “until <time>” if the app has read it anew since.
// name: the one you gave it yourself. tidied: when the app put it to Done by itself, kept_at: when you brought it back, so its quiet time starts anew.
// rooms: about: the answer this group gives a second opinion on, see second.mjs.
// projects: auto: who added it: nobody (you did), “repo” or “folder” (found through your chats), “claude”, “chatgpt” or “gemini” (a project there).
// key: what it stands for, like “repo:owner/name” or “claude:<its id>”, so that it's found again. url: its page there. hidden: you removed one that would come back by itself.
const LATER = {
  chats: { project: 'TEXT', exported_at: 'INTEGER', archived: 'INTEGER', read_to: 'TEXT', repo: 'TEXT', project_key: 'TEXT', placed: 'INTEGER', level: 'TEXT', name: 'TEXT', tidied: 'INTEGER', kept_at: 'INTEGER' },
  rooms: { places: 'TEXT', mode: 'TEXT', about: 'TEXT' },
  room_messages: { steps: 'TEXT' },
  schedule: { waits_from: 'INTEGER' },
  projects: { auto: 'TEXT', key: 'TEXT', url: 'TEXT', hidden: 'INTEGER' },
};
for (const [table, columns] of Object.entries(LATER)) {
  const has = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(columns)) if (!has.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
db.exec('CREATE INDEX IF NOT EXISTS chats_place ON chats(cwd, repo, project_key)');
// Course pages, the file library and the weekly review.
// courses: words, projects, places, calendars: lists as JSON. course_chats: chat: a chat or a group, how: “added”, or “no” if it doesn't belong there. library: chat or room, the other one is empty. there: null as long as nobody looked.
// library_days: on which days (20261230) a chat or a group worked on a file, kept for a year. library itself only knows the last time.
// library_seen: chats and groups (“room:<id>”) that were looked through for files, at: as they were then, marks: how far their records were read. peaks: the highest reading of each limit window on each day, kept for a year.
db.exec(`
CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', term TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', words TEXT NOT NULL DEFAULT '[]',
  projects TEXT NOT NULL DEFAULT '[]', places TEXT NOT NULL DEFAULT '[]', calendars TEXT NOT NULL DEFAULT '[]', color TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS course_chats (course TEXT NOT NULL, chat TEXT NOT NULL, how TEXT NOT NULL, PRIMARY KEY (course, chat)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS course_dates (id TEXT PRIMARY KEY, course TEXT NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS course_dates_order ON course_dates(course, at);
CREATE TABLE IF NOT EXISTS library (
  path TEXT NOT NULL, chat TEXT NOT NULL DEFAULT '', room TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL, name TEXT NOT NULL, folder TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, there INTEGER, size INTEGER,
  PRIMARY KEY (path, chat, room)
);
CREATE INDEX IF NOT EXISTS library_at ON library(at);
CREATE INDEX IF NOT EXISTS library_from ON library(chat, room);
CREATE TABLE IF NOT EXISTS library_days (day INTEGER NOT NULL, path TEXT NOT NULL, chat TEXT NOT NULL, room TEXT NOT NULL, PRIMARY KEY (path, chat, room, day)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS library_days_day ON library_days(day);
CREATE TABLE IF NOT EXISTS library_seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL, marks TEXT);
CREATE TABLE IF NOT EXISTS peaks (provider TEXT NOT NULL, key TEXT NOT NULL, day TEXT NOT NULL, resets_at INTEGER NOT NULL, label TEXT, used REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (provider, key, day, resets_at)) WITHOUT ROWID;
`);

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
