// Markdown (aucun HTML ni URL dangereuse ne doit sortir) et WebAuthn (cérémonies signées réelles, cas d'attaque).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { markdown, inline, safeUrl } from "../lib/markdown.mjs";
import { verifyRegistration, verifyAssertion, b64u, decodeCbor } from "../server/webauthn.mjs";

// ---------- Markdown ----------
const TAG = /<\/?([a-z0-9]+)((?:\s+[a-z][a-z0-9:-]*(?:="[^"<>]*")?)*)\s*\/?>/gi;
const ALLOWED = new Set("a img p strong em del mark span code pre div figure figcaption details summary aside ul ol li input h1 h2 h3 h4 h5 h6 hr blockquote table thead tbody tr th td section sup svg g path rect circle line polygon polyline text tspan marker defs title desc style".split(" "));
function audit(html, ctx) {
  let n = 0;
  const rest = html.replace(TAG, (all, tag, attrs) => {
    n++; assert.ok(ALLOWED.has(tag.toLowerCase()), `${ctx} : balise inattendue <${tag}>`);
    for (const [, name, val] of attrs.matchAll(/\s([a-z][a-z0-9:-]*)(?:="([^"]*)")?/gi)) {
      assert.ok(!/^on/i.test(name), `${ctx} : attribut ${name}`);
      if (["href", "src", "xlink:href"].includes(name.toLowerCase())) assert.match(val, /^(https?:\/\/|mailto:|\/|#|\.{1,2}\/|[\w-]+(\/|\.[\w-]+(\/|$)|$))/i, `${ctx} : ${name}="${val}"`);
    }
    return "";
  });
  assert.doesNotMatch(rest, /[<>]/, `${ctx} : « < » ou « > » non échappé hors balise : ${rest.slice(0, 120)}`);
  return n;
}
const ATTACKS = [
  "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<svg onload=alert(1)>", "<iframe src=javascript:alert(1)>", "<a href=\"javascript:alert(1)\">x</a>",
  "[x](javascript:alert(1))", "[x](JaVaScRiPt:alert(1))", "[x](  javascript:alert(1))", "[x](\tjavascript:alert(1))", "[x](&#106;avascript:alert(1))", "[x](java\nscript:alert(1))",
  "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)", "[x](vbscript:msgbox(1))", "![a](javascript:alert(1))", "![a](data:image/svg+xml,<svg onload=alert(1)>)",
  "[x](https://a.fr\" onmouseover=\"alert(1))", "<https://a.fr\" onmouseover=\"alert(1)>", "https://a.fr\"onmouseover=\"alert(1)", "![\" onerror=\"alert(1)](/a.png)", "![x](/a.png \"t\" onerror=\"alert(1)\")",
  "{rouge:<img src=x onerror=alert(1)>}", "==<script>alert(1)</script>==", "**<b onmouseover=alert(1)>x</b>**", "`<script>`", "| a | b |\n|---|---|\n| <script>x</script> | [y](javascript:z) |",
  ":::warning <script>alert(1)</script>\ntexte\n:::", ":::gallery\n![a](javascript:alert(1))\n![\"><script>](/b.png)\n:::", "# <img src=x onerror=alert(1)>", "> <script>alert(1)</script>",
  "- <img src=x onerror=alert(1)>\n  - [x](javascript:alert(1))", "texte[^1]\n\n[^1]: <script>alert(1)</script>", "```\n</pre><script>alert(1)</script>\n```", "```<script>alert(1)</script>\ncode\n```",
  "```mermaid\ngraph TD\nA[<script>alert(1)</script>] --> B[\"onload=alert(1)\"]\n```", "[x](<javascript:alert(1)>)", "[a](/a)[b](javascript:1)", "\u202e<script>alert(1)</script>",
];
test("Markdown : aucune balise, attribut ni URL dangereuse ne sort, quel que soit le vecteur", () => {
  for (const a of ATTACKS) audit(markdown(a), JSON.stringify(a).slice(0, 70));
  for (const u of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "  javascript:alert(1)", "\tjavascript:x", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "ftp://x", "&#106;avascript:x"]) assert.equal(safeUrl(u), "#", u);
  for (const u of ["https://a.fr/x", "http://a.fr", "mailto:a@b.fr", "/chemin", "#ancre", "../x", "./x", "page", "img/a.png"]) assert.equal(safeUrl(u), u, u);
});
test("Markdown : rendu correct des constructions usuelles", () => {
  assert.match(markdown("# Titre\n\n**gras** et *italique* et `code`"), /<h1 id="titre">Titre<\/h1>\n<p><strong>gras<\/strong> et <em>italique<\/em> et <code>code<\/code><\/p>/);
  assert.match(markdown("[Wikipédia](https://fr.wikipedia.org/wiki/Node.js_(runtime))"), /href="https:\/\/fr\.wikipedia\.org\/wiki\/Node\.js_\(runtime\)"/);
  assert.match(markdown("- [x] fait\n- [ ] à faire"), /type="checkbox" disabled checked/);
  assert.match(markdown("a 😀 b :tada:"), /🎉/);
  assert.equal((markdown("# A\n# A").match(/id="a(-1)?"/g) || []).length, 2);                 // ancres uniques
});
test("Markdown : entrées pathologiques traitées en temps borné", () => {
  const t = Date.now();
  for (const s of ["*".repeat(50000), "[".repeat(20000), "[a](" + "(".repeat(20000), "http://" + ".".repeat(100000), "`".repeat(50000), "|".repeat(30000), "- ".repeat(20000), ">".repeat(5000) + " x", ":::note\n".repeat(3000), "http://a.fr/".repeat(5000), "![](".repeat(5000), "{rouge:".repeat(5000)]) markdown(s);
  assert.ok(Date.now() - t < 5000, `trop lent : ${Date.now() - t} ms`);
});

// ---------- WebAuthn : cérémonies réelles ----------
const enc = (v) => {   // encodeur CBOR minimal pour fabriquer des réponses d'authentificateur
  if (Buffer.isBuffer(v)) return Buffer.concat([hdr(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([hdr(3, b.length), b]); }
  if (typeof v === "number") return v >= 0 ? hdr(0, v) : hdr(1, -1 - v);
  if (v instanceof Map) return Buffer.concat([hdr(5, v.size), ...[...v].flatMap(([k, x]) => [enc(k), enc(x)])]);
  throw new Error("type");
};
const hdr = (major, n) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
const sha = (b) => createHash("sha256").update(b).digest();
const ORIGIN = "https://blog.exemple.fr", RP = "blog.exemple.fr", { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" }), credId = Buffer.from("identifiant-de-test-0123456789");
const cose = enc(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
const authData = (flags, counter, withKey, rp = RP) => Buffer.concat([sha(rp), Buffer.from([flags]), Buffer.from([counter >>> 24, counter >>> 16, counter >>> 8, counter].map((x) => x & 255)),
  ...(withKey ? [Buffer.alloc(16), Buffer.from([credId.length >> 8, credId.length & 255]), credId, cose] : [])]);
const clientData = (o) => Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: "CH", origin: ORIGIN, ...o }));
const attestation = (ad) => enc(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", ad]]));
const regOpts = { challenge: "CH", origin: ORIGIN, rpId: RP };

test("WebAuthn : inscription valide, puis connexion signée avec compteur croissant", () => {
  const reg = verifyRegistration({ clientDataJSON: clientData({}), attestationObject: attestation(authData(0x45, 0, true)) }, regOpts);
  assert.equal(reg.credId, b64u(credId)); assert.equal(reg.alg, -7); assert.equal(reg.counter, 0);
  const login = (counter, o = {}) => {
    const cd = clientData({ type: "webauthn.get", ...o.cd }), ad = authData(o.flags ?? 0x05, counter, false, o.rp), sig = sign("sha256", Buffer.concat([ad, sha(cd)]), privateKey);
    return verifyAssertion({ clientDataJSON: cd, authenticatorData: ad, signature: o.sig ?? sig }, { challenge: "CH", origin: ORIGIN, rpId: RP, publicKey: reg.publicKey, alg: reg.alg, counter: o.stored ?? 0, ...o.v });
  };
  assert.equal(login(1).counter, 1); assert.equal(login(7, { stored: 6 }).counter, 7);
  assert.throws(() => login(5, { stored: 5 }), /compteur/);                 // rejeu / clé clonée
  assert.throws(() => login(4, { stored: 5 }), /compteur/);
  assert.throws(() => login(1, { flags: 0x01 }), /vérification utilisateur/);   // UV absent
  assert.throws(() => login(1, { flags: 0x04 }), /présence/);
  assert.throws(() => login(1, { rp: "autre.fr" }), /RP ID/);
  assert.throws(() => login(1, { cd: { origin: "https://evil.example" } }), /origine/);
  assert.throws(() => login(1, { cd: { challenge: "AUTRE" } }), /défi/);
  assert.throws(() => login(1, { cd: { type: "webauthn.create" } }), /type/);   // confusion inscription / connexion
  assert.throws(() => login(1, { cd: { crossOrigin: true } }), /inter-origine/);
  assert.throws(() => login(1, { sig: Buffer.alloc(70, 1) }), /signature|Invalid|invalid/i);
  const sig = sign("sha256", Buffer.from("autre message"), privateKey); assert.throws(() => login(1, { sig }), /signature/);
  const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, cd = clientData({ type: "webauthn.get" }), ad = authData(0x05, 1, false);
  assert.throws(() => verifyAssertion({ clientDataJSON: cd, authenticatorData: ad, signature: sign("sha256", Buffer.concat([ad, sha(cd)]), other) }, { challenge: "CH", origin: ORIGIN, rpId: RP, publicKey: reg.publicKey, alg: -7, counter: 0 }), /signature/);   // clé d'un autre
});

test("WebAuthn : inscriptions et données mal formées refusées sans planter", () => {
  const ok = (o) => verifyRegistration({ clientDataJSON: clientData({}), attestationObject: attestation(authData(0x45, 0, true)), ...o }, regOpts);
  assert.throws(() => ok({ clientDataJSON: clientData({ origin: "http://blog.exemple.fr" }) }), /origine/);
  assert.throws(() => ok({ clientDataJSON: clientData({ challenge: "x" }) }), /défi/);
  assert.throws(() => ok({ clientDataJSON: Buffer.from("pas du json") }), /illisible/);
  assert.throws(() => ok({ attestationObject: attestation(authData(0x05, 0, false)) }), /aucune clé/);             // pas de données d'identifiant
  assert.throws(() => ok({ attestationObject: attestation(authData(0x41, 0, true)) }), /vérification utilisateur/);
  assert.throws(() => verifyRegistration({ clientDataJSON: clientData({}), attestationObject: attestation(authData(0x45, 0, true, "autre.fr")) }, regOpts), /RP ID/);
  const rsaWeak = enc(new Map([[1, 3], [3, -257], [-1, Buffer.alloc(128, 1)], [-2, Buffer.from([1, 0, 1])]]));
  assert.throws(() => verifyRegistration({ clientDataJSON: clientData({}), attestationObject: attestation(Buffer.concat([authData(0x45, 0, false), Buffer.alloc(16), Buffer.from([0, 4]), Buffer.from("abcd"), rsaWeak])) }, regOpts));
  const bad = enc(new Map([[1, 4], [3, -7]]));
  assert.throws(() => verifyRegistration({ clientDataJSON: clientData({}), attestationObject: attestation(Buffer.concat([authData(0x45, 0, false), Buffer.alloc(16), Buffer.from([0, 4]), Buffer.from("abcd"), bad])) }, regOpts), /algorithme|COSE/);
  for (const junk of [Buffer.alloc(0), Buffer.from([0xff]), Buffer.from([0x9f, 0x9f, 0x9f]), Buffer.alloc(40, 0xa5), Buffer.from([0xbf]), enc(new Map())]) assert.throws(() => verifyRegistration({ clientDataJSON: clientData({}), attestationObject: junk }, regOpts));
  assert.throws(() => decodeCbor(Buffer.concat(Array(12).fill(Buffer.from([0x81])))), /CBOR/);               // imbrication excessive
});
