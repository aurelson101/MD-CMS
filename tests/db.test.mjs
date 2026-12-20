// Couche base de données : traduction du SQL, comportement identique sur SQLite / PostgreSQL / MySQL, et serveur réel de bout en bout.
//   node --test tests/db.test.mjs                                   SQLite uniquement (aucun prérequis)
//   TEST_PG_URL=postgres://u:p@127.0.0.1:5432/test_mdcms    …       + PostgreSQL (la base est VIDÉE : utilisez une base de test)
//   TEST_MYSQL_URL=mysql://u:p@127.0.0.1:3306/test_mdcms    …       + MySQL / MariaDB (idem)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes, createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { extractSql } from "./helpers/extract-sql.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const dataDir = realpathSync(mkdtempSync(join(tmpdir(), "db-test-")));
process.env.DATA_DIR = dataDir;
process.env.APP_KEY = randomBytes(32).toString("hex");
const { adapt, openDb, dbConfig, schemaFor } = await import("../server/db.mjs");

const DIALECTS = [["sqlite", ""], ["postgres", process.env.TEST_PG_URL || ""], ["mysql", process.env.TEST_MYSQL_URL || ""]].filter(([d, u]) => d === "sqlite" || u);
const TABLES = schemaFor("sqlite").tables.map((t) => /EXISTS (\w+)/.exec(t)[1]);

// ---------- Traduction du SQL ----------
test("dbConfig : SQLite par défaut, schémas reconnus, adresse inconnue refusée", () => {
  assert.equal(dbConfig({}).dialect, "sqlite");
  assert.equal(dbConfig({ DATABASE_URL: "postgres://u@h/d" }).dialect, "postgres");
  assert.equal(dbConfig({ DATABASE_URL: "postgresql://u@h/d" }).dialect, "postgres");
  assert.equal(dbConfig({ DATABASE_URL: "mysql://u@h/d" }).dialect, "mysql");
  assert.equal(dbConfig({ DATABASE_URL: "mariadb://u@h/d" }).url, "mysql://u@h/d");
  assert.throws(() => dbConfig({ DATABASE_URL: "postgre://u@h/d" }), /non reconnue/);   // faute de frappe : jamais de repli silencieux sur une base SQLite vide
  assert.throws(() => dbConfig({ DATABASE_URL: "h/d" }), /non reconnue/);
});

test("adapt : PostgreSQL — marqueurs numérotés, LIKE insensible à la casse, RETURNING id, INSERT OR IGNORE", () => {
  assert.equal(adapt("SELECT * FROM t WHERE a = ? AND b LIKE ? ESCAPE '!'", "postgres"), "SELECT * FROM t WHERE a = $1 AND b ILIKE $2 ESCAPE '!'");
  assert.equal(adapt("SELECT '?' q, 'LIKE' l FROM t WHERE a = ?", "postgres"), "SELECT '?' q, 'LIKE' l FROM t WHERE a = $1");       // les littéraux ne sont jamais modifiés
  assert.equal(adapt("INSERT INTO comments (a) VALUES (?)", "postgres"), "INSERT INTO comments (a) VALUES ($1) RETURNING id");
  assert.equal(adapt("INSERT INTO page_views (slug) VALUES (?)", "postgres"), "INSERT INTO page_views (slug) VALUES ($1)");        // table sans colonne id
  assert.equal(adapt("INSERT OR IGNORE INTO view_seen (h) VALUES (?)", "postgres"), "INSERT INTO view_seen (h) VALUES ($1) ON CONFLICT DO NOTHING");
  assert.equal(adapt("SELECT 1", "sqlite"), "SELECT 1");
});

test("adapt : MySQL — ON CONFLICT → ON DUPLICATE KEY, excluded → VALUES, INSERT IGNORE", () => {
  assert.equal(adapt("INSERT INTO reactions (slug, n) VALUES (?, 1) ON CONFLICT(slug, emoji) DO UPDATE SET n = reactions.n + 1", "mysql"), "INSERT INTO reactions (slug, n) VALUES (?, 1) ON DUPLICATE KEY UPDATE n = reactions.n + 1");
  assert.equal(adapt("INSERT INTO reader_rules (email, rule) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET rule = excluded.rule", "mysql"), "INSERT INTO reader_rules (email, rule) VALUES (?, ?) ON DUPLICATE KEY UPDATE rule = VALUES(rule)");
  assert.equal(adapt("INSERT OR IGNORE INTO view_seen (h) VALUES (?)", "mysql"), "INSERT IGNORE INTO view_seen (h) VALUES (?)");
  assert.equal(adapt("SELECT 'excluded.x ON CONFLICT(a) DO UPDATE SET' z", "mysql"), "SELECT 'excluded.x ON CONFLICT(a) DO UPDATE SET' z");
});

