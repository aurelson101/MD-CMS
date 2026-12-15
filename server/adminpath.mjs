// Sécurité de l'administration : adresse personnalisée (au lieu de /admin) et restriction par adresse IP.
//   config/security.json : { adminPath, pending, appOnly, ipAllow: { enabled, list } }
//   data/security/admin-server.conf : snippet nginx généré, validé puis appliqué par l'assistant root `blog-admin-apply` (grammaire fermée)
// L'application accepte l'adresse personnalisée en la ramenant à /admin à l'entrée, et réécrit /admin -> /<adresse> dans ses réponses
// (pages, scripts, redirections, e-mails) : le reste du code n'a pas à connaître l'adresse choisie.
import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { ROOT, DATA } from "../lib/config.mjs";
import { parseCidr, inCidr } from "../waf/config.mjs";
import { allLanguages } from "../lib/i18n.mjs";

export const SEC_DIR = join(DATA, "security");
const cfgFile = () => process.env.SECURITY_CONFIG_FILE || join(ROOT, "config", "security.json");
const OUT = () => join(SEC_DIR, "admin-server.conf"), STATUS = () => join(SEC_DIR, "apply-status.json");

const DEFAULTS = () => ({ adminPath: "", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } });
export const RESERVED_PATHS = new Set(["admin", "api", "media", "assets", "tags", "relecture", "recherche", "albums", "series", "archives", "boutique", "static", "feed", "login", "wp-admin", "wp-login", "administrator", "phpmyadmin", "dashboard", "manager", "backend"]);
export const validPath = (p) => /^[a-z0-9][a-z0-9-]{4,38}[a-z0-9]$/.test(String(p)) && !String(p).includes("--") && !RESERVED_PATHS.has(String(p)) && !allLanguages().some((l) => l.code === p);
export const randomPath = () => "gestion-" + randomBytes(5).toString("hex");

let cache = { at: 0, m: -1, v: null };
export function getSecurity() {   // lu à chaque requête d'administration : mis en cache selon la date de modification du fichier
  try { const m = statSync(cfgFile()).mtimeMs; if (cache.m === m && cache.v) return cache.v; const s = JSON.parse(readFileSync(cfgFile(), "utf8")), d = DEFAULTS(); cache = { at: Date.now(), m, v: { ...d, ...s, ipAllow: { ...d.ipAllow, ...(s.ipAllow || {}) } } }; return cache.v; }
  catch { return DEFAULTS(); }
}
export const saveSecurity = (c) => { mkdirSync(join(cfgFile(), ".."), { recursive: true }); writeFileSync(`${cfgFile()}.tmp`, JSON.stringify(c, null, 2)); renameSync(`${cfgFile()}.tmp`, cfgFile()); cache = { at: 0, m: -1, v: null }; };
export const patchSecurity = (fn) => { const c = getSecurity(); const n = JSON.parse(JSON.stringify(c)); fn(n); saveSecurity(n); return getSecurity(); };

// Adresses (préfixes) acceptées pour l'administration : l'active, la candidate en cours de vérification, et /admin tant qu'aucune n'est active
export const aliases = (c = getSecurity()) => [c.adminPath, c.pending].filter(Boolean);
export const publicPath = (c = getSecurity()) => c.adminPath || "admin";

