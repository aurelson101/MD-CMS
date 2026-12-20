// Installation : assistant (options, .env), génération des fichiers de déploiement, service statique par Node.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, readdirSync, cpSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, mergeEnv, validUrl, validEmail, generateDeploy } from "../scripts/install.mjs";
import { createStatic, resolveStatic } from "../server/static.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "inst-test-")));

test("options de l'assistant et validations", () => {
  const a = parseArgs(["--mode", "server", "--url=https://b.fr", "--yes", "--name", "Jean Dupont", "--no-build"]);
  assert.equal(a.mode, "server"); assert.equal(a.url, "https://b.fr"); assert.equal(a.name, "Jean Dupont"); assert.ok(a.flags.has("yes") && a.flags.has("no-build"));
  assert.ok(validUrl("https://blog.exemple.fr") && validUrl("http://localhost:3100/") && !validUrl("blog.fr") && !validUrl("https://b.fr/chemin") && !validUrl("javascript:alert(1)"));
  assert.ok(validEmail("a@b.fr") && !validEmail("a@b") && !validEmail("a b@c.fr"));
});

test(".env : valeurs d'exemple remplacées, valeurs réelles jamais écrasées", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  const fresh = mergeEnv(example, { APP_KEY: "k".repeat(64), SITE_URL: "https://x.fr", PORT: "3150", DATABASE_URL: "postgres://u@h/d", SERVE_STATIC: "1" });
  assert.match(fresh, /^APP_KEY=k{64}$/m); assert.match(fresh, /^SITE_URL=https:\/\/x\.fr$/m); assert.match(fresh, /^PORT=3150$/m);
  assert.match(fresh, /^DATABASE_URL=postgres:\/\/u@h\/d$/m); assert.match(fresh, /^SERVE_STATIC=1$/m);
  assert.equal((fresh.match(/^DATABASE_URL=/gm) || []).length, 1);
  const again = mergeEnv(fresh, { APP_KEY: "z".repeat(64), SITE_URL: "https://autre.fr", PORT: "9999", DATABASE_URL: "mysql://x@y/z" });   // relance : rien ne change
  assert.equal(again, fresh);
});

test("fichiers de déploiement : domaine, dossier et compte substitués partout, scripts shell valides", () => {
  const root = tmp(); cpSync(join(ROOT, "deploy"), join(root, "deploy"), { recursive: true });
  const out = generateDeploy({ root, domain: "blog.exemple.fr", user: "alice" });
  const all = []; const walk = (d) => { for (const n of readdirSync(d, { withFileTypes: true })) n.isDirectory() ? walk(join(d, n.name)) : all.push(join(d, n.name)); }; walk(out);
  assert.ok(all.length > 30);
  for (const f of all) { const t = readFileSync(f, "utf8"); assert.doesNotMatch(t, /blog\.example\.com|\/home\/mdcms\/md-cms|User=mdcms|mdcms:mdcms/, f); }
  assert.match(readFileSync(join(out, "md-cms.service"), "utf8"), new RegExp(`User=alice[\\s\\S]*WorkingDirectory=${root}`));
  assert.match(readFileSync(join(out, "md-cms.nginx"), "utf8"), /server_name blog\.exemple\.fr/);
  for (const f of all.filter((x) => x.endsWith(".sh"))) execFileSync("sh", ["-n", f]);   // syntaxe valide
  assert.ok(!all.some((f) => f.includes("generated/generated")), "ne se copie pas lui-même");
});

