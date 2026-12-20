// Tests Sécurité de l'administration : adresse personnalisée (entrée, réécriture des réponses), snippet nginx, validateur root, restriction par IP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import http from "node:http";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec-test-")));
Object.assign(process.env, { DATA_DIR: dir, APP_KEY: "ab".repeat(32), SECURITY_CONFIG_FILE: join(dir, "security.json"), WAF_CONFIG_FILE: join(dir, "waf.json"), LANG_CONFIG_FILE: join(dir, "lang.json") });
const A = await import("../server/adminpath.mjs");

test("adresse d'administration : validation (mots réservés, codes de langue, tirets, longueur)", () => {
  for (const ok of ["gestion-4f8a2c91d0", "mon-espace-prive", "a1b2c3", "x7k2m9q4"]) assert.ok(A.validPath(ok), ok);
  for (const bad of ["admin", "login", "api", "wp-admin", "ab", "abc", "-abcdef", "abcdef-", "a--bcdef", "Gestion-X", "gest ion", "a/b/cdef", "../etc/x", "en", "gestion_x", "a".repeat(41), ""]) assert.ok(!A.validPath(bad), bad);
  assert.match(A.randomPath(), /^gestion-[0-9a-f]{10}$/); assert.ok(A.validPath(A.randomPath()));
});

