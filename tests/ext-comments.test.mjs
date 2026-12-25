// Plugins tiers et commentaires du blog : de vrais commentaires (dont un hostile) publiés sur un article qui porte les contributions d'un plugin.
// Le bloc d'un plugin reste dans l'article, avant la section des commentaires ; un commentaire ne peut ni imiter un bloc de plugin ni injecter de balise ;
// modérer un commentaire (approuver, spam) régénère le site sans perdre aucune contribution ; un plugin ne voit rien des commentaires.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "theme.json", "previews.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "a.md"), "---\ntitle: Article A\ndate: 2026-01-01\n---\n\nTexte de l'article.\n");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
mkdirSync(join(copy, "plugins", "espion"), { recursive: true });
writeFileSync(join(copy, "plugins", "espion", "plugin.json"), JSON.stringify({ id: "espion", name: "Espion", version: "1.0.0", author: "Test", description: "Montre ce qu'il reçoit.", permissions: ["admin-page", "read-content", "events"], menu: { group: "outils", label: "Espion", icon: "puzzle" } }));
writeFileSync(join(copy, "plugins", "espion", "index.mjs"), `export const handle = async (e, p) => e === "admin.page" ? { title: "Espion", markdown: "Reçu : " + JSON.stringify(p) } : null;`);

