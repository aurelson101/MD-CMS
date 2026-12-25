// Plugins tiers et statistiques : les pages d'un plugin comptent comme des pages du site, ses feuilles de style jamais ; l'administration des plugins
// (adresse /admin ou adresse personnalisée) n'entre ni dans les vues, ni dans le moniteur 404 du plugin SEO. Test sur un faux journal nginx.
import { BASE } from "./helpers/seo-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = BASE;
cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|media|posts|\.env[^\\/]*|\.admin-initial[^\\/]*)$/.test(s) });
symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules")); for (const d of ["posts", "media", "data"]) mkdirSync(join(copy, d), { recursive: true });
writeFileSync(join(copy, "config", "security.json"), JSON.stringify({ adminPath: "gestion-secret9", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } }));   // administration déplacée

const day = new Date().toISOString().slice(0, 10), [yyyy, mm, dd] = day.split("-"), MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(mm) - 1];
const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const line = (path, status, ua = BROWSER, ref = "-") => `203.0.113.7 - - [${dd}/${MON}/${yyyy}:10:00:00 +0000] "GET ${path} HTTP/2.0" ${status} 512 "${ref}" "${ua}"`;
const LOG = join(copy, "access.log");
writeFileSync(LOG, [
  line("/plan/", 200), line("/plan/", 200), line("/notes-internes/", 200), line("/a/", 200, BROWSER, "https://search.example/"),
  line("/plugins/vitrine.css?v=abcd1234", 200), line("/plugins/vitrine.css?v=abcd1234", 304),
  line("/plugins/ancien.css", 404),                                  // feuille d'un plugin retiré, demandée par une page en cache
  line("/admin/ext/vitrine", 200), line("/admin/extensions", 200), line("/admin/ext/disparu", 404),           // administration à l'adresse par défaut
  line("/gestion-secret9/ext/vitrine", 200), line("/gestion-secret9/extensions", 200), line("/gestion-secret9/ext/disparu", 404),   // adresse personnalisée
  line("/page-vraiment-cassee/", 404),
  line("/administration-reseau/", 200), line("/api-rest-guide/", 200), line("/admin-aide/", 404),      // vrais contenus dont l'adresse commence comme /admin ou /api
].join("\n") + "\n");

test("Plugins tiers et statistiques : pages comptées, feuilles de style et administration jamais comptées", async () => {
  execFileSync(process.execPath, ["--no-warnings", join(copy, "scripts", "stats.mjs")], { cwd: copy, env: { ...process.env, DATA_DIR: join(copy, "data"), STATS_LOG: LOG, SITE_URL: "https://blog.example.com" } });
  const d = JSON.parse(readFileSync(join(copy, "data", "stats.json"), "utf8")).days[day];
  // vues : les pages d'un plugin comptent, ni les feuilles de style ni l'administration
  assert.equal(d.pages["/plan/"], 2, "page de plugin comptée"); assert.equal(d.pages["/notes-internes/"], 1); assert.equal(d.pages["/a/"], 1);
  assert.deepEqual(Object.keys(d.pages).filter((p) => /\.css|^\/admin\/|^\/gestion/.test(p)), [], "ni feuille de style ni administration dans les pages vues");
  assert.equal(d.pages["/administration-reseau/"], 1, "article « administration-… » : une vraie page"); assert.equal(d.pages["/api-rest-guide/"], 1, "article « api-… » : une vraie page"); assert.ok(d.nf["/admin-aide/"], "404 d'une adresse publique « admin-aide » relevée");
  assert.equal(d.views, 6, "6 vues réelles : " + JSON.stringify(d.pages));
  // 404 : seule une adresse publique cassée est relevée ; l'administration (adresse par défaut ou personnalisée) n'apparaît jamais
  assert.ok(d.nf["/page-vraiment-cassee/"], "404 publique relevée");
  assert.deepEqual(Object.keys(d.nf).filter((p) => /^\/(admin|gestion)/.test(p) && !/^\/admin-aide/.test(p)), [], "aucune adresse d'administration dans les 404 : " + JSON.stringify(d.nf));
  // le moniteur 404 du plugin SEO ne les propose donc jamais en redirection
  const { monitor404 } = await import("../lib/seo.mjs"); const list = monitor404(JSON.parse(readFileSync(join(copy, "data", "stats.json"), "utf8")), { existing: ["/plan/", "/a/"], days: 30 });
  assert.deepEqual(list.map((x) => x.path).filter((p) => /^\/(admin\/|gestion)/.test(p)), [], "moniteur 404 sans administration");
  assert.ok(list.some((x) => x.path === "/plugins/ancien.css"), "feuille d'un plugin retiré : visible (à ignorer d'un clic), jamais en redirection automatique");
  assert.equal(readFileSync(join(copy, "data", "stats.json"), "utf8").includes("gestion-secret9"), false, "l'adresse secrète de l'administration n'est écrite nulle part dans les statistiques");
});
