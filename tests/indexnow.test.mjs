// IndexNow (plugin SEO & GEO) : lib/indexnow.mjs avec une fonction réseau simulée (aucun appel réel).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as IN from "../lib/indexnow.mjs";

const SITE = "https://blog.example.org";
const sitemap = (m) => `<?xml version="1.0"?><urlset>${Object.entries(m).map(([u, d]) => `<url><loc>${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("")}</urlset>`;
const setup = () => { const base = mkdtempSync(join(tmpdir(), "mdcms-in-")), dist = join(base, "dist"), dir = join(base, "data"); mkdirSync(dist); mkdirSync(dir); return { base, dist, dir, map: (m) => writeFileSync(join(dist, "sitemap.xml"), sitemap(m)) }; };
const net = (...codes) => { const calls = []; const f = async (url, o) => { calls.push({ url, body: JSON.parse(o.body), headers: o.headers }); const c = codes.length > 1 ? codes.shift() : codes[0]; if (c instanceof Error) throw c; return { status: c }; }; f.calls = calls; return f; };
const u = (p) => `${SITE}${p}`;

test("Clé : 32 caractères hexadécimaux, créée une fois, stable, renouvelable ; lecture seule sans création", () => {
  const { base, dir } = setup(); try {
    assert.equal(IN.getKey(dir, false), ""); const k = IN.getKey(dir); assert.match(k, /^[a-f0-9]{32}$/); assert.equal(IN.getKey(dir), k); assert.equal(IN.getKey(dir, false), k);
    assert.equal(statSync(join(dir, "indexnow-key")).mode & 0o777, 0o600); const k2 = IN.newKey(dir); assert.notEqual(k2, k); assert.equal(IN.getKey(dir), k2);
    writeFileSync(join(dir, "indexnow-key"), "pas-une-cle\n"); assert.equal(IN.getKey(dir, false), "", "clé abîmée ignorée"); assert.match(IN.getKey(dir), IN.KEY_RE, "et remplacée");
  } finally { rmSync(base, { recursive: true, force: true }); }
});
test("Plan du site : adresses et dates lues ; différences = nouvelles, modifiées, disparues", () => {
  const cur = IN.parseSitemap(sitemap({ [u("/a/")]: "2026-01-02", [u("/b/")]: "2026-01-01", [u("/c/")]: "" }));
  assert.deepEqual(cur, { [u("/a/")]: "2026-01-02", [u("/b/")]: "2026-01-01", [u("/c/")]: "" });
  assert.deepEqual(IN.diff({ [u("/a/")]: "2026-01-01", [u("/b/")]: "2026-01-01", [u("/old/")]: "x" }, cur), { changed: [u("/a/"), u("/c/")], removed: [u("/old/")] });
});
test("Envoi : première passe = simple mémorisation ; ensuite seules les modifications partent, avec clé, hôte et emplacement de la clé ; état mis à jour", async () => {
  const { base, dist, dir, map } = setup(); try {
    const f = net(200); map({ [u("/a/")]: "1", [u("/b/")]: "1" });
    assert.deepEqual(await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f }), { ok: true, sent: 0, reason: "baseline" }); assert.equal(f.calls.length, 0, "rien envoyé la première fois");
    assert.deepEqual(await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f }), { ok: true, sent: 0, reason: "nothing" });
    map({ [u("/a/")]: "2", [u("/c/")]: "1" });   // a modifiée, b supprimée, c nouvelle
    const r = await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f }); assert.deepEqual([r.ok, r.sent], [true, 3]);
    const key = IN.getKey(dir, false), c = f.calls[0]; assert.equal(f.calls.length, 1); assert.equal(c.url, IN.ENDPOINT);
    assert.deepEqual(c.body, { host: "blog.example.org", key, keyLocation: `${SITE}/${key}.txt`, urlList: [u("/a/"), u("/c/"), u("/b/")] }); assert.match(c.headers["content-type"], /json/);
    assert.deepEqual(IN.readState(dir).urls, { [u("/a/")]: "2", [u("/c/")]: "1" }); assert.equal(IN.status(dir).ok, true); assert.equal(IN.status(dir).sent, 3);
    assert.equal((await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f })).reason, "nothing", "une fois signalée, une adresse n'est plus renvoyée"); assert.equal(f.calls.length, 1);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
test("Envoi : plus de 1000 modifications = plusieurs lots ; un lot refusé n'efface pas les autres, les adresses restantes sont retentées (l'ancienne version en perdait au-delà de 100)", async () => {
  const { base, dist, dir, map } = setup(); try {
    const many = (v) => Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [u(`/p${i}/`), v]));
    map(many("1")); await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: net(200) }); map(many("2"));
    const f = net(200, 429); const r = await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f });
    assert.deepEqual([r.ok, r.reason, r.code, r.sent], [false, "failed", 429, 1000]); assert.deepEqual(f.calls.map((c) => c.body.urlList.length), [1000, 1000]);
    assert.equal(Object.values(IN.readState(dir).urls).filter((v) => v === "2").length, 1000, "seul le lot accepté est mémorisé"); assert.equal(IN.status(dir).ok, false); assert.equal(IN.status(dir).code, 429);
    const g = net(202); const r2 = await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: g }); assert.deepEqual([r2.ok, r2.sent], [true, 1500]); assert.deepEqual(g.calls.map((c) => c.body.urlList.length), [1000, 500]); assert.equal(IN.status(dir).ok, true);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
test("Envoi : erreur réseau signalée sans exception ; site en http refusé ; adresses d'un autre site ignorées ; tout renvoyer ; ancien format d'état repris", async () => {
  const { base, dist, dir, map } = setup(); try {
    map({ [u("/a/")]: "1" }); await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: net(200) }); map({ [u("/a/")]: "2" });
    const down = await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: net(new Error("ECONNRESET")) }); assert.deepEqual([down.ok, down.reason, down.error], [false, "failed", "ECONNRESET"]); assert.match(IN.status(dir).error, /ECONNRESET/);
    const f = net(200); assert.equal((await IN.submit({ siteUrl: "http://blog.example.org", dist, dir, fetchFn: f })).reason, "https"); assert.equal(f.calls.length, 0, "aucun envoi en http");
    map({ [u("/a/")]: "2", "https://autre.example.net/x/": "1", [`${SITE}.evil.example/y/`]: "1" }); await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f }); assert.deepEqual(f.calls.at(-1).body.urlList, [u("/a/")], "un autre domaine, même préfixé du nôtre, n'est jamais envoyé");
    const all = net(200); map({ [u("/a/")]: "2", [u("/b/")]: "1" }); await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: all, mode: "all" }); assert.deepEqual(all.calls[0].body.urlList, [u("/a/"), u("/b/")]);
    writeFileSync(join(dir, "indexnow-state.json"), JSON.stringify({ [u("/a/")]: "2", [u("/b/")]: "1" })); assert.equal((await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: net(200) })).reason, "nothing", "ancien format : table adresse → date");
    rmSync(join(dist, "sitemap.xml")); assert.equal((await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: net(200) })).reason, "sitemap");
  } finally { rmSync(base, { recursive: true, force: true }); }
});
test("Envoi manuel sans passage préalable : « modifications » envoie tout ce qui n'a jamais été signalé", async () => {
  const { base, dist, dir, map } = setup(); try { map({ [u("/a/")]: "1" }); const f = net(200); const r = await IN.submit({ siteUrl: SITE, dist, dir, fetchFn: f, mode: "changes" }); assert.deepEqual([r.ok, r.sent], [true, 1]); }
  finally { rmSync(base, { recursive: true, force: true }); }
});
test("Vérification de la clé : fichier correct, mauvais contenu, introuvable, site injoignable", async () => {
  const { base, dir } = setup(); try {
    assert.equal((await IN.checkKey({ siteUrl: SITE, dir, fetchFn: async () => ({ status: 200, text: async () => "x" }) })).ok, false, "pas de clé");
    const k = IN.getKey(dir), at = (status, body) => async (url) => { assert.equal(url, `${SITE}/${k}.txt`); return { status, text: async () => body }; };
    assert.equal((await IN.checkKey({ siteUrl: SITE, dir, fetchFn: at(200, `${k}\n`) })).ok, true);
    assert.match((await IN.checkKey({ siteUrl: SITE, dir, fetchFn: at(200, "autre") })).error, /pas la bonne clé/); assert.match((await IN.checkKey({ siteUrl: SITE, dir, fetchFn: at(404, "") })).error, /404/);
    assert.match((await IN.checkKey({ siteUrl: SITE, dir, fetchFn: async () => { throw new Error("ENOTFOUND"); } })).error, /ENOTFOUND/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