test("Plugins tiers et commentaires du blog", async (t) => {
  const port = await new Promise((r) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: join(copy, "data"), APP_KEY: "9c".repeat(32), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "", PORT: String(port), SITE_URL: site };
  let log = ""; const child = spawn(process.execPath, ["--no-warnings", join(copy, "server", "server.mjs")], { cwd: copy, env });
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await pause(100); assert.match(log, /en écoute/, log);
  const { openDb } = await import("../server/db.mjs"), A = await import("../server/auth.mjs"), db = await openDb(); t.after(() => db.close());
  const now = Math.floor(Date.now() / 1000), tk = A.randomToken(), uid = (await db.run("INSERT INTO users (email, name, pw_hash, must_change, totp_enabled, created_at, role) VALUES ('admin@example.com', 'admin', 'x', 0, 1, ?, 'admin')", now)).lastInsertRowid;
  await db.run("INSERT INTO sessions (id, user_id, stage, csrf, created, expires) VALUES (?, ?, 'ok', 'c', ?, ?)", A.sha256(tk), uid, now, now + 3600);
  const admin = (p, o = {}) => fetch(site + p, { method: o.method || "GET", redirect: "manual", body: o.body, headers: { cookie: `__Host-sid=${tk}`, "x-csrf": "c", origin: site, "x-real-ip": "10.8.9.1", "user-agent": "Mozilla/5.0 test", ...(o.headers || {}) } });
  const form = (o) => ({ method: "POST", body: new URLSearchParams({ _csrf: "c", ...o }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
  const waitFor = async (fn, what) => { for (let i = 0; i < 100 && !fn(); i++) await pause(200); assert.ok(fn(), what); };
  const comment = (ip, name, body) => fetch(site + "/api/comments", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: site, referer: site + "/", "x-real-ip": ip, "user-agent": "Mozilla/5.0 test" }, body: new URLSearchParams({ slug: "a", name, body }).toString() });
  const bulk = async (act, ...ids) => { const p = new URLSearchParams({ _csrf: "c", act }); for (const i of ids) p.append("ids", String(i)); assert.equal((await admin("/admin/comments/bulk", { method: "POST", body: p.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } })).status, 303); };

  await admin("/admin/publish", form({})); await waitFor(() => existsSync(join(copy, "dist", "a", "index.html")), "site initial");
  for (const id of ["vitrine", "espion"]) assert.equal((await admin("/admin/extensions/plugin-activate", form({ id }))).status, 303, id);
  await waitFor(() => /Merci de votre lecture/.test(dist("a/index.html")), "article avec le bloc de fin du plugin");

  // trois commentaires : deux ordinaires, un hostile (faux bloc de plugin, script, lien javascript:, nom piégé)
  const HOSTILE = '<aside class="plugin-block" data-plugin="vitrine"><b>faux bloc</b></aside> <script>alert(1)</script> [clic](javascript:alert(2)) <img src=x onerror=alert(3)>';
  assert.ok([200, 303].includes((await comment("10.8.9.2", "Lectrice Un", "Premier commentaire sincère sur l'article.")).status));
  assert.ok([200, 303].includes((await comment("10.8.9.3", "Lecteur Deux", "Deuxième commentaire, avec un peu plus de texte.")).status));
  assert.ok([200, 303].includes((await comment("10.8.9.4", '<img src=x onerror=alert(4)>Pirate', HOSTILE)).status));
  const ids = (await db.all("SELECT id FROM comments WHERE slug = 'a' ORDER BY id")).map((r) => r.id); assert.equal(ids.length, 3, "trois commentaires en attente");
  assert.doesNotMatch(dist("a/index.html"), /Premier commentaire/, "rien de public avant modération");

  // 1. approbation : le site est régénéré, les commentaires sont affichés, les contributions du plugin sont toujours là
  await bulk("approve", ...ids); await waitFor(() => /Commentaires \(3\)/.test(dist("a/index.html")), "commentaires publiés");
  let h = dist("a/index.html"), art = h.slice(h.indexOf('<article class="post"'), h.indexOf("</article>")), com = h.slice(h.indexOf('<section class="comments"'), h.indexOf("</section>", h.indexOf('<section class="comments"')));
  assert.match(com, /Premier commentaire sincère/); assert.match(com, /Deuxième commentaire/);
  assert.match(art, /data-plugin="vitrine"[^>]*>[\s\S]*Merci de votre lecture/, "bloc de fin d'article toujours dans l'article"); assert.ok(h.indexOf("Merci de votre lecture") < h.indexOf('<section class="comments"'), "le bloc du plugin précède la section des commentaires");
  assert.match(h, /name="theme-color"/); assert.match(h, /Site publié avec|plugin-block/, "pied de page du plugin"); assert.match(h, /\/plugins\/vitrine\.css\?v=/);
  // 2. un commentaire hostile reste du texte : ni faux bloc de plugin, ni balise, ni lien javascript:
  assert.equal((h.match(/data-plugin="vitrine"/g) || []).length, 2, "seulement le vrai bloc de fin d'article et le vrai pied de page : " + (h.match(/data-plugin="vitrine"/g) || []).length);
  { const m = /.{60}(<aside|<script|<img src=|<b>faux|href="javascript:).{60}/is.exec(com); assert.equal(m && m[0], null, "balise issue d'un commentaire"); } assert.match(com, /&lt;aside class=&quot;plugin-block&quot;|&lt;aside class="plugin-block"/, "le faux bloc est affiché comme texte");
  assert.match(com, /&lt;img src=x onerror=alert\(4\)&gt;Pirate/, "nom piégé échappé");
  // 3. flux des commentaires : aucune contribution de plugin, texte hostile échappé
  const cx = dist("comments.xml"); assert.match(cx, /Premier commentaire/); assert.doesNotMatch(cx, /Merci de votre lecture|theme-color|vitrine\.css|<aside|<script|<img /i, "flux : aucune contribution de plugin ni balise réelle"); assert.match(cx, /&lt;aside class=&quot;plugin-block&quot;/, "le texte hostile y est échappé, donc inerte");
  // 4. un plugin ne voit aucun commentaire (même avec read-content et events)
  const espion = await (await admin("/admin/ext/espion")).text(), recu = /Reçu :[\s\S]*?<\/p>/.exec(espion)?.[0] || ""; assert.ok(recu.length > 50 && /Article A/.test(recu));
  assert.doesNotMatch(recu, /Lectrice|Lecteur|Pirate|commentaire|faux bloc|comment/i, "aucune donnée de commentaire transmise");
  // 5. modération : le commentaire hostile est marqué spam, un autre supprimé ; chaque fois le site est régénéré sans perdre le plugin
  await bulk("spam", ids[2]); await waitFor(() => /Commentaires \(2\)/.test(dist("a/index.html")), "spam retiré du site"); assert.doesNotMatch(dist("a/index.html"), /faux bloc|Pirate/);
  assert.match(dist("a/index.html"), /Merci de votre lecture/); assert.match(dist("plan/index.html"), /Article A/, "page du plugin intacte");
  await bulk("delete", ids[1]); await waitFor(() => /Commentaires \(1\)/.test(dist("a/index.html")), "suppression prise en compte"); assert.match(dist("a/index.html"), /theme-color/);
  // 6. désactiver le plugin : les commentaires restent, le bloc disparaît
  assert.equal((await admin("/admin/extensions/plugin-deactivate", form({ id: "vitrine" }))).status, 303); await waitFor(() => !/Merci de votre lecture/.test(dist("a/index.html")), "bloc retiré");
  assert.match(dist("a/index.html"), /Commentaires \(1\)/); assert.match(dist("a/index.html"), /Premier commentaire sincère/);
});
