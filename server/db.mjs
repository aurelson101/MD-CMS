// Accès base de données : SQLite par défaut (aucune installation), PostgreSQL ou MySQL/MariaDB en option via DATABASE_URL.
//
//   DATABASE_URL=postgres://utilisateur:motdepasse@hote:5432/base      (pilote : npm install pg)
//   DATABASE_URL=mysql://utilisateur:motdepasse@hote:3306/base         (pilote : npm install mysql2 ; MariaDB aussi)
//
// L'API est la même pour les trois moteurs et toujours asynchrone :
//   await db.get(sql, ...params) → première ligne ou undefined      await db.all(sql, ...params) → tableau de lignes
//   await db.run(sql, ...params) → { changes, lastInsertRowid }     db.prepare(sql).get/all/run(...) est un raccourci équivalent.
// Les requêtes sont écrites une seule fois, en SQL « SQLite » portable, avec des « ? » ; adapt() les traduit pour PostgreSQL / MySQL.
import { mkdirSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";

// ---------- Choix du moteur ----------
export function dbConfig(env = process.env) {
  const url = String(env.DATABASE_URL || "").trim();
  if (!url) return { dialect: "sqlite", url: "" };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase();
  if (scheme === "postgres" || scheme === "postgresql") return { dialect: "postgres", url };
  if (scheme === "mysql" || scheme === "mariadb") return { dialect: "mysql", url: url.replace(/^mariadb:/i, "mysql:") };
  // Une adresse mal saisie ne doit jamais retomber silencieusement sur une base SQLite vide : on refuse de démarrer.
  throw new Error("DATABASE_URL non reconnue : utilisez postgres://… ou mysql://… (ou laissez la variable vide pour SQLite).");
}
export const dialectOf = () => dbConfig().dialect;
export const sqlitePath = () => join(DATA, "blog.db");

// ---------- Schéma (une description, trois dialectes) ----------
const TABLES_WITH_ID = new Set(["users", "comments", "subscribers", "passkeys", "review_notes", "audit"]);

function schema(d) {
  const my = d === "mysql", pg = d === "postgres", lite = d === "sqlite";
  const ID = lite ? "INTEGER PRIMARY KEY" : pg ? "BIGSERIAL PRIMARY KEY" : "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY";
  const INT = lite ? "INTEGER" : "BIGINT";                                  // horodatages en secondes ou millisecondes : 64 bits hors SQLite
  const KT = (n) => (my ? `VARCHAR(${n})` : "TEXT");                        // texte indexé : MySQL exige une longueur
  const TX = (n) => (my ? `VARCHAR(${n})` : "TEXT");                        // texte court avec valeur par défaut (interdit sur TEXT en MySQL)
  const LT = my ? "LONGTEXT" : "TEXT";                                      // texte long sans valeur par défaut
  const BLOB = pg ? "BYTEA" : "BLOB";
  const CI = lite ? " COLLATE NOCASE" : "";                                 // adresses e-mail insensibles à la casse (MySQL : collation de la table ; PostgreSQL : normalisées en minuscules)
  const BIN = my ? " COLLATE utf8mb4_bin" : "";                             // comparaison exacte (émojis)
  const ASCII = my ? " CHARACTER SET ascii COLLATE ascii_bin" : "";         // identifiants WebAuthn : base64url, sensible à la casse
  const FK = (col) => `FOREIGN KEY (${col}) REFERENCES users(id) ON DELETE CASCADE`;
  const END = my ? " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci" : "";
  const t = (name, body) => `CREATE TABLE IF NOT EXISTS ${name} (\n${body}\n)${END}`;
  const tables = [
    t("users", `  id ${ID},
  email ${KT(190)} NOT NULL UNIQUE${CI},
  name ${TX(255)} NOT NULL DEFAULT '',
  pw_hash ${KT(255)} NOT NULL,
  must_change ${INT} NOT NULL DEFAULT 1,
  totp_secret ${KT(500)},
  totp_enabled ${INT} NOT NULL DEFAULT 0,
  totp_last_step ${INT} NOT NULL DEFAULT 0,
  recovery ${TX(4000)} NOT NULL DEFAULT '[]',
  avatar ${KT(255)},
  failed ${INT} NOT NULL DEFAULT 0,
  locked_until ${INT} NOT NULL DEFAULT 0,
  created_at ${INT} NOT NULL,
  role ${KT(20)} NOT NULL DEFAULT 'admin'`),
    t("sessions", `  id ${KT(64)} PRIMARY KEY,
  user_id ${INT} NOT NULL,
  stage ${KT(16)} NOT NULL,
  csrf ${KT(128)} NOT NULL,
  created ${INT} NOT NULL,
  expires ${INT} NOT NULL,
  ip ${KT(64)}, ua ${KT(255)},
  ${FK("user_id")}`),
    t("resets", `  id ${KT(64)} PRIMARY KEY,
  user_id ${INT} NOT NULL,
  expires ${INT} NOT NULL,
  used ${INT} NOT NULL DEFAULT 0,
  ${FK("user_id")}`),
    t("comments", `  id ${ID},
  slug ${KT(190)} NOT NULL,
  name ${KT(255)} NOT NULL,
  email ${KT(190)},
  body ${LT} NOT NULL,
  status ${KT(16)} NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','spam')),
  created_at ${INT} NOT NULL,
  ip_hash ${KT(64)},
  parent_id ${INT},
  is_author ${INT} NOT NULL DEFAULT 0,
  notify ${INT} NOT NULL DEFAULT 0`),
    t("reader_rules", `  email ${KT(190)}${CI} PRIMARY KEY,
  rule ${KT(16)} NOT NULL CHECK (rule IN ('trusted','blocked')),
  created_at ${INT} NOT NULL`),
    t("subscribers", `  id ${ID},
  email ${KT(190)} NOT NULL UNIQUE${CI},
  status ${KT(16)} NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  confirm_hash ${KT(64)},
  created_at ${INT} NOT NULL,
  confirmed_at ${INT},
  reminded ${INT} NOT NULL DEFAULT 0,
  interests ${TX(1000)} NOT NULL DEFAULT ''`),
    t("newsletters", `  slug ${KT(190)} PRIMARY KEY,
  sent_at ${INT} NOT NULL,
  sent_count ${INT} NOT NULL DEFAULT 0,
  status ${KT(16)} NOT NULL DEFAULT 'sent',
  everyone ${INT} NOT NULL DEFAULT 0,
  scheduled_at ${INT}`),
    t("passkeys", `  id ${ID},
  user_id ${INT} NOT NULL,
  cred_id ${my ? "VARCHAR(1400)" + ASCII : "TEXT"} NOT NULL UNIQUE,
  pubkey ${BLOB} NOT NULL,
  alg ${INT} NOT NULL,
  counter ${INT} NOT NULL DEFAULT 0,
  name ${TX(255)} NOT NULL DEFAULT '',
  created_at ${INT} NOT NULL,
  last_used ${INT},
  ${FK("user_id")}`),
    t("newsletter_clicks", `  slug ${KT(190)} NOT NULL,
  day ${KT(10)} NOT NULL,
  n ${INT} NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)`),
    t("newsletter_opens", `  slug ${KT(190)} NOT NULL,
  day ${KT(10)} NOT NULL,
  n ${INT} NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)`),
    t("drafts", `  user_id ${INT} NOT NULL,
  "key" ${KT(120)} NOT NULL,
  title ${TX(255)} NOT NULL DEFAULT '',
  body ${LT} NOT NULL${my ? "" : " DEFAULT ''"},
  updated ${INT} NOT NULL,
  PRIMARY KEY (user_id, "key")`),
    t("page_views", `  slug ${KT(190)} NOT NULL,
  day ${KT(10)} NOT NULL,
  n ${INT} NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, day)`),
    t("view_seen", `  h ${KT(64)} NOT NULL,
  slug ${KT(190)} NOT NULL,
  day ${KT(10)} NOT NULL,
  PRIMARY KEY (h, slug, day)`),
    t("reactions", `  slug ${KT(190)} NOT NULL,
  emoji ${KT(32)}${BIN} NOT NULL,
  n ${INT} NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, emoji)`),
    t("reaction_votes", `  h ${KT(64)} NOT NULL,
  slug ${KT(190)} NOT NULL,
  emoji ${KT(32)}${BIN} NOT NULL,
  PRIMARY KEY (h, slug, emoji)`),
    t("search_miss", `  term ${KT(190)} NOT NULL,
  day ${KT(10)} NOT NULL,
  n ${INT} NOT NULL DEFAULT 0,
  PRIMARY KEY (term, day)`),
    t("helpful", `  h ${KT(64)} NOT NULL,
  slug ${KT(190)} NOT NULL,
  vote ${INT} NOT NULL,
  comment ${TX(2000)} NOT NULL DEFAULT '',
  created_at ${INT} NOT NULL,
  PRIMARY KEY (h, slug)`),
    t("review_notes", `  id ${ID},
  slug ${KT(190)} NOT NULL,
  name ${KT(255)} NOT NULL,
  body ${LT} NOT NULL,
  quote ${TX(2000)} NOT NULL DEFAULT '',
  created_at ${INT} NOT NULL,
  done ${INT} NOT NULL DEFAULT 0`),
    t("audit", `  id ${ID},
  ts ${INT} NOT NULL,
  user_id ${INT},
  event ${KT(100)} NOT NULL,
  ip ${KT(64)},
  detail ${TX(600)}`),
  ];
  // Index créés après les migrations (les colonnes récentes n'existent pas encore dans une très ancienne base SQLite).
  const indexes = [
    ["comments_slug", "comments(slug, status)"], ["comments_parent", "comments(parent_id)"], ["comments_created", "comments(created_at)"],
    ["helpful_slug", "helpful(slug)"], ["review_slug", "review_notes(slug)"],
    ["audit_ts", "audit(ts)"], ["audit_user", "audit(user_id, event)"],
    ["sessions_user", "sessions(user_id)"], ["sessions_expires", "sessions(expires)"],
    ["resets_user", "resets(user_id)"], ["passkeys_user", "passkeys(user_id)"],
    ["view_seen_day", "view_seen(day)"], ["subscribers_status", "subscribers(status, created_at)"],
  ].map(([n, on]) => `CREATE INDEX ${my ? "" : "IF NOT EXISTS "}${n} ON ${on}`);
  if (pg) indexes.push("CREATE UNIQUE INDEX IF NOT EXISTS users_email_ci ON users (lower(email))", "CREATE UNIQUE INDEX IF NOT EXISTS subscribers_email_ci ON subscribers (lower(email))");
  return { tables, indexes };
}
export const schemaFor = (d) => schema(d);

// ---------- Traduction du SQL « SQLite » vers PostgreSQL / MySQL ----------
// Découpe la requête en morceaux « hors » et « dans » les chaînes ('…') pour ne jamais toucher aux littéraux.
const outsideLiterals = (sql, fn) => sql.split(/('(?:[^']|'')*')/).map((part, i) => (i % 2 ? part : fn(part))).join("");
const cache = new Map();
export function adapt(sql, dialect) {
  if (dialect === "sqlite") return sql;
  const key = dialect + "\u0000" + sql, hit = cache.get(key);
  if (hit) return hit;
  let out = sql, ignore = false;
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) { ignore = true; out = out.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, dialect === "mysql" ? "INSERT IGNORE INTO" : "INSERT INTO"); }
  if (dialect === "mysql") {
    out = outsideLiterals(out, (p) => p.replace(/ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET/gi, "ON DUPLICATE KEY UPDATE").replace(/\bexcluded\.([a-z_][a-z0-9_]*)/gi, "VALUES($1)"));
  } else {
    let n = 0;
    out = outsideLiterals(out, (p) => p.replace(/\?/g, () => "$" + ++n).replace(/\bLIKE\b/g, "ILIKE"));   // recherche insensible à la casse, comme SQLite et MySQL
    if (ignore) out += " ON CONFLICT DO NOTHING";
    const into = /^\s*INSERT\s+INTO\s+"?([a-z_]+)"?/i.exec(out)?.[1]?.toLowerCase();
    if (into && TABLES_WITH_ID.has(into) && !/\bRETURNING\b/i.test(out)) out += " RETURNING id";
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}

