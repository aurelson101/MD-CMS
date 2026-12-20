// Tests du WAF : génération nginx, validateur root (grammaire fermée), plages IP.  node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "waf-test-")));
process.env.DATA_DIR = dir;
process.env.WAF_CONFIG_FILE = join(dir, "waf-config.json");     // hermétique : ne touche jamais à config/waf.json
const { parseCidr, inCidr, isPrivate, net64, DEFAULTS, saveLists, getLists, patchWaf } = await import("../waf/config.mjs");
const svc = await import("../waf/service.mjs");
const { renderHttp, cleanUa, cleanPath } = await import("../waf/render.mjs");

const lists = { black: [{ ip: "198.51.100.0/24", expires: 0 }, { ip: "2001:db8::/32", expires: 0 }, { ip: "203.0.113.9", expires: 5 }], allow: [{ ip: "192.0.2.10" }] };
const cfg = (o = {}) => ({ ...DEFAULTS(), mode: "block", customUa: ["badbot"], customPaths: ["/old-site/"], ...o });

test("plages IP : analyse, appartenance, refus des plages trop larges", () => {
  assert.equal(parseCidr("203.0.113.0/24").text, "203.0.113.0/24");
  assert.equal(parseCidr("0.0.0.0/0"), null); assert.equal(parseCidr("10.0.0.0/7"), null);
  assert.equal(parseCidr("1.2.3.4; include x"), null); assert.equal(parseCidr("999.1.1.1"), null);
  assert.ok(inCidr("203.0.113.77", "203.0.113.0/24")); assert.ok(!inCidr("203.0.114.1", "203.0.113.0/24"));
  assert.ok(inCidr("2001:db8::1", "2001:db8::/32")); assert.ok(!inCidr("2001:db9::1", "2001:db8::/32"));
  assert.ok(isPrivate("192.168.1.5") && isPrivate("127.0.0.1") && !isPrivate("8.8.8.8"));
});
test("saisies personnalisées : aucun caractère spécial accepté", () => {
  assert.ok(cleanUa("semrush")); assert.equal(cleanUa('bad"bot'), null); assert.equal(cleanUa("a;b"), null); assert.equal(cleanUa("x"), null);
  assert.ok(cleanPath("/old-site/")); assert.equal(cleanPath("/a b"), null); assert.equal(cleanPath("/a$b"), null);
});
test("mode off : variables neutres, aucune règle", () => {
  const { text } = renderHttp(cfg({ mode: "off" }), lists);
  assert.match(text, /\$waf_block/); assert.ok(!text.includes("geo $waf_allow") && !text.includes("sqli"));
});
test("mode block : listes, règles, exemption ACME, entrée expirée omise", () => {
  const { text } = renderHttp(cfg(), lists);
  assert.match(text, /198\.51\.100\.0\/24 1;/); assert.match(text, /2001:db8::\/32 1;/); assert.ok(!text.includes("203.0.113.9"));
  assert.match(text, /192\.0\.2\.10 1;/); assert.match(text, /acme-challenge/); assert.match(text, /badbot/); assert.match(text, /blocked403/);
  assert.match(renderHttp(cfg({ status: 444 }), lists).text, /blocked444/);
});
test("mode détection : jamais de valeur « blocked »", () => assert.ok(!/"blocked40[34]"/.test(renderHttp(cfg({ mode: "detect" }), lists).text)));
test("le validateur root accepte la configuration générée et rejette les injections", () => {
  mkdirSync(join(dir, "waf"), { recursive: true }); mkdirSync(join(dir, "bin"));
  for (const b of ["nginx", "systemctl", "chown"]) { writeFileSync(join(dir, "bin", b), "#!/bin/sh\nexit 0\n"); chmodSync(join(dir, "bin", b), 0o755); }
  const script = readFileSync(new URL("../deploy/blog-waf-apply.sh", import.meta.url), "utf8")
    .replaceAll("/home/mdcms/md-cms/data/waf", join(dir, "waf")).replace("/etc/nginx/conf.d/blog-waf.conf", join(dir, "installed.conf"));
  writeFileSync(join(dir, "apply.sh"), script);
  const run = (cfgText) => { writeFileSync(join(dir, "waf", "waf-http.conf"), cfgText); return spawnSync("sh", [join(dir, "apply.sh")], { env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" }).status; };
  const good = renderHttp(cfg(), lists).text;
  assert.equal(run(good), 0, "configuration générée refusée");
  for (const bad of ["include /etc/passwd;", "load_module /tmp/x.so;", "server { listen 9999; }", '    default "x"; include /etc/y;', "    access_log /etc/cron.d/x;", '    "a\\" "b"; include /x; "c" "d";', "    root /;", "map $request_uri $evil { default 1; }"])
    assert.notEqual(run(good + bad + "\n"), 0, `injection acceptée : ${bad}`);
});

test("IPv6 : réseau /64 calculé et compressé correctement", () => {
  assert.equal(net64("2001:db8:abcd:12:aaaa:bbbb:cccc:dddd"), "2001:db8:abcd:12::/64");
  assert.equal(net64("2001:db8::1"), "2001:db8::/64");
  assert.equal(net64("2001:db8:d4:7e00::1"), "2001:db8:d4:7e00::/64");
  assert.equal(net64("203.0.113.9"), "203.0.113.9");
  assert.ok(inCidr("2001:db8:abcd:12:1:2:3:4", net64("2001:db8:abcd:12:ffff::9")));
});
test("exceptions : une règle ignorée seulement sur le chemin demandé", () => {
  const { text } = renderHttp(cfg({ exceptions: [{ rule: "sqli", path: "/recherche/" }, { rule: "*", path: "/api/" }, { rule: "xss", path: "/a b" }] }), lists);
  const sqli = text.slice(text.indexOf("$waf_r_sqli {"), text.indexOf("}", text.indexOf("$waf_r_sqli {")));
  assert.match(sqli, /"~\^\/recherche\/" ""/); assert.match(sqli, /"~\^\/api\/" ""/);
  const xss = text.slice(text.indexOf("$waf_r_xss {"), text.indexOf("}", text.indexOf("$waf_r_xss {")));
  assert.ok(!xss.includes("recherche") && xss.includes("/api/") && !xss.includes("a b"), "exception invalide ou mal ciblée");
});
test("bannissement automatique : les adresses d'un même /64 s'additionnent ; liste blanche respectée", () => {
  mkdirSync(join(dir, "waf"), { recursive: true });
  const now = new Date().toISOString(), mk = (ip) => ({ t: now, ip, m: "GET", u: "/wp-login.php", s: 404, ua: "x", r: "scanPaths", a: "detected" });
  const recent = [...Array.from({ length: 5 }, (_, i) => mk(`2001:db8:1:2::${i + 1}`)), ...Array.from({ length: 5 }, (_, i) => mk(`2001:db8:1:2:${i + 1}::9`)), ...Array.from({ length: 9 }, () => mk("198.51.100.77")), ...Array.from({ length: 12 }, () => mk("203.0.113.5"))];
  writeFileSync(join(dir, "waf", "events.json"), JSON.stringify({ at: Date.now(), recent }));
  saveLists({ black: [], allow: [{ ip: "203.0.113.5", note: "moi", added: 1 }] });
  patchWaf((c) => { c.mode = "block"; c.auto = { enabled: true, threshold: 8, windowMin: 10, banHours: 24 }; });
  const t = svc.tick();
  assert.deepEqual(t.banned.map((b) => b.ip).sort(), ["198.51.100.77", "2001:db8:1:2::/64"]);   // /64 regroupé, IPv4 seule, IP autorisée jamais bannie
  assert.equal(getLists().black.length, 2);
});
test("alerte e-mail : bannissement, une seule par heure", () => {
  patchWaf((c) => { c.alerts = { enabled: true, onBan: true, spike: 5000, windowMin: 10 }; });
  const a = svc.alertFor({ banned: [{ ip: "2001:db8:1:2::/64", n: 10 }] });
  assert.match(a.lines[0], /2001:db8:1:2::\/64/);
  assert.equal(svc.alertFor({ banned: [{ ip: "1.2.3.4", n: 9 }] }), null);
});

test("robots d'IA : règles par catégorie, robots.txt cohérent", async () => {
  const { robotsBlocked, AI_TRAIN } = await import("../waf/bots.mjs");
  const on = renderHttp(cfg({ rules: { ...DEFAULTS().rules, aiTrain: true, seoBots: true } }), lists).text;
  assert.match(on, /"ai-train"/); assert.match(on, /GPTBot/); assert.match(on, /"seo-bot"/); assert.ok(!on.includes("ai-search"));
  assert.ok(!renderHttp(cfg(), lists).text.includes("ai-train"));                            // désactivé par défaut
  assert.deepEqual(robotsBlocked({ mode: "off", rules: { aiTrain: true } }), []);               // WAF désactivé : robots.txt inchangé
  const b = robotsBlocked({ mode: "detect", rules: { aiTrain: true } });
  assert.ok(b.includes("GPTBot") && b.includes("Google-Extended") && !b.includes("OAI-SearchBot") && b.length === AI_TRAIN.ua.length + AI_TRAIN.robotsOnly.length);
});
test("escalade fail2ban : fichier de paramètres, jail générée, entrées invalides rejetées", async () => {
  patchWaf((c) => { c.mode = "block"; c.f2b = { enabled: true, maxretry: 12, findtimeMin: 5, banHours: 48 }; });
  svc.writeConfig();
  const env = readFileSync(join(dir, "waf", "f2b.env"), "utf8");
  assert.equal(env, "enabled=1\nmaxretry=12\nfindtime=300\nbantime=172800\n");
  patchWaf((c) => { c.mode = "detect"; });
  svc.writeConfig(); assert.match(readFileSync(join(dir, "waf", "f2b.env"), "utf8"), /^enabled=0\n/);   // jamais actif hors mode Blocage
  mkdirSync(join(dir, "f2b"), { recursive: true }); mkdirSync(join(dir, "etc"), { recursive: true });
  for (const b of ["fail2ban-client", "fail2ban-regex", "nginx", "systemctl", "chown"]) { writeFileSync(join(dir, "bin", b), "#!/bin/sh\nexit 0\n"); chmodSync(join(dir, "bin", b), 0o755); }
  writeFileSync(join(dir, "etc", "blog.local"), "[blog-scan]\nignoreip = 127.0.0.1/8 ::1 192.0.2.50\n"); writeFileSync(join(dir, "etc", "filter.conf"), "x");
  const script = readFileSync(new URL("../deploy/blog-waf-apply.sh", import.meta.url), "utf8")
    .replaceAll("/home/mdcms/md-cms/data/waf", join(dir, "waf")).replace("/etc/nginx/conf.d/blog-waf.conf", join(dir, "installed.conf"))
    .replace("/etc/fail2ban/jail.d/blog-waf.local", join(dir, "etc", "jail.local")).replace("/etc/fail2ban/filter.d/blog-waf.conf", join(dir, "etc", "filter.conf")).replace("/etc/fail2ban/jail.d/blog.local", join(dir, "etc", "blog.local")).replace("/var/log/nginx/blog-waf.log", join(dir, "waf.log")).replace("/var/log/nginx/blog-waf.log", join(dir, "waf.log"));
  writeFileSync(join(dir, "apply2.sh"), script);
  const run = (envText) => { writeFileSync(join(dir, "waf", "f2b.env"), envText); return spawnSync("sh", [join(dir, "apply2.sh")], { env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" }).status; };
  assert.equal(run("enabled=1\nmaxretry=12\nfindtime=300\nbantime=172800\n"), 0);
  const jail = readFileSync(join(dir, "etc", "jail.local"), "utf8");
  assert.match(jail, /enabled = true/); assert.match(jail, /maxretry = 12/); assert.match(jail, /bantime = 172800/); assert.match(jail, /ignoreip = 127\.0\.0\.1\/8 ::1 192\.0\.2\.50/);
  for (const bad of ["enabled=1\nmaxretry=12\nfindtime=300\nbantime=172800\nlogpath=/etc/shadow\n", "enabled=1\nmaxretry=1\nfindtime=300\nbantime=172800\n", "enabled=1\nmaxretry=12; rm -rf /\nfindtime=300\nbantime=172800\n", "enabled=1\nmaxretry=12\nfindtime=300\n"])
    assert.notEqual(run(bad), 0, `entrée acceptée : ${bad.replace(/\n/g, " ")}`);
});
