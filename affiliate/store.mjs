// Stockage SQLite des tables aff_* (cache de recommandations, clics, journal) : lu de façon synchrone par build.mjs.
// En mode SQLite (défaut) c'est la base du blog ; avec DATABASE_URL (PostgreSQL / MySQL) ce module reste sur un petit fichier local dédié, affiliate.db.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";
import { dbConfig } from "../server/db.mjs";

let db;
export function affDb() {
  if (db) return db;
  mkdirSync(DATA, { recursive: true });
  db = new DatabaseSync(join(DATA, dbConfig().dialect === "sqlite" ? "blog.db" : "affiliate.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(`
CREATE TABLE IF NOT EXISTS aff_items (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, partner TEXT NOT NULL DEFAULT 'amazon',
  kind TEXT NOT NULL DEFAULT 'search',          -- search | category | product
  asin TEXT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', brand TEXT,
  query TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'generic', image TEXT,
  price TEXT, price_at INTEGER, availability TEXT, keywords TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'local',   -- local | ai | api
  created INTEGER NOT NULL, synced INTEGER, expires INTEGER, clicks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',        -- active | pending | blocked | replaced | expired
  locked INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, parent TEXT
);
CREATE INDEX IF NOT EXISTS aff_items_slug ON aff_items(slug, status);
CREATE TABLE IF NOT EXISTS aff_articles (
  slug TEXT PRIMARY KEY, hash TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'fr', topics TEXT NOT NULL DEFAULT '[]', keywords TEXT NOT NULL DEFAULT '[]',
  potential INTEGER NOT NULL DEFAULT 0, analyzed INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, ai_hash TEXT, ai_json TEXT
);
CREATE TABLE IF NOT EXISTS aff_clicks (day TEXT NOT NULL, item_id TEXT NOT NULL, slug TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, item_id));
CREATE TABLE IF NOT EXISTS aff_log (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, level TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS aff_revenue (day TEXT PRIMARY KEY, confirmed REAL NOT NULL DEFAULT 0, estimated REAL NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, orders INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS aff_usage (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind));  -- kind : api | ai_tokens | ai_calls
CREATE TABLE IF NOT EXISTS aff_state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);
  return db;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const logAff = (level, event, detail = "") => { try { affDb().prepare("INSERT INTO aff_log (ts, level, event, detail) VALUES (?, ?, ?, ?)").run(Date.now(), level, event, String(detail).slice(0, 400)); affDb().prepare("DELETE FROM aff_log WHERE ts < ?").run(Date.now() - 90 * 86400_000); } catch { /* journal non bloquant */ } };
export const getState = (k, d = null) => { const r = affDb().prepare("SELECT v FROM aff_state WHERE k = ?").get(k); if (!r) return d; try { return JSON.parse(r.v); } catch { return d; } };
export const setState = (k, v) => affDb().prepare("INSERT INTO aff_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v));
export const addUsage = (kind, n = 1) => affDb().prepare("INSERT INTO aff_usage (day, kind, n) VALUES (?, ?, ?) ON CONFLICT(day, kind) DO UPDATE SET n = n + excluded.n").run(today(), kind, n);
export const usageToday = (kind) => affDb().prepare("SELECT n FROM aff_usage WHERE day = ? AND kind = ?").get(today(), kind)?.n || 0;
export const usageMonth = (kind) => affDb().prepare("SELECT COALESCE(SUM(n),0) n FROM aff_usage WHERE day LIKE ? AND kind = ?").get(today().slice(0, 7) + "%", kind).n;
