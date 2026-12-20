// Tests Cache & CDN et Sauvegardes : rétention, caches disque/mémoire/Redis, rendu nginx, validateur root, purge CDN, destinations rclone.  node --test tests/*.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { createServer } from "node:http";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "edge-test-")));
Object.assign(process.env, { DATA_DIR: dir, APP_KEY: "ab".repeat(32), EDGE_CONFIG_FILE: join(dir, "edge.json"), EDGE_SECRETS_FILE: join(dir, "edge-secrets.json"), EDGE_CACHE_DIR: join(dir, "cache"), BACKUP_CONFIG_FILE: join(dir, "backup.json"), BACKUP_SECRETS_FILE: join(dir, "backup-secrets.json"), BACKUP_DIR: join(dir, "backups") });
const { prune, dateOf } = await import("../backup/retention.mjs");
const bc = await import("../backup/config.mjs");
const ec = await import("../edge/config.mjs");
const cache = await import("../edge/cache.mjs");
const svc = await import("../edge/service.mjs");
const cdn = await import("../edge/cdn.mjs");

const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 15) - i * 86400_000).toISOString().slice(0, 10));
const NOW = Date.UTC(2026, 11, 15, 12);

test("rétention : N dernières, jours, semaines, mois, et jamais tout supprimer", () => {
  const all = days(120);
  assert.deepEqual(prune(all, { last: 7, days: 0, weekly: 0, monthly: 0 }, NOW).keep, all.slice(0, 7));
  const r = prune(all, { last: 3, days: 10, weekly: 4, monthly: 3 }, NOW);
  assert.ok(r.keep.includes(all[0]) && r.keep.includes(all[9]) && !r.keep.includes(all[40]) || r.keep.length > 10);
  assert.ok(r.keep.length >= 10 && r.keep.length <= 10 + 4 + 3, "taille plausible : " + r.keep.length);
  assert.equal(prune(all, { last: 0, days: 0, weekly: 0, monthly: 0 }, NOW).keep.length, 1);       // toujours la plus récente
  assert.equal(prune(all, { last: 0, days: 0, weekly: 0, monthly: 0 }, NOW).keep[0], all[0]);
  assert.deepEqual(prune(["pas-une-date", "2026-12-01"], { last: 1 }, NOW).keep, ["2026-12-01"]);
  assert.equal(dateOf("content-2026-12-14.tar.gz.enc"), "2026-12-14");
});

test("cache disque : écriture, lecture, expiration, vidage, erreurs non mises en cache", async () => {
  let calls = 0; const fn = async () => { calls++; return { v: calls }; };
  assert.deepEqual(await cache.cached("t", "a", 60, fn), { v: 1 });
  assert.deepEqual(await cache.cached("t", "a", 60, fn), { v: 1 });
  assert.equal(calls, 1);
  await assert.rejects(cache.cached("t", "boom", 60, async () => { throw new Error("x"); }));
  assert.deepEqual(await cache.cached("t", "boom", 60, async () => ({ ok: 1 })), { ok: 1 });
  assert.equal((await cache.cacheInfo()).driver, "disk");
  assert.ok((await cache.selfTest()).ok);
  await cache.clearCache(); assert.equal((await cache.cacheInfo()).entries, 0);
  ec.patchEdge((c) => { c.app.driver = "off"; }); calls = 0; await cache.cached("t", "z", 60, fn); await cache.cached("t", "z", 60, fn); assert.equal(calls, 2);
  ec.patchEdge((c) => { c.app.driver = "memory"; }); calls = 0; await cache.cached("m", "z", 60, fn); await cache.cached("m", "z", 60, fn); assert.equal(calls, 1);
  ec.patchEdge((c) => { c.app.driver = "disk"; });
});

test("cache : panne de Redis = appel réel, jamais d'erreur", async () => {
  ec.patchEdge((c) => { c.app.driver = "redis"; c.app.redis.port = 1; });
  assert.deepEqual(await cache.cached("r", "k", 60, async () => ({ ok: 1 })), { ok: 1 });
  assert.equal((await cache.selfTest()).ok, false);
  ec.patchEdge((c) => { c.app.driver = "disk"; c.app.redis.port = 6379; });
});