test("schéma : chaque dialecte décrit les mêmes tables, MySQL déclare ses clés étrangères et sa collation", () => {
  for (const d of ["postgres", "mysql"]) assert.deepEqual(schemaFor(d).tables.map((t) => /EXISTS (\w+)/.exec(t)[1]), TABLES);
  const my = schemaFor("mysql").tables.join("\n");
  assert.match(my, /FOREIGN KEY \(user_id\) REFERENCES users\(id\) ON DELETE CASCADE/);   // un REFERENCES en ligne serait ignoré par MySQL
  assert.match(my, /ENGINE=InnoDB DEFAULT CHARSET=utf8mb4/);
  assert.doesNotMatch(my, /TEXT NOT NULL DEFAULT/);                                       // MySQL interdit une valeur par défaut sur TEXT
  assert.doesNotMatch(my, /\bTEXT\b[^\n]*\b(UNIQUE|PRIMARY KEY)\b/);                       // et une clé sur TEXT sans longueur
});

test("toutes les requêtes SQL du serveur sont valides pour SQLite (colonnes et syntaxe)", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(":memory:"); for (const s of [...schemaFor("sqlite").tables, ...schemaFor("sqlite").indexes]) raw.exec(s);
  const sqls = extractSql(join(ROOT, "server", "server.mjs"));
  assert.ok(sqls.length > 100, "extraction : " + sqls.length);
  for (const q of sqls.filter((x) => !/current_database|information_schema/.test(x))) assert.doesNotThrow(() => raw.prepare(q), q);   // les deux requêtes de taille de base sont propres à PostgreSQL / MySQL
});

// ---------- Contrat commun aux trois moteurs ----------
async function reset(dialect, url) {
  if (dialect === "sqlite") return;
  const db = await openDb();   // crée le schéma, puis on le vide pour partir d'une base propre
  try {
    if (dialect === "postgres") await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    else { await db.exec("SET FOREIGN_KEY_CHECKS = 0"); for (const t of TABLES) await db.exec(`DROP TABLE IF EXISTS ${t}`); }
  } finally { await db.close(); }
}