test("service statique : chemins, traversée, liens symboliques, redirections, cache, compression", async () => {
  const dist = tmp(), secret = tmp();
  writeFileSync(join(secret, "secret.txt"), "TOP SECRET");
  mkdirSync(join(dist, "article")); mkdirSync(join(dist, "media")); mkdirSync(join(dist, ".well-known")); mkdirSync(join(dist, "relecture"));
  writeFileSync(join(dist, "index.html"), "<h1>Accueil</h1>"); writeFileSync(join(dist, "index.html.gz"), gzipSync("<h1>Accueil</h1>"));
  writeFileSync(join(dist, "article", "index.html"), "<h1>Article</h1>"); writeFileSync(join(dist, "404.html"), "<h1>Perdu</h1>");
  writeFileSync(join(dist, "media", "a.webp"), "img"); writeFileSync(join(dist, ".env"), "SECRET=1"); writeFileSync(join(dist, ".well-known", "x.txt"), "ok");
  writeFileSync(join(dist, "relecture", "index.html"), "r"); writeFileSync(join(dist, "style.css"), "a{}");
  symlinkSync(secret, join(dist, "evasion")); symlinkSync(join(secret, "secret.txt"), join(dist, "lien.txt"));
  const root = realpathSync(dist);
  assert.equal(resolveStatic(root, "/../x"), null); assert.equal(resolveStatic(root, "/%2e%2e/x"), null); assert.equal(resolveStatic(root, "/.env"), null);
  assert.equal(resolveStatic(root, "/a%00b"), null); assert.equal(resolveStatic(root, "/a\\b"), null); assert.equal(resolveStatic(root, "/%E0%A4%A"), null);
  assert.equal(resolveStatic(root, "/evasion/secret.txt"), null); assert.equal(resolveStatic(root, "/lien.txt"), null);   // un lien symbolique ne doit jamais sortir de dist
  assert.deepEqual(resolveStatic(root, "/%2F/article"), { redirect: "/article/" });                                         // jamais « //article/ »
  assert.ok(resolveStatic(root, "/.well-known/x.txt").file);

  const serve = createStatic({ dist }), srv = http.createServer((q, s) => serve(q, s)); await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const get = (p, h = {}, method = "GET") => fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, headers: h, redirect: "manual" });
  try {
    let r = await get("/"); assert.equal(r.status, 200); assert.equal(await r.text(), "<h1>Accueil</h1>"); assert.equal(r.headers.get("cache-control"), "no-cache"); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    r = await get("/", { "accept-encoding": "gzip" }); assert.equal(r.headers.get("content-encoding"), "gzip"); assert.equal(await r.text(), "<h1>Accueil</h1>");
    const etag = (await get("/")).headers.get("etag"); assert.equal((await get("/", { "if-none-match": etag })).status, 304);
    r = await get("/article"); assert.equal(r.status, 301); assert.equal(r.headers.get("location"), "/article/");
    r = await get("/%2F/article"); assert.equal(r.headers.get("location"), "/article/");
    r = await get("/inconnu/"); assert.equal(r.status, 404); assert.equal(await r.text(), "<h1>Perdu</h1>");
    for (const p of ["/.env", "/evasion/secret.txt", "/lien.txt", "/..%2f..%2fetc%2fpasswd"]) { r = await get(p); assert.equal(r.status, 404, p); assert.doesNotMatch(await r.text(), /SECRET/, p); }
    r = await get("/media/a.webp"); assert.equal(r.headers.get("cache-control"), "public, max-age=31536000, immutable"); assert.equal(r.headers.get("content-type"), "image/webp");
    assert.equal((await get("/style.css")).headers.get("cache-control"), "no-cache"); assert.match((await get("/style.css?v=1")).headers.get("cache-control"), /immutable/);
    assert.match((await get("/relecture/")).headers.get("x-robots-tag"), /noindex/);
    r = await get("/", {}, "HEAD"); assert.equal(r.status, 200); assert.equal(await r.text(), "");
    assert.equal((await get("/", {}, "POST")).status, 405);
  } finally { srv.close(); }
  const none = http.createServer((q, s) => createStatic({ dist: join(dist, "absent") })(q, s)); await new Promise((r) => none.listen(0, "127.0.0.1", r));
  try { assert.equal((await fetch(`http://127.0.0.1:${none.address().port}/`)).status, 503); } finally { none.close(); }   // pendant la toute première génération
});
