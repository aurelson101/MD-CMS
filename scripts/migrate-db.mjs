// Copie la base SQLite existante (data/blog.db) vers PostgreSQL ou MySQL/MariaDB.
//   DATABASE_URL=postgres://utilisateur:motdepasse@hote:5432/base node scripts/migrate-db.mjs [chemin/vers/blog.db]
// La base de destination doit être VIDE (aucun compte). Le fichier SQLite n'est jamais modifié : il reste votre point de retour.
// Arrêtez le serveur d'administration pendant la copie (sinon des écritures pourraient être manquées).
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import "../lib/config.mjs";
import { openDb, dbConfig, schemaFor, sqlitePath } from "../server/db.mjs";

const ID_TABLES = ["users", "comments", "subscribers", "passkeys", "review_notes", "audit"];
const CHUNK = 200;

// Copie toutes les tables du fichier SQLite `file` vers `db` (adaptateur PostgreSQL/MySQL). Renvoie { table: nombre de lignes }.
export async function migrate(file, db, log = () => {}) {
  if (db.dialect === "sqlite") throw new Error("La destination est SQLite : définissez DATABASE_URL (postgres://… ou mysql://…).");
  const src = new DatabaseSync(file, { readOnly: true });
  try {
    if ((await db.get("SELECT COUNT(*) n FROM users")).n > 0) throw new Error("La base de destination n'est pas vide (comptes existants) : migration annulée, rien n'a été copié.");
    const done = {};
    for (const ddl of schemaFor("sqlite").tables) {                       // l'ordre du schéma respecte les clés étrangères (users d'abord)
      const table = /EXISTS (\w+)/.exec(ddl)[1];
      if (!src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue;
      const have = new Set(await db.columns(table));
      const cols = src.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).filter((c) => have.has(c));
      const names = cols.map((c) => `"${c}"`).join(", "), rows = src.prepare(`SELECT ${names} FROM ${table}`).all();
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK), marks = part.map(() => `(${cols.map(() => "?").join(", ")})`).join(", ");
        await db.run(`INSERT INTO ${table} (${names}) VALUES ${marks}`, ...part.flatMap((r) => cols.map((c) => r[c])));
      }
      done[table] = rows.length; log(`${table} : ${rows.length}`);
    }
    // PostgreSQL : les séquences doivent repartir après le plus grand identifiant copié (MySQL le fait tout seul).
    if (db.dialect === "postgres") for (const t of ID_TABLES) await db.get(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
    return done;
  } finally { src.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const file = process.argv[2] || sqlitePath();
  if (!existsSync(file)) { console.error(`Fichier SQLite introuvable : ${file}`); process.exit(2); }
  if (dbConfig().dialect === "sqlite") { console.error("Définissez DATABASE_URL (postgres://… ou mysql://…) : c'est la base de destination."); process.exit(2); }
  const db = await openDb();   // crée les tables dans la base de destination si besoin
  try {
    const done = await migrate(file, db, (l) => console.log("  " + l));
    console.log(`Migration terminée (${Object.values(done).reduce((a, b) => a + b, 0)} lignes). Ajoutez DATABASE_URL à .env, puis redémarrez le serveur.`);
  } catch (e) { console.error("Échec :", e.message); process.exitCode = 1; }
  finally { await db.close(); }
}