for (const [dialect, url] of DIALECTS) {
  test(`${dialect} : contrat de l'adaptateur (types, upsert, ignore, LIKE, BLOB, cascade, contraintes, émojis)`, async () => {
    process.env.DATABASE_URL = url;
    if (dialect === "sqlite") rmSync(join(dataDir, "blog.db"), { force: true });
    await reset(dialect, url);
    const db = await openDb();
    try {
      assert.equal(db.dialect, dialect);
      const now = Math.floor(Date.now() / 1000);
      // insertion + identifiant généré
      const u1 = await db.run("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)", "a@x.fr", "Ana", "h", now);
      const u2 = await db.run("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)", "b@x.fr", "Bob", "h", now);
      assert.ok(u1.lastInsertRowid > 0 && u2.lastInsertRowid > u1.lastInsertRowid, "identifiants croissants");
      assert.equal(typeof u1.lastInsertRowid, "number");
      // lecture : undefined / tableau vide / types numériques (COUNT, SUM et BIGINT ne doivent jamais être des chaînes)
      assert.equal(await db.get("SELECT * FROM users WHERE email = ?", "zz@x.fr"), undefined);
      assert.deepEqual(await db.all("SELECT * FROM comments"), []);
      const cnt = await db.get("SELECT COUNT(*) n, SUM(must_change) m FROM users");
      assert.deepEqual({ n: cnt.n, m: cnt.m }, { n: 2, m: 2 });
      assert.equal(typeof cnt.n, "number"); assert.equal(typeof cnt.m, "number");
      await db.run("INSERT INTO drafts (user_id, \"key\", title, body, updated) VALUES (?, ?, ?, ?, ?)", u1.lastInsertRowid, "post:x", "T", "corps", Date.now());   // millisecondes : > 32 bits
      const dr = await db.get("SELECT \"key\", updated FROM drafts WHERE user_id = ?", u1.lastInsertRowid);
      assert.equal(typeof dr.updated, "number"); assert.ok(dr.updated > 1.7e12); assert.equal(dr.key, "post:x");
      // upsert avec compteur et avec excluded
      for (let i = 0; i < 3; i++) await db.run("INSERT INTO page_views (slug, day, n) VALUES (?, ?, 1) ON CONFLICT(slug, day) DO UPDATE SET n = page_views.n + 1", "s", "2026-01-01");
      assert.equal((await db.get("SELECT n FROM page_views WHERE slug = ?", "s")).n, 3);
      await db.run("INSERT INTO reader_rules (email, rule, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET rule = excluded.rule, created_at = excluded.created_at", "r@x.fr", "trusted", 1);
      await db.run("INSERT INTO reader_rules (email, rule, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET rule = excluded.rule, created_at = excluded.created_at", "r@x.fr", "blocked", 2);
      assert.deepEqual({ ...(await db.get("SELECT rule, created_at FROM reader_rules WHERE email = ?", "r@x.fr")) }, { rule: "blocked", created_at: 2 });
      await db.run("INSERT INTO helpful (h, slug, vote, comment, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(h, slug) DO UPDATE SET vote = excluded.vote, comment = CASE WHEN excluded.comment <> '' THEN excluded.comment ELSE helpful.comment END, created_at = excluded.created_at", "h1", "s", 1, "super", 1);
      await db.run("INSERT INTO helpful (h, slug, vote, comment, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(h, slug) DO UPDATE SET vote = excluded.vote, comment = CASE WHEN excluded.comment <> '' THEN excluded.comment ELSE helpful.comment END, created_at = excluded.created_at", "h1", "s", 0, "", 2);
      assert.deepEqual({ ...(await db.get("SELECT vote, comment FROM helpful WHERE h = ?", "h1")) }, { vote: 0, comment: "super" });   // un avis sans texte ne vide pas le texte existant
      // INSERT OR IGNORE : changes vaut 1 puis 0
      assert.equal((await db.run("INSERT OR IGNORE INTO view_seen (h, slug, day) VALUES (?, ?, ?)", "h", "s", "d")).changes, 1);
      assert.equal((await db.run("INSERT OR IGNORE INTO view_seen (h, slug, day) VALUES (?, ?, ?)", "h", "s", "d")).changes, 0);
      // changes sur UPDATE / DELETE
      assert.equal((await db.run("UPDATE users SET name = ? WHERE id IN (?, ?)", "N", u1.lastInsertRowid, u2.lastInsertRowid)).changes, 2);
      // LIKE : insensible à la casse, caractère d'échappement, joker littéral
      await db.run("INSERT INTO comments (slug, name, body, created_at) VALUES (?, ?, ?, ?)", "s", "Zoë", "Remise de 50% sur tout", now);
      await db.run("INSERT INTO comments (slug, name, body, created_at) VALUES (?, ?, ?, ?)", "s", "Max", "Remise de 500 euros", now);
      assert.equal((await db.all("SELECT id FROM comments WHERE body LIKE ? ESCAPE '!'", "%REMISE%")).length, 2);
      assert.equal((await db.all("SELECT id FROM comments WHERE body LIKE ? ESCAPE '!'", "%50!%%")).length, 1);        // « 50% » littéral
      // émojis (4 octets) conservés et distincts
      await db.run("INSERT INTO comments (slug, name, body, created_at) VALUES (?, ?, ?, ?)", "s", "Emo", "Bravo 🎉 👍", now);
      assert.equal((await db.get("SELECT body FROM comments WHERE name = ?", "Emo")).body, "Bravo 🎉 👍");
      for (const e of ["👍", "❤️", "🔥", "💡"]) await db.run("INSERT INTO reactions (slug, emoji, n) VALUES (?, ?, 1)", "s", e);
      assert.equal((await db.all("SELECT emoji FROM reactions WHERE slug = ?", "s")).length, 4);
      // BLOB
      const key = Buffer.from([0, 1, 2, 250, 255, 0, 7]);
      await db.run("INSERT INTO passkeys (user_id, cred_id, pubkey, alg, created_at) VALUES (?, ?, ?, ?, ?)", u1.lastInsertRowid, "AbC-_9", key, -7, now);
      const pk = await db.get("SELECT cred_id, pubkey, alg FROM passkeys WHERE cred_id = ?", "AbC-_9");
      assert.ok(Buffer.from(pk.pubkey).equals(key)); assert.equal(pk.alg, -7);
      await db.run("INSERT INTO passkeys (user_id, cred_id, pubkey, alg, created_at) VALUES (?, ?, ?, ?, ?)", u1.lastInsertRowid, "abc-_9", key, -7, now);   // casse différente : un autre identifiant
      // contraintes : e-mail unique sans tenir compte de la casse, CHECK sur le statut, NOT NULL
      await assert.rejects(db.run("INSERT INTO users (email, pw_hash, created_at) VALUES (?, ?, ?)", "A@X.FR", "h", now));
      await assert.rejects(db.run("INSERT INTO comments (slug, name, body, created_at, status) VALUES (?, ?, ?, ?, ?)", "s", "n", "b", now, "bidon"));
      await assert.rejects(db.run("INSERT INTO comments (slug, name, created_at) VALUES (?, ?, ?)", "s", "n", now));
      // suppression en cascade
      await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, ?, ?, ?, ?)", "sid1", u1.lastInsertRowid, "ok", "c", now, now + 60);
      await db.run("DELETE FROM users WHERE id = ?", u1.lastInsertRowid);
      assert.equal(await db.get("SELECT 1 FROM sessions WHERE id = ?", "sid1"), undefined);
      assert.equal((await db.get("SELECT COUNT(*) n FROM passkeys")).n, 0);
      // LIMIT / OFFSET paramétrés, paramètre undefined traité comme NULL, prepare() équivalent
      assert.equal((await db.prepare("SELECT id FROM comments ORDER BY id LIMIT ? OFFSET ?").all(2, 1)).length, 2);
      await db.prepare("UPDATE comments SET email = ? WHERE name = ?").run(undefined, "Max");
      assert.equal((await db.prepare("SELECT email FROM comments WHERE name = ?").get("Max")).email, null);
      // idempotence du schéma : un second démarrage ne change rien et ne perd rien
      const again = await openDb(); assert.equal((await again.get("SELECT COUNT(*) n FROM comments")).n, 3); await again.close();
    } finally { await db.close(); }
  });
}

