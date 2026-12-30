// Export puis import entre deux copies isolées du projet : ce qui est conservé, et ce qui est signalé comme manquant ou non pris en charge.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { readZip } from "../server/zip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

// Démarre un serveur sur une copie vide de contenu et ouvre une session administrateur (dans un processus à part : DATA_DIR est lu à l'import)
async function start(t, files = {}) {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-transfer-")));
  cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|media|posts|releases|\.env[^\\/]*)$/.test(s) });
  symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules"));
  for (const d of ["data", "posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(join(copy, name), data);
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site };
  const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  t.after(() => { child.kill("SIGKILL"); rmSync(copy, { recursive: true, force: true }); });
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  const token = randomBytes(24).toString("base64url"), hash = createHash("sha256").update(token).digest("hex");
  execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `const { openDb } = await import("./server/db.mjs"), A = await import("./server/auth.mjs"); const db = await openDb(), now = Math.floor(Date.now() / 1000);
    const id = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('a@example.com', 'a', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
    await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(${JSON.stringify(token)}), id, now, now + 3600); await db.close();`], { cwd: copy, env });
  assert.ok(hash);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${token}`, "x-csrf": "c", origin: site, "x-real-ip": "10.4.4.4", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  return { copy, admin, read: (f) => readFileSync(join(copy, f), "utf8"), has: (f) => existsSync(join(copy, f)) };
}

const POST = `---
title: Guide
date: 2030-01-02
time: 09:30
seo_title: Titre SEO
seo_canonical: /ancien-guide/
checked: 2026-01-01
newsletter: auto
auteur_invite: Camille
---

![photo](/media/photo.png) et ![absente](/media/absente.png). [Lien](https://exemple.fr/page).
`;

test("aller-retour : dates, métadonnées, traductions, redirections, images ; manques signalés", async (t) => {
  const a = await start(t, {
    "posts/guide.md": POST, "posts/guide.en.md": "---\ntitle: Guide EN\ndate: 2030-01-02\n---\n\nHello.\n",
    "media/photo.png": PNG, "media/notice.pdf": "%PDF-1.4",
    "config/languages.json": JSON.stringify({ default: "fr", enabled: ["en", "de"] }),
    "config/redirects.json": JSON.stringify({ "/vieux/": "/guide/" }),
    "config/albums.json": JSON.stringify([{ slug: "a", title: "Album", images: ["photo.png", "album-absente.png"] }]),
    "config/emails.json": JSON.stringify({ brand: { head: "#112233", btn: "#445566" }, templates: { reset: { subject: "Objet repris" }, confirm: { subject: "{{inconnue}}" } } }),
  });
  const page = await (await a.admin("/admin/transfer")).text();
  assert.match(page, /absente\.png/); assert.match(page, /media\/notice\.pdf/); assert.match(page, /auteur_invite/);
  const res = await a.admin("/admin/transfer/export"); assert.equal(res.status, 200);
  const zip = Buffer.from(await res.arrayBuffer());
  const manifest = JSON.parse(readZip(zip).find((e) => e.name === "manifest.json").read());
  assert.deepEqual(manifest.missingMedia, ["absente.png", "album-absente.png"]);
  assert.deepEqual(manifest.skippedFiles, ["media/notice.pdf"]);
  assert.deepEqual(manifest.unsupportedFields, { "posts/guide.md": ["auteur_invite"] });
  assert.ok(manifest.notIncluded.length > 3);

  const b = await start(t);
  const imp = await b.admin("/admin/transfer/import", { method: "POST", body: zip, headers: { "content-type": "application/zip", "x-config": "1" } });
  const { report } = await imp.json();
  const md = b.read("posts/guide.md");
  for (const line of ["date: 2030-01-02", "time: 09:30", "seo_title: Titre SEO", "seo_canonical: /ancien-guide/", "checked: 2026-01-01", "newsletter: auto", "https://exemple.fr/page"]) assert.ok(md.includes(line), line);
  assert.ok(b.has("posts/guide.en.md"), "traduction importée"); assert.match(b.read("posts/guide.en.md"), /Hello\./);
  assert.ok(b.has("media/photo.png"));
  assert.deepEqual(JSON.parse(b.read("config/redirects.json")), { "/vieux/": "/guide/" });
  assert.deepEqual(JSON.parse(b.read("config/languages.json")).enabled, ["en", "de"]);
  const mails = JSON.parse(b.read("config/emails.json"));
  assert.deepEqual([mails.brand.head, mails.templates.reset.subject, mails.templates.confirm], ["#112233", "Objet repris", undefined]);
  assert.ok(report.errors.some((e) => /modèle confirm refusé/.test(e)));
  assert.ok(report.errors.some((e) => /auteur_invite/.test(e)), "champ non pris en charge signalé à l'import");
});

test("traduction : la version supprimée peut être restaurée, puis la restauration annulée", async (t) => {
  const a = await start(t, {
    "posts/guide.md": "---\ntitle: Guide\ndate: 2026-01-02\n---\n\nBonjour.\n",
    "posts/guide.en.md": "---\ntitle: Guide EN\ndate: 2026-01-02\n---\n\nCorrected by hand.\n",
    "config/languages.json": JSON.stringify({ default: "fr", enabled: ["en"] }),
  });
  const post = (op) => a.admin("/admin/posts/guide/translate", { method: "POST", body: new URLSearchParams({ csrf: "c", op, lang: "en" }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal((await post("delete")).status, 303); assert.ok(!a.has("posts/guide.en.md"));
  assert.match(await (await a.admin("/admin/posts/guide/translate?lang=en")).text(), /Restaurer la version précédente/);
  assert.match((await post("restore")).headers.get("location"), /tr-restored/);
  assert.match(a.read("posts/guide.en.md"), /Corrected by hand\./);
});