// ---------- Pilotes ----------
const clean = (params) => params.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v));
const num = (v) => (typeof v === "bigint" ? Number(v) : v ?? 0);

// Les pilotes sont des dépendances facultatives : on ne charge que celui du moteur choisi.
async function loadDriver(name, hint) {
  try { const m = await import(name); return m.default ?? m; }
  catch (e) { if (e.code === "ERR_MODULE_NOT_FOUND" && String(e.message).includes(`'${name.split("/")[0]}'`)) throw new Error(`Le pilote « ${name.split("/")[0]} » est absent. Installez-le : ${hint}`); throw e; }
}

async function sqliteDriver({ file = sqlitePath(), readOnly = false } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(file, readOnly ? { readOnly: true } : {});
  if (!readOnly) raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;");
  else raw.exec("PRAGMA busy_timeout = 5000;");
  const stmts = new Map();                                                  // les instructions préparées sont réutilisées : analyser le SQL à chaque requête coûtait cher
  const st = (sql) => { let s = stmts.get(sql); if (!s) { if (stmts.size >= 300) stmts.clear(); s = raw.prepare(sql); stmts.set(sql, s); } return s; };
  return {
    raw,
    async all(sql, p) { return st(sql).all(...p); },
    async get(sql, p) { return st(sql).get(...p); },
    async run(sql, p) { const r = st(sql).run(...p); return { changes: num(r.changes), lastInsertRowid: num(r.lastInsertRowid) }; },
    async exec(sql) { raw.exec(sql); },
    async columns(table) { return raw.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); },
    async maintain() { raw.exec("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);"); },
    async close() { stmts.clear(); raw.close(); },
  };
}