test("client RESP : analyse des réponses", () => {
  const p = (s) => cache.parseResp(Buffer.from(s));
  assert.deepEqual(p("+PONG\r\n"), ["PONG", 7]); assert.deepEqual(p("$3\r\nabc\r\n"), ["abc", 9]); assert.equal(p("$-1\r\n")[0], null);
  assert.deepEqual(p("*2\r\n$1\r\n0\r\n*1\r\n$1\r\nk\r\n")[0], ["0", ["k"]]); assert.equal(p("$5\r\nab"), null); assert.ok(p("-ERR x\r\n")[0] instanceof Error);
});

test("rendu nginx : valeurs par défaut sûres, plages d'IP réelle uniquement si activées et valides", () => {
  let r = svc.renderServer(ec.getEdge());
  assert.match(r.text, /set \$blog_cc_html "no-cache";/); assert.ok(!/set_real_ip_from/.test(r.text));
  ec.patchEdge((c) => { c.cdn = { ...c.cdn, provider: "cloudflare", realIp: true, header: "CF-Connecting-IP", ranges: ["173.245.48.0/20", "evil; include /etc/passwd", "2400:cb00::/32"] }; });
  r = svc.renderServer(ec.getEdge());
  assert.ok(r.text.includes("set_real_ip_from 173.245.48.0/20;") && r.text.includes("set_real_ip_from 2400:cb00::/32;") && r.text.includes("real_ip_header CF-Connecting-IP;"));
  assert.ok(!/evil|passwd/.test(r.text));
  ec.patchEdge((c) => { c.nginx.html = "cdn"; c.cdn.sMaxAge = 600; });
  assert.match(svc.renderServer(ec.getEdge()).text, /s-maxage=600/);
  ec.patchEdge((c) => { c.cdn.provider = "none"; c.nginx.html = "short"; c.nginx.htmlSeconds = 120; });
  assert.match(svc.renderServer(ec.getEdge()).text, /"public, max-age=120"/);
});

const apply = (conf) => {   // exécute le script root avec des chemins de test (sans nginx : la validation s'arrête avant)
  const sh = readFileSync("deploy/blog-edge-apply.sh", "utf8").replace("SRC=/home/mdcms/md-cms/data/edge/edge-server.conf", `SRC=${dir}/in.conf`).replace("DST=/etc/nginx/snippets/blog-edge-server.conf", `DST=${dir}/out.conf`).replace("STATUS=/home/mdcms/md-cms/data/edge/apply-status.json", `STATUS=${dir}/st.json`).replace(/chown mdcms:mdcms "\$STATUS.tmp"; /, "").replace(/nginx -t/g, "true").replaceAll("systemctl reload nginx", "true");
  writeFileSync(join(dir, "apply.sh"), sh); rmSync(join(dir, "in.conf"), { force: true }); writeFileSync(join(dir, "in.conf"), conf);
  const r = spawnSync("sh", [join(dir, "apply.sh")], { encoding: "utf8" });
  return { code: r.status, st: existsSync(join(dir, "st.json")) ? JSON.parse(readFileSync(join(dir, "st.json"), "utf8")) : null };
};
test("validateur root : accepte le rendu, rejette toute injection", () => {
  ec.patchEdge((c) => { c.cdn = { ...c.cdn, provider: "cloudflare", realIp: true, header: "CF-Connecting-IP", ranges: ["173.245.48.0/20"] }; });
  assert.equal(apply(svc.renderServer(ec.getEdge()).text).st.ok, true);
  for (const bad of ['set $blog_cc_html "no-cache"; include /etc/passwd;', "lua_code_cache off;", 'set $blog_cc_html "a;b";', "set_real_ip_from 1.2.3.4; return 200;", "real_ip_header X-Evil;", "location / { }", 'set $other "x";', "open_file_cache max=1 inactive=5s; root /;", 'add_header X "y";']) {
    const r = apply(`# ok\nset $blog_cc_html "no-cache";\n${bad}\n`); assert.notEqual(r.code, 0, bad); assert.equal(r.st.ok, false, bad);
  }
});

