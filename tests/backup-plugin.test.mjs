// Plugin Sauvegardes : chiffrement par blocs (format BKP1 inchangé), empreintes, vérification de restauration complète, désactivation (scripts, rubrique, menu, alertes).
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";
import { encryptTo, decryptTo, sha256File } from "../backup/crypto.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PASS = "phrase-de-test-16-caracteres";
const tmp = join(BASE, "crypto"); mkdirSync(tmp, { recursive: true });

// Anciennes implémentations (tout en mémoire) : le format sur disque ne doit pas changer, les sauvegardes déjà envoyées restent lisibles
const oldEncrypt = (buf, pass) => { const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv), body = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from("BKP1"), salt, iv, c.getAuthTag(), body]); };
const oldDecrypt = (b, pass) => { const d = createDecipheriv("aes-256-gcm", scryptSync(pass, b.subarray(4, 20), 32), b.subarray(20, 32)); d.setAuthTag(b.subarray(32, 48)); return Buffer.concat([d.update(b.subarray(48)), d.final()]); };

test("Chiffrement par blocs : aller-retour sur plusieurs blocs, fichier vide, compatibilité dans les deux sens avec l'ancien format", () => {
  const big = randomBytes(9 * 1024 * 1024 + 123), f = join(tmp, "big.bin"); writeFileSync(f, big);
  encryptTo(f, join(tmp, "big.enc"), PASS); decryptTo(join(tmp, "big.enc"), join(tmp, "big.out"), PASS);
  assert.ok(readFileSync(join(tmp, "big.out")).equals(big), "données identiques après aller-retour");
  assert.equal(readFileSync(join(tmp, "big.enc")).subarray(0, 4).toString(), "BKP1"); assert.equal(statSync(join(tmp, "big.enc")).size, 48 + big.length, "GCM : pas de remplissage");
  assert.ok(oldDecrypt(readFileSync(join(tmp, "big.enc")), PASS).equals(big), "un fichier chiffré par blocs se lit avec l'ancien code");
  writeFileSync(join(tmp, "old.enc"), oldEncrypt(big, PASS)); decryptTo(join(tmp, "old.enc"), join(tmp, "old.out"), PASS);
  assert.ok(readFileSync(join(tmp, "old.out")).equals(big), "un fichier de l'ancien format se lit par blocs");
  writeFileSync(join(tmp, "empty.bin"), ""); encryptTo(join(tmp, "empty.bin"), join(tmp, "empty.enc"), PASS); decryptTo(join(tmp, "empty.enc"), join(tmp, "empty.out"), PASS); assert.equal(readFileSync(join(tmp, "empty.out")).length, 0);
  assert.equal(sha256File(f), createHash("sha256").update(big).digest("hex"), "empreinte par blocs = empreinte en mémoire");
  assert.equal((statSync(join(tmp, "big.enc")).mode & 0o777), 0o600);
  assert.ok(!readdirSync(tmp).some((n) => n.endsWith(".tmp")), "aucun fichier temporaire laissé");
});
test("Chiffrement : mauvaise phrase, octet altéré, fichier tronqué, format inconnu — refusés sans laisser de fichier clair", () => {
  const f = join(tmp, "s.bin"); writeFileSync(f, randomBytes(5 * 1024 * 1024)); encryptTo(f, join(tmp, "s.enc"), PASS);
  const enc = readFileSync(join(tmp, "s.enc")), bad = (name, buf, pass = PASS, re = /incorrecte|altéré|Format/) => { writeFileSync(join(tmp, `${name}.enc`), buf); assert.throws(() => decryptTo(join(tmp, `${name}.enc`), join(tmp, `${name}.out`), pass), re, name); assert.ok(!existsSync(join(tmp, `${name}.out`)) && !existsSync(join(tmp, `${name}.out.tmp`)), `${name} : aucun fichier clair`); };
  bad("pass", enc, "mauvaise-phrase-16-caracteres"); const flip = Buffer.from(enc); flip[4_000_000] ^= 1; bad("flip", flip); const head = Buffer.from(enc); head[40] ^= 1; bad("tag", head);
  bad("cut", enc.subarray(0, enc.length - 10)); bad("short", enc.subarray(0, 20)); bad("magic", Buffer.concat([Buffer.from("XXXX"), enc.subarray(4)]));
  assert.notEqual(encryptTo(f, join(tmp, "s2.enc"), PASS) && readFileSync(join(tmp, "s2.enc")).toString("hex"), enc.toString("hex"), "sel et IV aléatoires");
});
test("Script decrypt-backup : fonctionne seul, avec le code d'erreur attendu", () => {
  const f = join(tmp, "cli.txt"); writeFileSync(f, "bonjour"); encryptTo(f, join(tmp, "cli.enc"), PASS);
  const run = (pass) => spawnSync(process.execPath, ["--no-warnings", join(ROOT, "scripts", "decrypt-backup.mjs"), join(tmp, "cli.enc"), join(tmp, "cli.out")], { env: { ...process.env, BACKUP_PASSPHRASE: pass }, encoding: "utf8" });
  assert.equal(run(PASS).status, 0); assert.equal(readFileSync(join(tmp, "cli.out"), "utf8"), "bonjour");
  const r = run("mauvaise-phrase-16-caracteres"); assert.equal(r.status, 1); assert.match(r.stderr, /incorrecte/);
  assert.equal(spawnSync(process.execPath, [join(ROOT, "scripts", "decrypt-backup.mjs")], { encoding: "utf8" }).status, 2);
});