async function postgresDriver(url) {
  const pg = await loadDriver("pg", "npm install pg");
  // PostgreSQL renvoie COUNT/SUM/BIGINT sous forme de texte : on les convertit en nombres, comme SQLite.
  const types = { getTypeParser: (oid, fmt) => (oid === 20 || oid === 1700 ? (v) => Number(v) : pg.types.getTypeParser(oid, fmt)) };
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX) || 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 30_000, idle_in_transaction_session_timeout: 60_000, types });   // une requête bloquée ne garde jamais une connexion indéfiniment
  pool.on("error", (e) => console.error("[db] connexion inactive perdue :", e.message));   // sans ce gestionnaire, une coupure réseau fait tomber le processus
  const q = async (sql, p) => pool.query(sql, p);
  return {
    raw: pool,
    async all(sql, p) { return (await q(sql, p)).rows; },
    async get(sql, p) { return (await q(sql, p)).rows[0]; },
    async run(sql, p) { const r = await q(sql, p); return { changes: r.rowCount ?? 0, lastInsertRowid: Number(r.rows?.[0]?.id ?? 0) }; },
    async exec(sql) { await pool.query(sql); },
    async columns(table) { return (await q("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1", [table])).rows.map((r) => r.column_name); },
    async maintain() { /* autovacuum */ },
    async close() { await pool.end(); },
  };
}