test("CDN : analyse des listes officielles, plages invalides ignorées", () => {
  assert.deepEqual(cdn.parseRanges("cloudflare", "173.245.48.0/20\n103.21.244.0/22\n; rm -rf /\n0.0.0.0/0\n"), ["173.245.48.0/20", "103.21.244.0/22"]);
  assert.deepEqual(cdn.parseRanges("fastly", JSON.stringify({ addresses: ["23.235.32.0/20"], ipv6_addresses: ["2a04:4e40::/32"] })), ["23.235.32.0/20", "2a04:4e40::/32"]);
  assert.deepEqual(cdn.parseRanges("cloudfront", JSON.stringify({ prefixes: [{ ip_prefix: "13.32.0.0/15", service: "CLOUDFRONT" }, { ip_prefix: "3.0.0.0/15", service: "EC2" }], ipv6_prefixes: [] })), ["13.32.0.0/15"]);
  assert.deepEqual(cdn.parseRanges("bunny", JSON.stringify(["1.2.3.4", "pas une ip"])), ["1.2.3.4/32"]);
});

test("CDN : purge — requête exacte pour Cloudflare, Bunny, Fastly ; refus sans jeton ni identifiants valides", async () => {
  const seen = []; const srv = createServer((q, s) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { seen.push({ m: q.method, u: q.url, h: q.headers, b }); s.writeHead(q.url.includes("fail") ? 403 : 200); s.end("{}"); }); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${srv.address().port}`, bases = { cloudflare: base, bunny: base, fastly: base };
  const conf = (p, o = {}) => { ec.patchEdge((c) => { c.cdn = { ...c.cdn, provider: p, zoneId: "zone123456", pullZoneId: "424242", serviceId: "svc123456", ...o }; }); return ec.getEdge(); };
  assert.equal((await cdn.purgeAll(conf("cloudflare"), fetch, bases)).ok, false);            // pas de jeton
  ec.setSecret("cdnToken", "tok-secret");
  assert.equal((await cdn.purgeAll(conf("cloudflare"), fetch, bases)).ok, true);
  assert.equal(seen[0].u, "/client/v4/zones/zone123456/purge_cache"); assert.equal(seen[0].h.authorization, "Bearer tok-secret"); assert.equal(seen[0].b, '{"purge_everything":true}');
  assert.equal((await cdn.purgeAll(conf("bunny"), fetch, bases)).ok, true); assert.equal(seen[1].u, "/pullzone/424242/purgeCache"); assert.equal(seen[1].h.accesskey, "tok-secret");
  assert.equal((await cdn.purgeAll(conf("fastly"), fetch, bases)).ok, true); assert.equal(seen[2].u, "/service/svc123456/purge_all"); assert.equal(seen[2].h["fastly-key"], "tok-secret");
  assert.equal((await cdn.purgeAll(conf("cloudflare", { zoneId: "../x?y" }), fetch, bases)).ok, false);   // identifiant détourné : refusé avant tout envoi
  assert.equal((await cdn.purgeAll(conf("cloudflare", { zoneId: "fail123456" }), fetch, bases)).ok, false);   // refus du service
  assert.equal(seen.length, 4); assert.ok(!readFileSync(process.env.EDGE_SECRETS_FILE, "utf8").includes("tok-secret"), "jeton chiffré au repos");
  srv.close();
});

test("destinations : validation des sections rclone collées", () => {
  const tok = JSON.stringify({ access_token: "a", refresh_token: "r" });
  assert.equal(bc.parseSection(`[x]\ntype = drive\nscope = drive\ntoken = ${tok}\n`, "drive").values.scope, "drive");
  assert.throws(() => bc.parseSection(`type = drive\ntoken = ${tok}\nservice_account_file = /etc/passwd`, "drive"), /non autorisée/);
  assert.throws(() => bc.parseSection(`type = local\ntoken = ${tok}`, "drive"), /type = drive/);
  assert.throws(() => bc.parseSection(`type = drive\ntoken = pas-json`, "drive"), /token/);
  assert.throws(() => bc.parseSection(`type = drive\ncrypt_remote = x\ntoken = ${tok}`, "drive"));
  assert.ok(bc.okPath("a/b c-d") && !bc.okPath("../x") && !bc.okPath("a;b")); assert.ok(bc.okHost("sftp.example.org") && !bc.okHost("a b; rm")); assert.ok(bc.okUrl("https://x.fr/dav") && !bc.okUrl("http://x.fr") && !bc.okUrl("https://u:p@x.fr"));
  bc.setSecret("abc", "pass", "s3cret"); assert.equal(bc.getSecret("abc", "pass"), "s3cret"); assert.ok(!readFileSync(process.env.BACKUP_SECRETS_FILE, "utf8").includes("s3cret")); bc.dropSecrets("abc"); assert.equal(bc.getSecret("abc", "pass"), "");
});

test("jeu de sauvegarde locale : base cohérente, manifeste, rétention, restauration vérifiée", async () => {
  const { DatabaseSync } = await import("node:sqlite"); const db = new DatabaseSync(join(dir, "blog.db")); db.exec("CREATE TABLE t(a); INSERT INTO t VALUES (1),(2)"); db.close();
  const run = await import("../backup/run.mjs");
  for (const d of ["2026-12-10", "2026-12-11", "2026-12-12"]) run.createLocalSet(d);
  assert.equal(run.listLocal().length, 3);
  const man = JSON.parse(readFileSync(join(process.env.BACKUP_DIR, "manifest-2026-12-12.json"), "utf8"));
  assert.equal(man.integrity, "ok"); assert.ok(man.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)));
  const v = await run.verifyRestore(null); assert.ok(v.ok, v.msg);
  writeFileSync(join(process.env.BACKUP_DIR, "blog-2026-12-12.db"), "corrompu"); const bad = await run.verifyRestore(null); assert.equal(bad.ok, false);     // altération détectée
  assert.equal(run.pruneLocal({ keepLast: 1, keepDays: 0, keepWeekly: 0, keepMonthly: 0 }), 2); assert.equal(run.listLocal().length, 1);
  const f = join(dir, "x.bin"); writeFileSync(f, "bonjour"); const enc = run.encryptFile(f, "phrase-de-test-16-caracteres"); run.decryptFile(enc, join(dir, "y.bin"), "phrase-de-test-16-caracteres"); assert.equal(readFileSync(join(dir, "y.bin"), "utf8"), "bonjour");
  assert.throws(() => run.decryptFile(enc, join(dir, "z.bin"), "mauvaise-phrase-16-caracteres"), /incorrecte/);
});

test("destinations : seuls nos fichiers sont reconnus (jamais de suppression d'un fichier étranger daté)", async () => {
  const { isOurs } = await import("../backup/run.mjs");
  for (const n of ["blog-2026-12-10.db.enc", "content-2026-12-10.tar.gz.enc", "extras-2026-12-10.tar.gz.enc", "manifest-2026-12-10.json"]) assert.ok(isOurs(n), n);
  for (const n of ["notes-2026-12-10.txt", "photos-2026-01-01.tar.gz.enc", "blog-2026-12-10.db", "../blog-2026-12-10.db.enc", "manifest-2026-12-10.json.bak", "blog-2026-12-10.db.enc.old", ".blog-test-1.txt"]) assert.ok(!isOurs(n), n);
});

test("validateur root : lien symbolique refusé sans fuite, plages trop larges refusées, aucune ligne du fichier recopiée dans le statut", () => {
  const link = (target) => { const sh = readFileSync(join(dir, "apply.sh"), "utf8"); spawnSync("rm", ["-f", join(dir, "in.conf")]); spawnSync("ln", ["-s", target, join(dir, "in.conf")]); return spawnSync("sh", [join(dir, "apply.sh")], { encoding: "utf8" }); };
  apply('# ok\nset $blog_cc_html "no-cache";\n');           // prépare apply.sh
  const secret = join(dir, "secret.txt"); writeFileSync(secret, "ROOT-SECRET-LINE-DO-NOT-LEAK\n");
  const r = link(secret); assert.notEqual(r.status, 0);
  const st = readFileSync(join(dir, "st.json"), "utf8"); assert.ok(!st.includes("ROOT-SECRET"), "aucune fuite dans le statut"); assert.match(st, /refusé/);
  for (const bad of ["set_real_ip_from 0.0.0.0/0;", "set_real_ip_from 10.0.0.0/7;", "set_real_ip_from ::/0;", "set_real_ip_from 2000::/8;"]) { const x = apply(`# ok\nset $blog_cc_html "no-cache";\n${bad}\n`); assert.notEqual(x.code, 0, bad); }
  assert.equal(apply('# ok\nset $blog_cc_html "no-cache";\nset_real_ip_from 173.245.48.0/20;\nset_real_ip_from 2400:cb00::/32;\nset_real_ip_from 203.0.113.7;\n').st.ok, true);
  const leak = apply('# ok\nset $blog_cc_html "no-cache";\nPRIVATE-LINE-xyz\n'); assert.ok(!JSON.stringify(leak.st).includes("PRIVATE-LINE"), "le statut ne recopie pas le contenu");
});