// ---------- Copie isolée du projet : sauvegarde réelle, vérification, désactivation ----------
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "backup.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: A\ndate: 2026-01-01\n---\n\nTexte.\n");
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", BACKUP_PASSPHRASE: "" };
test.after(() => rmSync(copy, { recursive: true, force: true }));
const script = (name, ...args) => spawnSync(process.execPath, ["--no-warnings", join(copy, "scripts", name), ...args], { cwd: copy, env, encoding: "utf8" });
const setPlugin = (on) => writeFileSync(join(copy, "config", "plugins.json"), JSON.stringify({ active: { backup: on } }));
const evalIn = (code) => spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], { cwd: copy, env, encoding: "utf8" });

test("Sauvegarde réelle : jeu complet avec manifeste ; vérification de restauration sur TOUS les fichiers (contenu altéré détecté) ; plugin désactivé = aucun effet", () => {
  setPlugin(false);
  for (const s of ["backup.mjs", "backup-git.mjs", "backup-offsite.mjs"]) { const r = script(s); assert.equal(r.status, 0, `${s} : ${r.stderr}`); assert.match(r.stdout, /désactivé/); }
  assert.ok(!existsSync(join(copy, "data", "backups")), "plugin désactivé : aucun jeu créé");
  setPlugin(true);
  const r = script("backup.mjs"); assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /Sauvegarde \d{4}-\d{2}-\d{2}/);
  const dir = join(copy, "data", "backups"), files = readdirSync(dir), man = files.find((f) => f.startsWith("manifest-")); assert.ok(man && files.some((f) => f.startsWith("blog-")) && files.some((f) => f.startsWith("content-")), files.join(","));
  const m = JSON.parse(readFileSync(join(dir, man), "utf8")); for (const f of m.files) assert.equal(f.sha256, sha256File(join(dir, f.name)), `empreinte de ${f.name}`);
  const verify = () => JSON.parse(evalIn(`const r = await import("./backup/run.mjs"); console.log(JSON.stringify(await r.verifyRestore()));`).stdout.trim());
  const ok = verify(); assert.equal(ok.ok, true, JSON.stringify(ok));
  const tar = join(dir, m.files.find((f) => f.name.startsWith("content-")).name); writeFileSync(tar, Buffer.concat([readFileSync(tar), Buffer.from("x")]));
  const ko = verify(); assert.equal(ko.ok, false); assert.match(ko.msg, /content-.*empreinte/, "le contenu altéré est détecté (avant : seule la base était contrôlée)");
  assert.equal(script("backup.mjs", "--force").status, 0);
});

test("Administration : actif par défaut, rubrique et menu présents, contrôles de santé ; désactivation avec confirmation → 404, menu retiré, plus d'alerte ; réactivation", async (t) => {
  rmSync(join(copy, "config", "plugins.json"), { force: true }); rmSync(join(copy, "data", "backups"), { recursive: true, force: true });
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env: { ...env, PORT: String(port), SITE_URL: site } }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  assert.equal(process.env.DATA_DIR, join(copy, "data")); const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('a@example.com', 'a', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), id, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  // actif par défaut
  let html = await (await admin("/admin/extensions")).text(); assert.match(html, /Sauvegardes<\/strong>[\s\S]{0,200}class="pill ok">Actif/); assert.match(html, /data-confirm="Désactiver les sauvegardes \?/, "désactiver demande confirmation");
  assert.doesNotMatch(html, /<a href="\/admin\/sauvegardes">Sauvegardes<\/a> <span class="muted">/, "plus listé parmi les modules du cœur");
  for (const p of ["", "/dest", "/retention", "/history"]) assert.equal((await admin(`/admin/sauvegardes${p}`)).status, 200, p);
  assert.match(await (await admin("/admin/dashboard")).text(), /href="\/admin\/sauvegardes"[^>]*>Sauvegardes/);
  assert.match(await (await admin("/admin/system")).text(), /Sauvegarde quotidienne/);
  // désactivation
  assert.equal((await admin("/admin/extensions/toggle", form({ id: "backup", active: "0" }))).status, 303);
  assert.equal((await admin("/admin/sauvegardes")).status, 404); assert.equal((await admin("/admin/sauvegardes/dest")).status, 404);
  assert.doesNotMatch(await (await admin("/admin/dashboard")).text(), /href="\/admin\/sauvegardes"/);
  assert.doesNotMatch(await (await admin("/admin/system")).text(), /Sauvegarde quotidienne|Copie hors du serveur/);
  assert.doesNotMatch(await (await admin("/admin/dashboard")).text(), /Aucune sauvegarde trouvée|Aucune copie de vos sauvegardes/);
  // réactivation
  await admin("/admin/extensions/toggle", form({ id: "backup", active: "1" })); assert.equal((await admin("/admin/sauvegardes")).status, 200);
  assert.match(await (await admin("/admin/system")).text(), /Sauvegarde quotidienne/);
  const ev = await db.all("SELECT event FROM audit WHERE event LIKE 'plugin_%'"); assert.ok(ev.some((e) => e.event === "plugin_off") && ev.some((e) => e.event === "plugin_on"));
});