async function mysqlDriver(url) {
  const mysql = await loadDriver("mysql2/promise", "npm install mysql2");
  const pool = mysql.createPool({
    uri: url, connectionLimit: Number(process.env.DB_POOL_MAX) || 10, connectTimeout: 10_000, charset: "utf8mb4",
    decimalNumbers: true, supportBigNumbers: true, bigNumberStrings: false, dateStrings: true, waitForConnections: true,
  });
  // ANSI_QUOTES : "key" désigne un identifiant (comme dans SQLite et PostgreSQL), PIPES_AS_CONCAT : || concatène.
  pool.pool.on("connection", (c) => c.query("SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@sql_mode, ''), 'ANSI_QUOTES', 'PIPES_AS_CONCAT')"));
  const rows = async (sql, p) => (await pool.query(sql, p))[0];            // query() et non execute() : LIMIT ? accepte alors les entiers JavaScript
  return {
    raw: pool,
    async all(sql, p) { return rows(sql, p); },
    async get(sql, p) { return (await rows(sql, p))[0]; },
    async run(sql, p) { const r = await rows(sql, p); return { changes: r.affectedRows ?? 0, lastInsertRowid: Number(r.insertId ?? 0) }; },
    async exec(sql) { await pool.query(sql); },
    async columns(table) { return (await rows("SELECT column_name AS column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?", [table])).map((r) => r.column_name ?? r.COLUMN_NAME); },
    async maintain() { /* rien à faire */ },
    async close() { await pool.end(); },
  };
}