// ---------- Réécriture des réponses ----------
const RE = /\/admin(?![A-Za-z0-9_-])/g;
export const rewriteAdmin = (s, p) => String(s).replace(RE, "/" + p);
export const adminize = (s, c = getSecurity()) => (c.adminPath ? String(s).replace(/(https?:\/\/[^\s"'<>/]+)\/admin(?![A-Za-z0-9_-])/g, `$1/${c.adminPath}`) : String(s));
const TEXTUAL = /^(text\/|application\/(json|javascript|xml|x-www-form-urlencoded)|image\/svg)/i;

// Appelée pour chaque requête : ramène /<adresse>/… à /admin/… et prépare la réécriture de la réponse. Retourne "hidden" si /admin doit répondre 404.
export function mapRequest(req, res, c = getSecurity()) {
  const raw = req.url || "/", pathOnly = raw.split("?")[0];
  for (const p of aliases(c)) {
    if (pathOnly === "/" + p || pathOnly.startsWith("/" + p + "/")) { req.url = "/admin" + raw.slice(p.length + 1); wrap(res, p); return "alias"; }
  }
  if (c.adminPath && /^\/admin(\/|$)/.test(pathOnly)) return "hidden";
  return "plain";
}
function wrap(res, p) {
  const wh = res.writeHead.bind(res), w = res.write.bind(res), e = res.end.bind(res);
  let mode = "undecided", status = 200, headers = {}; const chunks = [];
  const decide = () => {
    if (mode !== "undecided") return;
    const merged = { ...Object.fromEntries(Object.entries(res.getHeaders())), ...headers };
    const ct = String(Object.entries(merged).find(([k]) => k.toLowerCase() === "content-type")?.[1] || "");
    mode = TEXTUAL.test(ct) ? "buffer" : "pass";
    if (mode === "pass") flushHead();
  };
  const flushHead = () => { if (!res.adminRaw) for (const k of Object.keys(headers)) if (k.toLowerCase() === "location") headers[k] = rewriteAdmin(headers[k], p); wh(status, headers); };   // res.adminRaw : redirection vers /admin à ne pas réécrire (retour arrière)
  res.writeHead = (code, a, b) => { status = code; const h = typeof a === "object" && !Array.isArray(a) && a ? a : (b && typeof b === "object" ? b : {}); headers = { ...headers, ...h }; decide(); return res; };
  res.write = (chunk, enc, cb) => { decide(); if (mode === "pass") { if (!res.headersSent) flushHead(); return w(chunk, enc, cb); } chunks.push(Buffer.from(chunk, typeof enc === "string" ? enc : undefined)); return true; };
  res.end = (chunk, enc, cb) => {
    if (chunk && typeof chunk !== "function") chunks.push(Buffer.from(chunk, typeof enc === "string" ? enc : undefined));
    if (mode === "undecided") { status = res.statusCode || status; decide(); }
    if (mode === "pass") { if (!res.headersSent) flushHead(); return e(...(chunk && typeof chunk !== "function" ? [chunk, enc, cb].filter((x) => x !== undefined) : [])); }
    const body = Buffer.from(res.adminRaw ? Buffer.concat(chunks) : rewriteAdmin(Buffer.concat(chunks).toString("utf8"), p));
    for (const k of Object.keys(headers)) if (k.toLowerCase() === "content-length") delete headers[k];
    res.removeHeader("content-length"); headers["content-length"] = body.length;
    flushHead(); return e(body);
  };
}

// ---------- Snippet nginx ----------
const ACTIONS = [
  ["login", "limit_req zone=blog_login burst=5 nodelay; limit_req_status 429;"], ["mfa", "limit_req zone=blog_login burst=5 nodelay; limit_req_status 429;"],
  ["forgot", "limit_req zone=blog_login burst=3 nodelay; limit_req_status 429;"], ["reset", "limit_req zone=blog_login burst=3 nodelay; limit_req_status 429;"],
  ["media/upload", "client_max_body_size 13m; client_body_timeout 60s;"], ["transfer/import", "client_max_body_size 66m; client_body_timeout 120s; proxy_request_buffering on;"],
  ["passkey/login/begin", "limit_req zone=blog_login burst=5 nodelay; limit_req_status 429;"], ["passkey/login/finish", "limit_req zone=blog_login burst=5 nodelay; limit_req_status 429;"],
];
export function validIps(list) { return (list || []).map((x) => parseCidr(x)).filter(Boolean).map((c) => (c.text.includes("/") ? c.text : `${c.ip}/${c.fam === 4 ? 32 : 128}`)); }
export function renderNginx(c = getSecurity()) {
  const segs = ["admin", ...[c.adminPath, c.pending].filter(Boolean)];
  const ips = c.ipAllow.enabled ? validIps(c.ipAllow.list) : [];
  const acl = ips.length ? ips.map((x) => `allow ${x};`).join(" ") + " deny all; " : "";
  const L = ["# Généré par l'administration (Sécurité) : ne pas modifier à la main", `if ($uri ~ ^/(${segs.join("|")})(/|$)) { set $maintenance 0; }`];
  for (const s of segs) {
    for (const [a, d] of ACTIONS) L.push(`location = /${s}/${a} { ${acl}${d} include snippets/blog-proxy.conf; }`);
    if (s === "admin") L.push(`location ^~ /admin { ${acl}include snippets/blog-proxy.conf; }`);
    else L.push(`location = /${s} { ${acl}include snippets/blog-proxy.conf; }`, `location ^~ /${s}/ { ${acl}include snippets/blog-proxy.conf; }`);
  }
  const text = L.join("\n") + "\n";
  return { text, sha: createHash("sha256").update(text).digest("hex").slice(0, 16) };
}
export function writeConfig() {
  mkdirSync(SEC_DIR, { recursive: true, mode: 0o750 });
  const { text, sha } = renderNginx();
  let cur = ""; try { cur = readFileSync(OUT(), "utf8"); } catch { /* première fois */ }
  if (cur !== text) { writeFileSync(`${OUT()}.tmp`, text); renameSync(`${OUT()}.tmp`, OUT()); }
  return sha;
}
export const applyStatus = () => { try { return JSON.parse(readFileSync(STATUS(), "utf8")); } catch { return null; } };
export const expectedSha = () => renderNginx().sha;
export const helperInstalled = () => existsSync(STATUS());
// Attend que l'assistant root ait appliqué la configuration attendue (jusqu'à ~15 s)
export async function waitApplied(ms = 15000) {
  const sha = expectedSha(), t0 = Date.now();
  while (Date.now() - t0 < ms) { const s = applyStatus(); if (s && s.sha === sha) return s; await new Promise((r) => setTimeout(r, 500)); }
  return applyStatus();
}
// Contrôle de bout en bout : la page de connexion est-elle servie à cette adresse, depuis l'extérieur (via nginx) ?
export async function selfTest(p, base = process.env.SITE_URL || "", fetchFn = fetch) {
  try {
    const r = await fetchFn(`${base.replace(/\/$/, "")}/${p}/login`, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "blog-admin-selftest" } });
    const t = await r.text();
    if (r.status === 200 && /<form[^>]*\/login/.test(t)) return { ok: true, msg: "La page de connexion répond à cette adresse." };
    return { ok: false, msg: `Cette adresse répond HTTP ${r.status} sans page de connexion : nginx ne la transmet pas encore à l'application.` };
  } catch (e) { return { ok: false, msg: "Adresse injoignable depuis le serveur : " + String(e.message).slice(0, 100) }; }
}
export const ipAllowed = (ip, c = getSecurity()) => !c.ipAllow.enabled || validIps(c.ipAllow.list).some((x) => inCidr(ip, x));
