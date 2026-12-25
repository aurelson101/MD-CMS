// Plugins tiers et redirections : génération réelle dans une copie isolée, avec « vitrine » (pages /plan/ et /notes-internes/) et des règles du plugin SEO & GEO.
// Une redirection de l'administrateur passe avant la page d'un plugin ; une page de plugin peut être la cible d'une redirection tant qu'elle existe ;
// les pages de redirection et les règles serveur ne portent aucune contribution de plugin ; désactiver un plugin retire les règles dont la cible disparaît.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media"]) mkdirSync(join(copy, d), { recursive: true });
for (const f of ["plugins.json", "plugins-external.json", "seo.json", "seo-redirects.json", "redirects.json"]) rmSync(join(copy, "config", f), { force: true });
rmSync(join(copy, "plugins"), { recursive: true, force: true }); mkdirSync(join(copy, "plugins"), { recursive: true });
writeFileSync(join(copy, "posts", "premier.md"), "---\ntitle: Premier article\ndate: 2026-01-01\n---\n\nTexte du premier article.\n");
cpSync(join(ROOT, "docs", "exemples", "plugin-vitrine"), join(copy, "plugins", "vitrine"), { recursive: true });
const env = { ...process.env, DATA_DIR: join(copy, "data"), SMTP_USER: "", SMTP_TOKEN: "", DATABASE_URL: "" };
const build = () => { const r = spawnSync(process.execPath, ["--no-warnings", join(copy, "build.mjs")], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr || r.stdout); return r; };
const xp = (code) => { const r = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `const X = await import("./lib/extplugins.mjs"); ${code}`], { cwd: copy, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const dist = (p) => { try { return readFileSync(join(copy, "dist", p), "utf8"); } catch { return ""; } };
const nginx = () => { try { return readFileSync(join(copy, "data", "seo", "redirects-server.conf"), "utf8"); } catch { return ""; } };
const report = () => JSON.parse(readFileSync(join(copy, "data", "plugins-build.json"), "utf8"));
const rules = (list) => writeFileSync(join(copy, "config", "seo-redirects.json"), JSON.stringify({ list: list.map((r) => ({ kind: "exact", code: 301, created: "2026-01-01", note: "", ...r })) }));
test.after(() => rmSync(copy, { recursive: true, force: true }));

test("Redirections : une règle de l'administrateur passe avant la page d'un plugin, qui est signalée ; une page de plugin reste une cible valable", () => {
  xp('X.activate("vitrine");');
  rules([
    { from: "/plan/", to: "/premier/" },                      // adresse d'une page du plugin : la redirection l'emporte
    { from: "/ancien-plan/", to: "/notes-internes/" },        // cible = page de plugin existante
    { from: "/ancien/", to: "/premier/" },                    // cas ordinaire
    { from: "/premier/", to: "/ancien/" },                    // adresse d'un vrai article : jamais écrasée
  ]);
  build();
  assert.ok(!/Plan du site/.test(dist("plan/index.html")), "la page du plugin n'est pas publiée à l'adresse redirigée");
  assert.match(dist("plan/index.html"), /Page déplacée/, "c'est la redirection qui y est servie"); assert.match(dist("plan/index.html"), /url=\/premier\//);
  assert.ok(report().vitrine.ignored.some((s) => /page « plan » : adresse d'une redirection/.test(s)), "le refus est visible dans la carte du plugin");
  assert.deepEqual(report().vitrine.pages, ["notes-internes"], "l'autre page est bien publiée");
  assert.match(dist("ancien-plan/index.html"), /url=\/notes-internes\//, "redirection vers une page de plugin");
  assert.match(dist("ancien/index.html"), /url=\/premier\//);
  assert.match(dist("premier/index.html"), /Texte du premier article/, "l'article n'est pas écrasé par la règle /premier/");
  const c = nginx(); assert.match(c, /location = \/plan\/ \{ return 301 \/premier\/; \}/); assert.match(c, /location = \/ancien-plan\/ \{ return 301 \/notes-internes\/; \}/); assert.doesNotMatch(c, /location = \/premier\/ /, "aucune règle sur une page existante");
  // pages de redirection : aucune contribution de plugin
  for (const p of ["plan", "ancien-plan", "ancien"]) assert.doesNotMatch(dist(`${p}/index.html`), /theme-color|plugin-block|vitrine/, `${p} : redirection sans contribution de plugin`);
  const sm = dist("sitemap.xml"); assert.doesNotMatch(sm, /<loc>[^<]*\/(plan|ancien-plan|ancien)\/<\/loc>/, "adresses redirigées hors du sitemap"); assert.match(sm, /<loc>[^<]*\/premier\/<\/loc>/);
});

test("Redirections : plugin désactivé, la règle vers sa page disparaît du site et du serveur ; l'adresse redirigée du plugin redevient une simple redirection", () => {
  xp('X.deactivate("vitrine");'); build();
  assert.ok(!existsSync(join(copy, "dist", "notes-internes")), "page du plugin retirée");
  assert.ok(!existsSync(join(copy, "dist", "ancien-plan")), "redirection vers une cible absente : ignorée"); assert.doesNotMatch(nginx(), /ancien-plan/, "plus de règle serveur vers une cible absente");
  assert.match(nginx(), /location = \/ancien\/ \{ return 301 \/premier\/; \}/, "les autres règles restent");
  assert.doesNotMatch(dist("index.html"), /theme-color|plugin-block/, "plus aucune trace du plugin");
});

test("Redirections : anciennes adresses d'une migration (redirects.json) et règles par préfixe cohabitent avec les pages du plugin", () => {
  rules([{ from: "/plan/", to: "/premier/", kind: "prefix" }]);
  writeFileSync(join(copy, "config", "redirects.json"), JSON.stringify({ "/notes-internes/": "/premier/" }));
  xp('X.activate("vitrine");'); build();
  assert.deepEqual(report().vitrine.pages, [], "les deux adresses sont prises par des redirections");
  assert.equal(report().vitrine.ignored.filter((s) => /adresse d'une redirection/.test(s)).length, 2);
  assert.match(nginx(), /location \^~ \/plan\/ \{ return 301 \/premier\/; \}/); assert.match(nginx(), /location = \/notes-internes\/ \{ return 301 \/premier\/; \}/);
  assert.doesNotMatch(dist("notes-internes/index.html"), /Page publique mais non indexée/);
  assert.match(dist("premier/index.html"), /Merci de votre lecture/, "les autres contributions du plugin restent actives");
});