// ---------- Serveur réel, de bout en bout ----------
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

for (const [dialect, url] of DIALECTS) {
  test(`${dialect} : le serveur d'administration fonctionne de bout en bout`, async (t) => {
    // Même dossier de données que ce processus (DATA est figé à l'import) : le test et le serveur lisent la même base.
    const port = await freePort(), site = `http://127.0.0.1:${port}`;
    const env = { ...process.env, DATA_DIR: dataDir, PORT: String(port), SITE_URL: site, DATABASE_URL: url, SMTP_USER: "", SMTP_TOKEN: "" };
    process.env.DATABASE_URL = url;
    for (const f of ["blog.db", "blog.db-wal", "blog.db-shm"]) rmSync(join(dataDir, f), { force: true });
    if (dialect !== "sqlite") await reset(dialect, url);
    const child = spawn(process.execPath, ["--no-warnings", join(ROOT, "server", "server.mjs")], { cwd: ROOT, env }); let log = "";
    child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
    t.after(() => { child.kill("SIGTERM"); });
    for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(log, /en écoute/, log);

    // compte administrateur et session ouverte, créés directement dans la base
    const db = await openDb(); const A = await import("../server/auth.mjs");
    const now = Math.floor(Date.now() / 1000), token = A.randomToken(), csrf = A.randomToken();
    const uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, ?, 0, 1, ?, 'admin')", "admin@example.com", "Admin", "x", now)).lastInsertRowid;
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', ?, ?, ?)", A.sha256(token), uid, csrf, now, now + 3600);
    t.after(() => db.close());
    let ipn = 10;
    const req = (path, { method = "GET", body, json, admin = false } = {}) => fetch(site + path, {
      method, redirect: "manual",
      headers: { "x-real-ip": `10.0.0.${ipn++}`, "user-agent": "Mozilla/5.0 (test) Firefox", origin: site, ...(admin ? { cookie: `__Host-sid=${token}`, "x-csrf": csrf } : {}), ...(json ? { "content-type": "application/json" } : body ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      body: json ? JSON.stringify(json) : body ? new URLSearchParams(body).toString() : undefined,
    });
    assert.equal((await req("/api/health")).status, 200);

    // API publique : commentaire, lecture, réactions
    // Premier article publié qui accepte les commentaires : le test s'adapte au contenu de chaque installation (aucun article précis requis).
    const { listItems } = await import("../lib/content.mjs"), { getSite } = await import("../lib/config.mjs");
    const post = listItems("post").find((p) => !p.draft && !p.scheduled && p.comments)?.slug;
    assert.ok(post, "aucun article publié avec commentaires dans posts/ : ce test en a besoin d'un");
    let r;
    if (getSite().recaptcha?.enabled) {   // reCAPTCHA actif : l'API publique exige un vrai jeton Google, le commentaire est donc créé directement en base
      await db.run("INSERT INTO comments (slug, name, email, body, created_at) VALUES (?, ?, ?, ?, ?)", post, "Léa 🎉", "lea@example.com", "Un commentaire d'essai", now);
    } else {
      r = await req("/api/comments", { method: "POST", body: { slug: post, name: "Léa 🎉", body: "Un commentaire d'essai", email: "lea@example.com" } });
      assert.equal(r.status, 200, log);
    }
    const row = await db.get("SELECT * FROM comments WHERE slug = ?", post);
    assert.equal(row.status, "pending"); assert.equal(row.name, "Léa 🎉"); assert.equal(typeof row.id, "number");
    assert.equal((await req("/api/v", { method: "POST", json: { s: post } })).status, 204);
    assert.equal((await req("/api/v", { method: "POST", json: { s: post } })).status, 204);
    assert.ok((await db.get("SELECT SUM(n) n FROM page_views WHERE slug = ?", post)).n >= 1);
    const react = async (e) => (await (await fetch(site + "/api/react", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.9.9.9", "user-agent": "Mozilla/5.0 réact", origin: site }, body: JSON.stringify({ s: post, e }) })).json());
    assert.equal((await react("👍")).counts["👍"], 1);
    assert.equal((await react("❤️")).counts["❤️"], 1);
    assert.equal((await react("👍")).counts["👍"], 0);   // second clic : retrait
    assert.equal((await react("👍")).counts["👍"], 1);
    const par = await Promise.all([react("🔥"), react("🔥"), react("🔥")]);   // trois clics simultanés : jamais d'erreur ni de total faux
    assert.ok(par.every((x) => Number.isInteger(x.counts["🔥"])), JSON.stringify(par));
    assert.ok((await db.get("SELECT n FROM reactions WHERE slug = ? AND emoji = ?", post, "🔥")).n >= 0);

    // pages d'administration : aucune ne doit échouer
    for (const p of ["/admin/dashboard", "/admin/system", "/admin/comments", "/admin/comments?s=pending", "/admin/comments?q=essai&s=all", "/admin/readers", "/admin/readers?q=lea", "/admin/readers?e=lea%40example.com",
      "/admin/newsletter", "/admin/newsletter?q=a", "/admin/audit", "/admin/audit?q=login", "/admin/audit?u=1", "/admin/users", "/admin/feedback", "/admin/feedback?f=comment", "/admin/profile", "/admin/stats", "/admin/stats?d=7", "/admin/search?q=essai", "/admin/posts", "/admin/quality"]) {
      r = await req(p, { admin: true }); const html = await r.text();
      assert.equal(r.status, 200, `${p} → ${r.status}\n${log}`); assert.doesNotMatch(html, /Erreur interne/, p);
    }
    assert.match(await (await req("/admin/comments?q=essai", { admin: true })).text(), /Un commentaire d'essai/);
    assert.equal((await req("/admin/dashboard")).status, 303);   // sans session : redirection vers la connexion

    // modération : réponse de l'auteur, spam d'une branche entière, purge
    const parent = row.id;
    const rep = await db.run("INSERT INTO comments (slug, name, body, status, created_at, parent_id) VALUES (?, ?, ?, 'approved', ?, ?)", post, "Max", "Réponse", now, parent);
    await db.run("INSERT INTO comments (slug, name, body, status, created_at, parent_id) VALUES (?, ?, ?, 'approved', ?, ?)", post, "Zoé", "Sous-réponse", now, rep.lastInsertRowid);
    r = await req("/admin/comments/bulk", { method: "POST", admin: true, body: { _csrf: csrf, act: "spam", ids: String(parent) } });
    assert.equal(r.status, 303, log);
    assert.equal((await db.get("SELECT COUNT(*) n FROM comments WHERE status = 'spam'")).n, 3);   // la branche entière
    r = await req("/admin/comments/bulk", { method: "POST", admin: true, body: { _csrf: csrf, act: "purge" } });
    assert.equal(r.status, 303);
    assert.equal((await db.get("SELECT COUNT(*) n FROM comments")).n, 0);
    assert.ok((await db.get("SELECT COUNT(*) n FROM audit WHERE event = 'comment_spam_purged'")).n >= 1);

    // avis « utile » (si la fonction est activée dans config/site.json) : enregistrement, affichage, suppression par identifiant composite (plus de rowid)
    if (getSite().features?.helpful) {
      r = await req("/api/helpful", { method: "POST", json: { s: post, v: 1, c: "Très utile 👍" } });
      assert.equal(r.status, 200, log);
      const fb = await (await req("/admin/feedback", { admin: true })).text();
      assert.match(fb, /Très utile/);
      const fid = /name="id" value="([0-9a-f]{64}:[a-z0-9-]+)"/.exec(fb)?.[1];
      assert.ok(fid, "identifiant d'avis introuvable dans la page");
      assert.equal((await req("/admin/feedback/delete", { method: "POST", admin: true, body: { _csrf: csrf, id: fid } })).status, 303);
      assert.equal((await db.get("SELECT COUNT(*) n FROM helpful")).n, 0);
      assert.equal((await req("/admin/feedback/delete", { method: "POST", admin: true, body: { _csrf: csrf, id: "n'importe:quoi" } })).status, 303);   // identifiant invalide : ignoré, pas d'erreur
    }

    // brouillon automatique (clé réservée en MySQL) et journal
    r = await req("/admin/draft", { method: "POST", admin: true, json: { key: "post:essai", title: "Titre", body: "Texte 🎉" } });
    assert.equal(r.status, 200, log);
    assert.deepEqual({ ...(await (await req("/admin/draft?key=post%3Aessai", { admin: true })).json()) }.title, "Titre");

    // Concurrence : la base est asynchrone, un même code TOTP / lien de réinitialisation ne doit réussir qu'UNE fois
    const raw = randomBytes(20), hotp = (c) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(c)); const h = createHmac("sha1", raw).update(b).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
    const mfaUser = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_secret, totp_enabled, created_at, role) VALUES (?, ?, ?, 0, ?, 1, ?, 'admin')", "mfa@example.com", "Mfa", "x", A.encrypt(A.b32encode(raw)), now)).lastInsertRowid;
    const mfaTok = A.randomToken(), mfaCsrf = A.randomToken();
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'mfa', ?, ?, ?)", A.sha256(mfaTok), mfaUser, mfaCsrf, now, now + 600);
    const code = hotp(Math.floor(Date.now() / 30000));
    const tries = await Promise.all(Array.from({ length: 6 }, () => fetch(site + "/admin/mfa", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: `__Host-sid=${mfaTok}`, origin: site, "x-real-ip": "10.7.7.7" }, body: new URLSearchParams({ _csrf: mfaCsrf, code }).toString() })));
    assert.equal(tries.filter((x) => x.headers.get("location") === "/admin/posts").length, 1, "un seul code TOTP accepté : " + tries.map((x) => x.status + ">" + x.headers.get("location")).join(" "));
    assert.equal((await db.get("SELECT totp_last_step FROM users WHERE id = ?", mfaUser)).totp_last_step > 0, true);

    const resetTok = A.randomToken();
    await db.run("INSERT INTO resets (id, user_id, expires) VALUES (?, ?, ?)", A.sha256(resetTok), mfaUser, now + 600);
    const resets = await Promise.all(Array.from({ length: 4 }, (_, i) => fetch(site + "/admin/reset", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: site, "x-real-ip": `10.8.8.${i}` }, body: new URLSearchParams({ token: resetTok, password: "Un-mot-de-passe-solide-" + i, password2: "Un-mot-de-passe-solide-" + i }).toString() })));
    assert.equal(resets.filter((x) => x.status === 303).length, 1, "un seul lien de réinitialisation accepté : " + resets.map((x) => x.status).join(" "));

    // Rôles : un éditeur et un modérateur n'atteignent que leurs zones (refus par défaut, journalisé)
    const asRole = async (role) => {
      const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES (?, ?, 'x', 0, 1, ?, ?)", `${role}@example.com`, role, now, role)).lastInsertRowid, tk = A.randomToken();
      await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
      return (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.6.6.6", ...(o.body ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: o.body });
    };
    const editor = await asRole("editor"), moderator = await asRole("moderator");
    for (const p of ["/admin/users", "/admin/settings", "/admin/system", "/admin/audit", "/admin/comments", "/admin/newsletter", "/admin/securite", "/admin/sauvegardes", "/admin/waf", "/admin/transfer"]) assert.equal((await editor(p)).status, 403, `éditeur ${p}`);
    for (const p of ["/admin/users", "/admin/settings", "/admin/system", "/admin/audit", "/admin/posts", "/admin/media", "/admin/newsletter", "/admin/securite", "/admin/sauvegardes", "/admin/transfer"]) assert.equal((await moderator(p)).status, 403, `modérateur ${p}`);
    assert.equal((await editor("/admin/users/1/delete", { method: "POST", body: "_csrf=c" })).status, 403);       // aussi en écriture
    assert.equal((await editor("/admin/posts")).status, 200); assert.equal((await moderator("/admin/comments")).status, 200);
    assert.ok((await db.get("SELECT COUNT(*) n FROM audit WHERE event = 'access_denied'")).n >= 10);
    assert.equal((await db.get("SELECT COUNT(*) n FROM users")).n >= 4, true);

    // Désinscription : le lien de l'e-mail n'agit pas à l'ouverture (filtres antivirus), seul le POST désinscrit (aussi le « un clic » des clients mail)
    const mail = "lecteur@example.com", tok = A.hmacId(`unsub:${mail}`).slice(0, 32), q = `/api/unsubscribe?e=${encodeURIComponent(mail)}&t=${tok}`;
    await db.run("INSERT INTO subscribers (email, status, created_at) VALUES (?, 'active', ?)", mail, now);
    r = await req(q); assert.equal(r.status, 200); assert.match(await r.text(), /Confirmer la désinscription/);
    assert.equal((await db.get("SELECT COUNT(*) n FROM subscribers WHERE email = ?", mail)).n, 1, "un GET ne doit pas désinscrire");
    assert.equal((await req("/api/unsubscribe?e=" + encodeURIComponent(mail) + "&t=faux", { method: "POST", body: { x: "1" } })).status, 400);
    assert.equal((await db.get("SELECT COUNT(*) n FROM subscribers WHERE email = ?", mail)).n, 1);
    r = await req(q, { method: "POST", body: { "List-Unsubscribe": "One-Click" } }); assert.equal(r.status, 200);
    assert.equal((await db.get("SELECT COUNT(*) n FROM subscribers WHERE email = ?", mail)).n, 0);

    assert.doesNotMatch(log, /\[err\]|unhandledRejection/, log);
  });
}

