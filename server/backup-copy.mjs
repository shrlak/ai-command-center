// Copies what a backup holds out of the database, in a thread of its own, so that the app goes on answering meanwhile. Only the tables and notes named by backup.mjs are
// copied at all, so nothing else can end up in there. All of it is as of one moment, even if chats go on while it runs.
import { parentPort, workerData } from 'node:worker_threads';

const warn = process.emitWarning;
process.emitWarning = (w, ...a) => { if (!/SQLite/i.test(String(w?.message || w))) warn.call(process, w, ...a); };
const { DatabaseSync } = await import('node:sqlite');

const { from, to, tables, notes } = workerData, db = new DatabaseSync(to), counts = {};
try {
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA busy_timeout = 10000');
  db.prepare('ATTACH ? AS app').run(from);
  db.exec('BEGIN');
  const made = new Map(db.prepare("SELECT name, sql FROM app.sqlite_master WHERE type = 'table'").all().map((t) => [t.name, t.sql]));
  for (const t of tables) if (made.has(t)) {
    db.exec(made.get(t).replace(/^CREATE TABLE\s+(?:"[^"]+"|\w+)/i, `CREATE TABLE main."${t}"`));
    counts[t] = Number(db.prepare(`INSERT INTO main."${t}" SELECT * FROM app."${t}"`).run().changes);
  }
  db.exec('CREATE TABLE main.kv (key TEXT PRIMARY KEY, value TEXT)');
  for (const n of notes) db.prepare("INSERT OR IGNORE INTO main.kv SELECT key, value FROM app.kv WHERE key = ?1 OR (substr(?1, -1) = ':' AND substr(key, 1, length(?1)) = ?1)").run(n);
  db.exec('COMMIT');
} finally { db.close(); }
parentPort.postMessage(counts);