// ---------- Façade commune ----------
function wrap(driver, dialect) {
  const sql = (s) => adapt(s, dialect);
  const api = {
    dialect, raw: driver.raw,
    get: (s, ...p) => driver.get(sql(s), clean(p)),
    all: (s, ...p) => driver.all(sql(s), clean(p)),
    run: (s, ...p) => driver.run(sql(s), clean(p)),
    exec: (s) => driver.exec(s),
    prepare: (s) => ({ get: (...p) => api.get(s, ...p), all: (...p) => api.all(s, ...p), run: (...p) => api.run(s, ...p) }),
    columns: (t) => driver.columns(t),
    maintain: () => driver.maintain(),
    close: () => driver.close(),
    // Vérifie que la base répond (état du système, démarrage).
    ping: async () => { await driver.get("SELECT 1 AS ok", []); return true; },
  };
  return api;
}

async function applySchema(db) {
  const { tables, indexes } = schema(db.dialect);
  for (const s of tables) await db.exec(s);
  if (db.dialect === "sqlite") await migrateSqlite(db);
  for (const s of indexes) {
    try { await db.exec(s); }
    catch (e) { if (!/already exists|Duplicate key name|exist/i.test(String(e.message) + String(e.code))) throw e; }   // MySQL n'a pas CREATE INDEX IF NOT EXISTS
  }
}

// Bases SQLite créées par d'anciennes versions : ajout des colonnes manquantes, puis reconstruction de « comments » si sa contrainte CHECK refuse « spam ».
async function migrateSqlite(db) {
  const add = async (table, cols, col, ddl) => { if (!cols.includes(col)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`); };
  const c = await db.columns("comments");
  await add("comments", c, "parent_id", "INTEGER"); await add("comments", c, "is_author", "INTEGER NOT NULL DEFAULT 0"); await add("comments", c, "notify", "INTEGER NOT NULL DEFAULT 0");
  const ddl = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'comments'");
  if (ddl && !ddl.sql.includes("'spam'")) {
    await db.exec("PRAGMA foreign_keys = OFF");
    try {
      await db.exec(`BEGIN;
ALTER TABLE comments RENAME TO comments_old;
CREATE TABLE comments (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, email TEXT, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','spam')),
  created_at INTEGER NOT NULL, ip_hash TEXT, parent_id INTEGER, is_author INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 0
);
INSERT INTO comments (id, slug, name, email, body, status, created_at, ip_hash, parent_id, is_author, notify)
  SELECT id, slug, name, email, body, status, created_at, ip_hash, parent_id, is_author, notify FROM comments_old;
DROP TABLE comments_old;
COMMIT;`);
    } catch (e) { try { await db.exec("ROLLBACK"); } catch { /* aucune transaction */ } throw e; }
    finally { await db.exec("PRAGMA foreign_keys = ON"); }
  }
  const s = await db.columns("subscribers");
  await add("subscribers", s, "reminded", "INTEGER NOT NULL DEFAULT 0"); await add("subscribers", s, "interests", "TEXT NOT NULL DEFAULT ''");
  await add("users", await db.columns("users"), "role", "TEXT NOT NULL DEFAULT 'admin'");
  const n = await db.columns("newsletters");
  await add("newsletters", n, "status", "TEXT NOT NULL DEFAULT 'sent'"); await add("newsletters", n, "everyone", "INTEGER NOT NULL DEFAULT 0"); await add("newsletters", n, "scheduled_at", "INTEGER");
}

// readOnly : lecture seule (génération du site) — ne crée ni tables ni fichier ; renvoie null si la base SQLite n'existe pas encore.
export async function openDb({ readOnly = false } = {}) {
  const { dialect, url } = dbConfig();
  if (dialect === "sqlite") {
    if (readOnly) return existsSync(sqlitePath()) ? wrap(await sqliteDriver({ readOnly: true }), dialect) : null;
    mkdirSync(join(DATA, "avatars"), { recursive: true, mode: 0o700 });
    const db = wrap(await sqliteDriver(), dialect);
    await applySchema(db);
    try { chmodSync(DATA, 0o700); chmodSync(sqlitePath(), 0o600); } catch { /* Windows */ }
    return db;
  }
  const db = wrap(dialect === "postgres" ? await postgresDriver(url) : await mysqlDriver(url), dialect);
  try {
    await db.ping();
    if (!readOnly) { mkdirSync(join(DATA, "avatars"), { recursive: true, mode: 0o700 }); await applySchema(db); try { chmodSync(DATA, 0o700); } catch { /* Windows */ } }
  } catch (e) { await db.close().catch(() => {}); throw new Error(`Connexion à la base ${dialect} impossible : ${String(e.message).replace(/\/\/[^@\s]*@/g, "//***@")}`); }
  return db;
}