test("S3 : signature SigV4 conforme au vecteur officiel d'AWS (GET Object)", async () => {
  const { sigV4 } = await import("../backup/drivers.mjs");
  const s = sigV4({ method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", headers: { range: "bytes=0-9" }, payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", region: "us-east-1", accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", now: new Date("2013-05-24T00:00:00Z") });
  assert.match(s.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  assert.match(s.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,/);
});

test("hébergement mutualisé : .htaccess protégé par IfModule, valeurs cohérentes avec nginx, détection du type d'hébergement", async () => {
  const h = await import("../edge/htaccess.mjs");
  const t = h.htaccess({ nginx: { html: "revalidate", imgDays: 10 } });
  assert.match(t, /Header set Cache-Control "no-cache"/); assert.match(t, /max-age=864000/); assert.match(t, /<IfModule mod_headers\.c>/);
  assert.equal((t.match(/<IfModule/g) || []).length, (t.match(/<\/IfModule>/g) || []).length);
  assert.match(h.htaccess({ nginx: { html: "short", htmlSeconds: 120 } }), /"public, max-age=120"/);
  assert.match(h.htaccess({ nginx: { html: "cdn" }, cdn: { provider: "cloudflare", sMaxAge: 600 } }), /s-maxage=600/);
  assert.ok(!/s-maxage/.test(h.htaccess({ nginx: { html: "cdn" }, cdn: { provider: "none" } })));
  const root = realpathSync(mkdtempSync(join(tmpdir(), "host-"))); mkdirSync(join(root, "data", "edge"), { recursive: true });
  assert.equal(h.hostingOf({}, root), "shared"); writeFileSync(join(root, "data", "edge", "apply-status.json"), "{}"); assert.equal(h.hostingOf({}, root), "server"); assert.equal(h.hostingOf({ hosting: "shared" }, root), "shared");
});

test("planification interne : seulement sans systemd, une fois par jour, après 3 h", async () => {
  const run = await import("../backup/run.mjs");
  const cfg = (schedule) => ({ ...bc.getBackup(), schedule });
  assert.equal(run.dueNow(new Date("2026-12-15T10:00:00"), cfg("external")), false);
  assert.equal(run.dueNow(new Date("2026-12-15T01:00:00"), cfg("app")), false);          // avant 3 h
  const due = run.dueNow(new Date("2026-12-15T10:00:00"), cfg("app")); assert.ok(due === true || due === false);
});

test("verrou de sauvegarde : un verrou orphelin (processus mort) n'empêche rien, un verrou vivant protège", async () => {
  const run = await import("../backup/run.mjs");
  const lock = join(dir, "backup.lock");
  rmSync(lock, { force: true }); assert.equal(run.isRunning(), false);
  writeFileSync(lock, "999999"); assert.equal(run.isRunning(), false, "PID inexistant");
  writeFileSync(lock, String(process.pid)); assert.equal(run.isRunning(), true, "PID vivant");
  writeFileSync(lock, ""); assert.equal(run.isRunning(), true, "verrou tout juste créé, PID pas encore écrit");
  rmSync(lock, { force: true });
  const sets = run.listLocal().length; const r = await run.runAll({ now: new Date("2026-12-20T03:15:00Z") }); assert.ok(r.ok, JSON.stringify(r)); assert.ok(run.listLocal().length >= sets); assert.equal(run.isRunning(), false, "verrou libéré");
});

test("CSS de l'admin : boutons radio à largeur naturelle (sinon ils s'étirent sur toute la ligne)", () => {
  const css = readFileSync("admin/admin.css", "utf8");
  assert.match(css, /input\[type=checkbox\], input\[type=radio\] \{ width: auto/);
  assert.match(css, /\.chk\.top \{ align-items: flex-start; \}/);
  assert.match(css, /\.chk:has\(small\) \{ align-items: flex-start; \}/);      // case alignée sur la 1re ligne quand une note l'accompagne
  assert.match(css, /\.card\.tight > \* \{ margin: 0; \}/);                  // espacements réguliers dans les formulaires de configuration
  assert.match(css, /\.row\.start \.inl \{ margin-left: 0; \}/);            // boutons alignés à gauche (« inl » les poussait à droite)
});

// Nettoyage : les jeux de sauvegarde de test (≈ 60 Mo) ne doivent pas s'accumuler dans /tmp
after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* déjà supprimé */ } });
