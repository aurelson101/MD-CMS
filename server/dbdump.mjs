// Sauvegarde et vérification de la base, quel que soit le moteur.
//   SQLite     : copie cohérente (VACUUM INTO) + integrity_check.
//   PostgreSQL : pg_dump  (SQL texte, uniquement les tables du blog).
//   MySQL/MariaDB : mysqldump / mariadb-dump (idem).
// Les mots de passe passent par l'environnement du processus enfant (PGPASSWORD, MYSQL_PWD), jamais par la ligne de commande.
import { readFileSync, openSync, readSync, closeSync, statSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { dbConfig, schemaFor, sqlitePath } from "./db.mjs";

const SQLITE_MAGIC = "SQLite format 3\u0000";
const tablesOf = (dialect) => schemaFor(dialect).tables.map((t) => /CREATE TABLE IF NOT EXISTS (\w+)/.exec(t)[1]);

const conn = (url) => {
  const u = new URL(url);
  return { host: u.hostname, port: u.port, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password), name: decodeURIComponent(u.pathname.replace(/^\//, "")), ssl: u.searchParams.get("sslmode") || u.searchParams.get("ssl") || "" };
};
const run = (cmd, args, env) => {
  try { return execFileSync(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "pipe"], timeout: 30 * 60_000 }); }
  catch (e) {
    if (e.code === "ENOENT") throw new Error(`« ${cmd} » est introuvable : installez les outils clients de la base (sauvegarde impossible sans lui).`);
    throw new Error(`${cmd} a échoué : ${String(e.stderr || e.message).replace(/\s+/g, " ").slice(0, 200)}`);
  }
};

// Écrit une sauvegarde de la base dans `dest`. Renvoie { kind: "sqlite" | "sql", integrity, tables }.
export function dumpDatabase(dest) {
  const { dialect, url } = dbConfig();
  rmSync(dest, { force: true });
  if (dialect === "sqlite") {
    const src = new DatabaseSync(sqlitePath());
    try { src.prepare("VACUUM INTO ?").run(dest); } finally { src.close(); }
    return { kind: "sqlite", ...verifyDumpFile(dest) };
  }
  const c = conn(url), tables = tablesOf(dialect);
  if (dialect === "postgres") {
    run("pg_dump", ["--no-owner", "--no-privileges", "--clean", "--if-exists", "--file", dest, ...tables.flatMap((t) => ["--table", t])],
      { PGHOST: c.host, PGPORT: c.port || "5432", PGUSER: c.user, PGPASSWORD: c.pass, PGDATABASE: c.name, ...(c.ssl ? { PGSSLMODE: c.ssl } : {}) });
  } else {
    const args = ["--single-transaction", "--no-tablespaces", "--skip-lock-tables", "--default-character-set=utf8mb4", "--host", c.host, "--port", c.port || "3306", "--user", c.user, "--result-file", dest, c.name, ...tables];
    try { run("mysqldump", args, { MYSQL_PWD: c.pass }); }
    catch (e) { if (!/introuvable/.test(e.message)) throw e; run("mariadb-dump", args, { MYSQL_PWD: c.pass }); }
  }
  const v = verifyDumpFile(dest);
  if (!v.ok) { rmSync(dest, { force: true }); throw new Error("La sauvegarde de la base est incomplète : " + v.detail); }
  return { kind: "sql", ...v };
}

// Contrôle un fichier de sauvegarde sans toucher à la base en production. { ok, kind, tables, integrity, detail }
export function verifyDumpFile(file) {
  const head = Buffer.alloc(16), fd = openSync(file, "r");
  try { readSync(fd, head, 0, 16, 0); } finally { closeSync(fd); }
  if (head.toString("latin1") === SQLITE_MAGIC) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const integrity = db.prepare("PRAGMA integrity_check").get().integrity_check, tables = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table'").get().n;
      return { ok: integrity === "ok", kind: "sqlite", tables, integrity, detail: integrity === "ok" ? "" : "integrity_check : " + integrity };
    } finally { db.close(); }
  }
  if (statSync(file).size === 0) return { ok: false, kind: "sql", tables: 0, integrity: "vide", detail: "fichier vide" };
  const txt = readFileSync(file, "utf8"), tables = (txt.match(/^CREATE TABLE\b/gm) || []).length;
  // pg_dump et mysqldump terminent leur fichier par une ligne de fin : son absence trahit une copie tronquée.
  const complete = /PostgreSQL database dump complete/.test(txt) || /Dump completed/.test(txt);
  const has = /CREATE TABLE[^\n]*\busers\b/i.test(txt);
  const ok = complete && has && tables >= 5;
  return { ok, kind: "sql", tables, integrity: ok ? "ok" : "incomplet", detail: ok ? "" : !complete ? "fin de fichier absente (sauvegarde tronquée)" : !has ? "table users absente" : "trop peu de tables" };
}