// ---------- Sauvegarde : export de la base, contrôle d'intégrité, détection d'un fichier tronqué ----------
for (const [dialect, url] of DIALECTS) {
  test(`${dialect} : sauvegarde de la base vérifiable, copie tronquée détectée`, async () => {
    process.env.DATABASE_URL = url;
    if (dialect === "sqlite") for (const f of ["blog.db", "blog.db-wal", "blog.db-shm"]) rmSync(join(dataDir, f), { force: true });
    await reset(dialect, url);
    const db = await openDb();
    await db.run("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)", "dump@x.fr", "Dump 🎉", "h", 1);
    await db.close();
    const { dumpDatabase, verifyDumpFile } = await import("../server/dbdump.mjs");
    const out = join(dataDir, `dump-${dialect}.bak`);
    const d = dumpDatabase(out);
    assert.equal(d.ok, true, d.detail); assert.equal(d.kind, dialect === "sqlite" ? "sqlite" : "sql"); assert.ok(d.tables >= TABLES.length - 1, "tables : " + d.tables);
    assert.equal(verifyDumpFile(out).ok, true);
    if (dialect !== "sqlite") {
      const { readFileSync, writeFileSync } = await import("node:fs"), txt = readFileSync(out, "utf8");
      assert.match(txt, /dump@x\.fr/);
      assert.doesNotMatch(txt, /\bpassword\b.*=/i);                                         // aucun mot de passe de connexion dans le fichier
      writeFileSync(out + ".cut", txt.slice(0, Math.floor(txt.length * 0.6)));               // export interrompu au milieu
      assert.equal(verifyDumpFile(out + ".cut").ok, false);
    }
  });
}