// Mini « application » : renvoie ce que l'administration renvoie, avec des /admin partout
const app = http.createServer((req, res) => {
  const u = req.url;
  const m = A.mapRequest(req, res);
  if (m === "hidden") { res.writeHead(404, { "content-type": "text/html" }); return res.end("<p>introuvable</p>"); }
  if (req.url === "/admin/dashboard") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": 9999 }); return res.end('<a href="/admin/posts">x</a><form action="/admin/login"></form><script>fetch("/admin/api/q")</script> administrateur /administrator'); }
  if (req.url === "/admin/login") { res.writeHead(303, { location: "/admin/dashboard" }); return res.end(); }
  if (req.url === "/admin/data.json") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ u: "/admin/x" })); }
  if (req.url === "/admin/assets/admin.js") { res.setHeader("content-type", "text/javascript"); return res.end('const U="/admin/api";'); }
  if (req.url === "/admin/img.png") { res.writeHead(200, { "content-type": "image/png" }); res.write(Buffer.from([0x2f, 0x61, 0x64, 0x6d, 0x69, 0x6e])); return res.end(Buffer.from("/admin")); }   // octets « /admin » dans un binaire : intacts
  if (req.url === "/admin/stream") { res.writeHead(200, { "content-type": "text/plain" }); res.write("a /admin "); res.write("b /admin/x "); return res.end("c"); }
  res.writeHead(200, { "content-type": "text/plain" }); res.end("plain:" + u);
});
await new Promise((r) => app.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${app.address().port}`;
const get = (p, o = {}) => fetch(base + p, { redirect: "manual", ...o });

test("adresse personnalisée : avant activation /admin répond, la candidate aussi ; réécriture complète des réponses", async () => {
  A.saveSecurity({ adminPath: "", pending: "gestion-test99", appOnly: false, ipAllow: { enabled: false, list: [] } });
  assert.equal((await get("/admin/dashboard")).status, 200);                                   // /admin toujours actif
  let r = await get("/gestion-test99/dashboard"), t = await r.text();
  assert.equal(r.status, 200); assert.ok(t.includes('href="/gestion-test99/posts"') && t.includes('action="/gestion-test99/login"') && t.includes('fetch("/gestion-test99/api/q")'), t);
  assert.ok(t.includes("administrateur /administrator"), "les mots commençant par « admin » ne sont pas touchés");
  assert.equal(r.headers.get("content-length"), String(Buffer.byteLength(t)), "Content-Length recalculé");
  r = await get("/gestion-test99/login", { method: "POST" }); assert.equal(r.status, 303); assert.equal(r.headers.get("location"), "/gestion-test99/dashboard");
  r = await get("/gestion-test99/data.json"); assert.deepEqual(await r.json(), { u: "/gestion-test99/x" });
  r = await get("/gestion-test99/assets/admin.js"); assert.equal(await r.text(), 'const U="/gestion-test99/api";');
  r = await get("/gestion-test99/img.png"); assert.equal(Buffer.from(await r.arrayBuffer()).toString(), "/admin/admin", "binaire non modifié");
  r = await get("/gestion-test99/stream"); assert.equal(await r.text(), "a /gestion-test99 b /gestion-test99/x c");
  r = await get("/gestion-test99/dashboard", { method: "HEAD" }); assert.equal(r.status, 200);
  r = await get("/gestion-test99?x=1"); assert.equal(r.status, 200);                          // adresse nue avec requête
  r = await get("/gestion-test99xx/dashboard"); assert.equal(await r.text(), "plain:/gestion-test99xx/dashboard", "un préfixe voisin n'est pas une adresse d'administration");
});

test("adresse activée : /admin devient introuvable, l'adresse personnalisée fonctionne, retour arrière", async () => {
  A.saveSecurity({ adminPath: "gestion-test99", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } });
  let r = await get("/admin/dashboard"); assert.equal(r.status, 404);
  r = await get("/admin"); assert.equal(r.status, 404); r = await get("/admin/login"); assert.equal(r.status, 404);
  r = await get("/gestion-test99/dashboard"); assert.equal(r.status, 200);
  r = await get("/administrateur"); assert.equal(await r.text(), "plain:/administrateur");       // pas un faux positif
  assert.equal(A.adminize('<a href="https://blog.example/admin/posts">x</a> https://autre.fr/admin/x /admin/y'), '<a href="https://blog.example/gestion-test99/posts">x</a> https://autre.fr/gestion-test99/x /admin/y', "liens absolus des e-mails");
  A.saveSecurity({ adminPath: "", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } });
  r = await get("/admin/dashboard"); assert.equal(r.status, 200); assert.equal(A.adminize("https://b.example/admin/x"), "https://b.example/admin/x");
});

test("restriction par IP : liste, masques, IPv6, désactivée = tout le monde", () => {
  const c = (on, list) => ({ ipAllow: { enabled: on, list } });
  assert.ok(A.ipAllowed("1.2.3.4", c(false, []))); assert.ok(A.ipAllowed("203.0.113.7", c(true, ["203.0.113.0/24"])) && !A.ipAllowed("203.0.114.7", c(true, ["203.0.113.0/24"])));
  assert.ok(A.ipAllowed("2001:db8::5", c(true, ["2001:db8::/32"])) && !A.ipAllowed("2001:db9::5", c(true, ["2001:db8::/32"])));
  assert.deepEqual(A.validIps(["203.0.113.7", "pas une ip", "10.0.0.0/7", "198.51.100.0/24"]), ["203.0.113.7/32", "198.51.100.0/24"]);
});

test("snippet nginx généré : tous les emplacements, ACL, exemption de maintenance", () => {
  A.saveSecurity({ adminPath: "gestion-test99", pending: "autre-adresse1", appOnly: false, ipAllow: { enabled: true, list: ["203.0.113.7", "198.51.100.0/24"] } });
  const { text } = A.renderNginx();
  assert.match(text, /if \(\$uri ~ \^\/\(admin\|gestion-test99\|autre-adresse1\)\(\/\|\$\)\) \{ set \$maintenance 0; \}/);
  assert.match(text, /location = \/gestion-test99\/login \{ allow 203\.0\.113\.7\/32; allow 198\.51\.100\.0\/24; deny all; limit_req zone=blog_login burst=5 nodelay; limit_req_status 429; include snippets\/blog-proxy\.conf; \}/);
  assert.match(text, /location \^~ \/gestion-test99\/ \{ allow .* deny all; include snippets\/blog-proxy\.conf; \}/); assert.match(text, /location \^~ \/admin \{ allow/);
  assert.equal((text.match(/location = \/admin\//g) || []).length, 8);
  A.saveSecurity({ adminPath: "", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } });
  const d = A.renderNginx().text; assert.ok(!/allow|deny/.test(d)); assert.equal((d.match(/^location/gm) || []).length, 9);
});

const apply = (conf, name = "in.conf") => {   // exécute le script root (chemins de test, sans nginx réel)
  const sh = readFileSync("deploy/blog-admin-apply.sh", "utf8").replace("SRC=/home/mdcms/md-cms/data/security/admin-server.conf", `SRC=${dir}/${name}`).replace("DST=/etc/nginx/snippets/blog-admin-server.conf", `DST=${dir}/out.conf`).replace("STATUS=/home/mdcms/md-cms/data/security/apply-status.json", `STATUS=${dir}/st.json`).replace("CFG=/home/mdcms/md-cms/config/security.json", `CFG=${dir}/cfg.json`).replace(/chown mdcms:mdcms "\$STATUS.tmp"; /, "").replace(/chown mdcms:mdcms "\$CFG"/, "true").replace(/nginx -t/g, "true").replaceAll("systemctl reload nginx", "true");
  writeFileSync(join(dir, "apply.sh"), sh); rmSync(join(dir, name), { force: true }); if (conf !== null) writeFileSync(join(dir, name), conf);
  rmSync(join(dir, "st.json"), { force: true });
  const r = spawnSync("sh", [join(dir, "apply.sh"), ...(conf === "off" ? ["off"] : [])], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr, st: existsSync(join(dir, "st.json")) ? JSON.parse(readFileSync(join(dir, "st.json"), "utf8")) : null };
};
test("validateur root : accepte le rendu (avec ACL), rejette toute injection, aucun extrait dans le statut", () => {
  A.saveSecurity({ adminPath: "gestion-test99", pending: "autre-adresse1", appOnly: false, ipAllow: { enabled: true, list: ["203.0.113.7", "2001:db8::/32"] } });
  assert.equal(apply(A.renderNginx().text).st.ok, true);
  A.saveSecurity({ adminPath: "", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } }); assert.equal(apply(A.renderNginx().text).st.ok, true);
  const good = 'if ($uri ~ ^/(admin)(/|$)) { set $maintenance 0; }\n';
  for (const bad of ["location / { return 200; }", "location = /gestion-test99/login { include /etc/passwd; }", "location = /gestion-test99/login { include snippets/blog-proxy.conf; } root /;", "location = /ab/login { include snippets/blog-proxy.conf; }",
    "location = /gestion-test99/login { proxy_pass http://evil; }", "location = /gestion-test99/../login { include snippets/blog-proxy.conf; }", "location = /Gestion-X/login { include snippets/blog-proxy.conf; }", "location ^~ / { include snippets/blog-proxy.conf; }",
    "location = /gestion-test99/login { allow all; include snippets/blog-proxy.conf; }; lua_code_cache off", "location = /gestion-test99/login { allow 1.2.3.4; return 301 http://evil; }", "if ($uri ~ ^/(.*)$) { set $maintenance 0; }", "server { }", "include /etc/passwd;", "set $maintenance 0;"]) {
    const r = apply(good + bad + "\n"); assert.notEqual(r.code, 0, bad); assert.equal(r.st.ok, false, bad); assert.ok(!JSON.stringify(r.st).includes("evil") && !JSON.stringify(r.st).includes("passwd"), "pas d'extrait : " + bad);
  }
  writeFileSync(join(dir, "secret.txt"), "SECRET-ROOT-LIGNE\n"); rmSync(join(dir, "in.conf"), { force: true }); symlinkSync(join(dir, "secret.txt"), join(dir, "in.conf"));
  const sh = readFileSync(join(dir, "apply.sh"), "utf8"); const r = spawnSync("sh", [join(dir, "apply.sh")], { encoding: "utf8" });
  assert.notEqual(r.status, 0); assert.ok(!readFileSync(join(dir, "st.json"), "utf8").includes("SECRET-ROOT")); assert.match(readFileSync(join(dir, "st.json"), "utf8"), /refusé/);
  assert.ok(sh.length > 0);
});
test("coupure d'urgence « off » : retour à /admin et restriction d'IP retirée", () => {
  writeFileSync(join(dir, "cfg.json"), JSON.stringify({ adminPath: "gestion-test99", ipAllow: { enabled: true, list: ["1.2.3.4"] } }));
  const r = apply("off"); assert.equal(r.code, 0, r.out);
  const c = JSON.parse(readFileSync(join(dir, "cfg.json"), "utf8")); assert.equal(c.adminPath, ""); assert.equal(c.ipAllow.enabled, false);
  const out = readFileSync(join(dir, "out.conf"), "utf8"); assert.ok(out.includes("location ^~ /admin {") && !out.includes("deny all")); assert.equal((out.match(/^location/gm) || []).length, 9);
});

test("ménage", () => { app.close(); rmSync(dir, { recursive: true, force: true }); });

test("SSRF : adresses privées refusées sous toutes leurs formes IPv4/IPv6, adresses publiques acceptées", async () => {
  const { isPrivate } = await import("../server/fetchimg.mjs");
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "::", "::ffff:7f00:1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1",
    "64:ff9b::7f00:1", "2002:7f00:1::1", "2002:c0a8:1::", "fe80::1", "fc00::1", "fd12::1", "ff02::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::7f00:1", "fec0::1", "pas-une-ip"]) assert.equal(isPrivate(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2a00:1450:4007:80f::200e", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::"]) assert.equal(isPrivate(ip), false, ip);
});

test("régénérations : jamais deux en parallèle, les appels simultanés partagent une seule exécution suivante", async () => {
  const { coalesce } = await import("../server/coalesce.mjs");
  let live = 0, peak = 0, runs = 0; const log = [];
  const run = coalesce(async () => { const n = ++runs; live++; peak = Math.max(peak, live); log.push("début" + n); await new Promise((r) => setTimeout(r, 30)); log.push("fin" + n); live--; return { ok: true, n }; });
  const first = run();                                    // démarre tout de suite
  const burst = await Promise.all([run(), run(), run(), run(), run()]);   // 5 appels pendant l'exécution
  assert.equal((await first).n, 1);
  assert.deepEqual(new Set(burst.map((r) => r.n)), new Set([2]));         // une seule exécution pour les cinq
  assert.equal(runs, 2); assert.equal(peak, 1);
  assert.deepEqual(log, ["début1", "fin1", "début2", "fin2"]);            // la seconde commence après l'appel : elle voit ses modifications
  assert.equal((await run()).n, 3);                                       // au repos : exécution immédiate
  const failing = coalesce(async () => { throw new Error("x"); });
  await assert.rejects(failing()); await assert.rejects(failing());      // une erreur ne bloque pas les suivantes
});

test("images de profil et logo : métadonnées EXIF/GPS supprimées, orientation appliquée, GIF converti, taille bornée", async () => {
  const sharp = (await import("sharp")).default, { cleanImage } = await import("../server/media.mjs");
  const src = await sharp({ create: { width: 1600, height: 800, channels: 3, background: "#c33" } }).jpeg().withExif({ IFD0: { Copyright: "SECRET-GPS-42" }, IFD3: { GPSLatitudeRef: "N" } }).toBuffer();
  assert.ok(src.includes(Buffer.from("SECRET-GPS-42")), "la source contient bien des métadonnées");
  const jpg = await cleanImage(src, "jpg", 512);
  assert.equal(jpg.ext, "jpg"); assert.ok(!jpg.buf.includes(Buffer.from("SECRET-GPS-42")));
  const m = await sharp(jpg.buf).metadata(); assert.equal(m.width, 512); assert.equal(m.exif, undefined);
  const gif = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#33c" } }).gif().toBuffer();
  assert.equal((await cleanImage(gif, "gif", 512)).ext, "png");
  await assert.rejects(cleanImage(Buffer.from("pas une image"), "png", 512));
});
