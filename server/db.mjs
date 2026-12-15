import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  pw_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  recovery TEXT NOT NULL DEFAULT '[]',
  avatar TEXT,
  failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  csrf TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  ip TEXT, ua TEXT
);
CREATE TABLE IF NOT EXISTS resets (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','spam')),
  created_at INTEGER NOT NULL,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS comments_slug ON comments(slug, status);
CREATE TABLE IF NOT EXISTS reader_rules (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  rule TEXT NOT NULL CHECK (rule IN ('trusted','blocked')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  confirm_hash TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER
);
CREATE TABLE IF NOT EXISTS newsletters (
  slug TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL,
  sent_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS passkeys (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cred_id TEXT NOT NULL UNIQUE,
  pubkey BLOB NOT NULL,
  alg INTEGER NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used INTEGER
);
CREATE TABLE IF NOT EXISTS newsletter_clicks (
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)
);
CREATE TABLE IF NOT EXISTS newsletter_opens (
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)
);
CREATE TABLE IF NOT EXISTS drafts (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS page_views (
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)
);
CREATE TABLE IF NOT EXISTS view_seen (
  h TEXT NOT NULL,
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (h, slug, day)
);
CREATE TABLE IF NOT EXISTS reactions (
  slug TEXT NOT NULL,
  emoji TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, emoji)
);
CREATE TABLE IF NOT EXISTS reaction_votes (
  h TEXT NOT NULL,
  slug TEXT NOT NULL,
  emoji TEXT NOT NULL,
  PRIMARY KEY (h, slug, emoji)
);
CREATE TABLE IF NOT EXISTS search_miss (
  term TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (term, day)
);
CREATE TABLE IF NOT EXISTS helpful (
  h TEXT NOT NULL,
  slug TEXT NOT NULL,
  vote INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (h, slug)
);
CREATE INDEX IF NOT EXISTS helpful_slug ON helpful(slug);
CREATE TABLE IF NOT EXISTS review_notes (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS review_slug ON review_notes(slug);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  user_id INTEGER,
  event TEXT NOT NULL,
  ip TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
`;

export function openDb() {
  mkdirSync(join(DATA, "avatars"), { recursive: true, mode: 0o700 });
  const file = join(DATA, "blog.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;");
  db.exec(SCHEMA);
  const cols = db.prepare("PRAGMA table_info(comments)").all().map((c) => c.name);
  if (!cols.includes("parent_id")) db.exec("ALTER TABLE comments ADD COLUMN parent_id INTEGER");
  if (!cols.includes("is_author")) db.exec("ALTER TABLE comments ADD COLUMN is_author INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("notify")) db.exec("ALTER TABLE comments ADD COLUMN notify INTEGER NOT NULL DEFAULT 0");
  // Ancien schéma : la contrainte CHECK n'acceptait pas le statut « spam ». SQLite ne la modifie pas : on reconstruit la table.
  const ddl = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'comments'").get();
  if (ddl && !ddl.sql.includes("'spam'")) {
    db.exec("PRAGMA foreign_keys = OFF");
    try {
      db.exec(`BEGIN;
ALTER TABLE comments RENAME TO comments_old;
CREATE TABLE comments (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, email TEXT, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','spam')),
  created_at INTEGER NOT NULL, ip_hash TEXT, parent_id INTEGER, is_author INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 0
);
INSERT INTO comments (id, slug, name, email, body, status, created_at, ip_hash, parent_id, is_author, notify)
  SELECT id, slug, name, email, body, status, created_at, ip_hash, parent_id, is_author, notify FROM comments_old;
DROP TABLE comments_old;
CREATE INDEX IF NOT EXISTS comments_slug ON comments(slug, status);
COMMIT;`);
    } catch (e) { try { db.exec("ROLLBACK"); } catch { /* aucune transaction */ } throw e; }
    finally { db.exec("PRAGMA foreign_keys = ON"); }
  }
  const scols = db.prepare("PRAGMA table_info(subscribers)").all().map((c) => c.name);
  if (!scols.includes("reminded")) db.exec("ALTER TABLE subscribers ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0");
  const ucols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  if (!ucols.includes("role")) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'");
  if (!scols.includes("interests")) db.exec("ALTER TABLE subscribers ADD COLUMN interests TEXT NOT NULL DEFAULT ''");
  const ncols = db.prepare("PRAGMA table_info(newsletters)").all().map((c) => c.name);
  if (!ncols.includes("status")) db.exec("ALTER TABLE newsletters ADD COLUMN status TEXT NOT NULL DEFAULT 'sent'");
  if (!ncols.includes("everyone")) db.exec("ALTER TABLE newsletters ADD COLUMN everyone INTEGER NOT NULL DEFAULT 0");
  if (!ncols.includes("scheduled_at")) db.exec("ALTER TABLE newsletters ADD COLUMN scheduled_at INTEGER");
  try { chmodSync(DATA, 0o700); chmodSync(file, 0o600); } catch { /* Windows */ }
  return db;
}