// ---------- Migration SQLite → PostgreSQL / MySQL ----------
for (const [dialect, url] of DIALECTS.filter(([d]) => d !== "sqlite")) {
  test(`${dialect} : migration depuis SQLite (lignes, BLOB, clés étrangères, séquences, destination non vide refusée)`, async () => {
    const { migrate } = await import("../scripts/migrate-db.mjs"), { sqlitePath } = await import("../server/db.mjs");
    process.env.DATABASE_URL = "";
    for (const f of ["blog.db", "blog.db-wal", "blog.db-shm"]) rmSync(join(dataDir, f), { force: true });
    const src = await openDb(), now = Math.floor(Date.now() / 1000), key = Buffer.from([9, 8, 7, 0, 255]);
    const uid = (await src.run("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)", "m@x.fr", "Migré 🎉", "h", now)).lastInsertRowid;
    await src.run("INSERT INTO users (email, name, pw_hash, created_at) VALUES (?, ?, ?, ?)", "n@x.fr", "N", "h", now);
    const parent = (await src.run("INSERT INTO comments (slug, name, body, status, created_at) VALUES (?, ?, ?, 'approved', ?)", "s", "A", "Bonjour", now)).lastInsertRowid;
    for (let i = 0; i < 450; i++) await src.run("INSERT INTO comments (slug, name, body, status, created_at, parent_id) VALUES (?, ?, ?, 'pending', ?, ?)", "s", "B" + i, "Réponse " + i, now, parent);   // plus d'un lot de 200
    await src.run("INSERT INTO passkeys (user_id, cred_id, pubkey, alg, created_at) VALUES (?, ?, ?, ?, ?)", uid, "cred-1", key, -7, now);
    await src.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", "sid", uid, now, now + 99);
    await src.run("INSERT INTO drafts (user_id, \"key\", title, body, updated) VALUES (?, ?, ?, ?, ?)", uid, "post:a", "T", "corps", Date.now());
    await src.run("INSERT INTO reactions (slug, emoji, n) VALUES (?, ?, 3)", "s", "👍");
    await src.close();

    process.env.DATABASE_URL = url; await reset(dialect, url);
    const dst = await openDb();
    try {
      const done = await migrate(sqlitePath(), dst);
      assert.equal(done.users, 2); assert.equal(done.comments, 451); assert.equal(done.passkeys, 1);
      assert.equal((await dst.get("SELECT COUNT(*) n FROM comments")).n, 451);
      assert.equal((await dst.get("SELECT name FROM users WHERE email = ?", "m@x.fr")).name, "Migré 🎉");
      assert.ok(Buffer.from((await dst.get("SELECT pubkey FROM passkeys")).pubkey).equals(key));
      assert.equal((await dst.get("SELECT COUNT(*) n FROM comments WHERE parent_id = ?", parent)).n, 450);
      assert.equal((await dst.get("SELECT n FROM reactions WHERE emoji = ?", "👍")).n, 3);
      assert.equal((await dst.get("SELECT updated FROM drafts")).updated > 1.7e12, true);
      // la numérotation continue après le plus grand identifiant copié (sinon : clé dupliquée au premier ajout)
      const max = (await dst.get("SELECT MAX(id) m FROM users")).m, next = await dst.run("INSERT INTO users (email, pw_hash, created_at) VALUES (?, ?, ?)", "z@x.fr", "h", now);
      assert.ok(next.lastInsertRowid > max, `${next.lastInsertRowid} > ${max}`);
      await dst.run("DELETE FROM users WHERE email = ?", "m@x.fr");   // cascade : la session et la clé d'accès partent avec lui
      assert.equal((await dst.get("SELECT COUNT(*) n FROM sessions")).n, 0);
      await assert.rejects(migrate(sqlitePath(), dst), /pas vide/);   // une seconde exécution ne doit jamais dupliquer
    } finally { await dst.close(); }
  });
}

// ---------- Unités systemd : la génération du site doit pouvoir joindre une base distante ----------
test("systemd : md-cms-rebuild autorise le réseau (base PostgreSQL / MySQL distante) et les unités applicatives sont durcies", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const unit = (n) => readFileSync(join(ROOT, "deploy", n), "utf8");
  assert.match(unit("md-cms-rebuild.service"), /^RestrictAddressFamilies=.*AF_INET\b/m);
  for (const n of readdirSync(join(ROOT, "deploy")).filter((f) => /^md-cms.*\.service$/.test(f))) {
    const u = unit(n); if (!/^User=mdcms$/m.test(u)) continue;                  // les assistants root ne sont pas concernés
    for (const d of ["NoNewPrivileges=yes", "ProtectSystem=strict", "PrivateDevices=yes", "RemoveIPC=yes", "ProtectKernelLogs=yes"]) assert.match(u, new RegExp("^" + d + "$", "m"), `${n} : ${d}`);
    // RestrictSUIDSGID=yes fait échouer tar (« Function not implemented ») sur certains noyaux : volontairement absent (sauvegardes).
    assert.doesNotMatch(u, /^RestrictSUIDSGID/m, `${n} : RestrictSUIDSGID casse les sauvegardes tar`);
  }
});
