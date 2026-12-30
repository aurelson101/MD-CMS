// Serveur d'administration + API publique (commentaires, newsletter). Écoute uniquement sur 127.0.0.1 (nginx en frontal, TLS).
import http from "node:http";
import dnsp from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { readFileSync, existsSync, writeFileSync, renameSync, unlinkSync, mkdirSync , statfsSync, readdirSync, statSync } from "node:fs";
import { connect as tlsConnect } from "node:tls";
import { execFile, spawn } from "node:child_process";
import { join, extname } from "node:path";
import qrcode from "qrcode-generator";
import { ROOT, DATA, getSite, getMenu, getAlbums, getPreviews, getMediaMeta, getWidgets, WIDGET_TYPES } from "../lib/config.mjs";
import { markdown, slugify, plainText } from "../lib/markdown.mjs";
import { expandBlocks, listItems, readItem, saveItem, deleteItem, readTranslation, saveTranslation, deleteTranslation, keepTranslation, restoreTranslation, hasPreviousTranslation, parse, todayParis, timeParis, isFuture, coverName, SLUG_RE, RESERVED } from "../lib/content.mjs";
import { fetchImage, checkUrl } from "./fetchimg.mjs";
import { translateArticle, translateConfigured } from "./translate.mjs";
import { versions, readVersion, snapshot, rawFile, lineDiff } from "./history.mjs";
import { MEDIA_DIR, MEDIA_RE, listMedia, processUpload, cleanImage, deleteMedia, setAlt, dedupeMedia, mediaUsage, stripRefs, regenerateVariants } from "./media.mjs";
import { openDb } from "./db.mjs";
import * as A from "./auth.mjs";
import { sendMail } from "./mail.mjs";
import * as T from "./mailtpl.mjs";
import * as V from "./views.mjs";
import { als, newStore, nonce } from "./ctx.mjs";
import * as W from "./webauthn.mjs";
import { writeZip, readZip } from "./zip.mjs";
import { exportReport, unknownFields, NOT_INCLUDED, NOT_IMPORTED } from "./transfer.mjs";
import { createAdmin as createAffAdmin } from "../affiliate/admin.mjs";
import { createWafAdmin } from "../waf/admin.mjs";
import { createEdgeAdmin } from "../edge/admin.mjs";
import { createBackupAdmin } from "../backup/admin.mjs";
import { createLangAdmin } from "./langadmin.mjs";
import { createWpImport } from "./wpimport.mjs";
import { createExtensions } from "./extensions.mjs";
import { createSeoAdmin } from "./seoadmin.mjs";
import { saveSeo, saveRules, checkRule, getSeo } from "../lib/seo.mjs";
import { submit as indexNowSubmit, getKey as indexNowKey } from "../lib/indexnow.mjs";
import * as plugins from "../lib/plugins.mjs";
import * as XP from "../lib/extplugins.mjs";
import { createSecurityAdmin } from "./securityadmin.mjs";
import { mapRequest, getSecurity, ipAllowed } from "./adminpath.mjs";
import { createStatic } from "./static.mjs";
import { coalesce } from "./coalesce.mjs";
import { runAuto as translateRun, markManual as trMarkManual, forget as trForget, translateOne as trGenerate, cellStatus as trCell } from "./autotranslate.mjs";
import { getLangConfig, saveLangConfig, langInfo } from "../lib/i18n.mjs";
import { getEdge } from "../edge/config.mjs";
import { purgeAll as cdnPurge, refreshRanges as cdnRefresh } from "../edge/cdn.mjs";
import { writeConfig as edgeWrite } from "../edge/service.mjs";
import { status as backupStatus, dueNow as backupDue, targetStatus as backupTargets } from "../backup/run.mjs";
import { getBackup } from "../backup/config.mjs";
import { tick as wafTick, writeConfig as wafWrite, alertFor as wafAlert } from "../waf/service.mjs";
import { recordClick as affClick, cycle as affCycle, weeklyReport as affReport } from "../affiliate/service.mjs";

const MON = () => plugins.isActive("monetisation"), CACHE = () => plugins.isActive("cache");   // plugins Monétisation et Cache/CDN (actifs par défaut)
const BK = () => plugins.isActive("backup");   // plugin Sauvegardes (actif par défaut) : désactivé, ni sauvegarde, ni alerte, ni rubrique
const PORT = Number(process.env.PORT || 3100);
const SITE_URL = process.env.SITE_URL || "https://blog.example.com";
const SITE_ORIGIN = new URL(SITE_URL).origin;
const NOTIFY = process.env.ADMIN_NOTIFY || "contact@example.com";
const db = await openDb().catch((e) => { console.error("[db]", e.message); process.exit(1); });   // message clair (pilote absent, base injoignable) plutôt qu'une trace d'erreur
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Tâches périodiques : une erreur (base indisponible, réseau…) est journalisée et la tâche réessaie au prochain passage, sans faire tomber le serveur.
const safe = (tag, fn) => async () => { try { await fn(); } catch (e) { console.error(`[${tag}]`, e.message); } };
process.on("unhandledRejection", (e) => console.error("[unhandledRejection]", e?.message || e));

// CSP de l'admin : scripts uniquement avec le nonce de la réponse, Trusted Types pour tout accès innerHTML.
const csp = () => `default-src 'none'; script-src 'nonce-${nonce()}'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types blog-preview`;
const head = () => ({
  "content-security-policy": csp(),
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive",
  "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin", "cross-origin-embedder-policy": "require-corp",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
});
const send = (res, status, body, extra = {}) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...head(), ...extra }); res.end(body); };
const redirect = (res, to, extra = {}) => { res.writeHead(303, { location: to, ...head(), ...extra }); res.end(); };
const json = (res, status, obj) => { res.writeHead(status, { "content-type": "application/json", ...head() }); res.end(JSON.stringify(obj)); };
const text = (res, status, t) => send(res, status, t, { "content-type": "text/plain; charset=utf-8" });
const cookie = (token, maxAge) => `__Host-sid=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;

const clientIp = (req) => (["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) && req.headers["x-real-ip"]) || req.socket.remoteAddress || "";
const serveStatic = process.env.SERVE_STATIC === "1" ? createStatic({ dist: join(ROOT, "dist") }) : null;
const hits = new Map();
const limited = (key, max, windowMs) => {
  const t = Date.now(), arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t); hits.set(key, arr);
  return arr.length > max;
};
// Échecs de connexion : comptés par (IP + compte) et par compte, jamais pour verrouiller un compte depuis l'extérieur
const fails = new Map();
const failCount = (k, win) => { const t = Date.now(), a = (fails.get(k) || []).filter((x) => t - x < win); fails.set(k, a); return a.length; };
const addFail = (k) => fails.set(k, [...(fails.get(k) || []), Date.now()]);
// Purge des compteurs (appelée par la tâche horaire) : ne retire que les horodatages sortis de la plus longue fenêtre (1 h),
// les limites en cours restent donc actives.
const sweep = (m, maxAge) => { const t = Date.now(); for (const [k, a] of m) { const keep = a.filter((x) => t - x < maxAge); if (keep.length) m.set(k, keep); else m.delete(k); } };

function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > limit) { reject(Object.assign(new Error("Requête trop volumineuse."), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
const form = async (req, limit) => Object.fromEntries(new URLSearchParams((await readBody(req, limit)).toString("utf8")));
const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).filter((p) => p.length >= 2).map(([k, ...v]) => [k, v.join("=")]));
// Sec-Fetch-Site ne peut pas être falsifié par du JS et reste fiable même quand Origin vaut "null".
const originOk = (req) => {
  const sfs = req.headers["sec-fetch-site"];
  if (sfs) return sfs === "same-origin";
  return req.headers.origin === SITE_ORIGIN;
};
const audit = async (userId, event, req, detail = "") =>
  (await db.prepare("INSERT INTO audit (ts, user_id, event, ip, detail) VALUES (?, ?, ?, ?, ?)").run(now(), userId ?? null, event, clientIp(req).slice(0, 64), String(detail).slice(0, 300)));

// ---------- Sessions ----------
async function createSession(req, userId, stage, ttl) {
  const token = A.randomToken();
  await db.prepare("INSERT INTO sessions (id, user_id, stage, csrf, created, expires, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(A.sha256(token), userId, stage, A.randomToken(), now(), now() + ttl, clientIp(req).slice(0, 64), String(req.headers["user-agent"] || "").slice(0, 200));
  // Le cookie vit 8 h ; l'inactivité (30 min) et la durée absolue sont imposées côté serveur.
  return cookie(token, stage === "ok" ? 8 * 3600 : ttl);
}
async function getSession(req) {
  const tok = cookies(req)["__Host-sid"];
  if (!tok) return null;
  const id = A.sha256(tok);
  const s = await db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
  if (!s) return null;
  if (s.expires < now()) { await db.prepare("DELETE FROM sessions WHERE id = ?").run(id); return null; }
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").get(s.user_id);
  if (!user) return null;
  if (s.stage === "ok") {   // expiration glissante : on n'écrit que si elle avance d'au moins une minute (évite une écriture à chaque requête)
    const exp = Math.min(now() + 1800, s.created + 8 * 3600);
    if (exp - s.expires >= 60) await db.prepare("UPDATE sessions SET expires = ? WHERE id = ?").run(exp, id);
  }
  return { ...s, user, id };
}
const dropSession = async (req) => { const t = cookies(req)["__Host-sid"]; if (t) await db.prepare("DELETE FROM sessions WHERE id = ?").run(A.sha256(t)); };
const rotate = async (req, s, stage, ttl) => { await db.prepare("DELETE FROM sessions WHERE id = ?").run(s.id); return await createSession(req, s.user.id, stage, ttl); };

async function gate(req, res, stage = "ok", { mustChangeOk = false } = {}) {
  const s = await getSession(req);
  if (!s) { redirect(res, "/admin/login"); return null; }
  if (s.stage !== stage) { redirect(res, s.stage === "mfa" ? "/admin/mfa" : s.stage === "enroll" ? "/admin/mfa/setup" : "/admin/posts"); return null; }
  if (stage === "ok" && s.user.must_change && !mustChangeOk) { redirect(res, "/admin/password"); return null; }
  return s;
}
const csrfOk = (req, s, f) => A.safeEqual(req.headers["x-csrf"] || f?._csrf || "", s.csrf);
const canArea = (user, area) => V.canArea(user, area);
const ctxOf = async (s) => (ext.syncMenus(), { user: s.user, csrf: s.csrf, pending: (await db.prepare("SELECT COUNT(*) n FROM comments WHERE status = 'pending'").get()).n });
const msgOf = (req) => { const m = new URL(req.url, "http://x").searchParams.get("m"); return V.MESSAGES[m] ? m : undefined; };
const badCsrf = (res, back = "/admin/posts") => send(res, 403, V.simplePage("Requête invalide", "Jeton CSRF invalide.", [back, "Retour"]));

// ---------- Build ----------
// Régénérations : une seule à la fois, et plusieurs demandes reçues pendant une génération se partagent UNE seule génération suivante
// (10 images envoyées d'affilée = 2 générations, pas 10). La suivante démarre après l'appel, elle inclut donc toujours ses modifications.
const rebuild = coalesce(() => new Promise((resolve) =>
  execFile(process.execPath, ["--no-warnings", join(ROOT, "build.mjs")], { cwd: ROOT, timeout: 120_000 }, (err, out, errOut) => { if (!err) { cdnPurgeAfterBuild(); indexNowAfterBuild(); } resolve({ ok: !err, out: (errOut || out || "").slice(0, 400) }); })));
let purgeTimer = null;
function cdnPurgeAfterBuild() { try { if (!CACHE()) return; const c = getEdge(); if (c.cdn.provider === "none" || !c.cdn.purgeOnBuild) return; clearTimeout(purgeTimer); purgeTimer = setTimeout(() => cdnPurge(c).then((r) => { if (!r.ok) console.error("[cdn]", r.msg); }).catch(() => {}), 10_000); } catch { /* purge facultative */ } }

// ---------- IndexNow (plugin SEO & GEO, lib/indexnow.mjs) : prévient Bing, Yandex & co. des pages nouvelles, modifiées ou supprimées ----------
// Seules des adresses publiques du sitemap sont envoyées (jamais de brouillon). Coupé si le plugin est désactivé, si le réglage est décoché ou si INDEXNOW=0 dans .env.
const indexNowOn = () => process.env.INDEXNOW !== "0" && SITE_URL.startsWith("https://") && plugins.isActive("seo") && getSeo().indexnow.enabled;
async function indexNow() {
  if (!indexNowOn()) return;
  try { const r = await indexNowSubmit({ siteUrl: SITE_URL, dist: join(ROOT, "dist"), dir: DATA }); if (r.sent) console.log(`IndexNow : ${r.sent} adresse(s) signalée(s).`); else if (r.reason === "failed") console.error("IndexNow : échec", r.code || r.error); }
  catch (e) { console.error("IndexNow :", String(e.message || e).slice(0, 120)); }
}
let indexNowTimer = null;
const indexNowAfterBuild = () => { if (!indexNowOn()) return; clearTimeout(indexNowTimer); indexNowTimer = setTimeout(indexNow, 20_000); indexNowTimer.unref?.(); };   // quelques secondes après une publication, sans attendre le passage régulier

// ---------- Menu / réglages ----------
const pageChoices = () => listItems("page").map((p) => ({ label: p.title, url: `/${p.slug}/` }));
const menuToText = (menu) => (menu || [
  { label: "Accueil", url: "/" }, { label: "Archives", url: "/archives/", auto: "archives" }, { label: "Tags", url: "/tags/", auto: "tags" },
  ...pageChoices(), { label: "RSS", url: "/feed.xml" },
]).flatMap((it) => [`${it.label} | ${it.url}${it.auto ? ` | ${it.auto}` : ""}`, ...(it.children || []).map((c) => `- ${c.label} | ${c.url}`)]).join("\n");
const goodUrl = (u) => /^(\/[\w\-./#%]*|https?:\/\/[^\s"'<>]+)$/.test(u) && u.length <= 300;
function textToMenu(txt) {
  const items = [];
  for (const raw of txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const child = raw.startsWith("- ");
    const [label, url, auto] = (child ? raw.slice(2) : raw).split("|").map((x) => x.trim());
    if (!label || label.length > 60 || !goodUrl(url || "")) throw new Error(`Ligne invalide : « ${raw.slice(0, 60)} »`);
    if (auto && !["archives", "tags"].includes(auto)) throw new Error(`Option inconnue : ${auto}`);
    if (child) { if (!items.length) throw new Error("Un sous-menu doit suivre une entrée."); (items.at(-1).children ??= []).push({ label, url }); }
    else items.push({ label, url, ...(auto ? { auto } : {}) });
  }
  if (!items.length || items.length > 30) throw new Error("Entre 1 et 30 entrées.");
  return items;
}
const writeJson = (name, obj) => {
  mkdirSync(join(ROOT, "config"), { recursive: true });
  const f = join(ROOT, "config", name);
  writeFileSync(`${f}.tmp`, JSON.stringify(obj, null, 2)); renameSync(`${f}.tmp`, f);
};
const readJsonFile = (name) => { try { return JSON.parse(readFileSync(join(ROOT, "config", name), "utf8")); } catch { return {}; } };
// Secrets applicatifs (clé reCAPTCHA) : fichier 600 hors de config/, jamais renvoyés à l'interface
const secretsFile = join(DATA, "secrets.json");
const readSecrets = () => { try { return JSON.parse(readFileSync(secretsFile, "utf8")); } catch { return {}; } };
const writeSecrets = (o) => { writeFileSync(`${secretsFile}.tmp`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${secretsFile}.tmp`, secretsFile); };
// Mode de CSP demandé à nginx (un service root applique une liste blanche stricte : base | recaptcha | ads | both)
const writeCspMode = (site) => {
  const mode = site.recaptcha?.enabled && site.adsense?.enabled ? "both" : site.recaptcha?.enabled ? "recaptcha" : site.adsense?.enabled ? "ads" : "base";
  const f = join(DATA, "csp-mode");
  try { if (readFileSync(f, "utf8").trim() === mode) return; } catch { /* absent */ }
  writeFileSync(f, mode + "\n", { mode: 0o644 }); // écriture en place : systemd (PathChanged) la détecte
};
// Mode maintenance : nginx sert maintenance/maintenance.html (503) tant que le fichier drapeau maintenance/on existe ; /admin et /api restent joignables
const writeMaintenance = ({ enabled, message }) => {
  const dir = join(ROOT, "maintenance"), flag = join(dir, "on"), htmlFile = join(dir, "maintenance.html"); // hors de data/ (0700) : nginx doit pouvoir le lire
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  if (!enabled) { try { unlinkSync(flag); } catch { /* absent */ } return; }
  const e = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const t = e(getSite().title || "Blog");
  writeFileSync(`${htmlFile}.tmp`, `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Maintenance — ${t}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1419;color:#e6edf3;font:1.05rem/1.6 ui-monospace,Menlo,Consolas,monospace;text-align:center;padding:1rem}main{max-width:32rem}h1{font-size:1.4rem}@media(prefers-color-scheme:light){body{background:#f6f8fa;color:#1f2328}}</style></head><body><main><h1>${t}</h1><p>${e(message || "Maintenance en cours. Le site revient très bientôt.")}</p></main></body></html>\n`, { mode: 0o644 });
  renameSync(`${htmlFile}.tmp`, htmlFile);
  writeFileSync(flag, "1\n", { mode: 0o644 });
};
const rawLinks = (t) => String(t || "").split(/\r?\n/).map((l) => l.split("|").map((x) => x.trim())).filter((p) => p[0] && p[1]).map(([name, url]) => ({ name, url }));
const clampInt = (v, min, max, dflt) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };

// ---------- Images (avatar + médiathèque) ----------
const IMG = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const sniff = (b) => {
  if (b.length < 12) return null;
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpg";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "webp";
  if (b.subarray(0, 4).toString() === "GIF8") return "gif";
  return null;
};
const MAX_UPLOAD = 12 * 1024 * 1024; // les photos sont redimensionnées et converties après envoi

// ---------- Connexion ----------
// La connexion par clé d'accès n'est proposée que si au moins une clé est enregistrée
const hasPasskeys = async () => Boolean(await db.prepare("SELECT 1 FROM passkeys LIMIT 1").get());
const loginPage = async (err, msg) => V.loginPage(err, msg, await hasPasskeys());
async function handleLogin(req, res) {
  const f = await form(req, 5_000), ip = clientIp(req);
  if (limited(`login:${ip}`, 10, 15 * 60_000)) return send(res, 429, await loginPage("Trop de tentatives. Réessayez dans quelques minutes."));
  const email = String(f.email || "").trim().toLowerCase().slice(0, 200);
  const u = await db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  const blocked = failCount(`ip:${ip}:${email}`, 15 * 60_000) >= 5 || failCount(`acct:${email}`, 3600_000) >= 30;
  const ok = await A.verifyPassword(String(f.password || "").slice(0, 200), u?.pw_hash);
  if (!u || blocked || !ok) {
    if (!blocked) { addFail(`ip:${ip}:${email}`); addFail(`acct:${email}`); }
    await audit(u?.id, blocked ? "login_blocked" : "login_fail", req, email.slice(0, 80));
    return send(res, 401, await loginPage("Identifiants invalides ou trop de tentatives."));
  }
  await audit(u.id, "password_ok", req);
  redirect(res, u.totp_enabled ? "/admin/mfa" : "/admin/mfa/setup", { "set-cookie": await createSession(req, u.id, u.totp_enabled ? "mfa" : "enroll", 600) });
}

async function loginSucceeded(req, u) {
  const ip = clientIp(req).slice(0, 64);
  const known = await db.prepare("SELECT 1 FROM audit WHERE user_id = ? AND event = 'login_ok' AND ip = ? LIMIT 1").get(u.id, ip);
  const first = !(await db.prepare("SELECT 1 FROM audit WHERE user_id = ? AND event = 'login_ok' LIMIT 1").get(u.id));
  await audit(u.id, "login_ok", req);
  if (!known && !first) sendMail({ to: u.email, ...T.loginAlertMail({ ip, ua: String(req.headers["user-agent"] || "").slice(0, 120), when: new Date().toLocaleString("fr-FR") }) });
}

async function handleMfa(req, res) {
  const s = await gate(req, res, "mfa"); if (!s) return;
  if (req.method === "GET") return send(res, 200, V.mfaPage(s.csrf));
  const f = await form(req, 2_000);
  if (!csrfOk(req, s, f)) return send(res, 403, V.mfaPage(s.csrf, "Requête invalide."));
  // La base est asynchrone : deux requêtes simultanées peuvent lire la même ligne. L'écriture est donc conditionnelle
  // (compare-and-set) et n'est acceptée que si elle a modifié exactement une ligne — sinon rejeu TOTP ou code de secours réutilisé.
  const u = await db.prepare("SELECT * FROM users WHERE id = ?").get(s.user.id), code = String(f.code || "").trim().toLowerCase();
  if (!u) return redirect(res, "/admin/login");
  let good = false;
  const step = A.verifyTotp(A.decrypt(u.totp_secret), code, u.totp_last_step);
  if (step) good = (await db.prepare("UPDATE users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?").run(step, u.id, step)).changes === 1;
  else {
    const hashes = JSON.parse(u.recovery), h = A.sha256(code);
    if (hashes.includes(h) && (await db.prepare("UPDATE users SET recovery = ? WHERE id = ? AND recovery = ?").run(JSON.stringify(hashes.filter((x) => x !== h)), u.id, u.recovery)).changes === 1) { good = true; await audit(u.id, "recovery_code_used", req); }
  }
  if (!good) {
    await audit(u.id, "mfa_fail", req);
    if (limited(`mfa:${u.id}`, 5, 10 * 60_000)) { await db.prepare("DELETE FROM sessions WHERE id = ?").run(s.id); return redirect(res, "/admin/login"); }
    return send(res, 401, V.mfaPage(s.csrf, "Code invalide."));
  }
  await loginSucceeded(req, u);
  redirect(res, "/admin/posts", { "set-cookie": await rotate(req, s, "ok", 1800) });
}

async function handleMfaSetup(req, res) {
  const s = await gate(req, res, "enroll"); if (!s) return;
  const u = s.user;
  let secret = u.totp_secret ? A.decrypt(u.totp_secret) : null;
  if (!secret) { secret = A.newTotpSecret(); await db.prepare("UPDATE users SET totp_secret = ? WHERE id = ?").run(A.encrypt(secret), u.id); }
  const page = (err) => {
    const q = qrcode(0, "M"); q.addData(A.totpUri(secret, u.email)); q.make();
    return V.mfaSetupPage(s.csrf, q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }), secret, err);
  };
  if (req.method === "GET") return send(res, 200, await page());
  const f = await form(req, 2_000);
  if (!csrfOk(req, s, f)) return send(res, 403, await page("Requête invalide."));
  const step = A.verifyTotp(secret, String(f.code || "").trim(), 0);
  if (!step) { await audit(u.id, "mfa_setup_fail", req); return send(res, 401, await page("Code invalide. Vérifiez l'heure de votre téléphone.")); }
  const { codes, hashes } = A.newRecoveryCodes();
  await db.prepare("UPDATE users SET totp_enabled = 1, totp_last_step = ?, recovery = ? WHERE id = ?").run(step, JSON.stringify(hashes), u.id);
  await audit(u.id, "mfa_enabled", req);
  await loginSucceeded(req, u);
  send(res, 200, V.recoveryPage(s.csrf, codes), { "set-cookie": await rotate(req, s, "ok", 1800) });
}

async function handlePassword(req, res) {
  const s = await gate(req, res, "ok", { mustChangeOk: true }); if (!s) return;
  const forced = Boolean(s.user.must_change), ctx = await ctxOf(s);
  if (req.method === "GET") return send(res, 200, V.passwordPage(ctx, forced));
  const f = await form(req, 5_000);
  if (!csrfOk(req, s, f)) return send(res, 403, V.passwordPage(ctx, forced, "Requête invalide."));
  const fail = (m) => send(res, 400, V.passwordPage(ctx, forced, m));
  if (!(await A.verifyPassword(String(f.current || "").slice(0, 200), s.user.pw_hash))) { await audit(s.user.id, "password_change_fail", req); return await fail("Mot de passe actuel incorrect."); }
  if (f.password !== f.password2) return await fail("Les deux mots de passe diffèrent.");
  const problem = A.passwordProblem(f.password, s.user.email); if (problem) return await fail(problem);
  if (f.password === f.current) return await fail("Le nouveau mot de passe doit être différent.");
  await db.prepare("UPDATE users SET pw_hash = ?, must_change = 0 WHERE id = ?").run(await A.hashPassword(f.password), s.user.id);
  await db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(s.user.id, s.id);
  await audit(s.user.id, "password_changed", req);
  redirect(res, "/admin/posts?m=pw");
}

async function handleForgot(req, res) {
  if (req.method === "GET") return send(res, 200, V.forgotPage());
  const f = await form(req, 2_000), ip = clientIp(req);
  if (limited(`forgot:${ip}`, 5, 3600_000)) return send(res, 429, V.forgotPage("Trop de demandes. Réessayez plus tard."));
  const u = await db.prepare("SELECT * FROM users WHERE email = ?").get(String(f.email || "").trim().toLowerCase());
  if (u && !(await db.prepare("SELECT 1 FROM resets WHERE user_id = ? AND expires > ?").get(u.id, now() + 1680))) {
    const token = A.randomToken();
    await db.prepare("INSERT INTO resets (id, user_id, expires) VALUES (?, ?, ?)").run(A.sha256(token), u.id, now() + 1800);
    await audit(u.id, "reset_requested", req);
    sendMail({ to: u.email, ...T.resetMail({ url: `${SITE_URL}/admin/reset?token=${token}` }) });
  }
  send(res, 200, V.forgotPage(null, "reset")); // réponse identique que le compte existe ou non
}

async function handleReset(req, res, url) {
  const check = async (t) => (await db.prepare("SELECT * FROM resets WHERE id = ? AND used = 0 AND expires > ?").get(A.sha256(String(t || "")), now()));
  if (req.method === "GET") {
    const t = url.searchParams.get("token");
    return (await check(t)) ? send(res, 200, V.resetPage(t)) : send(res, 400, V.forgotPage("Lien invalide ou expiré."));
  }
  const f = await form(req, 5_000);
  if (limited(`reset:${clientIp(req)}`, 10, 3600_000)) return send(res, 429, V.forgotPage("Trop de tentatives."));
  const r = await check(f.token);
  if (!r) return send(res, 400, V.forgotPage("Lien invalide ou expiré."));
  const u = await db.prepare("SELECT * FROM users WHERE id = ?").get(r.user_id);
  const problem = f.password !== f.password2 ? "Les deux mots de passe diffèrent." : A.passwordProblem(f.password, u.email);
  if (problem) return send(res, 400, V.resetPage(f.token, problem));
  // Le lien est consommé AVANT le hachage (lent) : deux envois simultanés du même lien ne peuvent pas réussir tous les deux.
  if (!(await db.prepare("UPDATE resets SET used = 1 WHERE id = ? AND used = 0 AND expires > ?").run(r.id, now())).changes) return send(res, 400, V.forgotPage("Lien invalide ou expiré."));
  await db.prepare("UPDATE users SET pw_hash = ?, must_change = 0 WHERE id = ?").run(await A.hashPassword(f.password), u.id);
  await db.prepare("UPDATE resets SET used = 1 WHERE user_id = ?").run(u.id);
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(u.id);
  await audit(u.id, "password_reset", req);
  redirect(res, "/admin/login?m=resetok");
}

// ---------- Articles et pages ----------
const allTags = () => [...new Set(listItems("post", { drafts: true }).flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b));
const previewsFile = () => getPreviews();
// Les liens de relecture expirent après 7 jours (config/preview-expiry.json : { slug: timestamp ms })
const createPreview = (all, slug) => {
  all[slug] = randomBytes(24).toString("base64url");
  writeJson("previews.json", all);
  const days = Number.isInteger(getSite().reviewDays) ? getSite().reviewDays : 7; // 0 = sans expiration
  if (days > 0) writeJson("preview-expiry.json", { ...readJsonFile("preview-expiry.json"), [slug]: Date.now() + days * 86400_000 });
};
const removePreview = (all, slug) => {
  delete all[slug];
  writeJson("previews.json", all);
  const e = readJsonFile("preview-expiry.json"); delete e[slug]; writeJson("preview-expiry.json", e);
};
setInterval(() => {
  const e = readJsonFile("preview-expiry.json"), all = previewsFile(), due = Object.keys(e).filter((s) => e[s] < Date.now());
  if (!due.length) return;
  for (const s of due) removePreview(all, s);
  rebuild().catch(() => {});
}, 3600_000).unref();
const itemToForm = (it) => ({ seo: it.seo, autonews: it.autonews ? "1" : "", pinned: it.pinned ? "1" : "", start: it.start || "", changes: it.changes || [], checked: it.checked || "", slug: it.slug, title: it.title, date: it.date, time: it.time, description: it.description, tags: it.tags.join(", "), series: it.series, image: it.image, focus: it.focus, order: it.order, draft: true, comments: it.comments, body: it.body });
// Plugin SEO & GEO : enregistre les champs SEO d'un contenu sans toucher au reste (statut, date, tags…) ; une version précédente reste dans l'historique
const saveSeoFields = (kind, slug, seo) => { const it = readItem(kind, slug); if (!it) throw new Error("Contenu introuvable."); snapshot(kind, slug); saveItem(kind, { ...itemToForm(it), draft: it.draft, seo }); };
const uniqueSlug = (kind, base) => { let n = 1, s; do { s = n === 1 ? `${base}-copie` : `${base}-copie-${n}`; n++; } while (readItem(kind, s)); return s; };

async function handleContent(req, res, kind, slug, action) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: `${kind}s` };
  const blank = { slug: "", title: "", date: todayParis(), description: "", tags: [], series: "", draft: true, comments: true, order: 99, body: "" };
  const extraOf = async (it, viewing = null) => ({ seoPanel: plugins.isActive("seo") ? seoAdmin.panel(it.seo ? it : { ...it, seo: undefined }, kind) : "", media: listMedia().filter((m) => m.name.endsWith(".webp")).slice(0, 60).map((m) => m.thumb), versions: it.slug ? versions(kind, it.slug) : [], notes: kind === "post" && it.slug ? (await db.prepare("SELECT * FROM review_notes WHERE slug = ? ORDER BY done, id DESC LIMIT 100").all(it.slug)) : [], review: previewsFile()[it.slug] ? `${SITE_URL}/relecture/${previewsFile()[it.slug]}/` : null, reviewExp: readJsonFile("preview-expiry.json")[it.slug] || 0, feedback: kind === "post" && it.slug ? (await db.prepare("SELECT vote, comment, created_at FROM helpful WHERE slug = ? AND comment <> '' ORDER BY created_at DESC LIMIT 30").all(it.slug)) : [], viewing, seriesList: [...new Set(listItems("post", { drafts: true }).map((p) => p.series).filter(Boolean))] });

  if (req.method === "GET") {
    if (!slug) {
      const stats = {};
      if (kind === "post") {
        for (const r of await db.prepare("SELECT slug, SUM(n) n FROM reactions GROUP BY slug").all()) (stats[r.slug] ||= {}).reactions = r.n;
        for (const r of await db.prepare("SELECT slug, SUM(vote) yes, COUNT(*) - SUM(vote) no FROM helpful GROUP BY slug").all()) (stats[r.slug] ||= {}).helpful = [r.yes, r.no];
        for (const r of await db.prepare("SELECT slug, SUM(n) n, SUM(CASE WHEN day >= ? THEN n ELSE 0 END) m FROM page_views GROUP BY slug").all(new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10))) Object.assign(stats[r.slug] ||= {}, { views: r.n, views30: r.m });
        for (const r of await db.prepare("SELECT slug, COUNT(*) n FROM comments WHERE status = 'approved' GROUP BY slug").all()) (stats[r.slug] ||= {}).comments = r.n;
      }
      return send(res, 200, V.listPage({ ...ctx, msg: msgOf(req), staleMonths: getSite().staleMonths }, kind, listItems(kind, { drafts: true }), stats, { s: new URL(req.url, "http://x").searchParams.get("s"), q: new URL(req.url, "http://x").searchParams.get("q"), p: new URL(req.url, "http://x").searchParams.get("p") }));
    }
    if (slug === "new") return send(res, 200, V.editPage(ctx, kind, blank, true, null, allTags(), await extraOf(blank)));
    const it = readItem(kind, slug);
    if (!it) return send(res, 404, V.simplePage("Introuvable", "Cet élément n'existe pas.", ["/admin/posts", "Retour"]));
    if (action === "translate" && kind === "post") {
      const cfgL = getLangConfig(), want = new URL(req.url, "http://x").searchParams.get("lang"), lang = cfgL.enabled.includes(want) ? want : cfgL.enabled[0] || null;
      const lc = { lang, info: lang ? langInfo(lang, cfgL) : null, def: langInfo(cfgL.default, cfgL), langs: cfgL.enabled.map((code) => ({ code, native: langInfo(code, cfgL)?.native || code, status: trCell(it, code).code })), cell: lang ? trCell(it, lang) : null, previous: lang ? hasPreviousTranslation(slug, lang) : false };
      return send(res, 200, V.translatePage({ ...ctx, msg: msgOf(req), err: new URL(req.url, "http://x").searchParams.get("e")?.slice(0, 200) || null }, it, lang ? readTranslation(slug, lang) : null, translateConfigured(), lc));
    }
    if (action === "export") {
      res.writeHead(200, { ...head(), "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${slug}.md"` });
      return res.end(rawFile(kind, slug));
    }
    const v = new URL(req.url, "http://x").searchParams.get("v");
    if (v) {
      const raw = readVersion(kind, slug, v);
      if (raw) { try { return send(res, 200, V.editPage({ ...ctx, msg: "version" }, kind, { ...parse(raw, slug, kind) }, false, null, allTags(), await extraOf(it, Number(v)))); } catch { /* version illisible : on affiche la version courante */ } }
    }
    return send(res, 200, V.editPage({ ...ctx, msg: msgOf(req) }, kind, it, false, new URL(req.url, "http://x").searchParams.get("e")?.slice(0, 200) || null, allTags(), await extraOf(it)));
  }

  // Import d'un fichier Markdown (corps brut) depuis la liste : toujours créé en brouillon
  if (slug === "import") {
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    const raw = (await readBody(req, 400_000)).toString("utf8").replace(/^﻿/, "");
    let name = "";
    try { name = decodeURIComponent(String(req.headers["x-filename"] || "")).replace(/\.[^.]+$/, ""); } catch { /* nom illisible */ }
    let it;
    try { it = parse(raw, slugify(name) || "import", kind); }
    catch {
      // Markdown sans en-tête : le premier titre « # » devient le titre
      const h = raw.match(/^#\s+(.+)$/m);
      it = { title: (h ? h[1] : name || "Document importé").slice(0, 200), body: h ? raw.replace(h[0], "").trim() : raw.trim(), date: todayParis(), tags: [], description: "", series: "", order: 99, comments: true };
    }
    let base = slugify(name) || slugify(it.title) || "import", out = base, n = 2;
    while (RESERVED.has(out) || readItem(kind, out)) out = `${base}-${n++}`;
    try { saveItem(kind, { ...itemToForm({ ...it, slug: out }), slug: out, draft: true }); }
    catch (e) { return json(res, 400, { error: e.message }); }
    await audit(s.user.id, `${kind}_imported`, req, out);
    await rebuild();
    return json(res, 200, { url: `/admin/${kind}s/${out}?m=draft` });
  }

  if (slug === "bulk") { // actions groupées depuis la liste (brouillon, tag, suppression) ; une version précédente est conservée dans l'historique
    const p = new URLSearchParams((await readBody(req, 100_000)).toString("utf8")), g = Object.fromEntries(p);
    if (!csrfOk(req, s, g)) return badCsrf(res, `/admin/${kind}s`);
    const act = ["draft", "tag", "delete"].includes(g.act) ? g.act : "", tag = String(g.tag || "").replace(/[\s,]+/g, " ").trim().slice(0, 40);
    const slugs = [...new Set(p.getAll("ids"))].filter((x) => /^[a-z0-9-]{1,80}$/.test(x) && readItem(kind, x)).slice(0, 100);
    if (!act || !slugs.length || (act === "tag" && !tag)) return redirect(res, `/admin/${kind}s`);
    for (const x of slugs) {
      const it = readItem(kind, x); snapshot(kind, x);
      if (act === "delete") deleteItem(kind, x);
      else if (act === "draft") { if (!it.draft) saveItem(kind, { ...itemToForm(it), draft: true }); }
      else if (!it.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) saveItem(kind, { ...itemToForm(it), draft: it.draft, tags: [...it.tags, tag].join(", ") });
    }
    await audit(s.user.id, `${kind}_bulk_${act}`, req, `${slugs.length} élément(s)`);
    await rebuild(); return redirect(res, `/admin/${kind}s?m=bulk`);
  }
  const f = await form(req, 400_000);
  if (!csrfOk(req, s, f)) return badCsrf(res);
  if (action === "delete") { snapshot(kind, slug); deleteItem(kind, slug); await audit(s.user.id, `${kind}_deleted`, req, slug); await rebuild(); return redirect(res, `/admin/${kind}s?m=deleted`); }
  if (action === "translate" && kind === "post") { // traduction d'une langue activée : générer (modèle de langage), enregistrer, supprimer
    const it = readItem("post", slug); if (!it) return redirect(res, "/admin/posts");
    const cfgL = getLangConfig(), lang = cfgL.enabled.includes(f.lang) ? f.lang : null;
    if (!lang) return redirect(res, "/admin/langues");
    const back = (m) => redirect(res, `/admin/posts/${slug}/translate?lang=${lang}&m=${m}`);
    const fail = (e) => redirect(res, `/admin/posts/${slug}/translate?lang=${lang}&e=${encodeURIComponent(String(e.message).slice(0, 200))}`);
    if (f.op === "restore") {
      try { restoreTranslation(slug, lang); trMarkManual(slug, lang, it); } catch (e) { return await fail(e); }
      await audit(s.user.id, "translation_restored", req, `${slug} ${lang}`); await rebuild(); return back("tr-restored");
    }
    if (f.op === "delete") { keepTranslation(slug, lang); deleteTranslation(slug, lang); trForget(slug, lang); await audit(s.user.id, "translation_deleted", req, `${slug} ${lang}`); await rebuild(); return back("tr-deleted"); }
    if (f.op === "generate") {
      if (limited(`tr:${s.user.id}`, 20, 3600_000)) return back("tr-limit");
      keepTranslation(slug, lang);
      try { await trGenerate(slug, lang, { publish: false, auto: false }); } catch (e) { return await fail(e); }
      await audit(s.user.id, "translation_generated", req, `${slug} ${lang}`);
      return back("tr-generated");
    }
    try { saveTranslation(slug, { title: f.title, description: f.description, body: f.body, date: it.date, draft: f.publish !== "1" }, lang); trMarkManual(slug, lang, it); }
    catch (e) { return await fail(e); }
    await audit(s.user.id, f.publish === "1" ? "translation_published" : "translation_saved", req, `${slug} ${lang}`);
    await rebuild();
    return back("tr-saved");
  }
  if (action === "notes") { // remarques de relecture : marquer comme traitée / supprimer
    const id = Number(f.id);
    if (f.op === "delete") await db.prepare("DELETE FROM review_notes WHERE id = ? AND slug = ?").run(id, slug);
    else await db.prepare("UPDATE review_notes SET done = 1 - done WHERE id = ? AND slug = ?").run(id, slug);
    return redirect(res, `/admin/${kind}s/${slug}`);
  }
  if (action === "duplicate") {
    const it = readItem(kind, slug); if (!it) return redirect(res, `/admin/${kind}s`);
    const copy = uniqueSlug(kind, slug);
    saveItem(kind, { ...itemToForm(it), slug: copy, title: `${it.title} (copie)`, seo: { ...it.seo, keyword: "", canonical: "" }, pinned: "", start: "", changes: [], date: kind === "post" ? todayParis() : it.date, draft: true });
    await audit(s.user.id, `${kind}_duplicated`, req, `${slug} -> ${copy}`);
    await rebuild();
    return redirect(res, `/admin/${kind}s/${copy}?m=draft`);
  }
  if (action === "relecture") {
    if (kind !== "post" || !readItem("post", slug)) return redirect(res, `/admin/${kind}s`);
    const all = previewsFile();
    if (all[slug]) removePreview(all, slug); else createPreview(all, slug);
    await audit(s.user.id, all[slug] ? "review_link_created" : "review_link_removed", req, slug);
    await rebuild();
    return redirect(res, `/admin/${kind}s/${slug}?m=${all[slug] ? "review" : "reviewoff"}`);
  }
  if (slug === "save") {
    // « Prévisualiser » : enregistre sans changer le statut (brouillon ou programmé), puis ouvre le lien de relecture
    const cur = f.action === "preview" && kind === "post" && f.isNew !== "1" ? readItem(kind, f.slug || "") : null;
    const data = { ...f, draft: cur ? cur.draft : f.action !== "publish", comments: f.comments_off !== "1" };
    // Panneau SEO absent du formulaire (plugin désactivé) : on conserve les champs SEO déjà enregistrés au lieu de les effacer
    if (!("seo_keyword" in f) && f.isNew !== "1") { const before = readItem(kind, f.slug || ""); if (before) data.seo = before.seo; }
    if (kind === "post") { // journal des mises à jour visibles : on conserve l'existant et on ajoute la note saisie
      const before = f.isNew === "1" ? null : readItem(kind, f.slug || ""), note = String(f.change_note || "").replace(/\s+/g, " ").trim().slice(0, 200);
      data.changes = [...(before?.changes || []), ...(note ? [[todayParis(), note]] : [])];
    }
    try {
      if (f.isNew === "1" && readItem(kind, f.slug || "")) throw new Error("Cette adresse (slug) existe déjà.");
      snapshot(kind, f.slug || "");
      const saved = saveItem(kind, data);
      if (cur) {
        const all = previewsFile();
        if (!all[saved]) createPreview(all, saved);
        await audit(s.user.id, "post_preview_saved", req, saved);
        await db.prepare("DELETE FROM drafts WHERE user_id = ? AND \"key\" IN (?, ?)").run(s.user.id, `${kind}:new`, `${kind}:${saved}`);
        const r = await rebuild();
        if (!r.ok) return redirect(res, `/admin/posts/${saved}?e=${encodeURIComponent("Aperçu indisponible : la génération du site a échoué.")}`);
        return redirect(res, `/relecture/${previewsFile()[saved]}/`);
      }
      await db.prepare("DELETE FROM drafts WHERE user_id = ? AND \"key\" IN (?, ?)").run(s.user.id, `${kind}:new`, `${kind}:${saved}`);
      const scheduled = kind === "post" && !data.draft && isFuture(data.date, data.time);
      await audit(s.user.id, `${kind}_${data.draft ? "draft_saved" : scheduled ? "scheduled" : "published"}`, req, saved);
      await rebuild();
      if (!data.draft && !scheduled) XP.emit("content.published", { kind, slug: saved, title: String(data.title || "").slice(0, 200), url: `${SITE_URL}/${saved}/`, date: String(data.date || "") });   // plugins tiers qui l'ont demandé (permission « events »)
      return redirect(res, `/admin/${kind}s/${saved}?m=${data.draft ? "draft" : scheduled ? "scheduled" : "saved"}`);
    } catch (e) {
      return send(res, 400, V.editPage(ctx, kind, { ...blank, ...data, tags: String(f.tags || "").split(",").map((t) => t.trim()).filter(Boolean) }, f.isNew === "1", e.message, allTags(), await extraOf(blank)));
    }
  }
  send(res, 404, V.simplePage("Introuvable", "Action inconnue."));
}

// ---------- Commentaires ----------
// Prévient l'auteur d'un commentaire (s'il l'a demandé en renseignant son e-mail) qu'une réponse a été publiée
const stopToken = (id) => A.hmacId(`stop:${id}`).slice(0, 32);
function notifyReply(target, reply) {
  if (!target?.notify || !target.email || (reply.email && reply.email.toLowerCase() === target.email.toLowerCase())) return;
  const post = readItem("post", target.slug);
  if (!post) return;
  sendMail({ to: target.email, ...T.replyMail({ postTitle: post.title, replyUrl: `${SITE_URL}/${target.slug}/#c${reply.id}`, name: reply.name, body: reply.body, stopUrl: `${SITE_URL}/api/stop-notify?c=${target.id}&t=${stopToken(target.id)}` }) });
}
async function handleComments(req, res, id, action) {
  const s = await gate(req, res); if (!s) return;
  const ctx = await ctxOf(s);
  if (req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams;
    const status = ["pending", "approved", "spam"].includes(q.get("s")) ? q.get("s") : "all", term = String(q.get("q") || "").trim().slice(0, 80), page = Math.max(1, clampInt(q.get("p"), 1, 10_000, 1)), per = 30;
    const where = [], args = [];
    if (status !== "all") { where.push("status = ?"); args.push(status); }
    if (term) {
      const like = "%" + term.replace(/[%_!]/g, (c) => "!" + c) + "%";
      where.push("(name LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!' OR email LIKE ? ESCAPE '!' OR slug LIKE ? ESCAPE '!')");
      args.push(like, like, like, like);
    }
    const w = where.length ? "WHERE " + where.join(" AND ") : "";
    const total = (await db.prepare("SELECT COUNT(*) n FROM comments " + w).get(...args)).n;
    const rows = await db.prepare("SELECT * FROM comments " + w + " ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ? OFFSET ?").all(...args, per, (page - 1) * per);
    const counts = Object.fromEntries((await db.prepare("SELECT status, COUNT(*) n FROM comments GROUP BY status").all()).map((r) => [r.status, r.n]));
    return send(res, 200, V.commentsPage({ ...ctx, msg: msgOf(req) }, rows, { status, term, page, pages: Math.max(1, Math.ceil(total / per)), total, counts }));
  }
  if (id === "bulk") {
    const p = new URLSearchParams((await readBody(req, 20_000)).toString("utf8"));
    if (!csrfOk(req, s, Object.fromEntries(p))) return badCsrf(res, "/admin/comments");
    const ids = [...new Set(p.getAll("ids").map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100), act = p.get("act");
    if (act === "purge") {
      const n = (await db.prepare("DELETE FROM comments WHERE status = 'spam'").run()).changes;
      await audit(s.user.id, "comment_spam_purged", req, String(n));
      return redirect(res, "/admin/comments?s=spam&m=deleted");
    }
    if (!ids.length || !["approve", "delete", "spam"].includes(act)) return redirect(res, "/admin/comments");
    let touched = 0;
    for (const cid of ids) {
      const c = await db.prepare("SELECT * FROM comments WHERE id = ?").get(cid);
      if (!c) continue;
      if (act === "approve") {
        if (c.status === "approved") continue;
        await db.prepare("UPDATE comments SET status = 'approved' WHERE id = ?").run(cid); touched++;
        if (c.status === "pending") notifyApproved(c);
        if (c.parent_id) { const par = await db.prepare("SELECT * FROM comments WHERE id = ?").get(c.parent_id); if (par) notifyReply(par, c); }
      } else if (act === "spam") {
        await setTree(cid, "spam");
        if (c.status === "approved") touched++;
      } else { await delTree(cid); touched++; }
    }
    await audit(s.user.id, "comment_bulk_" + act, req, ids.join(","));
    if (touched) await rebuild();
    return redirect(res, "/admin/comments?m=" + (act === "delete" ? "deleted" : "approved"));
  }
  const f = await form(req, 6_000);
  if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/comments");
  const c = await db.prepare("SELECT * FROM comments WHERE id = ?").get(Number(id));
  if (!c) return redirect(res, "/admin/comments");
  if (action === "reply") {
    const body = String(f.body || "").replace(/\r\n/g, "\n").trim();
    if (body.length < 2 || body.length > 2000) return redirect(res, "/admin/comments");
    const root = await parentFor(c);
    await db.prepare("UPDATE comments SET status = 'approved' WHERE id = ?").run(c.id);
    const { lastInsertRowid } = await db.prepare("INSERT INTO comments (slug, name, body, status, created_at, parent_id, is_author) VALUES (?, ?, ?, 'approved', ?, ?, 1)").run(c.slug, s.user.name || "Auteur", body, now(), root);
    notifyReply(c, { id: Number(lastInsertRowid), name: s.user.name || "Auteur", body, email: null });
  } else if (action === "spam") {
    await setTree(c.id, "spam");
  } else if (action === "edit") {
    const body = String(f.body || "").replace(/\r\n/g, "\n").trim(), name = String(f.name || "").replace(/\s+/g, " ").trim();
    if (body.length < 2 || body.length > 2000 || !name || name.length > 60) return redirect(res, "/admin/comments");
    await db.prepare("UPDATE comments SET body = ?, name = ? WHERE id = ?").run(body, name, c.id);
  } else if (action === "approve") {
    await db.prepare("UPDATE comments SET status = 'approved' WHERE id = ?").run(c.id);
    if (c.status === "pending") notifyApproved(c);
    if (c.parent_id && c.status === "pending") { const parent = await db.prepare("SELECT * FROM comments WHERE id = ?").get(c.parent_id); if (parent) notifyReply(parent, c); }
  } else await delTree(c.id);
  await audit(s.user.id, "comment_" + action, req, String(c.id));
  if ((action !== "delete" && action !== "spam") || c.status === "approved") await rebuild();
  redirect(res, "/admin/comments?m=" + (action === "delete" ? "deleted" : action === "edit" ? "saved" : "approved"));
}

// Liens de modération signés envoyés à l'administrateur : le GET affiche une confirmation, seule la requête POST agit
const modToken = (id, act) => A.hmacId(`mod:${id}:${act}`).slice(0, 40);
const modLinks = (id) => ({ approveUrl: `${SITE_URL}/api/moderate?c=${id}&a=approve&t=${modToken(id, "approve")}`, spamUrl: `${SITE_URL}/api/moderate?c=${id}&a=spam&t=${modToken(id, "spam")}`, deleteUrl: `${SITE_URL}/api/moderate?c=${id}&a=delete&t=${modToken(id, "delete")}` });
async function handleModerate(req, res, url) {
  const ip = clientIp(req);
  if (limited(`mod:${ip}`, 20, 3600_000)) return send(res, 429, V.simplePage("Trop de requêtes", "Réessayez plus tard.", ["/", "Retour"]));
  const f = req.method === "POST" ? await form(req, 1_000) : Object.fromEntries(url.searchParams);
  const id = Number(f.c), act = String(f.a || ""), t = String(f.t || "");
  const bad = () => send(res, 400, V.simplePage("Lien invalide", "Ce lien de modération est invalide ou expiré.", ["/", "Retour"]));
  if (!Number.isInteger(id) || !["approve", "spam", "delete"].includes(act) || !A.safeEqual(modToken(id, act), t)) return bad();
  const c = await db.prepare("SELECT * FROM comments WHERE id = ?").get(id);
  if (!c) return send(res, 200, V.simplePage("Déjà traité", "Ce commentaire n'existe plus.", ["/", "Retour"]));
  if (req.method !== "POST") return send(res, 200, V.moderatePage({ id, act, token: t, name: c.name, body: c.body, slug: c.slug }));
  if (act === "approve") {
    await db.prepare("UPDATE comments SET status = 'approved' WHERE id = ?").run(id);
    if (c.status === "pending") notifyApproved(c);
    if (c.parent_id && c.status === "pending") { const par = await db.prepare("SELECT * FROM comments WHERE id = ?").get(c.parent_id); if (par) notifyReply(par, c); }
  } else if (act === "spam") await setTree(id, "spam");
  else await delTree(id);
  await db.prepare("INSERT INTO audit (user_id, event, ip, detail, ts) VALUES (NULL, ?, ?, ?, ?)").run(`comment_${act}_mail`, ip, String(id), now());
  if (act === "approve" || c.status === "approved") await rebuild();
  return send(res, 200, V.simplePage("Fait", act === "approve" ? "Commentaire approuvé et publié." : act === "spam" ? "Commentaire marqué comme spam." : "Commentaire supprimé.", ["/", "Retour"]));
}

// Fils de discussion : 4 niveaux au maximum
const MAX_DEPTH = 3;
const depthOf = async (id) => { let d = 0, cur = await db.prepare("SELECT parent_id FROM comments WHERE id = ?").get(id); while (cur?.parent_id && d < 20) { d++; cur = await db.prepare("SELECT parent_id FROM comments WHERE id = ?").get(cur.parent_id); } return d; };
const parentFor = async (target) => ((await depthOf(target.id)) >= MAX_DEPTH ? target.parent_id : target.id);
// Un commentaire et toutes ses réponses. Parcours niveau par niveau (la profondeur est plafonnée) : portable sur SQLite, PostgreSQL et MySQL.
const treeIds = async (id) => {
  const ids = [Number(id)]; let level = [Number(id)];
  for (let d = 0; level.length && d < 50; d++) {
    const kids = (await db.prepare(`SELECT id FROM comments WHERE parent_id IN (${level.map(() => "?").join(",")})`).all(...level)).map((r) => Number(r.id)).filter((k) => !ids.includes(k));
    ids.push(...kids); level = kids;
  }
  return ids;
};
const inList = (ids) => ids.map(() => "?").join(",");
const delTree = async (id) => { const ids = await treeIds(id); return db.prepare(`DELETE FROM comments WHERE id IN (${inList(ids)})`).run(...ids); };
const setTree = async (id, status) => { const ids = await treeIds(id); return db.prepare(`UPDATE comments SET status = ? WHERE id IN (${inList(ids)})`).run(status, ...ids); };

// Relance : le lecteur est prévenu quand son commentaire est publié (si e-mail + case « me prévenir » cochée)
function notifyApproved(c) {
  if (!c?.email || !c.notify || c.is_author) return;
  const post = readItem("post", c.slug);
  if (!post) return;
  sendMail({ to: c.email, ...T.approvedMail({ postTitle: post.title, url: `${SITE_URL}/${c.slug}/#c${c.id}`, body: c.body, stopUrl: `${SITE_URL}/api/stop-notify?c=${c.id}&t=${stopToken(c.id)}` }) });
}

// reCAPTCHA v3 : jeton vérifié côté serveur (score, action et nom d'hôte). Toute erreur = refus.
async function recaptchaOk(token, minScore, action = "comment") {
  const secret = readSecrets().recaptcha;
  if (!secret || !token || token.length > 4096) return false;
  try {
    const r = await fetch("https://www.google.com/recaptcha/api/siteverify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    return j.success === true && j.action === action && Number(j.score) >= minScore && j.hostname === new URL(SITE_URL).hostname;
  } catch { return false; }
}
async function handlePublicComment(req, res) {
  const f = await form(req, 10_000), ip = clientIp(req);
  const done = (title, txt, slug) => send(res, 200, V.simplePage(title, txt, [slug ? `/${slug}/#comments` : "/", "Retour à l'article"]));
  if (f.website) return done("Merci", "Commentaire reçu."); // honeypot : on ne renseigne pas les bots
  if (limited(`c:${ip}`, 5, 3600_000)) return send(res, 429, V.simplePage("Trop de commentaires", "Réessayez plus tard.", ["/", "Retour"]));
  const slug = String(f.slug || ""), post = readItem("post", slug);
  const name = String(f.name || "").replace(/\s+/g, " ").trim(), body = String(f.body || "").replace(/\r\n/g, "\n").trim();
  const email = String(f.email || "").trim();
  const site = getSite();
  const closeDays = Number(site.comments?.closeAfterDays || 0);
  if (post && closeDays && (Date.parse(todayParis()) - Date.parse(post.date)) / 864e5 > closeDays) return send(res, 400, V.simplePage("Commentaires fermés", "Les commentaires sont fermés pour cet article.", [`/${slug}/`, "Retour à l'article"]));
  if (!post || post.draft || post.scheduled || !post.comments) return send(res, 400, V.simplePage("Erreur", "Les commentaires ne sont pas disponibles pour cet article.", ["/", "Retour"]));
  if (!name || name.length > 60 || body.length < 3 || body.length > 2000 || (email && (email.length > 120 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))))
    return send(res, 400, V.simplePage("Commentaire invalide", "Vérifiez le nom, l'e-mail et la longueur du message.", [`/${slug}/#comments`, "Retour"]));
  if ((body.match(/https?:\/\//gi) || []).length > 2) return done("Merci", "Commentaire reçu, il sera modéré.", slug);
  const lower = `${name} ${body}`.toLowerCase();
  if ((site.comments?.banned || []).some((w) => lower.includes(w))) return done("Merci", "Commentaire reçu, il sera modéré.", slug);
  if ((await db.prepare("SELECT 1 FROM comments WHERE slug = ? AND body = ?").get(slug, body))) return done("Merci", "Commentaire déjà reçu.", slug);
  if ((await db.prepare("SELECT 1 FROM comments WHERE body = ? AND created_at > ?").get(body, now() - 86400))) return done("Merci", "Commentaire déjà reçu.", slug); // même texte déjà posté ailleurs : spam en série
  // Seul un commentaire bien formé arrive ici : reCAPTCHA, puis quota global (il ne compte que les envois valides, un robot ne peut donc pas l'épuiser)
  if (site.recaptcha?.enabled && !(await recaptchaOk(String(f["g-recaptcha-response"] || ""), site.recaptcha.minScore ?? 0.5)))
    return send(res, 400, V.simplePage("Vérification anti-spam échouée", "Le contrôle reCAPTCHA n'a pas abouti. Rechargez la page et réessayez.", [`/${slug}/#comments`, "Retour"]));
  if (limited("c:global", 60, 3600_000)) return send(res, 429, V.simplePage("Trop de commentaires", "Réessayez plus tard.", ["/", "Retour"]));

  let parent = null;
  if (f.parent) {
    const p = await db.prepare("SELECT id, parent_id FROM comments WHERE id = ? AND slug = ? AND status = 'approved'").get(Number(f.parent), slug);
    if (p) parent = await parentFor(p); // jusqu'à 4 niveaux (profondeur 0 à 3), au-delà la réponse est rattachée au niveau 3
  }
  // Lecteur déjà approuvé (même e-mail) : publication directe si l'option est activée
  const rule = email ? (await db.prepare("SELECT rule FROM reader_rules WHERE email = ?").get(email.toLowerCase()))?.rule : null;
  const trusted = rule === "trusted" || Boolean(site.comments?.autoApprove && email && rule !== "blocked" && (await db.prepare("SELECT 1 FROM comments WHERE lower(email) = ? AND status = 'approved' AND is_author = 0").get(email.toLowerCase())));
  const { lastInsertRowid } = await db.prepare("INSERT INTO comments (slug, name, email, body, created_at, ip_hash, parent_id, notify, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(slug, name, email || null, body, now(), A.hmacId(ip), parent, f.notify === "1" && email ? 1 : 0, trusted ? "approved" : rule === "blocked" ? "spam" : "pending");
  if (rule !== "blocked") sendMail({ to: NOTIFY, ...T.commentMail({ postTitle: post.title, postUrl: `${SITE_URL}/${slug}/`, name, body, moderateUrl: `${SITE_URL}/admin/comments`, ...modLinks(Number(lastInsertRowid)) }) });
  if (trusted) {
    if (parent) { const p = await db.prepare("SELECT * FROM comments WHERE id = ?").get(parent); if (p) notifyReply(p, { id: Number(lastInsertRowid), name, body, email }); }
    await rebuild();
    return done("Merci", "Votre commentaire a été publié.", slug);
  }
  done("Merci", "Votre commentaire a été reçu. Il sera publié après modération.", slug);
}

// ---------- Médias ----------
async function handleMedia(req, res, sub, name) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "media" };
  if (sub === "file") {
    if (!MEDIA_RE.test(name || "") || !existsSync(join(MEDIA_DIR, name))) return text(res, 404, "Introuvable");
    res.writeHead(200, { ...head(), "content-type": IMG[extname(name).slice(1)], "cache-control": "private, max-age=300" });
    return res.end(readFileSync(join(MEDIA_DIR, name)));
  }
  if (!sub) {
    // Pas de doublon dans la médiathèque : fusion automatique (références réécrites) à chaque ouverture
    if (dedupeMedia() > 0) { await rebuild(); return redirect(res, "/admin/media?m=dedup"); }
  }
  if (!sub) {
    const q = new URL(req.url, "http://x").searchParams, usage = mediaUsage(), all = listMedia();
    const filter = ["used", "unused"].includes(q.get("f")) ? q.get("f") : "all", term = String(q.get("q") || "").trim().toLowerCase().slice(0, 80), order = ["old", "name", "size"].includes(q.get("o")) ? q.get("o") : "recent";
    const unusedList = all.filter((m) => !(usage.get(m.name) || []).length);
    const total = { n: all.length, bytes: all.reduce((s, m) => s + m.size, 0), unused: unusedList.length, unusedBytes: unusedList.reduce((s, m) => s + m.size, 0) };
    let list = all.filter((m) => (filter === "all" || (filter === "used") === Boolean((usage.get(m.name) || []).length)) && (!term || m.name.toLowerCase().includes(term) || String(m.alt || "").toLowerCase().includes(term)));
    list = order === "old" ? [...list].reverse() : order === "name" ? [...list].sort((x, y) => x.name.localeCompare(y.name)) : order === "size" ? [...list].sort((x, y) => y.size - x.size) : list;
    const PER = 30, pages = Math.max(1, Math.ceil(list.length / PER)), page = Math.min(pages, clampInt(q.get("p"), 1, 10000, 1));
    return send(res, 200, V.mediaPage({ ...ctx, msg: msgOf(req) }, list.slice((page - 1) * PER, page * PER), usage, { filter, q: term, order, total, page, pages }));
  }
  if (sub === "bulk-delete") { // suppression groupée (JSON : { names: [...] }), mêmes règles que la suppression unitaire
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    let names; try { names = JSON.parse((await readBody(req, 20_000)).toString("utf8")).names; } catch { return json(res, 400, { error: "requête invalide" }); }
    names = [...new Set((Array.isArray(names) ? names : []).map(String))].filter((n) => MEDIA_RE.test(n) && existsSync(join(MEDIA_DIR, n))).slice(0, 200);
    if (!names.length) return json(res, 400, { error: "aucune image" });
    const usage = mediaUsage();
    for (const n of names) { if ((usage.get(n) || []).length) stripRefs(n); deleteMedia(n); }
    const gone = new Set(names);
    writeJson("albums.json", getAlbums().map((a) => ({ ...a, images: (a.images || []).filter((n) => !gone.has(n)) })).filter((a) => a.images.length));
    await audit(s.user.id, "media_bulk_deleted", req, String(names.length));
    await rebuild();
    return json(res, 200, { deleted: names.length });
  }
  if (sub === "regenerate") {
    if (!csrfOk(req, s, await form(req, 1_000))) return badCsrf(res, "/admin/media");
    if (s.user.role !== "admin") return text(res, 403, "Réservé aux administrateurs");
    const n = await regenerateVariants();
    await audit(s.user.id, "media_regenerated", req, String(n));
    await rebuild();
    return redirect(res, "/admin/media?m=regenerated");
  }
  if (sub === "purge-unused") {
    if (!csrfOk(req, s, await form(req, 1_000))) return badCsrf(res, "/admin/media");
    const usage = mediaUsage(); let n = 0;
    for (const m of listMedia()) if (!(usage.get(m.name) || []).length) { deleteMedia(m.name); n++; }
    await audit(s.user.id, "media_purged_unused", req, String(n));
    if (n) await rebuild();
    return redirect(res, "/admin/media?m=purged");
  }
  if (sub === "localize") {
    if (!csrfOk(req, s, null)) return text(res, 403, "CSRF");
    const src = (await readBody(req, 400_000)).toString("utf8");
    const LINE_IMG = /^[ \t]*(https:\/\/\S+?\.(?:png|jpe?g|webp|gif)(?:\?\S*)?)[ \t]*$/gim; // adresse d'image seule sur sa ligne
    const urls = [...new Set([...[...src.matchAll(/!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/g)].map((m) => m[2]), ...[...src.matchAll(LINE_IMG)].map((m) => m[1])])].slice(0, 15);
    const done = new Map();
    let out = src; const failed = []; let ok = 0;
    for (const url of urls) {
      try {
        const buf = await fetchImage(url), kind = sniff(buf);
        if (!kind) throw new Error("format non supporté");
        let base = "image";
        try { base = slugify(decodeURIComponent(new URL(url).pathname.split("/").pop() || "").replace(/\.[^.]+$/, "")).slice(0, 40) || "image"; } catch { /* nom illisible */ }
        base = `${base}-${A.randomToken().slice(0, 5).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
        const img = await processUpload(buf, kind, base);
        out = out.split(`](${url})`).join(`](${img.url})`);
        done.set(url, img.url);
        ok++;
      } catch (e) { failed.push(`${new URL(url).hostname} : ${String(e.message).slice(0, 80)}`); }
    }
    out = out.replace(LINE_IMG, (all, u) => (done.has(u) ? `![](${done.get(u)})` : all));
    await audit(s.user.id, "media_localized", req, `${ok}/${urls.length}`);
    if (ok) await rebuild();
    return json(res, 200, { body: out, ok, total: urls.length, failed });
  }
  if (sub === "upload") {
    if (!csrfOk(req, s, null)) return text(res, 403, "CSRF");
    const buf = await readBody(req, MAX_UPLOAD), kind = sniff(buf);
    if (!kind) return text(res, 400, "Format non supporté (PNG, JPEG, WebP ou GIF).");
    let base = "image";
    try { base = slugify(decodeURIComponent(String(req.headers["x-filename"] || "")).replace(/\.[^.]+$/, "")).slice(0, 40) || "image"; } catch { /* nom illisible */ }
    base = `${base}-${A.randomToken().slice(0, 5).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
    let out;
    try { out = await processUpload(buf, kind, base); }
    catch (e) { console.error("[media]", e.message); return text(res, 400, "Image illisible ou trop grande (40 mégapixels max)."); }
    await audit(s.user.id, "media_uploaded", req, `${out.name} ${out.w}x${out.h}`);
    await rebuild(); // l'image est servie par le site public : on republie pour qu'elle soit visible dans l'aperçu
    return json(res, 200, out);
  }
  if (sub === "delete" || sub === "alt") {
    const f = await form(req, 2_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/media");
    if (!MEDIA_RE.test(name || "") || !existsSync(join(MEDIA_DIR, name))) return redirect(res, "/admin/media");
    if (sub === "alt") { setAlt(name, f.alt || ""); await audit(s.user.id, "media_alt", req, name); await rebuild(); return redirect(res, "/admin/media?m=alt"); }
    // Image utilisée : on la retire aussi des articles, pages, albums, réglages et widgets (pas d'image cassée)
    const used = mediaUsage().get(name) || [];
    if (used.length) stripRefs(name);
    deleteMedia(name);
    // retire l'image des albums
    const albums = getAlbums().map((a) => ({ ...a, images: (a.images || []).filter((n) => n !== name) })).filter((a) => a.images.length);
    writeJson("albums.json", albums);
    await audit(s.user.id, "media_deleted", req, name + (used.length ? " (retirée de " + used.map((r) => r.kind + ":" + r.slug).join(", ") + ")" : ""));
    await rebuild();
    return redirect(res, "/admin/media?m=deleted");
  }
  text(res, 404, "Introuvable");
}

// ---------- Albums ----------
async function handleAlbums(req, res, slug, action) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "albums" };
  const albums = getAlbums();
  const media = listMedia();
  if (req.method === "GET") {
    if (!slug) return send(res, 200, V.albumsPage({ ...ctx, msg: msgOf(req) }, albums));
    if (slug === "new") return send(res, 200, V.albumEditPage(ctx, { slug: "", title: "", description: "", images: [], cover: "" }, true, media));
    const a = albums.find((x) => x.slug === slug);
    return a ? send(res, 200, V.albumEditPage({ ...ctx, msg: msgOf(req) }, a, false, media)) : send(res, 404, V.simplePage("Introuvable", "Album inconnu.", ["/admin/albums", "Retour"]));
  }
  const f = await form(req, 30_000);
  if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/albums");
  if (action === "delete") {
    writeJson("albums.json", albums.filter((a) => a.slug !== slug));
    await audit(s.user.id, "album_deleted", req, slug); await rebuild();
    return redirect(res, "/admin/albums?m=deleted");
  }
  if (slug === "save") {
    const images = [...new Set(String(f.images || "").split(/\r?\n/).map((x) => x.trim()).filter((n) => MEDIA_RE.test(n) && existsSync(join(MEDIA_DIR, n))))].slice(0, 200);
    const a = { slug: String(f.slug || "").trim(), title: String(f.title || "").replace(/\s+/g, " ").trim(), description: String(f.description || "").replace(/\s+/g, " ").trim().slice(0, 300), images, cover: images.includes(f.cover) ? f.cover : images[0] || "", layout: ["grid", "mosaic", "large"].includes(f.layout) ? f.layout : "grid", captions: {} };
    try {
      const caps = JSON.parse(String(f.captions || "{}"));
      if (caps && typeof caps === "object" && !Array.isArray(caps)) for (const n of images) if (typeof caps[n] === "string" && caps[n].trim()) a.captions[n] = caps[n].replace(/\s+/g, " ").trim().slice(0, 140);
    } catch { /* légendes ignorées si le JSON est invalide */ }
    try {
      if (!SLUG_RE.test(a.slug) || RESERVED.has(a.slug) || a.slug.length > 80) throw new Error("Adresse invalide : utilisez a-z, 0-9 et des tirets.");
      if (!a.title || a.title.length > 80) throw new Error("Titre requis (80 caractères max).");
      if (!images.length) throw new Error("Ajoutez au moins une image à l'album.");
      if (f.isNew === "1" && albums.some((x) => x.slug === a.slug)) throw new Error("Cet album existe déjà.");
      writeJson("albums.json", f.isNew === "1" ? [...albums, a] : albums.map((x) => (x.slug === a.slug ? a : x)));
      await audit(s.user.id, "album_saved", req, a.slug); await rebuild();
      return redirect(res, `/admin/albums/${a.slug}?m=saved`);
    } catch (e) {
      return send(res, 400, V.albumEditPage(ctx, a, f.isNew === "1", media, e.message));
    }
  }
  send(res, 404, V.simplePage("Introuvable", "Action inconnue."));
}

// ---------- Newsletter ----------
const unsubToken = (email) => A.hmacId(`unsub:${email.toLowerCase()}`).slice(0, 32);
const unsubUrl = (email) => `${SITE_URL}/api/unsubscribe?e=${encodeURIComponent(email)}&t=${unsubToken(email)}`;
const sendIssue = (post, email) => sendMail({
  to: email, ...T.newsletterMail({ post, unsubscribeUrl: unsubUrl(email), pixelUrl: `${SITE_URL}/api/o?s=${post.slug}` }),
  headers: { "List-Unsubscribe": `<${unsubUrl(email)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
});
let sending = false, confirming = false;
// Destinataires : abonnés confirmés dont les sujets choisis (vide = tous) recoupent les tags de l'article, sauf envoi « à tous »
const audience = async (post, everyone = false) => {
  const ts = new Set(post.tags.map((t) => slugify(t)).filter(Boolean));
  return (await db.prepare("SELECT email, interests FROM subscribers WHERE status = 'active'").all()).filter((r) => everyone || !r.interests || r.interests.split(",").some((i) => ts.has(i))).map((r) => r.email);
};
async function runIssue(post, emails) {
  sending = true;
  let ok = 0;
  try { for (const e of emails) { if (await sendIssue(post, e)) ok++; await sleep(1500); } }
  finally { await db.prepare("UPDATE newsletters SET sent_count = ?, status = 'sent' WHERE slug = ?").run(ok, post.slug); sending = false; }
}
// Envois programmés : vérifiés chaque minute
async function startDueIssue() {
  if (sending) return;
  const due = await db.prepare("SELECT slug, everyone FROM newsletters WHERE status = 'scheduled' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1").get(now());
  if (!due) return;
  const post = readItem("post", due.slug);
  if (!post || post.draft || post.scheduled) { await db.prepare("DELETE FROM newsletters WHERE slug = ?").run(due.slug); return; } // article retiré : envoi annulé
  const emails = await audience(post, Boolean(due.everyone));
  // Prise de possession atomique : si un autre passage a déjà pris cet envoi, on s'arrête (aucun double envoi).
  if (!(await db.prepare("UPDATE newsletters SET status = 'sending', sent_at = ? WHERE slug = ? AND status = 'scheduled'").run(now(), due.slug)).changes) return;
  runIssue(post, emails).catch((e) => console.error("[newsletter]", e.message));
}

// Newsletter automatique : article publié, option cochée, inchangé depuis 10 minutes, jamais envoyé, publié il y a moins de 3 jours
const SYSTEM_REQ = { socket: { remoteAddress: "système" }, headers: {} };
async function autoNewsletter() {
  if (sending) return;
  try {
    const today = todayParis(), floor = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
    for (const p of listItems("post")) {
      if (!p.autonews || p.draft || p.scheduled || p.date > today || p.date < floor) continue;
      if ((await db.prepare("SELECT 1 FROM newsletters WHERE slug = ?").get(p.slug))) continue;
      let calm = false; try { calm = Date.now() - statSync(join(ROOT, "posts", `${p.slug}.md`)).mtimeMs > 600_000; } catch { /* fichier absent */ }
      if (!calm) continue;
      const post = readItem("post", p.slug), emails = await audience(post, false);
      if (!(await db.prepare("INSERT OR IGNORE INTO newsletters (slug, sent_at, sent_count, status, everyone) VALUES (?, ?, 0, 'sending', 0)").run(p.slug, now())).changes) continue;   // déjà pris par un autre passage
      await audit(null, "newsletter_auto", SYSTEM_REQ, `${p.slug} : ${emails.length} destinataire(s)`);
      runIssue(post, emails).catch((e) => console.error("[newsletter auto]", e.message));
      return; // un seul envoi à la fois
    }
  } catch (e) { console.error("[newsletter auto]", e.message); }
}

// Rappel de partage : à la publication d'un article, un e-mail vous envoie les textes prêts à coller (rien n'est publié automatiquement sur les réseaux).
// Au tout premier passage, les articles déjà publiés sont simplement mémorisés.
const socialFile = join(DATA, "social-notified.json");
async function autoSocial() {
  try {
    const first = !existsSync(socialFile);
    const done = new Set(first ? [] : JSON.parse(readFileSync(socialFile, "utf8")));
    const today = todayParis(), floor = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
    let changed = first;
    for (const p of listItems("post")) {
      if (done.has(p.slug)) continue;
      if (first || p.date < floor) { done.add(p.slug); continue; }
      if (p.date > today) continue;
      let calm = false; try { calm = Date.now() - statSync(join(ROOT, "posts", `${p.slug}.md`)).mtimeMs > 600_000; } catch { /* fichier absent */ }
      if (!calm) continue;
      done.add(p.slug); changed = true;
      const url = `${SITE_URL}/${p.slug}/`, tags = p.tags.map((t) => t.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).slice(0, 4).map((t) => "#" + t).join(" ");
      const short = `${p.title.slice(0, 150)} ${url}${tags ? " " + tags : ""}`.slice(0, 280), long = [p.title, (p.description || p.excerpt || "").slice(0, 300), url, tags].filter(Boolean).join("\n\n");
      sendMail({ to: NOTIFY, subject: `Publié : ${p.title.slice(0, 70)} — textes à partager`, ...T.renderMail({ preheader: "Textes prêts à coller pour LinkedIn, Mastodon, X…", title: "Article publié", paragraphs: [`« ${p.title} » est en ligne : ${url}`, "Texte court (Mastodon, X) :", short, "Texte long (LinkedIn, Facebook) :", long], button: { label: "Ouvrir l'article", url }, footer: "Rappel automatique à chaque publication. Les mêmes textes sont dans l'éditeur, panneau « Partage sur les réseaux »." }) }).catch(() => {});
      await audit(null, "social_reminder", SYSTEM_REQ, p.slug);
    }
    if (changed) writeFileSync(socialFile, JSON.stringify([...done]));
  } catch (e) { console.error("[partage]", e.message); }
}

// Contrôle hebdomadaire des liens externes : résultat dans data/linkcheck.json, résumé par e-mail si des liens sont cassés
const linkFile = join(DATA, "linkcheck.json");
let linkRunning = false;
async function runLinkCheck(force = false) { // automatique seulement si l'option des Réglages est cochée ; le bouton manuel force le contrôle
  if (linkRunning || (!force && !getSite().linkCheck)) return; linkRunning = true;
  try {
    const found = new Map();
    for (const it of [...listItems("post"), ...listItems("page")]) {
      if (it.draft || it.scheduled) continue;
      for (const m of String(readItem(it.kind, it.slug)?.body || "").replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "").matchAll(/https:\/\/[^\s)>\]"'<]+/g)) {
        const u = m[0].replace(/[.,;:!?]+$/, ""); if (u.length > 300) continue;
        (found.get(u) || found.set(u, new Set()).get(u)).add(it.slug);
      }
    }
    const urls = [...found.keys()].filter((u) => !u.startsWith(SITE_ORIGIN + "/")).slice(0, 300), broken = [], soft = [];
    let i = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (i < urls.length) {
        const u = urls[i++], r = await checkUrl(u).catch((e) => ({ error: String(e.message).slice(0, 60) }));
        if (r.skip) continue;
        const entry = { url: u, pages: [...found.get(u)], why: r.error || `HTTP ${r.status}` };
        if (r.error || r.status === 404 || r.status === 410 || r.status >= 500) broken.push(entry);
        else if (r.status >= 400) soft.push(entry); // 401/403/429 : souvent un blocage des robots, à vérifier à la main
        await sleep(300);
      }
    }));
    const prev = (() => { try { return JSON.parse(readFileSync(linkFile, "utf8")); } catch { return {}; } })();
    const sig = broken.map((b) => b.url).sort().join("|");
    writeFileSync(linkFile, JSON.stringify({ at: Date.now(), total: urls.length, broken, soft, notified: sig === prev.notified ? prev.notified : (broken.length ? sig : "") }));
    if (broken.length && sig !== prev.notified) {
      await sendMail({ to: NOTIFY, subject: `${broken.length} lien(s) cassé(s) sur le blog`, ...T.renderMail({ preheader: "Contrôle hebdomadaire des liens externes", title: "Liens cassés détectés",
        paragraphs: [`Sur ${urls.length} liens externes contrôlés, ${broken.length} ne répondent plus :`, ...broken.slice(0, 15).map((b) => `${b.url} — ${b.why} (dans : ${b.pages.join(", ")})`)], button: { label: "Ouvrir l'administration", url: `${SITE_URL}/admin/system` }, footer: "Contrôle automatique chaque semaine." }) }).catch(() => {});
    }
  } catch (e) { console.error("[liens]", e.message); } finally { linkRunning = false; }
}
// Rappel hebdomadaire (option des Réglages) : articles publiés dont la dernière vérification dépasse le délai configuré
const staleFile = join(DATA, "stale-reminder.json");
async function staleReminder() {
  const site = getSite(); if (!site.staleMail) return;
  try { if (Date.now() - JSON.parse(readFileSync(staleFile, "utf8")).at < 7 * 86400_000) return; } catch { /* jamais envoyé */ }
  const cut = new Date(); cut.setMonth(cut.getMonth() - (site.staleMonths || 12)); const lim = cut.toISOString().slice(0, 10);
  const old = listItems("post").filter((p) => !p.draft && !p.scheduled && (p.checked || p.date) < lim).sort((a, b) => (a.checked || a.date).localeCompare(b.checked || b.date));
  writeFileSync(staleFile, JSON.stringify({ at: Date.now(), n: old.length }));
  if (!old.length) return;
  await sendMail({ to: NOTIFY, subject: `${old.length} article(s) à revérifier sur le blog`, ...T.renderMail({ preheader: "Rappel hebdomadaire", title: "Articles à revérifier",
    paragraphs: [`${old.length} article(s) n'ont pas été vérifiés depuis plus de ${site.staleMonths || 12} mois :`, ...old.slice(0, 15).map((p) => `${p.title} — dernière vérification : ${p.checked || p.date}`)], button: { label: "Ouvrir les articles", url: `${SITE_URL}/admin/posts?s=stale` }, footer: "Rappel désactivable dans Réglages > Contenu et relecture." }) }).catch(() => {});
}
const linkDue = () => { try { return Date.now() - JSON.parse(readFileSync(linkFile, "utf8")).at > 7 * 86400_000; } catch { return true; } };

// ---------- E-mails : modèles modifiables, aperçu, test, santé de l'envoi ----------
const mailTests = new Map(); // id utilisateur -> horodatages des tests (10 par heure)
const HEXCOLOR = /^#[0-9a-fA-F]{6}$/;
const cleanMailField = (name, raw) => {
  const spec = T.FIELDS[name];
  let v = String(raw ?? "").replace(/\r/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g, "");
  if (spec.line) v = v.replace(/\n+/g, " ");
  return v.trim().slice(0, spec.max);
};
const withTimeout = (p, ms = 3000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("délai dépassé")), ms))]);
let healthCache = { at: 0, v: null };
async function mailHealth() {
  if (healthCache.v && Date.now() - healthCache.at < 600_000) return healthCache.v;
  const from = String(process.env.SMTP_USER || ""), domain = (from.split("@")[1] || "").toLowerCase();
  const checks = [], add = (level, label, detail) => checks.push({ level, label, detail });
  add(process.env.SMTP_TOKEN && from ? "ok" : "bad", "Envoi configuré", process.env.SMTP_TOKEN && from ? `Expéditeur ${from}, connexion chiffrée STARTTLS obligatoire avec vérification du certificat.` : "Le jeton SMTP n'est pas configuré : aucun e-mail ne peut partir.");
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    const txt = async (name) => { try { return (await withTimeout(dnsp.resolveTxt(name))).map((a) => a.join("")); } catch { return []; } };
    const spf = (await txt(domain)).find((r) => /^v=spf1\b/i.test(r));
    if (!spf) add("bad", "SPF absent", "Sans SPF, n'importe qui peut se faire passer pour votre domaine. Ajoutez un enregistrement TXT « v=spf1 … -all » chez votre registrar.");
    else if (/\s-all\b/.test(spf)) add("ok", "SPF strict", "Seuls les serveurs autorisés peuvent envoyer pour votre domaine (-all).");
    else if (/\s~all\b/.test(spf)) add("warn", "SPF en mode souple (~all)", "Les messages usurpés sont seulement marqués suspects. Passez à -all quand tous vos expéditeurs légitimes sont listés.");
    else add("bad", "SPF trop permissif", "Terminez l'enregistrement SPF par -all (ou au minimum ~all).");
    const dm = (await txt("_dmarc." + domain)).find((r) => /^v=DMARC1/i.test(r)), pol = dm && (dm.match(/;\s*p=(\w+)/i) || [])[1]?.toLowerCase();
    if (!dm) add("bad", "DMARC absent", "Ajoutez un enregistrement TXT _dmarc avec « v=DMARC1; p=quarantine » puis « p=reject ».");
    else if (pol === "reject") add("ok", "DMARC strict (reject)", "Les messages qui usurpent votre domaine sont rejetés par les messageries.");
    else if (pol === "quarantine") add("warn", "DMARC en quarantaine", "Bon niveau. Passez à p=reject une fois les rapports sans anomalie pour une protection maximale.");
    else add("warn", "DMARC en surveillance seule (p=none)", "Aucun message usurpé n'est bloqué. Passez à p=quarantine puis p=reject.");
    let dkim = false;
    for (const sel of ["protonmail", "protonmail2", "protonmail3", "default", "mail", "s1", "selector1"]) {
      try { if ((await withTimeout(dnsp.resolveCname(`${sel}._domainkey.${domain}`))).length) { dkim = true; break; } } catch { /* sélecteur absent */ }
      if ((await txt(`${sel}._domainkey.${domain}`)).length) { dkim = true; break; }
    }
    add(dkim ? "ok" : "warn", dkim ? "Signature DKIM publiée" : "Signature DKIM introuvable", dkim ? "Les messages sont signés cryptographiquement." : "Activez DKIM chez votre fournisseur d'e-mail et publiez l'enregistrement demandé.");
  } else add("warn", "Domaine inconnu", "Impossible de contrôler SPF, DKIM et DMARC sans adresse d'expéditeur valide.");
  add("ok", "Protection contre les abus", "Les messages de test sont limités à 10 par heure et seul un administrateur connecté peut les envoyer. Les textes modifiés sont échappés et les adresses des boutons ne sont pas modifiables.");
  healthCache = { at: Date.now(), v: { checks, domain, at: Date.now() } };
  return healthCache.v;
}
async function handleEmails(req, res, path, method) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "emails", msg: msgOf(req) };
  const frameCsp = { "content-security-policy": `${csp()}; frame-src 'self'` };
  const cfg = () => { const c = readJsonFile("emails.json"); return { brand: c.brand || {}, templates: c.templates || {} }; };
  if (path === "/admin/emails") return method === "GET" ? send(res, 200, V.emailsPage(ctx, await mailHealth(), cfg()), frameCsp) : send(res, 405, "");
  if (path === "/admin/emails/brand") {
    if (method !== "POST") return send(res, 405, "");
    const f = await form(req, 1_000); if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/emails");
    const c = cfg();
    if (f.reset === "1") delete c.brand;
    else {
      if (!HEXCOLOR.test(String(f.head || "")) || !HEXCOLOR.test(String(f.btn || ""))) return redirect(res, "/admin/emails?m=badcolor");
      c.brand = { head: f.head.toLowerCase(), btn: f.btn.toLowerCase() };
    }
    writeJson("emails.json", c); await audit(s.user.id, "email_brand", req, f.reset === "1" ? "reset" : "saved");
    return redirect(res, "/admin/emails?m=emailsaved");
  }
  const m = path.match(/^\/admin\/emails\/(\w+)(?:\/(edit|save|reset|test))?$/);
  if (!m || !Object.hasOwn(T.SPEC, m[1])) return send(res, 404, V.simplePage("Introuvable", "Ce message n'existe pas.", ["/admin/emails", "Retour"]));
  const key = m[1], sp = T.SPEC[key], act = m[2];
  if (!act) { // aperçu : styles en ligne uniquement, aucun script ni ressource externe
    if (method !== "GET") return send(res, 405, "");
    return send(res, 200, T.SAMPLES[key]().html, { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'", "x-frame-options": "SAMEORIGIN" });
  }
  if (act === "edit") return method === "GET" ? send(res, 200, V.emailEditPage(ctx, key, cfg().templates[key] || {}), frameCsp) : send(res, 405, "");
  if (method !== "POST") return send(res, 405, "");
  const f = await form(req, 12_000); if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/emails");
  if (act === "test") {
    const t = (mailTests.get(s.user.id) || []).filter((x) => x > Date.now() - 3600_000);
    if (t.length >= 10) return redirect(res, "/admin/emails?m=ratelimit");
    mailTests.set(s.user.id, [...t, Date.now()]);
    const ok = await sendMail({ to: s.user.email, ...T.SAMPLES[key]() });
    await audit(s.user.id, "email_test", req, `${key} ${ok ? "ok" : "échec"}`);
    return redirect(res, `/admin/emails?m=${ok ? "test" : "testfail"}`);
  }
  const c = cfg();
  if (act === "reset") {
    delete c.templates[key]; writeJson("emails.json", c); await audit(s.user.id, "email_template_reset", req, key);
    return redirect(res, `/admin/emails/${key}/edit?m=emailreset`);
  }
  const allowed = new Set(["site", ...sp.vars]), mine = {};
  for (const name of Object.keys(sp.fields)) {
    const v = cleanMailField(name, f[name]);
    if (!v || v === sp.fields[name]) continue;
    const bad = [...v.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1]).find((x) => !allowed.has(x));
    if (bad) return send(res, 400, V.emailEditPage({ ...ctx, msg: undefined }, key, { ...mine, ...Object.fromEntries(Object.keys(sp.fields).map((n) => [n, cleanMailField(n, f[n])])) }, `Variable inconnue : {{${bad}}}. Variables possibles : ${[...allowed].map((x) => `{{${x}}}`).join(", ")}.`));
    mine[name] = v;
  }
  if (Object.keys(mine).length) c.templates[key] = mine; else delete c.templates[key];
  writeJson("emails.json", c); await audit(s.user.id, "email_template_saved", req, `${key} (${Object.keys(mine).length} champ(s))`);
  return redirect(res, `/admin/emails/${key}/edit?m=emailsaved`);
}

// ---------- Tableau de bord, état du système, recherche globale ----------
const readData = (n) => { try { return JSON.parse(readFileSync(join(DATA, n), "utf8")); } catch { return null; } };
const backupFiles = () => {
  const dir = join(DATA, "backups");
  try { return readdirSync(dir).filter((f) => /^(blog|content)-\d{4}-\d{2}-\d{2}\.(db|tar\.gz)$/.test(f)).map((f) => { const st = statSync(join(dir, f)); return { name: f, size: st.size, mtime: st.mtimeMs }; }).sort((a, b) => b.mtime - a.mtime); } catch { return []; }
};
const gitBackupState = () => {
  const st = readData("git-backup-status.json");
  if (!process.env.BACKUP_GIT_REMOTE) return { level: "warn", label: "Sauvegarde Git (hors serveur)", detail: "Non configurée : les sauvegardes restent sur ce serveur. Renseignez BACKUP_GIT_REMOTE, BACKUP_GIT_KEY et BACKUP_PASSPHRASE dans .env (voir scripts/backup-git.mjs)." };
  if (!st) return { level: "warn", label: "Sauvegarde Git (hors serveur)", detail: "Configurée, mais aucune sauvegarde n'a encore été envoyée (la première part à minuit)." };
  const age = Date.now() - Date.parse(st.at);
  if (!st.ok) return { level: "bad", label: "Sauvegarde Git (hors serveur)", detail: `Dernière tentative en échec (${new Date(st.at).toLocaleString("fr-FR")}) : ${st.error || "erreur inconnue"}` };
  if (age > 36 * 3600_000) return { level: "bad", label: "Sauvegarde Git (hors serveur)", detail: `Dernière sauvegarde réussie il y a plus de 36 heures (${new Date(st.at).toLocaleString("fr-FR")}).` };
  return { level: "ok", label: "Sauvegarde Git (hors serveur)", detail: `Dernière sauvegarde réussie le ${new Date(st.at).toLocaleString("fr-FR")}${st.commit ? ` (version ${st.commit})` : ""}${st.unchanged ? ", aucun changement" : ""}.` };
};
const diskInfo = () => { try { const st = statfsSync(ROOT); return { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch { return null; } };
const fmtBytes = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + " Go" : n > 1e6 ? (n / 1e6).toFixed(0) + " Mo" : Math.round(n / 1e3) + " Ko");
const certExpiry = () => new Promise((resolve) => {
  let u; try { u = new URL(SITE_URL); } catch { return resolve(null); }
  if (u.protocol !== "https:" || !/^[a-z0-9.-]+$/i.test(u.hostname)) return resolve(null);
  const sock = tlsConnect({ host: u.hostname, port: 443, servername: u.hostname, timeout: 3000 }, () => { const c = sock.getPeerCertificate(); sock.end(); resolve(c?.valid_to ? new Date(c.valid_to) : null); });
  sock.on("error", () => resolve(null)); sock.on("timeout", () => { sock.destroy(); resolve(null); });
});
async function handleDashboard(req, res) {
  const s = await gate(req, res); if (!s) return;
  const items = listItems("post", { drafts: true }), pages = listItems("page", { drafts: true });
  const helpfulOn = getSite().features?.helpful;
  // Requêtes indépendantes lancées ensemble (utile surtout avec une base distante : un seul aller-retour d'attente) ; les comptages sont regroupés.
  const [cRows, sRows, iss, recent, hAgg, hRecent, ctx0] = await Promise.all([
    db.prepare("SELECT status, COUNT(*) n FROM comments GROUP BY status").all(),
    db.prepare("SELECT status, COUNT(*) n FROM subscribers GROUP BY status").all(),
    db.prepare("SELECT slug, sent_at, sent_count FROM newsletters WHERE status = 'sent' ORDER BY sent_at DESC LIMIT 1").get(),
    db.prepare("SELECT name, slug, body, status FROM comments ORDER BY created_at DESC LIMIT 5").all(),
    helpfulOn ? db.prepare("SELECT SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) yes, SUM(CASE WHEN vote = 0 THEN 1 ELSE 0 END) no FROM helpful").get() : null,
    helpfulOn ? db.prepare("SELECT slug, vote, comment FROM helpful ORDER BY created_at DESC LIMIT 6").all() : null,
    ctxOf(s),
  ]);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r.status, r.n]));
  const posts = { published: items.filter((p) => !p.draft && !p.scheduled).length, drafts: items.filter((p) => p.draft).length, scheduled: items.filter((p) => !p.draft && p.scheduled).length };
  const next = items.filter((p) => !p.draft && p.scheduled).sort((a, b) => `${a.date} ${a.time || "00:00"}`.localeCompare(`${b.date} ${b.time || "00:00"}`))[0] || null;
  const comments = { pending: by(cRows).pending || 0, spam: by(cRows).spam || 0 };
  const subs = { active: by(sRows).active || 0, pending: by(sRows).pending || 0 };
  const lastIssue = iss ? { title: readItem("post", iss.slug)?.title || iss.slug, when: new Date(iss.sent_at * 1000).toLocaleDateString("fr-FR"), count: iss.sent_count } : null;
  const st = readData("stats.json"), days = st?.days ? Object.keys(st.days).sort().slice(-7) : [];
  const alerts = [], add = (level, text, href) => alerts.push({ level, text, href });
  if (comments.pending && canArea(s.user, "comments")) add("warn", `${comments.pending} commentaire${comments.pending > 1 ? "s" : ""} à modérer`, "/admin/comments?s=pending");
  const adm = s.user.role === "admin";
  if (adm && getSite().newsletter && !(process.env.SMTP_USER && process.env.SMTP_TOKEN)) add("bad", "La newsletter est activée mais le jeton SMTP n'est pas configuré", "/admin/emails");
  const bk = backupFiles()[0];
  if (!BK()) { /* plugin Sauvegardes désactivé : aucune alerte */ } else if (!adm) { /* sauvegardes et disque : réservés aux administrateurs */ } else if (!bk) add("bad", "Aucune sauvegarde trouvée", "/admin/system"); else if (Date.now() - bk.mtime > 36 * 3600_000) add("bad", "La dernière sauvegarde date de plus de 36 heures", "/admin/system");
  { const g = gitBackupState(); if (adm && BK() && process.env.BACKUP_GIT_REMOTE && g.level === "bad") add("bad", "La sauvegarde Git a échoué ou est ancienne", "/admin/system"); }
  { const r = remoteBackupState(); if (adm && BK() && r.level !== "ok") add(r.level, r.level === "bad" ? "Une copie de sauvegarde hors du serveur a échoué ou est ancienne" : "Aucune copie de vos sauvegardes hors du serveur", "/admin/sauvegardes/dest"); }
  const di = diskInfo(); if (adm && di && di.free / di.total < 0.15) add("bad", `Espace disque faible : ${fmtBytes(di.free)} libres`, "/admin/system");
  const lint = readData("lint.json"), errs = (lint?.issues || []).filter((i) => i.level === "error").length;
  if (errs) add("warn", `${errs} erreur${errs > 1 ? "s" : ""} de qualité dans les contenus`, "/admin/quality");
  if (subs.pending && canArea(s.user, "newsletter")) add("warn", `${subs.pending} inscription${subs.pending > 1 ? "s" : ""} en attente de confirmation`, "/admin/newsletter?s=pending");
  const helpful = helpfulOn ? { yes: hAgg.yes || 0, no: hAgg.no || 0, recent: hRecent } : null;
  return send(res, 200, V.dashboardPage({ ...ctx0, msg: msgOf(req) }, { posts, comments, subs, next, lastIssue, alerts, recent, helpful, media: listMedia().length,
    views7: days.map((d) => st.days[d].views || 0), draftList: [...items, ...pages].filter((p) => p.draft).slice(0, 6) }));
}
// Copies de sauvegarde hors du serveur : « bad » si une destination active a échoué ou n'a rien reçu depuis trop longtemps ; « warn » s'il n'y en a aucune
const remoteBackupState = () => {
  const cfg = getBackup(), act = cfg.targets.filter((t) => t.enabled), ts = backupTargets(), maxAge = (cfg.frequency === "weekly" ? 8 : 2) * 86400_000;
  if (!act.length) return { level: "warn", label: "Copie hors du serveur", detail: "Aucune destination distante : vos sauvegardes ne sont que sur ce serveur et disparaîtraient avec lui. Ajoutez-en une dans Sauvegardes → Destinations." };
  const bad = act.filter((t) => ts[t.id] && !ts[t.id].ok), old = act.filter((t) => ts[t.id]?.ok && Date.now() - Date.parse(ts[t.id].at) > maxAge), never = act.filter((t) => !ts[t.id]);
  if (bad.length) return { level: "bad", label: "Copie hors du serveur en échec", detail: bad.map((t) => `${t.name} : ${ts[t.id].msg}`).join(" ; ") };
  if (old.length) return { level: "bad", label: "Copie hors du serveur ancienne", detail: `${old.map((t) => t.name).join(", ")} : aucun envoi réussi depuis plus de ${cfg.frequency === "weekly" ? 8 : 2} jours.` };
  if (never.length) return { level: "warn", label: "Copie hors du serveur", detail: `${never.map((t) => t.name).join(", ")} : pas encore d'envoi (le premier a lieu à la prochaine sauvegarde).` };
  return { level: "ok", label: "Copie hors du serveur", detail: `${act.length} destination(s) à jour : ${act.map((t) => t.name).join(", ")}.` };
};
// Taille de la base : fichier SQLite, ou requête au serveur PostgreSQL / MySQL (« — » si le compte n'a pas le droit de la lire).
async function dbSize() {
  try {
    if (db.dialect === "sqlite") return fmtBytes(statSync(join(DATA, "blog.db")).size);
    const r = db.dialect === "postgres" ? await db.get("SELECT pg_database_size(current_database()) AS n")
      : await db.get("SELECT COALESCE(SUM(data_length + index_length), 0) AS n FROM information_schema.tables WHERE table_schema = DATABASE()");
    return fmtBytes(Number(r.n));
  } catch { return "—"; }
}
async function handleSystem(req, res) {
  const s = await gate(req, res); if (!s) return;
  const checks = [], add = (level, label, detail) => checks.push({ level, label, detail });
  const bk = backupFiles(), last = bk[0];
  if (BK()) add(!last ? "bad" : Date.now() - last.mtime > 36 * 3600_000 ? "bad" : "ok", "Sauvegarde quotidienne", last ? `Dernière sauvegarde : ${new Date(last.mtime).toLocaleString("fr-FR")}.` : "Aucune sauvegarde trouvée dans data/backups.");
  if (BK()) { const g = gitBackupState(); add(g.level, g.label, g.detail); }
  if (BK()) { const r = remoteBackupState(); add(r.level, r.label, r.detail); }
  const di = diskInfo(); if (di) add(di.free / di.total < 0.1 ? "bad" : di.free / di.total < 0.2 ? "warn" : "ok", "Espace disque", `${fmtBytes(di.free)} libres sur ${fmtBytes(di.total)}.`);
  const cert = await certExpiry();
  if (cert) { const d = Math.floor((cert - Date.now()) / 86400_000); add(d < 7 ? "bad" : d < 21 ? "warn" : "ok", "Certificat HTTPS", `Expire dans ${d} jour${d > 1 ? "s" : ""} (${cert.toLocaleDateString("fr-FR")}). Le renouvellement est automatique.`); }
  add(process.env.SMTP_USER && process.env.SMTP_TOKEN ? "ok" : "warn", "Envoi d'e-mails", process.env.SMTP_USER && process.env.SMTP_TOKEN ? "Le jeton SMTP est configuré." : "Jeton SMTP absent : newsletter, relances et alertes ne partiront pas.");
  { let lc = null; try { lc = JSON.parse(readFileSync(linkFile, "utf8")); } catch { /* pas encore de contrôle */ }
    add(!lc ? "warn" : lc.broken.length ? "warn" : "ok", "Liens externes", !lc ? "Premier contrôle automatique prévu dans les prochaines heures (ensuite chaque semaine)." : lc.broken.length ? `${lc.broken.length} lien(s) cassé(s) sur ${lc.total} : ${lc.broken.slice(0, 4).map((b) => `${b.url} (${b.why})`).join(" ; ")}` : `${lc.total} liens contrôlés le ${new Date(lc.at).toLocaleDateString("fr-FR")}, aucun cassé${lc.soft.length ? ` (${lc.soft.length} refusent les robots, à vérifier à la main)` : ""}.`); }
  const lint = readData("lint.json"), n = (lint?.issues || []).length;
  add(n ? "warn" : "ok", "Qualité du contenu", n ? `${n} point${n > 1 ? "s" : ""} signalé${n > 1 ? "s" : ""} (accessibilité, liens, SEO).` : "Aucun problème détecté.");
  const sess = (await db.prepare("SELECT COUNT(*) n FROM sessions WHERE expires > ? AND stage = 'ok'").get(now())).n;
  const mem = process.memoryUsage().rss, media = listMedia();
  const env = [["Version de Node.js", process.version], ["Temps de fonctionnement du service", `${Math.floor(process.uptime() / 3600)} h ${Math.floor((process.uptime() % 3600) / 60)} min`], ["Mémoire utilisée", fmtBytes(mem)],
    [`Base de données (${db.dialect === "sqlite" ? "SQLite" : db.dialect === "postgres" ? "PostgreSQL" : "MySQL / MariaDB"})`, await dbSize()], ["Images (médiathèque)", `${media.length} fichiers, ${fmtBytes(media.reduce((a, m) => a + m.size, 0))}`],
    ["Sessions d'administration actives", String(sess)], ["Dernière génération du site", (() => { try { return statSync(join(ROOT, "dist")).mtime.toLocaleString("fr-FR"); } catch { return "—"; } })()]];
  return send(res, 200, V.systemPage({ ...await ctxOf(s), msg: msgOf(req) }, { checks, backups: bk.slice(0, 10), env }));
}
async function handleSearch(req, res) {
  const s = await gate(req, res); if (!s) return;
  const q = String(new URL(req.url, "http://x").searchParams.get("q") || "").trim().slice(0, 60), low = q.toLowerCase(), groups = [];
  if (low.length >= 1) {
    const push = (label, list) => { if (list.length) groups.push({ label, items: list.slice(0, 6) }); };
    const ok = (area) => canArea(s.user, area);
    push("Pages de l'administration", V.navItems().filter(([k, l]) => ok(k) && l.toLowerCase().includes(low)).map(([k, l]) => ({ t: l, s: "", href: `/admin/${k}` })));
    const hit = (p) => `${p.title} ${p.slug} ${(p.tags || []).join(" ")}`.toLowerCase().includes(low);
    if (ok("posts")) push("Articles", listItems("post", { drafts: true }).filter(hit).map((p) => ({ t: p.title, s: p.draft ? "brouillon" : p.scheduled ? "programmé" : p.date, href: `/admin/posts/${p.slug}` })));
    if (ok("pages")) push("Pages", listItems("page", { drafts: true }).filter(hit).map((p) => ({ t: p.title, s: `/${p.slug}/`, href: `/admin/pages/${p.slug}` })));
    if (ok("albums")) push("Albums", getAlbums().filter((a) => `${a.title} ${a.slug}`.toLowerCase().includes(low)).map((a) => ({ t: a.title, s: `${a.images.length} photos`, href: `/admin/albums/${a.slug}` })));
    if (ok("media")) push("Médias", listMedia().filter((m) => `${m.name} ${m.alt || ""}`.toLowerCase().includes(low)).map((m) => ({ t: m.name, s: m.alt || "", href: `/admin/media?q=${encodeURIComponent(q)}` })));
    const like = "%" + q.replace(/[!%_]/g, "!$&") + "%";
    if (ok("comments")) push("Commentaires", (await db.prepare("SELECT id, name, slug, body FROM comments WHERE name LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!' OR email LIKE ? ESCAPE '!' ORDER BY created_at DESC LIMIT 6").all(like, like, like)).map((c) => ({ t: `${c.name} : ${c.body.slice(0, 60)}`, s: c.slug, href: `/admin/comments?q=${encodeURIComponent(q)}` })));
    if (ok("newsletter")) push("Abonnés", (await db.prepare("SELECT email FROM subscribers WHERE email LIKE ? ESCAPE '!' LIMIT 6").all(like)).map((x) => ({ t: x.email, s: "", href: `/admin/newsletter?q=${encodeURIComponent(q)}` })));
  }
  res.writeHead(200, { ...head(), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ groups }));
}

// ---------- Lecteurs (fiche, confiance / blocage) et export des commentaires ----------
const csvCell = (x) => { const t = String(x ?? ""); return '"' + ("=+-@".includes(t[0]) || t[0] === String.fromCharCode(9) ? "'" : "") + t.replace(/"/g, '""') + '"'; };
async function handleFeedback(req, res, sub) {
  const s = await gate(req, res); if (!s) return;
  if (sub === "delete") {
    const f = await form(req, 1_000); if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/feedback");
    const [hh, ss] = String(f.id || "").split(":");
    if (/^[0-9a-f]{64}$/.test(hh || "") && SLUG_RE.test(ss || "")) await db.prepare("DELETE FROM helpful WHERE h = ? AND slug = ?").run(hh, ss);
    await audit(s.user.id, "feedback_deleted", req);
    return redirect(res, "/admin/feedback");
  }
  const fl = new URL(req.url, "http://x").searchParams.get("f"), filter = ["yes", "no", "comment"].includes(fl) ? fl : "all";
  const where = { all: "1 = 1", yes: "vote = 1", no: "vote = 0", comment: "comment <> ''" }[filter];
  const titleOf = (slug) => readItem("post", slug)?.title || "";
  const rows = (await db.prepare(`SELECT h, slug, vote, comment, created_at FROM helpful WHERE ${where} ORDER BY created_at DESC LIMIT 200`).all()).map(({ h, ...r }) => ({ ...r, id: `${h}:${r.slug}`, title: titleOf(r.slug) }));
  const totals = (await db.prepare("SELECT slug, SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) yes, SUM(CASE WHEN vote = 0 THEN 1 ELSE 0 END) no FROM helpful GROUP BY slug ORDER BY COUNT(*) DESC LIMIT 100").all()).map((t) => ({ ...t, title: titleOf(t.slug) }));
  const c = await db.prepare("SELECT SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) yes, SUM(CASE WHEN vote = 0 THEN 1 ELSE 0 END) no, SUM(CASE WHEN comment <> '' THEN 1 ELSE 0 END) wc FROM helpful").get();
  return send(res, 200, V.feedbackPage({ ...await ctxOf(s), msg: msgOf(req) }, rows, totals, getSite().features?.helpful === true, { f: filter, yes: c.yes || 0, no: c.no || 0, withComment: c.wc || 0, p: clampInt(new URL(req.url, "http://x").searchParams.get("p"), 1, 100, 1) }));
}
async function handleReaders(req, res, sub) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "comments", msg: msgOf(req) };
  if (sub === "export") {
    const fmt = new URL(req.url, "http://x").searchParams.get("fmt") === "json" ? "json" : "csv";
    const rows = await db.prepare("SELECT id, slug, name, email, body, status, is_author, created_at, parent_id FROM comments ORDER BY created_at DESC").all();
    await audit(s.user.id, "comments_export", req, `${fmt} ${rows.length}`);
    const nl = String.fromCharCode(10);
    if (fmt === "json") {
      res.writeHead(200, { ...head(), "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="commentaires.json"', "cache-control": "no-store" });
      return res.end(JSON.stringify(rows.map((r) => ({ ...r, created_at: new Date(r.created_at * 1000).toISOString() })), null, 2));
    }
    res.writeHead(200, { ...head(), "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="commentaires.csv"', "cache-control": "no-store" });
    return res.end(String.fromCharCode(0xfeff) + "id;article;nom;email;statut;date;message" + nl + rows.map((r) => [r.id, r.slug, r.name, r.email || "", r.status, new Date(r.created_at * 1000).toISOString().slice(0, 16).replace("T", " "), r.body.replace(/\r?\n/g, " ")].map(csvCell).join(";")).join(nl) + nl);
  }
  if (req.method === "POST") {
    const f = await form(req, 2_000); if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/readers");
    const email = String(f.e || "").trim().toLowerCase().slice(0, 120), back = `/admin/readers?e=${encodeURIComponent(email)}`;
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return redirect(res, "/admin/readers");
    if (sub === "rule") {
      const rule = ["trusted", "blocked"].includes(f.rule) ? f.rule : null;
      if (rule) await db.prepare("INSERT INTO reader_rules (email, rule, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET rule = excluded.rule, created_at = excluded.created_at").run(email, rule, now());
      else await db.prepare("DELETE FROM reader_rules WHERE email = ?").run(email);
      await audit(s.user.id, "reader_rule", req, `${email} ${rule || "none"}`);
      return redirect(res, back + "&m=rulesaved");
    }
    if (sub === "purge") {
      const ids = (await db.prepare("SELECT id FROM comments WHERE lower(email) = ?").all(email)).map((r) => r.id);
      for (const id of ids) await delTree(id);
      await audit(s.user.id, "reader_comments_deleted", req, `${email} ${ids.length}`); await rebuild();
      return redirect(res, "/admin/readers?m=deleted");
    }
    return send(res, 404, "");
  }
  const q = new URL(req.url, "http://x").searchParams, e = String(q.get("e") || "").trim().toLowerCase().slice(0, 120);
  if (e) {
    const rows = await db.prepare("SELECT * FROM comments WHERE lower(email) = ? ORDER BY created_at DESC LIMIT 100").all(e);
    const rule = (await db.prepare("SELECT rule FROM reader_rules WHERE email = ?").get(e))?.rule || null;
    const sub2 = (await db.prepare("SELECT status FROM subscribers WHERE email = ?").get(e))?.status || null;
    return send(res, 200, V.readerPage(ctx, e, rows, rule, sub2));
  }
  const term = String(q.get("q") || "").trim().slice(0, 80), like = "%" + term.replace(/[!%_]/g, "!$&") + "%";
  const list = await db.prepare(`SELECT lower(c.email) email, COUNT(*) total, SUM(CASE WHEN c.status = 'approved' THEN 1 ELSE 0 END) ok, SUM(CASE WHEN c.status = 'spam' THEN 1 ELSE 0 END) spam, MAX(c.created_at) last
    FROM comments c WHERE c.email IS NOT NULL AND c.email <> '' AND (? = '' OR c.email LIKE ? ESCAPE '!') GROUP BY lower(c.email) ORDER BY last DESC LIMIT 200`).all(term, like);
  if (list.length) {   // règles de confiance : une requête séparée (une sous-requête corrélée sur une expression groupée est refusée par MySQL en mode ONLY_FULL_GROUP_BY)
    const rules = new Map((await db.prepare(`SELECT email, rule FROM reader_rules WHERE email IN (${inList(list.map(() => 0))})`).all(...list.map((r) => r.email))).map((r) => [String(r.email).toLowerCase(), r.rule]));
    for (const r of list) r.rule = rules.get(r.email) || null;
  }
  return send(res, 200, V.readersPage(ctx, list, term));
}

async function handleNewsletter(req, res, sub, id) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "newsletter" };
  if (sub === "preview") {
    const post = readItem("post", String(id || ""));
    if (!post || post.draft) return send(res, 404, V.simplePage("Introuvable", "Article inconnu ou non publié.", ["/admin/newsletter", "Retour"]));
    return send(res, 200, T.newsletterMail({ post, unsubscribeUrl: unsubUrl("apercu@exemple.fr") }).html, { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'", "x-frame-options": "SAMEORIGIN" });
  }
  if (sub === "export") {
    const cell = (x) => { const t = String(x ?? ""); return '"' + (("=+-@".includes(t[0]) || t[0] === String.fromCharCode(9)) ? "'" : "") + t.replace(/"/g, '""') + '"'; };
    const rows = await db.prepare("SELECT email, status, created_at FROM subscribers ORDER BY created_at DESC").all();
    await audit(s.user.id, "newsletter_export", req, String(rows.length));
    res.writeHead(200, { ...head(), "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="abonnes.csv"', "cache-control": "no-store" });
    return res.end("\ufeffemail;statut;inscrit_le\n" + rows.map((r) => [r.email, r.status === "active" ? "confirmé" : "en attente", new Date(r.created_at * 1000).toISOString().slice(0, 10)].map(cell).join(";")).join("\n") + "\n");
  }
  if (!sub) {
    const q = new URL(req.url, "http://x").searchParams, filter = ["active", "pending"].includes(q.get("s")) ? q.get("s") : "all", term = String(q.get("q") || "").trim().slice(0, 80);
    const cnt = async (w, ...a) => (await db.prepare("SELECT COUNT(*) n FROM subscribers WHERE " + w).get(...a)).n;
    return send(res, 200, V.newsletterPage({ ...ctx, msg: msgOf(req) }, {
      enabled: Boolean(getSite().newsletter), sending, filter, q: term, p: q.get("p"),
      counts: { active: await cnt("status = 'active'"), pending: await cnt("status = 'pending'"), recent: await cnt("created_at > ?", now() - 30 * 86400),
        remindable: await cnt("status = 'pending' AND reminded = 0 AND created_at < ? AND created_at > ?", now() - 86400, now() - 6 * 86400),
        unsub: (await db.prepare("SELECT COUNT(*) n FROM audit WHERE event = 'newsletter_unsubscribe' AND ts > ?").get(now() - 30 * 86400)).n },
            subs: await db.prepare("SELECT * FROM subscribers WHERE (? = 'all' OR status = ?) AND (? = '' OR email LIKE ? ESCAPE '!') ORDER BY created_at DESC LIMIT 500").all(filter, filter, term, "%" + term.replace(/[!%_]/g, "!$&") + "%"),
      posts: await Promise.all(listItems("post").slice(0, 15).map(async (p) => ({ ...p, sent: await db.prepare("SELECT * FROM newsletters WHERE slug = ?").get(p.slug), clicks: (await db.prepare("SELECT COALESCE(SUM(n), 0) n FROM newsletter_clicks WHERE slug = ?").get(p.slug)).n, opens: (await db.prepare("SELECT COALESCE(SUM(n), 0) n FROM newsletter_opens WHERE slug = ?").get(p.slug)).n, aud: (await audience(p)).length }))),
      topics: [...(await db.prepare("SELECT interests FROM subscribers WHERE status = 'active' AND interests <> ''").all()).reduce((m, r) => { for (const i of r.interests.split(",")) m.set(i, (m.get(i) || 0) + 1); return m; }, new Map())].sort((a, b) => b[1] - a[1]).slice(0, 12),
    }));
  }
  const f = await form(req, 40_000);
  if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/newsletter");
  if (sub === "import" || sub === "remind") {
    if (confirming) return redirect(res, "/admin/newsletter?m=busy");
    const queue = [];
    if (sub === "import") {
      if (f.consent !== "1") return redirect(res, "/admin/newsletter");
      const found = [...new Set(String(f.emails || "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^["'<]+|["'>]+$/g, "")).filter((x) => x.length <= 120 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x)))].slice(0, 300);
      for (const email of found) {
        if ((await db.prepare("SELECT 1 FROM subscribers WHERE email = ?").get(email))) continue;
        const token = A.randomToken();
        await db.prepare("INSERT INTO subscribers (email, confirm_hash, created_at) VALUES (?, ?, ?)").run(email, A.sha256(token), now());
        queue.push([email, token]);
      }
      await audit(s.user.id, "newsletter_import", req, `${queue.length} adresse(s)`);
    } else {
      for (const r of await db.prepare("SELECT id, email FROM subscribers WHERE status = 'pending' AND reminded = 0 AND created_at < ? AND created_at > ? LIMIT 200").all(now() - 86400, now() - 6 * 86400)) {
        const token = A.randomToken();
        await db.prepare("UPDATE subscribers SET confirm_hash = ?, created_at = ?, reminded = 1 WHERE id = ?").run(A.sha256(token), now(), r.id);
        queue.push([r.email, token]);
      }
      await audit(s.user.id, "newsletter_remind", req, `${queue.length} rappel(s)`);
    }
    confirming = true;
    (async () => { try { for (const [email, token] of queue) { await sendMail({ to: email, ...T.confirmMail({ url: `${SITE_URL}/api/confirm?e=${encodeURIComponent(email)}&t=${token}` }) }); await sleep(1500); } } finally { confirming = false; } })().catch(() => {});
    return redirect(res, `/admin/newsletter?m=${sub === "import" ? "imported" : "reminded"}`);
  }
  if (sub === "purge-pending") { const r = await db.prepare("DELETE FROM subscribers WHERE status = 'pending'").run(); await audit(s.user.id, "subscribers_pending_purged", req, String(r.changes)); return redirect(res, "/admin/newsletter?m=deleted"); }
  if (sub === "delete") { await db.prepare("DELETE FROM subscribers WHERE id = ?").run(Number(id)); await audit(s.user.id, "subscriber_deleted", req, String(id)); return redirect(res, "/admin/newsletter?m=deleted"); }
  if (sub === "cancel") { await db.prepare("DELETE FROM newsletters WHERE slug = ? AND status = 'scheduled'").run(String(f.slug || "")); await audit(s.user.id, "newsletter_cancelled", req, String(f.slug || "")); return redirect(res, "/admin/newsletter?m=cancelled"); }
  if (sub === "send") {
    const post = readItem("post", String(f.slug || ""));
    if (!post || post.draft) return redirect(res, "/admin/newsletter");
    if (sending) return redirect(res, "/admin/newsletter?m=busy");
    if (f.test === "1") { await sendIssue(post, s.user.email); return redirect(res, "/admin/newsletter?m=test"); }
    if ((await db.prepare("SELECT 1 FROM newsletters WHERE slug = ?").get(post.slug))) return redirect(res, "/admin/newsletter?m=already");
    const when = String(f.when || "").trim();
    if (when) { // envoi programmé (heure du serveur, Europe/Paris)
      const t = Math.floor(new Date(when).getTime() / 1000);
      if (!Number.isFinite(t) || t < now() + 60) return redirect(res, "/admin/newsletter?m=badwhen");
      if (!(await db.prepare("INSERT OR IGNORE INTO newsletters (slug, sent_at, sent_count, status, scheduled_at, everyone) VALUES (?, ?, 0, 'scheduled', ?, ?)").run(post.slug, t, t, f.everyone === "1" ? 1 : 0)).changes) return redirect(res, "/admin/newsletter?m=already");
      await audit(s.user.id, "newsletter_scheduled", req, `${post.slug} @ ${when}`);
      return redirect(res, "/admin/newsletter?m=scheduled");
    }
    const emails = await audience(post, f.everyone === "1");
    if (!(await db.prepare("INSERT OR IGNORE INTO newsletters (slug, sent_at, sent_count, status, everyone) VALUES (?, ?, 0, 'sending', ?)").run(post.slug, now(), f.everyone === "1" ? 1 : 0)).changes) return redirect(res, "/admin/newsletter?m=already");   // double clic : un seul envoi
    await audit(s.user.id, "newsletter_sent", req, `${post.slug} -> ${emails.length}`);
    runIssue(post, emails).catch((e) => console.error("[newsletter]", e.message)); // envoi en arrière-plan, 1 message / 1,5 s
    return redirect(res, "/admin/newsletter?m=sending");
  }
  redirect(res, "/admin/newsletter");
}

async function handleSubscribe(req, res) {
  const f = await form(req, 8_000), ip = clientIp(req);
  const generic = () => send(res, 200, V.simplePage("Merci", "Si l'adresse est valide, un e-mail de confirmation vient d'être envoyé. Cliquez sur le lien qu'il contient pour finaliser l'inscription.", ["/", "Retour au blog"]));
  if (!getSite().newsletter) return send(res, 404, V.simplePage("Indisponible", "La newsletter n'est pas activée.", ["/", "Retour"]));
  if (f.website || limited(`sub:${ip}`, 3, 3600_000)) return generic();
  const email = String(f.email || "").trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 120) return generic();
  const ex = await db.prepare("SELECT * FROM subscribers WHERE email = ?").get(email);
  if (ex?.status === "active") return generic();
  if (ex && ex.created_at > now() - 600) return generic(); // une confirmation vient déjà de partir : pas de renvoi avant 10 minutes
  { const rc = getSite().recaptcha; if (rc?.enabled && !(await recaptchaOk(String(f["g-recaptcha-response"] || ""), rc.minScore ?? 0.5, "subscribe"))) return send(res, 400, V.simplePage("Vérification anti-spam échouée", "Le contrôle reCAPTCHA n'a pas abouti. Rechargez la page, autorisez reCAPTCHA puis réessayez.", ["/", "Retour au blog"])); }
  if (limited("sub:global", 40, 3600_000)) return generic();
  const token = A.randomToken();
  const known = new Set(listItems("post").flatMap((p) => p.tags.map((t) => slugify(t)).filter(Boolean)));
  const interests = Object.keys(f).filter((k) => k.startsWith("t_") && known.has(k.slice(2))).map((k) => k.slice(2)).slice(0, 12).join(",");
  if (ex) await db.prepare("UPDATE subscribers SET confirm_hash = ?, created_at = ?, interests = ? WHERE id = ?").run(A.sha256(token), now(), interests, ex.id);
  else await db.prepare("INSERT INTO subscribers (email, confirm_hash, created_at, interests) VALUES (?, ?, ?, ?)").run(email, A.sha256(token), now(), interests);
  sendMail({ to: email, ...T.confirmMail({ url: `${SITE_URL}/api/confirm?e=${encodeURIComponent(email)}&t=${token}` }) });
  generic();
}
async function handleConfirm(req, res, url) {
  const email = String(url.searchParams.get("e") || "").toLowerCase(), t = String(url.searchParams.get("t") || "");
  const sub = await db.prepare("SELECT * FROM subscribers WHERE email = ?").get(email);
  if (!sub || !sub.confirm_hash || !A.safeEqual(A.sha256(t), sub.confirm_hash) || sub.created_at < now() - 7 * 86400)
    return send(res, 400, V.simplePage("Lien invalide", "Ce lien de confirmation est invalide ou expiré.", ["/", "Retour"]));
  await db.prepare("UPDATE subscribers SET status = 'active', confirm_hash = NULL, confirmed_at = ? WHERE id = ?").run(now(), sub.id);
  send(res, 200, V.simplePage("Inscription confirmée", "Merci ! Vous recevrez les prochains articles par e-mail.", ["/", "Retour au blog"]));
}
async function handleUnsubscribe(req, res, url, f) {
  const email = String(url.searchParams.get("e") || f?.e || "").toLowerCase(), t = String(url.searchParams.get("t") || f?.t || "");
  if (!email || !A.safeEqual(unsubToken(email), t)) return send(res, 400, V.simplePage("Lien invalide", "Ce lien de désinscription est invalide.", ["/", "Retour"]));
  if (req.method !== "POST") return send(res, 200, V.unsubscribePage(email, t));   // un simple clic (ou le filtre d'un antivirus) ne désinscrit pas
  await db.prepare("DELETE FROM subscribers WHERE email = ?").run(email);
  await audit(null, "newsletter_unsubscribe", req, "");
  send(res, 200, V.simplePage("Désinscription effectuée", "Votre adresse a été supprimée de la liste.", ["/", "Retour au blog"]));
}

// ---------- Widgets des barres latérales ----------
async function handleWidgets(req, res) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "widgets" };
  if (req.method === "GET") return send(res, 200, V.widgetsPage({ ...ctx, msg: msgOf(req) }, getWidgets()));
  const p = new URLSearchParams((await readBody(req, 60_000)).toString("utf8")), f = Object.fromEntries(p);
  if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/widgets");
  const n = clampInt(f.n, 0, 40, 0), list = [], seen = new Set();
  for (let i = 0; i < n; i++) {
    const type = String(f["w" + i + "_type"] || ""), id = String(f["w" + i + "_id"] || "");
    if (!WIDGET_TYPES.includes(type) || !/^[a-z0-9]{1,12}$/.test(id) || seen.has(id)) continue;
    if (type === "text" && f["w" + i + "_del"] === "1") continue;
    seen.add(id);
    const w = { id, type, side: ["left", "right", "off"].includes(f["w" + i + "_side"]) ? f["w" + i + "_side"] : "off", title: String(f["w" + i + "_title"] || "").trim().slice(0, 40), _pos: clampInt(f["w" + i + "_pos"], 1, 99, i + 1) };
    if (type === "recent") w.count = clampInt(f["w" + i + "_count"], 1, 30, 5);
    if (type === "archives") { w.mode = f["w" + i + "_mode"] === "year" ? "year" : "month"; w.limit = clampInt(f["w" + i + "_limit"], 0, 200, 0); }
    if (type === "albums") w.limit = clampInt(f["w" + i + "_limit"], 1, 30, 8);
    if (type === "tags") { w.sort = f["w" + i + "_sort"] === "count" ? "count" : "alpha"; w.limit = clampInt(f["w" + i + "_limit"], 0, 200, 0); }
    if (type === "text") w.body = String(f["w" + i + "_body"] || "").replace(/\r\n/g, "\n").slice(0, 3000);
    list.push(w);
  }
  if (f.add === "1" && list.filter((w) => w.type === "text").length < 8) list.push({ id: "t" + randomBytes(4).toString("hex").slice(0, 8), type: "text", side: "right", title: "Nouveau widget", body: "Votre texte en **Markdown**.", _pos: 99 });
  list.sort((a, b) => a._pos - b._pos);
  writeJson("widgets.json", { widgets: list.map(({ _pos, ...w }) => w), archivesPage: f.archives_page === "year" ? "year" : "month" });
  await audit(s.user.id, "widgets_saved", req);
  await rebuild();
  return redirect(res, "/admin/widgets?m=widgets");
}

// ---------- WAF : rubrique d'administration (listes, règles, événements) ; la configuration nginx est appliquée par une unité systemd root ----------
const edgeAdmin = createEdgeAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild });
const backupAdmin = createBackupAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit });
const secAdmin = createSecurityAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, clientIp, mfaMissing: async () => (await db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND totp_enabled = 0").get()).n });
const langAdmin = createLangAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild });
const seoAdmin = createSeoAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, json, audit, rebuild, saveSeoFields });
const wpImport = createWpImport({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, json, audit, rebuild, db, sniff });
const ext = createExtensions({ V, send, redirect, gate, ctxOf, csrfOk, readBody, json, audit, rebuild, publishedPosts: () => listItems("post").filter((x) => !x.draft && !x.scheduled).map((x) => ({ slug: x.slug, title: x.title, url: `${SITE_URL}/${x.slug}/`, date: x.date, tags: x.tags, description: x.description })) });
ext.syncMenus();                                    // le menu reflète les plugins actifs
const WP = "wordpress-import";                      // plugin livré : désactivé tant que l'administrateur ne l'active pas
const wafAdmin = createWafAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, clientIp });

// ---------- Monétisation (AurelSon Affiliate Engine) : rubrique d'administration, réservée à l'administrateur ----------
const affAdmin = createAffAdmin({ V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild });
// Comptage anonyme des clics sur les encarts : identifiant d'encart connu uniquement, sans cookie ni IP stockée
async function handleAffClick(req, res) {
  if (!MON()) return json(res, 404, { error: "désactivé" });
  if (!String(req.headers["content-type"] || "").startsWith("application/json") || String(req.headers.origin || SITE_URL) !== SITE_URL) return json(res, 400, { error: "requête refusée" });
  if (limited(`aff:${clientIp(req)}`, 60, 3600_000)) return json(res, 429, { error: "limite" });
  let b; try { b = JSON.parse((await readBody(req, 300)).toString("utf8")); } catch { return json(res, 400, { error: "requête invalide" }); }
  if (!/^[a-f0-9]{12}$/.test(String(b?.i))) return json(res, 400, { error: "requête invalide" });
  affClick(b.i); res.writeHead(204, { ...head() }); return res.end();
}

// ---------- Correction automatique de la qualité ----------
const humanize = (name) => { const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/-[a-z0-9]{5}$/, "").replace(/[-_]+/g, " ").trim(); return base ? base[0].toUpperCase() + base.slice(1) : ""; };
function fixBody(body, title, counts) {
  const meta = getMediaMeta(); let inFence = false, last = 1;
  const altFor = (u) => { const key = u.replace(/^\/media\//, ""), a = meta[key]?.alt || humanize(decodeURIComponent(u.split("/").pop() || "").split("?")[0]); return (a && a.length >= 3 && !/^(image|img|capture|screenshot)\d*$/i.test(a) ? a : title).replace(/[\[\]]/g, ""); };
  const out = body.split("\n").map((line) => {
    if (/^```/.test(line.trim())) { inFence = !inFence; return line; }
    if (inFence) return line;
    const h = line.match(/^(#{1,6})(\s+.*)$/);
    if (h) {
      let lvl = h[1].length;
      if (lvl === 1) { lvl = 2; counts["titre(s) de niveau 1"]++; }
      if (lvl > last + 1) { lvl = last + 1; counts["saut(s) de titre"]++; }
      last = lvl; return "#".repeat(lvl) + h[2];
    }
    return line
      .replace(/!\[\s*\]\(([^)\s]+)\)/g, (all, u) => { counts["image(s) sans description"]++; return "![" + altFor(u) + "](" + u + ")"; })
      .replace(/(?<!!)\[\s*\]\((https?:\/\/[^)\s]+)\)/g, (all, u) => { counts["lien(s) sans texte"]++; return "[" + u.replace(/^https?:\/\//, "").replace(/\/$/, "") + "](" + u + ")"; });
  }).join("\n");
  return out;
}
const fixFile = () => join(DATA, "quality-fix.json");
async function autoFix(userId, req, only = null) {
  const counts = { "titre(s) de niveau 1": 0, "saut(s) de titre": 0, "image(s) sans description": 0, "lien(s) sans texte": 0, "résumé(s) ajouté(s)": 0, "tag(s) ajouté(s)": 0 };
  const known = [...new Set(listItems("post", { drafts: true }).flatMap((p) => p.tags))];
  let items = 0;
  for (const kind of ["post", "page"]) {
    for (const it of listItems(kind, { drafts: true })) {
      if (only && (only.kind !== kind || only.slug !== it.slug)) continue;
      const body = fixBody(it.body, it.title, counts);
      let description = it.description, tags = it.tags;
      if (!description) {
        // Résumé : premiers paragraphes de texte (sans titres, images, code, listes ni tableaux)
        const prose = body.replace(/```[\s\S]*?```/g, "").split(/\n{2,}/).map((b) => b.trim()).filter((b) => b && !/^(#|!\[|>|\||:::|<!--|[-*] |\d+\. )/.test(b)).map((b) => plainText(b)).filter(Boolean).join(" ").trim();
        if (prose.length >= 40) { description = prose.length > 155 ? prose.slice(0, 155).replace(/\s+\S*$/, "") + "…" : prose; counts["résumé(s) ajouté(s)"]++; }
      }
      if (kind === "post" && !tags.length) {
        const hay = (it.title + " " + it.text).toLowerCase(), found = known.filter((t) => hay.includes(t.toLowerCase())).slice(0, 5);
        if (!found.length) {
          // Aucun tag existant ne correspond : mots-clés les plus fréquents (noms propres, sigles), 3 occurrences minimum
          const STOP = new Set("Les,Des,Une,Pour,Dans,Avec,Sans,Sur,Par,Cette,Ces,Son,Ses,Mais,Comme,Ainsi,Aussi,Depuis,Selon,Lors,Pendant,Vers,Chez,Entre,Dont,Quand,Alors,Donc,Etape,Exemple,Attention,Note,Conclusion,Ressources,Fonction,Champ,Oui,Non,Source,Documentation,Installer,Ajouter,Créer,Dans".split(","));
          const freq = new Map();
          for (const w of it.text.match(/\b[A-ZÀ-Ý][A-Za-zÀ-ÿ0-9+#-]{2,}\b/g) || []) if (!STOP.has(w)) freq.set(w.toLowerCase(), (freq.get(w.toLowerCase()) || 0) + 1);
          found.push(...[...freq].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w));
        }
        if (found.length) { tags = found; counts["tag(s) ajouté(s)"] += found.length; }
      }
      if (body === it.body && description === it.description && tags === it.tags) continue;
      snapshot(kind, it.slug);
      saveItem(kind, { ...itemToForm(it), draft: it.draft, body, description, tags: tags.join(", ") });
      items++;
    }
  }
  writeFileSync(fixFile(), JSON.stringify({ when: new Date().toISOString(), items, counts }));
  await audit(userId, "quality_autofix", req, String(items));
  await rebuild();
}

// ---------- Menu, réglages, profil ----------
async function handleSimpleForm(req, res, kind) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: kind };
  const site = getSite();
  if (req.method === "GET") return send(res, 200, kind === "menu" ? V.menuPage({ ...ctx, msg: msgOf(req) }, menuToText(getMenu()), pageChoices()) : V.settingsPage({ ...ctx, msg: msgOf(req) }, site, undefined, { hasSecret: Boolean(readSecrets().recaptcha), media: listMedia().filter((m) => m.name.endsWith(".webp")).slice(0, 60).map((m) => m.thumb) }));
  const f = await form(req, 200_000);
  if (!csrfOk(req, s, f)) return badCsrf(res);
  try {
    if (kind === "menu") { writeJson("menu.json", textToMenu(String(f.menu || ""))); await audit(s.user.id, "menu_saved", req); await rebuild(); return redirect(res, "/admin/menu?m=menu"); }
    const parseLinks = (t, max, label) => String(t || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, url] = l.split("|").map((x) => x.trim());
      if (!name || name.length > 60 || !/^https?:\/\/[^\s"'<>]+$/.test(url || "") || url.length > 300) throw new Error(`${label} invalide : « ${l.slice(0, 50)} »`);
      return { name, url };
    }).slice(0, max);
    const social = parseLinks(f.social, 10, "Lien social"), links = parseLinks(f.links, 30, "Lien");
    const title = String(f.title || "").trim(), description = String(f.description || "").trim(), author = String(f.author || "").trim().slice(0, 60);
    if (!title || title.length > 80 || description.length > 200) throw new Error("Titre requis (80 max) ; description 200 max.");
    const accent = ["vert", "bleu", "orange", "violet", "rouge", "cyan"].includes(f.accent) ? f.accent : "vert";
    const siteKey = String(f.rc_site || "").trim(), minScore = Math.min(0.9, Math.max(0.1, parseFloat(String(f.rc_score).replace(",", ".")) || 0.5));
    const secrets = readSecrets();
    if (f.rc_secret_clear === "1") delete secrets.recaptcha;
    else if (String(f.rc_secret || "").trim()) secrets.recaptcha = String(f.rc_secret).trim();
    if (siteKey && !/^[\w-]{20,80}$/.test(siteKey)) throw new Error("Clé de site reCAPTCHA invalide.");
    if (secrets.recaptcha && !/^[\w-]{20,80}$/.test(secrets.recaptcha)) throw new Error("Clé secrète reCAPTCHA invalide.");
    const rcOn = f.rc_enabled === "1";
    if (rcOn && (!siteKey || !secrets.recaptcha)) throw new Error("reCAPTCHA : renseignez la clé de site et la clé secrète.");
    const adClient = String(f.ad_client || "").trim(), adSlot = String(f.ad_slot || "").trim(), adOn = f.ad_enabled === "1";
    if (adClient && !/^ca-pub-\d{10,20}$/.test(adClient)) throw new Error("Identifiant AdSense invalide (format ca-pub-1234567890123456).");
    if (adSlot && !/^\d{6,20}$/.test(adSlot)) throw new Error("Identifiant de bloc publicitaire invalide (chiffres uniquement).");
    if (adOn && !adClient) throw new Error("AdSense : renseignez l'identifiant éditeur (ca-pub-…).");
    const banned = String(f.c_banned || "").split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => { if (x.length > 40) throw new Error("Mot interdit trop long (40 max)."); return x; }).slice(0, 100);
    const next = { ...readJsonFile("site.json"), title, description, social, links, accent, perPage: clampInt(f.perPage, 1, 50, 6), recent: clampInt(f.recent, 1, 15, 5), newsletter: f.newsletter === "1",
      recaptcha: { enabled: rcOn, siteKey, minScore }, adsense: { enabled: adOn, client: adClient, slot: adSlot }, comments: { autoApprove: f.c_auto === "1", banned, closeAfterDays: clampInt(f.c_close, 0, 3650, 0) } };
    // Bandeau d'annonce, ancienneté « à revérifier », durée de vie des liens de relecture
    const dateOk = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
    const aText = String(f.a_text || "").replace(/\s+/g, " ").trim().slice(0, 200), aUrl = String(f.a_url || "").trim();
    if (aUrl && !/^(https?:\/\/[^\s"'<>]+|\/[^\s"'<>]*)$/.test(aUrl)) throw new Error("Lien du bandeau invalide (https://… ou /chemin).");
    if (f.a_on === "1" && !aText) throw new Error("Bandeau d'annonce : saisissez un message.");
    next.announce = { enabled: f.a_on === "1", text: aText, url: aUrl.slice(0, 300), from: dateOk(f.a_from), to: dateOk(f.a_to) };
    next.maintenance = { enabled: f.m_on === "1", message: String(f.m_msg || "").replace(/\s+/g, " ").trim().slice(0, 300) };
    // Fonctionnalités optionnelles (Réglages) : tout est désactivé tant qu'on ne les coche pas
    const pairs = (text, max, label, ok) => String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const i = l.indexOf("|"), a = (i < 0 ? l : l.slice(0, i)).trim(), b = (i < 0 ? "" : l.slice(i + 1)).trim();
      if (!ok(a, b)) throw new Error(`${label} invalide : « ${l.slice(0, 50)} »`);
      return [a, b];
    }).slice(0, max);
    const glossary = pairs(f.g_text, 200, "Glossaire", (t, d) => t.length >= 2 && t.length <= 40 && d.length >= 1 && d.length <= 200);
    const redirects = pairs(f.r_text, 300, "Redirection", (from, to) => /^\/[a-z0-9._~\/-]{1,200}$/i.test(from) && !from.includes("..") && !/^\/(admin|api|assets|media|relecture)(\/|$)/.test(from) && /^(\/(?!\/)[^\s"'<>]{0,300}|https?:\/\/[^\s"'<>]{1,300})$/.test(to));
    const blocksText = String(f.b_text || "").replace(/\r\n/g, "\n").slice(0, 20000);
    next.features = { start: { enabled: f.start_on === "1", intro: String(f.start_intro || "").replace(/\s+/g, " ").trim().slice(0, 500) }, suggest: f.suggest_on === "1", helpful: f.helpful_on === "1" };
    next.blocks = { enabled: f.b_on === "1", text: blocksText };
    next.glossary = { enabled: f.g_on === "1", items: glossary.map(([t, d]) => ({ t, d })) };
    next.redirects = redirects.map(([from, to]) => ({ from: from.replace(/\/*$/, "/"), to }));
    next.staleMonths = clampInt(f.stale_months, 3, 60, 12);
    next.reviewDays = clampInt(f.review_days, 0, 365, 7);
    next.staleMail = f.stale_mail === "1";
    next.linkCheck = f.link_check === "1";
    const hdr = coverName(f.header_image);
    if (hdr && existsSync(join(MEDIA_DIR, hdr))) next.headerImage = hdr; else delete next.headerImage;
    if (author) next.author = author; else delete next.author;
    writeSecrets(secrets);
    writeJson("site.json", next);
    writeCspMode(next);
    writeMaintenance(next.maintenance);
    await audit(s.user.id, "settings_saved", req);
    await rebuild();
    redirect(res, "/admin/settings?m=settings");
  } catch (e) {
    send(res, 400, kind === "menu" ? V.menuPage(ctx, String(f.menu || ""), pageChoices(), e.message) : V.settingsPage(ctx, { ...site, title: f.title, description: f.description, social: rawLinks(f.social), links: rawLinks(f.links) }, e.message, { hasSecret: Boolean(readSecrets().recaptcha) }));
  }
}

// Logo du site : PNG / JPEG / WebP (pas de SVG : pas de contenu actif), 1 Mo max, stocké hors du dossier publié puis copié au build
async function handleLogo(req, res, sub) {
  const s = await gate(req, res); if (!s) return;
  const logoDir = join(DATA, "logo");
  mkdirSync(logoDir, { recursive: true, mode: 0o700 });
  const cur = readJsonFile("site.json").logo;
  if (sub === "get") {
    const f = cur && /^[\w.-]+$/.test(cur) && join(logoDir, cur);
    if (!f || !existsSync(f)) return text(res, 404, "");
    res.writeHead(200, { ...head(), "content-type": IMG[extname(f).slice(1)], "cache-control": "private, max-age=60" });
    return res.end(readFileSync(f));
  }
  if (sub === "delete") {
    if (!csrfOk(req, s, await form(req, 1_000))) return badCsrf(res, "/admin/settings");
    if (cur) try { unlinkSync(join(logoDir, cur)); } catch { /* déjà supprimé */ }
    const site = readJsonFile("site.json"); delete site.logo; writeJson("site.json", site);
    await audit(s.user.id, "logo_removed", req); await rebuild();
    return redirect(res, "/admin/settings?m=logo");
  }
  if (!csrfOk(req, s, null)) return text(res, 403, "CSRF");
  const buf = await readBody(req, 1024 * 1024), kind = sniff(buf);
  if (!kind || kind === "gif") return text(res, 400, "Format non supporté (PNG, JPEG ou WebP).");
  let clean; try { clean = await cleanImage(buf, kind, 1200); } catch { return text(res, 400, "Image illisible ou trop grande."); }
  const name = `logo-${A.randomToken().slice(0, 12).replace(/[^A-Za-z0-9]/g, "x")}.${clean.ext}`;
  writeFileSync(join(logoDir, name), clean.buf, { mode: 0o600 });
  if (cur) try { unlinkSync(join(logoDir, cur)); } catch { /* déjà supprimé */ }
  writeJson("site.json", { ...readJsonFile("site.json"), logo: name });
  await audit(s.user.id, "logo_changed", req); await rebuild();
  return text(res, 200, "ok");
}

async function handleProfile(req, res, sub) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "profile" }, u = s.user;
  if (sub === "avatar-get") {
    const f = u.avatar && join(DATA, "avatars", u.avatar);
    if (!f || !existsSync(f)) return text(res, 404, "");
    res.writeHead(200, { ...head(), "content-type": IMG[extname(f).slice(1)], "cache-control": "private, max-age=60" });
    return res.end(readFileSync(f));
  }
  if (!sub) return send(res, 200, V.profilePage({ ...ctx, msg: msgOf(req) }, u, undefined, (await db.prepare("SELECT id, ip, ua, created FROM sessions WHERE user_id = ? AND stage = 'ok' AND expires > ? ORDER BY created DESC").all(u.id, now())).map((x) => ({ ...x, sid: x.id.slice(0, 16), current: x.id === s.id })), await db.prepare("SELECT id, name, created_at, last_used FROM passkeys WHERE user_id = ? ORDER BY id").all(u.id)));
  if (sub === "session-revoke" || sub === "sessions-others") {
    const f = await form(req, 1_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/profile");
    const r = sub === "sessions-others" ? (await db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(u.id, s.id)) : /^[0-9a-f]{16}$/.test(String(f.sid || "")) ? (await db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ? AND substr(id, 1, 16) = ?").run(u.id, s.id, f.sid)) : { changes: 0 };
    await audit(u.id, "session_revoked", req, String(r.changes));
    return redirect(res, "/admin/profile?m=sessions");
  }
  if (sub === "avatar") {
    if (!csrfOk(req, s, null)) return text(res, 403, "CSRF");
    const buf = await readBody(req, 512 * 1024), kind = sniff(buf);
    if (!kind) return text(res, 400, "Format non supporté (PNG, JPEG, WebP ou GIF).");
    let clean; try { clean = await cleanImage(buf, kind, 512); } catch { return text(res, 400, "Image illisible ou trop grande."); }
    const name = `${u.id}-${A.randomToken().slice(0, 12).replace(/[^A-Za-z0-9]/g, "x")}.${clean.ext}`;
    writeFileSync(join(DATA, "avatars", name), clean.buf, { mode: 0o600 });
    if (u.avatar) try { unlinkSync(join(DATA, "avatars", u.avatar)); } catch { /* déjà supprimé */ }
    await db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(name, u.id);
    await audit(u.id, "avatar_changed", req);
    return text(res, 200, "ok");
  }
  if (sub === "name") {
    const f = await form(req, 1_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/profile");
    await db.prepare("UPDATE users SET name = ? WHERE id = ?").run(String(f.name || "").trim().slice(0, 60), u.id);
    await rebuild();
    return redirect(res, "/admin/profile?m=name");
  }
  if (sub === "recovery") {
    const f = await form(req, 2_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/profile");
    if (!(await A.verifyPassword(String(f.password || "").slice(0, 200), u.pw_hash))) { await audit(u.id, "recovery_regen_fail", req); return send(res, 401, V.profilePage(ctx, u, "Mot de passe incorrect.")); }
    const { codes, hashes } = A.newRecoveryCodes();
    await db.prepare("UPDATE users SET recovery = ? WHERE id = ?").run(JSON.stringify(hashes), u.id);
    await audit(u.id, "recovery_regenerated", req);
    return send(res, 200, V.recoveryPage(s.csrf, codes));
  }
  text(res, 404, "");
}

// ---------- Passkeys (WebAuthn) ----------
const RP_ID = new URL(SITE_URL).hostname;
const pkChallenges = new Map(); // clé -> { challenge, uid, exp }
const pkIssue = (key, uid) => { if (pkChallenges.size > 5000) { for (const [k, c] of pkChallenges) if (c.exp < Date.now()) pkChallenges.delete(k); if (pkChallenges.size > 5000) pkChallenges.delete(pkChallenges.keys().next().value); }   // plafond mémoire (les plus anciens d'abord)
  const challenge = W.b64u(randomBytes(32)); pkChallenges.set(key, { challenge, uid, exp: Date.now() + 5 * 60_000 }); return challenge; };
const pkTake = (key, uid) => { const c = pkChallenges.get(key); pkChallenges.delete(key); return c && c.exp > Date.now() && c.uid === uid ? c.challenge : null; };
const readJsonBody = async (req, limit = 20_000) => { try { return JSON.parse((await readBody(req, limit)).toString("utf8")); } catch { return null; } };
const str = (v, max = 4096) => (typeof v === "string" && v.length <= max ? v : "");

async function handlePasskey(req, res, sub) {
  if (req.method !== "POST") return json(res, 405, { error: "method" });
  const ip = clientIp(req);
  if (sub === "login/begin") {
    if (!(await hasPasskeys())) return json(res, 404, { error: "Aucune clé d'accès enregistrée." });
    if (limited(`pk:${ip}`, 30, 15 * 60_000)) return json(res, 429, { error: "Trop de tentatives." });
    const state = W.b64u(randomBytes(16)), challenge = pkIssue("login:" + state, 0);
    return json(res, 200, { state, publicKey: { challenge, rpId: RP_ID, timeout: 60_000, userVerification: "required", allowCredentials: [] } });
  }
  if (sub === "login/finish") {
    if (limited(`pk:${ip}`, 30, 15 * 60_000)) return json(res, 429, { error: "Trop de tentatives." });
    const fail = async (why) => { await audit(null, "passkey_login_fail", req, why); return json(res, 401, { error: "Clé d'accès refusée." }); };
    const b = await readJsonBody(req);
    if (!b) return await fail("corps invalide");
    const challenge = pkTake("login:" + str(b.state, 40), 0);
    if (!challenge) return await fail("défi expiré");
    const row = await db.prepare("SELECT * FROM passkeys WHERE cred_id = ?").get(str(b.id, 1400));
    if (!row) return await fail("clé inconnue");
    try {
      const r = W.verifyAssertion(
        { clientDataJSON: W.fromB64u(str(b.clientDataJSON)), authenticatorData: W.fromB64u(str(b.authenticatorData)), signature: W.fromB64u(str(b.signature)) },
        { challenge, origin: SITE_ORIGIN, rpId: RP_ID, publicKey: row.pubkey, alg: row.alg, counter: row.counter });
      if (b.userHandle && W.fromB64u(str(b.userHandle, 100)).toString() !== String(row.user_id)) throw new Error("utilisateur incohérent");
      // Mise à jour conditionnelle : si une autre connexion a modifié le compteur entre-temps, celle-ci est refusée (clé clonée ou requêtes simultanées).
      if (!(await db.prepare("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ? AND counter = ?").run(r.counter, now(), row.id, row.counter)).changes) throw new Error("compteur modifié entre-temps");
    } catch (e) { return await fail(String(e.message).slice(0, 100)); }
    const u = await db.prepare("SELECT * FROM users WHERE id = ?").get(row.user_id);
    if (!u) return await fail("compte supprimé");
    await loginSucceeded(req, u); await audit(u.id, "passkey_login_ok", req, row.name);
    res.writeHead(200, { "content-type": "application/json", ...head(), "set-cookie": await createSession(req, u.id, "ok", 1800) });
    return res.end(JSON.stringify({ ok: true, to: u.must_change ? "/admin/password" : "/admin/dashboard" }));
  }
  // Gestion des clés du compte connecté
  const s = await getSession(req);
  if (!s || s.stage !== "ok") return json(res, 401, { error: "Session expirée." });
  const u = s.user;
  const del = sub.match(/^(\d+)\/delete$/);
  if (del) {
    const f = await form(req, 1_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/profile");
    const r = await db.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").run(Number(del[1]), u.id);
    if (r.changes) await audit(u.id, "passkey_deleted", req, del[1]);
    return redirect(res, "/admin/profile?m=passkeydel");
  }
  if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
  if (sub === "register/begin") {
    const challenge = pkIssue("reg:" + s.id, u.id);
    const exclude = (await db.prepare("SELECT cred_id FROM passkeys WHERE user_id = ?").all(u.id)).map((r) => ({ type: "public-key", id: r.cred_id }));
    return json(res, 200, { publicKey: {
      challenge, rp: { id: RP_ID, name: getSite().title }, user: { id: W.b64u(Buffer.from(String(u.id))), name: u.email, displayName: u.name || u.email },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
      timeout: 60_000, attestation: "none", excludeCredentials: exclude,
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" } } });
  }
  if (sub === "register/finish") {
    const b = await readJsonBody(req), challenge = pkTake("reg:" + s.id, u.id);
    if (!b || !challenge) return json(res, 400, { error: "Demande expirée : recommencez." });
    if ((await db.prepare("SELECT COUNT(*) n FROM passkeys WHERE user_id = ?").get(u.id)).n >= 10) return json(res, 400, { error: "10 clés d'accès au maximum." });
    try {
      let r; try { r = W.verifyRegistration({ clientDataJSON: W.fromB64u(str(b.clientDataJSON)), attestationObject: W.fromB64u(str(b.attestationObject, 20_000)) }, { challenge, origin: SITE_ORIGIN, rpId: RP_ID }); }
      catch (e) { return json(res, 400, { error: "Clé refusée : " + String(e.message).slice(0, 120) }); }
      const name = str(b.name, 60).replace(/[\r\n]+/g, " ").trim() || "Clé d'accès";
      await db.prepare("INSERT INTO passkeys (user_id, cred_id, pubkey, alg, counter, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(u.id, r.credId, r.publicKey, r.alg, r.counter, name, now());
      await audit(u.id, "passkey_added", req, name);
      return json(res, 200, { ok: true });
    } catch (e) {
      // Doublon reconnu sur les trois moteurs (SQLite : UNIQUE, PostgreSQL : 23505, MySQL : ER_DUP_ENTRY) ; aucun détail SQL n'est renvoyé au navigateur.
      const dup = /UNIQUE|duplicate/i.test(String(e.message)) || e.code === "23505" || e.code === "ER_DUP_ENTRY";
      if (!dup) console.error("[passkey]", e.message);
      return json(res, dup ? 400 : 500, { error: dup ? "Cette clé est déjà enregistrée." : "Enregistrement impossible, réessayez." });
    }
  }
  return json(res, 404, { error: "inconnu" });
}

// ---------- Utilisateurs et rôles (administrateurs uniquement) ----------
async function handleUsers(req, res, id, action) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "users" };
  const adminCount = async () => (await db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin'").get()).n;
  const list = async () => (await db.prepare("SELECT id, email, name, role, totp_enabled, created_at, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = users.id) passkeys, (SELECT MAX(ts) FROM audit a WHERE a.user_id = users.id AND a.event IN ('login_ok')) last_login FROM users ORDER BY id").all());
  if (req.method === "GET") return send(res, 200, V.usersPage({ ...ctx, msg: msgOf(req) }, await list()));
  const f = await form(req, 3_000);
  if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/users");
  const page = async (err) => send(res, 400, V.usersPage(ctx, await list(), err));
  // Lien d'invitation (3 jours) : l'utilisateur choisit lui-même son mot de passe, puis active le MFA
  const invite = async (u, label) => {
    const token = A.randomToken();
    await db.prepare("DELETE FROM resets WHERE user_id = ?").run(u.id);
    await db.prepare("INSERT INTO resets (id, user_id, expires) VALUES (?, ?, ?)").run(A.sha256(token), u.id, now() + 3 * 86400);
    const url = `${SITE_URL}/admin/reset?token=${token}`;
    const mailed = await sendMail({ to: u.email, subject: "Invitation à l'administration du blog", ...T.renderMail({ preheader: "Créez votre mot de passe", title: "Vous êtes invité(e) à administrer le blog",
      paragraphs: [`Un compte « ${V.ROLES[u.role] || u.role} » a été créé pour vous. Choisissez votre mot de passe (lien valable 3 jours), puis activez la double authentification.`], button: { label: "Créer mon mot de passe", url }, fallbackUrl: url, footer: "Si vous n'attendiez pas ce message, ignorez-le." }) });
    return send(res, 200, V.userInvitePage(ctx, u.email, url, Boolean(mailed), label));
  };
  if (!id) {
    const email = String(f.email || "").trim().toLowerCase().slice(0, 120), name = String(f.name || "").trim().slice(0, 60), role = V.ROLES[f.role] ? f.role : "editor";
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return await page("Adresse e-mail invalide.");
    if ((await db.prepare("SELECT 1 FROM users WHERE email = ?").get(email))) return await page("Un compte existe déjà avec cette adresse.");
    const r = await db.prepare("INSERT INTO users (email, name, pw_hash, must_change, created_at, role) VALUES (?, ?, ?, 1, ?, ?)").run(email, name, await A.hashPassword(A.randomToken()), now(), role);
    await audit(s.user.id, "user_created", req, `${email} (${role})`);
    return invite({ id: Number(r.lastInsertRowid), email, role }, "Compte créé");
  }
  const t = await db.prepare("SELECT * FROM users WHERE id = ?").get(Number(id));
  if (!t) return redirect(res, "/admin/users");
  const self = t.id === s.user.id;
  if (action === "role") {
    const role = V.ROLES[f.role] ? f.role : null;
    if (!role || role === t.role) return redirect(res, "/admin/users");
    if (self) return await page("Vous ne pouvez pas modifier votre propre rôle.");
    if (t.role === "admin" && (await adminCount()) <= 1) return await page("Il doit rester au moins un administrateur.");
    await db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, t.id);
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(t.id);
    await audit(s.user.id, "user_role", req, `${t.email} ${t.role} -> ${role}`);
    return redirect(res, "/admin/users?m=userrole");
  }
  if (action === "delete") {
    if (self) return await page("Vous ne pouvez pas supprimer votre propre compte.");
    if (t.role === "admin" && (await adminCount()) <= 1) return await page("Il doit rester au moins un administrateur.");
    if (t.avatar) try { unlinkSync(join(DATA, "avatars", t.avatar)); } catch { /* déjà supprimé */ }
    await db.prepare("DELETE FROM users WHERE id = ?").run(t.id);
    await audit(s.user.id, "user_deleted", req, t.email);
    return redirect(res, "/admin/users?m=userdel");
  }
  if (action === "sessions") {
    const r = await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(t.id);
    await audit(s.user.id, "user_sessions_revoked", req, `${t.email} ${r.changes}`);
    return redirect(res, "/admin/users?m=sessions");
  }
  if (action === "reset") {
    await audit(s.user.id, "user_invite_resent", req, t.email);
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(t.id);
    return invite(t, "Nouveau lien d'invitation");
  }
  return redirect(res, "/admin/users");
}

// ---------- Journal de sécurité : filtres, pagination, export CSV ----------
const AUDIT_GROUPS = {
  alerts: ["login_fail", "login_blocked", "mfa_fail", "mfa_setup_fail", "access_denied", "password_change_fail", "passkey_login_fail", "recovery_regen_fail"],
  auth: ["login%", "mfa%", "password%", "recovery%", "passkey%", "session%", "reset%", "logout", "access_denied"],
  content: ["affiliate_%", "waf_%", "post_%", "page_%", "media_%", "album_%", "widgets_%", "menu_%", "settings%", "quality_%", "publish%", "review_%"],
  comments: ["comment%", "reader%"],
  newsletter: ["newsletter%", "subscriber%", "email_%"],
  admin: ["user_%", "transfer_%", "audit_%"],
};
async function handleAudit(req, res) {
  const s = await gate(req, res); if (!s) return;
  const q = new URL(req.url, "http://x").searchParams, g = AUDIT_GROUPS[q.get("g")] ? q.get("g") : "", term = String(q.get("q") || "").trim().slice(0, 80), uid = Number(q.get("u")) || 0, csv = q.get("fmt") === "csv";
  const page = Math.max(1, Math.min(1000, Number(q.get("p")) || 1)), PER = 100;
  const where = [], args = [];
  if (g) { where.push("(" + AUDIT_GROUPS[g].map((p) => (p.includes("%") ? "a.event LIKE ?" : "a.event = ?")).join(" OR ") + ")"); args.push(...AUDIT_GROUPS[g]); }
  if (term) { const like = "%" + term.replace(/[!%_]/g, "!$&") + "%"; where.push("(a.event LIKE ? ESCAPE '!' OR a.detail LIKE ? ESCAPE '!' OR a.ip LIKE ? ESCAPE '!')"); args.push(like, like, like); }
  if (uid) { where.push("a.user_id = ?"); args.push(uid); }
  const sql = `SELECT a.*, u.name uname, u.email uemail FROM audit a LEFT JOIN users u ON u.id = a.user_id${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT ? OFFSET ?`;
  if (csv) {
    const rows = await db.prepare(sql).all(...args, 5000, 0), nl = String.fromCharCode(10);
    await audit(s.user.id, "audit_export", req, String(rows.length));
    res.writeHead(200, { ...head(), "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="journal.csv"', "cache-control": "no-store" });
    return res.end(String.fromCharCode(0xfeff) + "date;evenement;utilisateur;ip;detail" + nl + rows.map((r) => [new Date(r.ts * 1000).toISOString().slice(0, 19).replace("T", " "), r.event, r.uemail || "", r.ip || "", r.detail || ""].map(csvCell).join(";")).join(nl) + nl);
  }
  const rows = await db.prepare(sql).all(...args, PER + 1, (page - 1) * PER);
  const users = await db.prepare("SELECT id, name, email FROM users ORDER BY id").all();
  return send(res, 200, V.auditPage({ ...await ctxOf(s), active: "audit" }, { rows: rows.slice(0, PER), more: rows.length > PER, page, g, q: term, u: uid, users }));
}

// ---------- Newsletter : clic sur le bouton de l'e-mail (compteur agrégé, sans identifiant ni cookie) ----------
async function handleGo(req, res, url) {
  const slug = String(url.searchParams.get("s") || ""), p = SLUG_RE.test(slug) ? readItem("post", slug) : null;
  const live = Boolean(p && !p.draft && !p.scheduled);
  if (live && !limited(`go:${clientIp(req)}`, 30, 60_000) && !/bot|crawl|spider|preview|prefetch|proxy|scan|curl|wget|python|java|headless/i.test(String(req.headers["user-agent"] || "")))
    await db.prepare("INSERT INTO newsletter_clicks (slug, day, n) VALUES (?, ?, 1) ON CONFLICT(slug, day) DO UPDATE SET n = newsletter_clicks.n + 1").run(slug, todayParis());
  res.writeHead(302, { location: `${SITE_URL}${live ? `/${slug}/` : "/"}`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  res.end();
}

// ---------- Newsletter : ouverture (pixel 1x1, compteur agrégé par jour, sans identifiant ni cookie ; approximatif : certains clients bloquent ou préchargent les images) ----------
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
async function handleOpen(req, res, url) {
  const slug = String(url.searchParams.get("s") || ""), p = SLUG_RE.test(slug) ? readItem("post", slug) : null;
  if (p && !p.draft && !p.scheduled && !limited(`op:${clientIp(req)}`, 30, 60_000) && !/bot|crawl|spider|scan|curl|wget|python|java|headless/i.test(String(req.headers["user-agent"] || "")))
    await db.prepare("INSERT INTO newsletter_opens (slug, day, n) VALUES (?, ?, 1) ON CONFLICT(slug, day) DO UPDATE SET n = newsletter_opens.n + 1").run(slug, todayParis());
  res.writeHead(200, { "content-type": "image/gif", "content-length": GIF.length, "cache-control": "no-store, max-age=0", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" });
  res.end(GIF);
}

// ---------- Réactions des lecteurs (👍 ❤️ 🔥 💡) : un vote par visiteur et par emoji (empreinte HMAC, aucune adresse IP stockée) ----------
const REACTIONS = ["👍", "❤️", "🔥", "💡"];
const liveSlug = (slug) => { const p = SLUG_RE.test(slug) ? readItem("post", slug) : null; return p && !p.draft && !p.scheduled ? p : null; };
const reactionCounts = async (slug) => { const by = Object.fromEntries((await db.prepare("SELECT emoji, n FROM reactions WHERE slug = ?").all(slug)).map((r) => [r.emoji, r.n])); return Object.fromEntries(REACTIONS.map((e) => [e, by[e] || 0])); };
async function handleReact(req, res, url) {
  const ip = clientIp(req);
  if (req.method === "GET") {
    const slug = String(url.searchParams.get("s") || "");
    if (!liveSlug(slug)) return json(res, 404, { error: "inconnu" });
    const h = A.hmacId(`react:${ip}:${req.headers["user-agent"] || ""}`);
    const mine = (await db.prepare("SELECT emoji FROM reaction_votes WHERE h = ? AND slug = ?").all(h, slug)).map((r) => r.emoji);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ counts: await reactionCounts(slug), mine }));
  }
  if (!String(req.headers["content-type"] || "").startsWith("application/json") || String(req.headers.origin || SITE_URL) !== SITE_URL) return json(res, 400, { error: "requête refusée" });
  if (limited(`rx:${ip}`, 30, 3600_000)) return json(res, 429, { error: "Trop de réactions, réessayez plus tard." });
  let b; try { b = JSON.parse((await readBody(req, 500)).toString("utf8")); } catch { return json(res, 400, { error: "requête invalide" }); }
  const slug = String(b?.s || ""), emoji = String(b?.e || "");
  if (!liveSlug(slug) || !REACTIONS.includes(emoji)) return json(res, 400, { error: "requête invalide" });
  const h = A.hmacId(`react:${ip}:${req.headers["user-agent"] || ""}`);
  // Un second clic retire la réaction. Chaque étape ne modifie le compteur que si elle a réellement changé une ligne :
  // deux requêtes simultanées ne peuvent donc ni fausser le total ni provoquer d'erreur de clé dupliquée.
  const removed = await db.prepare("DELETE FROM reaction_votes WHERE h = ? AND slug = ? AND emoji = ?").run(h, slug, emoji);
  if (removed.changes) await db.prepare("UPDATE reactions SET n = CASE WHEN n > 0 THEN n - 1 ELSE 0 END WHERE slug = ? AND emoji = ?").run(slug, emoji);
  else if ((await db.prepare("INSERT OR IGNORE INTO reaction_votes (h, slug, emoji) VALUES (?, ?, ?)").run(h, slug, emoji)).changes)
    await db.prepare("INSERT INTO reactions (slug, emoji, n) VALUES (?, ?, 1) ON CONFLICT(slug, emoji) DO UPDATE SET n = reactions.n + 1").run(slug, emoji);
  return json(res, 200, { counts: await reactionCounts(slug), mine: (await db.prepare("SELECT emoji FROM reaction_votes WHERE h = ? AND slug = ?").all(h, slug)).map((r) => r.emoji) });
}

// ---------- « Cet article vous a aidé ? » : un avis par visiteur et par article (empreinte HMAC, aucune adresse IP stockée) ----------
async function handleHelpful(req, res) {
  if (!getSite().features?.helpful) return json(res, 404, { error: "désactivé" });
  if (!String(req.headers["content-type"] || "").startsWith("application/json") || String(req.headers.origin || SITE_URL) !== SITE_URL) return json(res, 400, { error: "requête refusée" });
  const ip = clientIp(req);
  if (limited(`hp:${ip}`, 30, 3600_000)) return json(res, 429, { error: "limite" });
  let b; try { b = JSON.parse((await readBody(req, 1500)).toString("utf8")); } catch { return json(res, 400, { error: "requête invalide" }); }
  const slug = String(b?.s || ""), vote = b?.v === 1 ? 1 : b?.v === 0 ? 0 : -1, comment = String(b?.c || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!liveSlug(slug) || vote < 0) return json(res, 400, { error: "requête invalide" });
  const h = A.hmacId(`helpful:${ip}:${req.headers["user-agent"] || ""}`);
  await db.prepare("INSERT INTO helpful (h, slug, vote, comment, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(h, slug) DO UPDATE SET vote = excluded.vote, comment = CASE WHEN excluded.comment <> '' THEN excluded.comment ELSE helpful.comment END, created_at = excluded.created_at").run(h, slug, vote, comment, Date.now());
  return json(res, 200, { ok: true });
}

// ---------- Lectures : compteur sans cookie ni IP stockée (empreinte du jour, non réutilisable d'un jour à l'autre) ----------
let viewsPurged = "";
// Recherches sans résultat : terme normalisé + compteur par jour, sans adresse IP ni identifiant (aide à choisir les prochains sujets)
// Articles les plus lus (période en cours vs précédente) et recherches sans résultat
async function statsExtra(period) {
  const P = [7, 30, 90].includes(period) ? period : 30, ymd = (n) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const cur = await db.prepare("SELECT slug, SUM(n) n FROM page_views WHERE day > ? GROUP BY slug ORDER BY n DESC LIMIT 10").all(ymd(P));
  const prev = new Map((await db.prepare("SELECT slug, SUM(n) n FROM page_views WHERE day > ? AND day <= ? GROUP BY slug").all(ymd(2 * P), ymd(P))).map((r) => [r.slug, r.n]));
  return {
    top: cur.map((r) => ({ slug: r.slug, title: readItem("post", r.slug)?.title || r.slug, n: r.n, prev: prev.get(r.slug) || 0 })),
    miss: await db.prepare("SELECT term, SUM(n) n FROM search_miss WHERE day > ? GROUP BY term ORDER BY n DESC, term LIMIT 15").all(ymd(P)),
  };
}
let missPurged = "";
async function handleMiss(req, res) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json") || String(req.headers.origin || SITE_URL) !== SITE_URL) return json(res, 400, { error: "requête refusée" });
  if (limited(`sm:${clientIp(req)}`, 60, 3600_000)) return json(res, 429, { error: "limite" });
  let b; try { b = JSON.parse((await readBody(req, 300)).toString("utf8")); } catch { return json(res, 400, { error: "requête invalide" }); }
  const term = String(b?.q || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (term.length < 3 || term.length > 60 || /@|\d{6,}|https?:/.test(term) || /bot|crawl|spider|headless|curl|wget|python/i.test(String(req.headers["user-agent"] || "bot"))) { res.writeHead(204); return res.end(); }
  const day = todayParis();
  if ((await db.prepare("SELECT COUNT(*) n FROM search_miss WHERE day = ?").get(day)).n < 500)
    await db.prepare("INSERT INTO search_miss (term, day, n) VALUES (?, ?, 1) ON CONFLICT(term, day) DO UPDATE SET n = search_miss.n + 1").run(term, day);
  if (missPurged !== day) { missPurged = day; await db.prepare("DELETE FROM search_miss WHERE day < ?").run(new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10)); }
  res.writeHead(204, { "cache-control": "no-store" }); return res.end();
}
async function handleView(req, res) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json") || String(req.headers.origin || SITE_URL) !== SITE_URL) return json(res, 400, { error: "requête refusée" });
  const ip = clientIp(req), ua = String(req.headers["user-agent"] || "");
  if (limited(`vw:${ip}`, 200, 3600_000)) return json(res, 429, { error: "limite" });
  let b; try { b = JSON.parse((await readBody(req, 300)).toString("utf8")); } catch { return json(res, 400, { error: "requête invalide" }); }
  const slug = String(b?.s || "");
  if (!liveSlug(slug)) return json(res, 404, { error: "inconnu" });
  if (!ua || /bot|crawl|spider|slurp|headless|lighthouse|curl|wget|python|preview/i.test(ua)) { res.writeHead(204); return res.end(); }
  const day = todayParis();
  if (viewsPurged !== day) { await db.prepare("DELETE FROM view_seen WHERE day < ?").run(day); viewsPurged = day; }
  if ((await db.prepare("INSERT OR IGNORE INTO view_seen (h, slug, day) VALUES (?, ?, ?)").run(A.hmacId(`view:${day}:${ip}:${ua}`), slug, day)).changes)
    await db.prepare("INSERT INTO page_views (slug, day, n) VALUES (?, ?, 1) ON CONFLICT(slug, day) DO UPDATE SET n = page_views.n + 1").run(slug, day);
  res.writeHead(204, { "cache-control": "no-store" }); return res.end();
}

// ---------- Relecture : remarques déposées depuis le lien secret ----------
async function handleReviewNote(req, res) {
  const ip = clientIp(req), f = await form(req, 8_000);
  // Pas de lien javascript: (bloqué par la CSP de l'admin) : retour à la page de relecture si le jeton a la bonne forme
  const tok = String(f.t || ""), backTo = /^[A-Za-z0-9_-]{8,100}$/.test(tok) ? `/relecture/${tok}/` : "/";
  const back = (msg, ok) => send(res, ok ? 200 : 400, V.simplePage(ok ? "Merci" : "Remarque non envoyée", msg, [backTo, "Retour"]));
  if (f.website) return back("Remarque envoyée.", true);
  if (limited(`rv:${ip}`, 20, 3600_000)) return send(res, 429, V.simplePage("Trop de remarques", "Réessayez plus tard.", ["/", "Retour"]));
  const token = String(f.t || ""), all = previewsFile(), slug = Object.keys(all).find((k) => A.safeEqual(all[k], token));
  if (!slug) return back("Ce lien de relecture n'est plus valide.", false);
  const body = String(f.body || "").replace(/\r\n/g, "\n").trim().slice(0, 2000), name = String(f.name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 60) || "Relecteur";
  if (body.length < 3) return back("Écrivez une remarque.", false);
  if ((await db.prepare("SELECT COUNT(*) n FROM review_notes WHERE slug = ? AND done = 0").get(slug)).n >= 100) return back("Trop de remarques en attente sur cet article.", false);
  await db.prepare("INSERT INTO review_notes (slug, name, body, quote, created_at) VALUES (?, ?, ?, ?, ?)").run(slug, name, body, String(f.quote || "").replace(/\s+/g, " ").trim().slice(0, 300), now());
  if (!limited(`rvmail:${slug}`, 1, 600_000)) {
    const title = readItem("post", slug)?.title || slug;
    sendMail({ to: NOTIFY, subject: `Remarque de relecture : ${title.slice(0, 60)}`, ...T.renderMail({ preheader: body.slice(0, 100), title: "Nouvelle remarque de relecture", paragraphs: [`${name} a laissé une remarque sur « ${title} » :`, body.slice(0, 600)], button: { label: "Ouvrir l'article", url: `${SITE_URL}/admin/posts/${slug}` }, footer: "Vous recevez ce message car un lien de relecture est actif sur cet article." }) }).catch(() => {});
  }
  return back("Votre remarque a bien été transmise à l'auteur.", true);
}

// ---------- Export / import du blog (ZIP) ----------
const IMPORT_MEDIA_RE = /^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif|avif)$/;
const mediaKind = (b) => sniff(b) || (b.length > 12 && b.subarray(4, 8).toString() === "ftyp" && /^avi[fs]$/.test(b.subarray(8, 12).toString()) ? "avif" : null);
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const cleanMeta = (m) => {
  if (!m || typeof m !== "object" || !isInt(m.w, 1, 20000) || !isInt(m.h, 1, 20000)) return null;
  const o = { w: m.w, h: m.h, v: Array.isArray(m.v) ? m.v.filter((x) => isInt(x, 100, 4000)).slice(0, 6) : [] };
  if (typeof m.alt === "string") o.alt = m.alt.slice(0, 300);
  if (isInt(m.bytes, 0, 2 ** 31)) o.bytes = m.bytes;
  if (m.avif === true) o.avif = true;
  if (typeof m.orig === "string") o.orig = m.orig.slice(0, 200);
  return o;
};
const cleanAlbum = (a) => {
  if (!a || typeof a.slug !== "string" || !SLUG_RE.test(a.slug) || !Array.isArray(a.images)) return null;
  const images = a.images.filter((n) => typeof n === "string" && IMPORT_MEDIA_RE.test(n)).slice(0, 300);
  const captions = {};
  if (a.captions && typeof a.captions === "object") for (const [k, v] of Object.entries(a.captions)) if (images.includes(k) && typeof v === "string") captions[k] = v.slice(0, 200);
  return { slug: a.slug, title: String(a.title || a.slug).slice(0, 120), description: String(a.description || "").slice(0, 300), images, cover: images.includes(a.cover) ? a.cover : images[0] || "", layout: ["grid", "mosaic", "large"].includes(a.layout) ? a.layout : "grid", captions };
};
const safeLinks = (v) => (Array.isArray(v) ? v.filter((l) => l && typeof l.name === "string" && typeof l.url === "string" && goodUrl(l.url)).slice(0, 40).map((l) => ({ name: l.name.slice(0, 60), url: l.url })) : null);
const strOf = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
// Retourne uniquement les clés connues, avec le bon type ; tout le reste est ignoré
function cleanSite(sj) {
  const o = {}, put = (k, v) => { if (v !== null && v !== undefined) o[k] = v; };
  put("title", strOf(sj.title, 80)?.trim() || null); put("description", strOf(sj.description, 200)); put("author", strOf(sj.author, 60));
  put("accent", ["vert", "bleu", "cyan", "violet", "orange", "rouge"].includes(sj.accent) ? sj.accent : null);
  if (sj.announce && typeof sj.announce === "object") { const a = sj.announce, d = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ""); put("announce", { enabled: a.enabled === true, text: strOf(a.text, 200) || "", url: goodUrl(a.url || "") || String(a.url || "").startsWith("/") ? strOf(a.url, 300) || "" : "", from: d(a.from), to: d(a.to) }); }
  if (Number.isInteger(sj.staleMonths)) put("staleMonths", Math.min(60, Math.max(3, sj.staleMonths)));
  if (Number.isInteger(sj.reviewDays)) put("reviewDays", Math.min(365, Math.max(0, sj.reviewDays)));
  if (typeof sj.staleMail === "boolean") put("staleMail", sj.staleMail);
  if (typeof sj.linkCheck === "boolean") put("linkCheck", sj.linkCheck);
  if (sj.features && typeof sj.features === "object") put("features", { start: { enabled: sj.features.start?.enabled === true, intro: String(sj.features.start?.intro || "").slice(0, 500) }, suggest: sj.features.suggest === true, helpful: sj.features.helpful === true });
  if (sj.blocks && typeof sj.blocks === "object") put("blocks", { enabled: sj.blocks.enabled === true, text: String(sj.blocks.text || "").slice(0, 20000) });
  if (sj.glossary && typeof sj.glossary === "object") put("glossary", { enabled: sj.glossary.enabled === true, items: (Array.isArray(sj.glossary.items) ? sj.glossary.items : []).filter((g) => g && typeof g.t === "string" && typeof g.d === "string" && g.t.length >= 2 && g.t.length <= 40 && g.d.length >= 1 && g.d.length <= 200).slice(0, 200).map((g) => ({ t: g.t, d: g.d })) });
  if (Array.isArray(sj.redirects)) put("redirects", sj.redirects.filter((r) => r && typeof r.from === "string" && typeof r.to === "string" && /^\/[a-z0-9._~\/-]{1,200}$/i.test(r.from) && !r.from.includes("..") && !/^\/(admin|api|assets|media|relecture)(\/|$)/.test(r.from) && /^(\/(?!\/)[^\s"'<>]{0,300}|https?:\/\/[^\s"'<>]{1,300})$/.test(r.to)).slice(0, 300).map((r) => ({ from: r.from.replace(/\/*$/, "/"), to: r.to })));
  put("perPage", Number.isInteger(sj.perPage) ? Math.min(50, Math.max(1, sj.perPage)) : null); put("recent", Number.isInteger(sj.recent) ? Math.min(15, Math.max(1, sj.recent)) : null);
  put("links", safeLinks(sj.links)); put("social", safeLinks(sj.social));
  if (sj.comments && typeof sj.comments === "object") put("comments", { closeAfterDays: Number.isInteger(sj.comments.closeAfterDays) ? Math.min(3650, Math.max(0, sj.comments.closeAfterDays)) : 0, autoApprove: sj.comments.autoApprove === true, banned: Array.isArray(sj.comments.banned) ? sj.comments.banned.filter((x) => typeof x === "string").slice(0, 200).map((x) => x.slice(0, 40)) : [] });
  put("headerImage", typeof sj.headerImage === "string" && IMPORT_MEDIA_RE.test(sj.headerImage) ? sj.headerImage : null);
  return o;
}

async function handleTransfer(req, res, sub) {
  const s = await gate(req, res); if (!s) return;
  const ctx = { ...await ctxOf(s), active: "transfer" };
  if (!sub) return send(res, 200, V.transferPage({ ...ctx, msg: msgOf(req) }, { report: exportReport(ROOT, MEDIA_DIR, IMPORT_MEDIA_RE), posts: listItems("post", { drafts: true }).length, pages: listItems("page", { drafts: true }).length, media: listMedia().length }));
  if (sub === "export") {
    const mediaBytes = (existsSync(MEDIA_DIR) ? readdirSync(MEDIA_DIR) : []).reduce((a, f) => a + (IMPORT_MEDIA_RE.test(f) ? statSync(join(MEDIA_DIR, f)).size : 0), 0);
    if (mediaBytes > 350 * 1024 * 1024) return send(res, 413, V.simplePage("Export trop volumineux", "La médiathèque dépasse 350 Mo : utilisez la sauvegarde Git ou une copie directe du dossier media.", ["/admin/transfer", "Retour"]));
    const entries = [], add = (name, data) => entries.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
    const files = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile()) : []);
    for (const f of files(join(ROOT, "posts"))) if (f.endsWith(".md")) add(`posts/${f}`, readFileSync(join(ROOT, "posts", f)));
    for (const f of files(join(ROOT, "pages"))) if (f.endsWith(".md")) add(`pages/${f}`, readFileSync(join(ROOT, "pages", f)));
    for (const f of files(MEDIA_DIR)) if (IMPORT_MEDIA_RE.test(f)) add(`media/${f}`, readFileSync(join(MEDIA_DIR, f)));
    for (const f of ["site.json", "menu.json", "widgets.json", "albums.json", "media.json", "emails.json", "seo.json", "seo-redirects.json", "redirects.json", "languages.json"]) if (existsSync(join(ROOT, "config", f))) add(`config/${f}`, readFileSync(join(ROOT, "config", f)));
    add("manifest.json", JSON.stringify({ format: 1, generator: "blog.example.com", date: new Date().toISOString(), site: SITE_URL, counts: { posts: entries.filter((e) => e.name.startsWith("posts/")).length, pages: entries.filter((e) => e.name.startsWith("pages/")).length, media: entries.filter((e) => e.name.startsWith("media/")).length }, ...exportReport(ROOT, MEDIA_DIR, IMPORT_MEDIA_RE), notIncluded: NOT_INCLUDED, notImported: NOT_IMPORTED }, null, 2));
    const zip = writeZip(entries);
    await audit(s.user.id, "transfer_export", req, `${entries.length} fichiers, ${zip.length} octets`);
    res.writeHead(200, { ...head(), "content-type": "application/zip", "content-disposition": `attachment; filename="blog-export-${todayParis()}.zip"`, "content-length": zip.length, "cache-control": "no-store" });
    return res.end(zip);
  }
  // Export WordPress (XML) : même route, qui accepte déjà les gros corps côté nginx ; analyse et options dans /admin/migration
  if (req.headers["x-source"] === "theme") return ext.uploadTheme(req, res, s);
  if (req.headers["x-source"] === "plugin") return ext.uploadPlugin(req, res, s);
  if (req.headers["x-source"] === "wordpress") return plugins.isActive(WP) ? wpImport.upload(req, res, s) : json(res, 403, { error: "Plugin Import WordPress désactivé : activez-le dans Extensions." });
  // Import : le fichier ZIP est le corps de la requête ; options dans les en-têtes
  if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
  const replace = req.headers["x-mode"] === "replace", withConfig = req.headers["x-config"] === "1";
  let entries;
  try { entries = readZip(await readBody(req, 64 * 1024 * 1024)); } catch (e) { return json(res, 400, { error: e.message }); }
  const rep = { posts: 0, pages: 0, media: 0, config: 0, skipped: 0, errors: [] }, err = (m) => { if (rep.errors.length < 30) rep.errors.push(m); };
  const readText = (e, max) => { if (e.size > max) throw new Error("fichier trop volumineux"); return e.read().toString("utf8").replace(/^﻿/, ""); };
  const importedMedia = new Set(), translations = [];
  const warn = (name, raw, translation) => { const extra = unknownFields(raw, translation); if (extra.length) err(`${name} : champ(s) non pris en charge, non repris : ${extra.join(", ").slice(0, 120)}`); };
  for (const e of entries) {
    const n = e.name;
    if (/[\\\0]|^\/|(^|\/)\.\.(\/|$)/.test(n)) { err(`${n.slice(0, 80)} : chemin refusé`); continue; }
    try {
      let m;
      if ((m = n.match(/^(?:(posts|pages)\/)?([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/))) {
        const kind = m[1] === "pages" ? "page" : "post", slug = m[2], root = !m[1];
        if (RESERVED.has(slug) || slug.length > 80) { err(`${n} : adresse réservée`); continue; }
        if (readItem(kind, slug) && !replace) { rep.skipped++; continue; }
        const raw = readText(e, 400_000);
        warn(n, raw, false);
        let it; try { it = parse(raw, slug, kind); } catch { it = null; }
        if (!it) {
          if (!root) { err(`${n} : en-tête (front matter) invalide`); continue; }
          const h = raw.match(/^#\s+(.+)$/m);
          it = { title: (h ? h[1] : slug).slice(0, 200), body: h ? raw.replace(h[0], "").trim() : raw.trim(), date: todayParis(), tags: [], description: "", series: "", order: 99, comments: true, image: "", time: "", draft: true };
        }
        if (readItem(kind, slug)) snapshot(kind, slug);
        saveItem(kind, { slug, title: it.title, date: it.date, time: it.time, description: it.description, tags: it.tags.join(", "), series: it.series, image: it.image, order: it.order, draft: root ? true : it.draft, comments: it.comments, body: it.body, pinned: it.pinned ? "1" : "", start: it.start || "", changes: it.changes || [], seo: it.seo, focus: it.focus, checked: it.checked, autonews: it.autonews ? "1" : "" });
        rep[kind === "page" ? "pages" : "posts"]++;
      } else if ((m = n.match(/^media\/([a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif|avif))$/))) {
        const dest = join(MEDIA_DIR, m[1]);
        if (existsSync(dest) && !replace) { rep.skipped++; importedMedia.add(m[1]); continue; }
        const data = e.read();
        if (!mediaKind(data)) { err(`${n} : ce n'est pas une image valide`); continue; }
        mkdirSync(MEDIA_DIR, { recursive: true });
        writeFileSync(dest, data); importedMedia.add(m[1]); rep.media++;
      } else if ((m = n.match(/^posts\/([a-z0-9]+(?:-[a-z0-9]+)*)\.([a-z]{2,3}(?:-[a-z]{2,4})?)\.md$/))) {
        translations.push({ e, slug: m[1], lang: m[2] });   // après les originaux
      } else if (!n.endsWith("/") && n !== "manifest.json" && !n.startsWith("config/")) err(`${n.slice(0, 80)} : non pris en charge, ignoré`);
    } catch (x) { err(`${n.slice(0, 80)} : ${String(x.message).slice(0, 80)}`); }
  }
  for (const { e, slug, lang } of translations) {
    try {
      if (readTranslation(slug, lang) && !replace) { rep.skipped++; continue; }
      const raw = readText(e, 400_000); warn(e.name, raw, true);
      const tr = parse(raw, slug, "post");
      saveTranslation(slug, { title: tr.title, description: tr.description, body: tr.body, date: tr.date, draft: tr.draft }, lang); rep.posts++;
    } catch (x) { err(`${e.name.slice(0, 80)} : ${String(x.message).slice(0, 80)}`); }
  }
  // Configuration : métadonnées d'images, albums, et (si demandé) réglages du site, menu, widgets
  const cfgText = (name) => { const e = entries.find((x) => x.name === `config/${name}`); if (!e) return null; try { return JSON.parse(readText(e, 500_000)); } catch { err(`config/${name} : JSON invalide`); return null; } };
  try {
    const mj = cfgText("media.json");
    if (mj && typeof mj === "object") {
      const cur = readJsonFile("media.json");
      for (const [k, v] of Object.entries(mj)) { const c = IMPORT_MEDIA_RE.test(k) && existsSync(join(MEDIA_DIR, k)) ? cleanMeta(v) : null; if (c && (replace || !cur[k])) { cur[k] = c; rep.config++; } }
      writeJson("media.json", cur);
    }
    const aj = cfgText("albums.json");
    if (Array.isArray(aj)) {
      const cur = getAlbums();
      for (const a of aj.slice(0, 100)) {
        const c = cleanAlbum(a); if (!c) continue;
        const i = cur.findIndex((x) => x.slug === c.slug);
        if (i < 0) { cur.push(c); rep.config++; } else if (replace) { cur[i] = c; rep.config++; }
      }
      writeJson("albums.json", cur);
    }
    if (withConfig) {
      const sj = cfgText("site.json");
      if (sj && typeof sj === "object") { writeJson("site.json", { ...readJsonFile("site.json"), ...cleanSite(sj) }); rep.config++; }
      const mn = cfgText("menu.json");
      if (Array.isArray(mn)) { try { writeJson("menu.json", textToMenu(menuToText(mn))); rep.config++; } catch { err("config/menu.json : menu invalide"); } }
      const wj = cfgText("widgets.json");
      if (wj && Array.isArray(wj.widgets)) { writeJson("widgets.json", { widgets: wj.widgets.filter((w) => w && WIDGET_TYPES.includes(w.type) && typeof w.id === "string").slice(0, 40), archivesPage: wj.archivesPage === "year" ? "year" : "month" }); rep.config++; }
      const sx = cfgText("seo.json");                                       // plugin SEO & GEO : réglages et redirections, revalidés à l'import
      if (sx && typeof sx === "object" && !Array.isArray(sx)) { saveSeo(sx); rep.config++; }
      const rd = cfgText("redirects.json");                                 // règles reprises d'un import WordPress
      if (rd && typeof rd === "object" && !Array.isArray(rd)) {
        const cur = readJsonFile("redirects.json");
        for (const [from, to] of Object.entries(rd).slice(0, 5000)) { try { checkRule({ from, to }); if (replace || !cur[from]) cur[from] = to; } catch { err(`config/redirects.json : règle refusée ${from.slice(0, 60)}`); } }
        writeJson("redirects.json", cur); rep.config++;
      }
      const lj = cfgText("languages.json");                                 // relu et normalisé par getLangConfig
      if (lj && typeof lj === "object" && !Array.isArray(lj)) { saveLangConfig(lj); saveLangConfig(getLangConfig()); rep.config++; }
      const ej = cfgText("emails.json");                                    // mêmes contrôles que l'éditeur de messages
      if (ej && typeof ej === "object") {
        const cur = readJsonFile("emails.json"), brand = ej.brand, templates = { ...(cur.templates || {}) };
        if (brand && HEXCOLOR.test(String(brand.head || "")) && HEXCOLOR.test(String(brand.btn || "")) && (replace || !cur.brand)) cur.brand = { head: brand.head.toLowerCase(), btn: brand.btn.toLowerCase() };
        for (const [key, sp] of Object.entries(T.SPEC)) {
          const given = ej.templates?.[key];
          if (!given || typeof given !== "object" || (templates[key] && !replace)) continue;
          const allowed = new Set(["site", ...sp.vars]), mine = {};
          for (const name of Object.keys(sp.fields)) { const v = cleanMailField(name, given[name]); if (v && v !== sp.fields[name]) mine[name] = v; }
          const bad = Object.values(mine).flatMap((v) => [...v.matchAll(/\{\{(\w+)\}\}/g)].map((x) => x[1])).find((x) => !allowed.has(x));
          if (bad) err(`config/emails.json : modèle ${key} refusé, variable inconnue ${bad.slice(0, 40)}`);
          else if (Object.keys(mine).length) templates[key] = mine;
        }
        writeJson("emails.json", { ...cur, templates }); rep.config++;
      }
      const sr = cfgText("seo-redirects.json");
      if (sr && Array.isArray(sr.list)) { const list = []; for (const r of sr.list.slice(0, 5000)) { try { list.push(checkRule(r)); } catch { /* règle invalide ignorée */ } } saveRules(list); rep.config++; }
    }
  } catch (x) { err(`configuration : ${String(x.message).slice(0, 80)}`); }
  const manifest = entries.find((e) => e.name === "manifest.json");
  if (manifest) { try { for (const f of (JSON.parse(readText(manifest, 500_000)).missingMedia || []).slice(0, 30)) err(`media/${String(f).slice(0, 80)} : référencé mais absent de l'archive`); } catch { err("manifest.json illisible"); } }
  await audit(s.user.id, "transfer_import", req, `${rep.posts} articles, ${rep.pages} pages, ${rep.media} images, ${rep.config} réglages, ${rep.skipped} ignorés${replace ? " (remplacement)" : ""}`);
  await rebuild();
  return json(res, 200, { ok: true, report: rep });
}

const ASSETS = { "admin.css": "text/css; charset=utf-8", "admin.js": "text/javascript; charset=utf-8", "sideinit.js": "text/javascript; charset=utf-8", "themetoggle.js": "text/javascript; charset=utf-8" };

async function route(req, res) {
  const url = new URL(req.url, "http://x"), path = url.pathname.replace(/\/+$/, "") || "/", method = req.method;
  let m;
  if (method === "GET" && path === "/api/health") {   // vérifie aussi la base : une supervision détecte une panne PostgreSQL / MySQL, pas seulement un processus vivant
    const up = await Promise.race([db.ping().then(() => true, () => false), sleep(3000).then(() => false)]);
    return json(res, up ? 200 : 503, { ok: up });
  }
  if (method === "GET" && path === "/api/go") return await handleGo(req, res, url);
  if (method === "GET" && path === "/api/o") return await handleOpen(req, res, url);
  if (path === "/api/react" && (method === "GET" || method === "POST")) return handleReact(req, res, url);
  if (path === "/api/aff" && method === "POST") return handleAffClick(req, res);
  if (path === "/api/v" && method === "POST") return handleView(req, res);
  if (path === "/api/q" && method === "POST") return handleMiss(req, res);
  if (path === "/api/helpful" && method === "POST") return handleHelpful(req, res);
  if (method === "POST" && path === "/api/review") return handleReviewNote(req, res);
  if (method === "POST" && path === "/api/comments") return handlePublicComment(req, res);
  if ((method === "GET" || method === "POST") && path === "/api/moderate") return handleModerate(req, res, url);
  if (method === "POST" && path === "/api/subscribe") return handleSubscribe(req, res);
  if (method === "GET" && path === "/api/confirm") return await handleConfirm(req, res, url);
  if (path === "/api/unsubscribe") return await handleUnsubscribe(req, res, url, method === "POST" ? await form(req, 1_000) : null);
  if (method === "GET" && path === "/api/stop-notify") {
    const id = Number(url.searchParams.get("c")), t = String(url.searchParams.get("t") || "");
    if (!id || !A.safeEqual(stopToken(id), t)) return send(res, 400, V.simplePage("Lien invalide", "Ce lien n'est pas valide.", ["/", "Retour"]));
    await db.prepare("UPDATE comments SET notify = 0 WHERE id = ?").run(id);
    return send(res, 200, V.simplePage("C'est noté", "Vous ne recevrez plus de notification pour ce commentaire.", ["/", "Retour au blog"]));
  }
  if (!path.startsWith("/admin")) { if (serveStatic && !path.startsWith("/api/")) return serveStatic(req, res); return send(res, 404, V.simplePage("Introuvable", "Page inconnue.")); }
  if (method === "GET" && (m = path.match(/^\/admin\/assets\/([\w.-]+)$/)) && ASSETS[m[1]]) {
    res.writeHead(200, { ...head(), "content-type": ASSETS[m[1]], "cache-control": url.searchParams.has("v") ? "private, max-age=31536000, immutable" : "no-cache" });
    return res.end(readFileSync(join(ROOT, m[1] === "themetoggle.js" ? "static" : "admin", m[1])));
  }
  if (!["GET", "POST"].includes(method)) return send(res, 405, "");
  if (method === "POST" && !originOk(req)) return send(res, 403, V.simplePage("Requête refusée", "Origine non autorisée.", ["/admin", "Retour"]));

  if (path === "/admin") { const s = await getSession(req); return redirect(res, s?.stage === "ok" ? "/admin/dashboard" : "/admin/login"); }
  // Passkeys : connexion (sans session) et gestion (session vérifiée dans le gestionnaire)
  if (path.startsWith("/admin/passkey/")) return handlePasskey(req, res, path.slice(15));
  // Contrôle d'accès par rôle : un éditeur ou un modérateur n'atteint que ses zones
  if (!["login", "mfa", "forgot", "reset", "password", "logout", "assets"].includes(path.split("/")[2] || "")) {
    const ss = await getSession(req);
    if (ss?.stage === "ok" && !canArea(ss.user, path.split("/")[2] || "")) {
      await audit(ss.user.id, "access_denied", req, path.slice(0, 120));
      return send(res, 403, V.simplePage("Accès refusé", "Votre rôle ne donne pas accès à cette section.", ["/admin/dashboard", "Retour à l'accueil"]));
    }
  }
  if (path === "/admin/dashboard" && method === "GET") return handleDashboard(req, res);
  if (path === "/admin/system" && method === "GET") return handleSystem(req, res);
  if (path === "/admin/system/linkcheck" && method === "POST") { // contrôle des liens externes à la demande (résultat sur cette même page)
    const s = await gate(req, res); if (!s) return;
    if (s.user.role !== "admin") return text(res, 403, "Réservé aux administrateurs");
    if (!csrfOk(req, s, await form(req, 1_000))) return badCsrf(res, "/admin/system");
    await audit(s.user.id, "linkcheck_started", req, "");
    runLinkCheck(true); // en arrière-plan
    return redirect(res, "/admin/system?m=linkcheck");
  }
  if (path === "/admin/media/regenerate" && method === "POST") return handleMedia(req, res, "regenerate");
  if (path === "/admin/media/bulk-delete" && method === "POST") return handleMedia(req, res, "bulk-delete");
  if (path === "/admin/search" && method === "GET") return handleSearch(req, res);
  if (path === "/admin/login") {
    if (method === "POST") return handleLogin(req, res);
    const s = await getSession(req); if (s?.stage === "ok") return redirect(res, "/admin/posts");
    return send(res, 200, await loginPage(null, V.MESSAGES[url.searchParams.get("m")] ? url.searchParams.get("m") : undefined));
  }
  if (path === "/admin/mfa") return handleMfa(req, res);
  if (path === "/admin/mfa/setup") return handleMfaSetup(req, res);
  if (path === "/admin/forgot") return handleForgot(req, res);
  if (path === "/admin/reset") return handleReset(req, res, url);
  if (path === "/admin/password") return handlePassword(req, res);
  if (path === "/admin/logout" && method === "POST") {
    const s = await getSession(req);
    if (s && csrfOk(req, s, await form(req, 1_000))) { await audit(s.user.id, "logout", req); await dropSession(req); }
    return redirect(res, "/admin/login", { "set-cookie": cookie("", 0) });
  }
  if (method === "GET" && (m = path.match(/^\/admin\/(post|page)s\/([a-z0-9-]+)\/diff$/))) {
    const s = await gate(req, res); if (!s) return;
    const ts = String(url.searchParams.get("v") || ""), old = readVersion(m[1], m[2], ts), cur = rawFile(m[1], m[2]);
    if (old === null || cur === null) return send(res, 404, V.simplePage("Introuvable", "Version inconnue.", ["/admin/" + m[1] + "s", "Retour"]));
    return send(res, 200, V.diffPage(await ctxOf(s), m[1], m[2], ts, lineDiff(old, cur)));
  }
  if ((m = path.match(/^\/admin\/(post|page)s(?:\/([a-z0-9-]+))?(?:\/(delete|duplicate|export|relecture|notes|translate))?$/))) return handleContent(req, res, m[1], m[2], m[3]);
  if (path === "/admin/feedback" && method === "GET") return handleFeedback(req, res);
  if (path === "/admin/feedback/delete" && method === "POST") return handleFeedback(req, res, "delete");
  if (path === "/admin/readers" && method === "GET") return handleReaders(req, res);
  if (method === "POST" && (m = path.match(/^\/admin\/readers\/(rule|purge)$/))) return handleReaders(req, res, m[1]);
  if (path === "/admin/comments/export" && method === "GET") return handleReaders(req, res, "export");
  if ((m = path.match(/^\/admin\/comments(?:\/(\d+)\/(approve|delete|reply|edit|spam)|\/(bulk))?$/))) return handleComments(req, res, m[3] || m[1], m[2]);
  if (path === "/admin/media") return handleMedia(req, res);
  if (path === "/admin/media/upload" && method === "POST") return handleMedia(req, res, "upload");
  if (path === "/admin/media/localize" && method === "POST") return handleMedia(req, res, "localize");
  if (path === "/admin/media/purge-unused" && method === "POST") return handleMedia(req, res, "purge-unused");
  if (method === "GET" && (m = path.match(/^\/admin\/media\/file\/([a-z0-9._-]+)$/))) return handleMedia(req, res, "file", m[1]);
  if (method === "POST" && (m = path.match(/^\/admin\/media\/([a-z0-9._-]+)\/(delete|alt)$/))) return handleMedia(req, res, m[2], m[1]);
  if ((m = path.match(/^\/admin\/albums(?:\/([a-z0-9-]+))?(?:\/(delete))?$/))) return handleAlbums(req, res, m[1], m[2]);
  if (path === "/admin/newsletter") return handleNewsletter(req, res);
  if (method === "GET" && path === "/admin/newsletter/export") return handleNewsletter(req, res, "export");
  if (method === "GET" && (m = path.match(/^\/admin\/newsletter\/preview\/([a-z0-9-]+)$/))) return handleNewsletter(req, res, "preview", m[1]);
  if (method === "POST" && (path === "/admin/newsletter/import" || path === "/admin/newsletter/remind")) return handleNewsletter(req, res, path.split("/").pop());
  if (method === "POST" && path === "/admin/newsletter/purge-pending") return handleNewsletter(req, res, "purge-pending");
  if (method === "POST" && path === "/admin/newsletter/send") return handleNewsletter(req, res, "send");
  if (method === "POST" && path === "/admin/newsletter/cancel") return handleNewsletter(req, res, "cancel");
  if (method === "POST" && (m = path.match(/^\/admin\/newsletter\/(\d+)\/delete$/))) return handleNewsletter(req, res, "delete", m[1]);
  if (path === "/admin/emails" || path.startsWith("/admin/emails/")) return handleEmails(req, res, path, method);
  if (path === "/admin/menu") return handleSimpleForm(req, res, "menu");
  if (path === "/admin/settings") return handleSimpleForm(req, res, "settings");
  if (path === "/admin/settings/logo" && method === "POST") return handleLogo(req, res, "upload");
  if (path === "/admin/settings/logo-delete" && method === "POST") return handleLogo(req, res, "delete");
  if (path === "/admin/logo") return handleLogo(req, res, "get");
  if (path === "/admin/profile") return handleProfile(req, res);
  if (path === "/admin/profile/avatar" && method === "POST") return handleProfile(req, res, "avatar");
  if (path === "/admin/profile/name" && method === "POST") return handleProfile(req, res, "name");
  if ((path === "/admin/profile/session-revoke" || path === "/admin/profile/sessions-others") && method === "POST") return handleProfile(req, res, path.split("/").pop());
  if (path === "/admin/profile/recovery" && method === "POST") return handleProfile(req, res, "recovery");
  if (path === "/admin/avatar") return handleProfile(req, res, "avatar-get");
  if (path === "/admin/widgets") return handleWidgets(req, res);
  if (path === "/admin/cache" || path.startsWith("/admin/cache/")) {
    if (!CACHE()) { const s = await gate(req, res); if (!s) return; return send(res, 404, V.simplePage("Plugin désactivé", "Cache et CDN est un plugin livré avec MD-CMS, actuellement désactivé. Activez-le dans Extensions.", ["/admin/extensions", "Extensions"])); }
    return edgeAdmin(req, res, path);
  }
  if (path === "/admin/sauvegardes" || path.startsWith("/admin/sauvegardes/")) {
    if (!BK()) { const s = await gate(req, res); if (!s) return; return send(res, 404, V.simplePage("Plugin désactivé", "Les sauvegardes sont un plugin livré avec MD-CMS, actuellement désactivé : aucune sauvegarde n'est créée. Réactivez-le dans Extensions.", ["/admin/extensions", "Extensions"])); }
    return backupAdmin(req, res, path);
  }
  if (path === "/admin/securite" || path.startsWith("/admin/securite/")) return secAdmin(req, res, path);
  if (path === "/admin/langues" || path.startsWith("/admin/langues/")) return langAdmin(req, res, path);
  if (path === "/admin/extensions" || path === "/admin/themes" || path.startsWith("/admin/extensions/") || path.startsWith("/admin/themes/")) return ext.handle(req, res, path);
  if (path === "/admin/seo" || path.startsWith("/admin/seo/")) return seoAdmin.handle(req, res, path);
  if (path.startsWith("/admin/ext/")) return ext.handleExt(req, res, path);   // pages des plugins tiers actifs
  if (path === "/admin/migration" || path.startsWith("/admin/migration/")) {
    if (!plugins.isActive(WP)) { const s = await gate(req, res); if (!s) return; return send(res, 404, V.simplePage("Plugin désactivé", "L'import WordPress est un plugin livré avec MD-CMS, désactivé par défaut. Activez-le dans Extensions.", ["/admin/extensions", "Extensions"])); }
    return wpImport.handle(req, res, path);
  }
  if (path === "/admin/waf" || path.startsWith("/admin/waf/")) return wafAdmin(req, res, path);
  if (path === "/admin/monetisation" || path.startsWith("/admin/monetisation/")) {
    if (!MON()) { const s = await gate(req, res); if (!s) return; return send(res, 404, V.simplePage("Plugin désactivé", "La monétisation est un plugin livré avec MD-CMS, actuellement désactivé. Activez-le dans Extensions.", ["/admin/extensions", "Extensions"])); }
    return affAdmin(req, res, path);
  }
  if (path === "/admin/quality/fix" && method === "POST") {
    const s = await gate(req, res); if (!s) return;
    const f = await form(req, 1_000);
    if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/quality");
    await autoFix(s.user.id, req, f.slug && SLUG_RE.test(String(f.slug)) && ["post", "page"].includes(f.kind) ? { kind: f.kind, slug: String(f.slug) } : null);
    return redirect(res, "/admin/quality?m=fixed");
  }
  if (path === "/admin/stats" || path === "/admin/quality") {
    const s = await gate(req, res); if (!s) return;
    const read = (n) => { try { return JSON.parse(readFileSync(join(DATA, n), "utf8")); } catch { return null; } };
    return path === "/admin/stats"
      ? send(res, 200, V.statsPage({ ...await ctxOf(s), active: "stats" }, read("stats.json"), Number(new URL(req.url, "http://x").searchParams.get("d")) || 30, await statsExtra(Number(new URL(req.url, "http://x").searchParams.get("d")) || 30)))
      : send(res, 200, V.qualityPage({ ...await ctxOf(s), active: "quality", msg: msgOf(req), linkCheck: getSite().linkCheck === true }, read("lint.json"), read("quality-fix.json"), read("linkcheck.json")));
  }
  if (path === "/admin/audit") return handleAudit(req, res);
  if ((m = path.match(/^\/admin\/users(?:\/(\d+)\/(role|delete|reset|sessions))?$/))) return handleUsers(req, res, m[1], m[2]);
  if (path === "/admin/transfer" && method === "GET") return handleTransfer(req, res);
  if (path === "/admin/transfer/export" && method === "GET") return handleTransfer(req, res, "export");
  if (path === "/admin/transfer/import" && method === "POST") return handleTransfer(req, res, "import");
  if (path === "/admin/draft") { // copie de sécurité côté serveur du texte en cours d'édition (supprimée à l'enregistrement)
    const s = await gate(req, res); if (!s) return;
    const okKey = (k) => /^(post|page):[a-z0-9-]{1,80}$/.test(k);
    if (method === "GET") {
      const k = String(new URL(req.url, "http://x").searchParams.get("key") || "");
      const d = okKey(k) ? (await db.prepare("SELECT title, body, updated FROM drafts WHERE user_id = ? AND \"key\" = ?").get(s.user.id, k)) : null;
      return json(res, 200, d || {});
    }
    if (method === "POST") {
      if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
      let b; try { b = JSON.parse((await readBody(req, 400_000)).toString("utf8")); } catch { return json(res, 400, { error: "invalide" }); }
      if (!okKey(String(b?.key))) return json(res, 400, { error: "clé invalide" });
      await db.prepare("INSERT INTO drafts (user_id, \"key\", title, body, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, \"key\") DO UPDATE SET title = excluded.title, body = excluded.body, updated = excluded.updated").run(s.user.id, b.key, String(b.title || "").slice(0, 200), String(b.body || "").slice(0, 200_000), Date.now());
      return json(res, 200, { ok: true });
    }
  }
  if (path === "/admin/preview" && method === "POST") {
    const s = await gate(req, res); if (!s) return;
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    return json(res, 200, { html: markdown(expandBlocks((await readBody(req, 200_000)).toString("utf8"))) });
  }
  if (path === "/admin/publish" && method === "POST") {
    const s = await gate(req, res); if (!s) return;
    if (!csrfOk(req, s, await form(req, 1_000))) return badCsrf(res);
    const r = await rebuild(); await audit(s.user.id, r.ok ? "publish" : "publish_fail", req, r.out || "");
    return r.ok ? redirect(res, "/admin/posts?m=published") : send(res, 500, V.simplePage("Échec de la publication", r.out || "Voir les journaux.", ["/admin/posts", "Retour"]));
  }
  send(res, 404, V.simplePage("Introuvable", "Page inconnue.", ["/admin", "Retour"]));
}

const server = http.createServer((req, res) => als.run(newStore(), () => {
  // Adresse personnalisée de l'administration : /<adresse>/… est ramené à /admin/… (et les réponses réécrites) ; /admin répond « introuvable » une fois l'adresse activée
  try {
    const m = mapRequest(req, res);
    if (m === "hidden") return send(res, 404, V.simplePage("Introuvable", "Cette page n'existe pas.", ["/", "Retour à l'accueil"]));
    if (/^\/admin(\/|\?|$)/.test(req.url) && !ipAllowed(clientIp(req))) return send(res, 403, V.simplePage("Accès refusé", "Votre adresse n'est pas autorisée à accéder à cette zone.", ["/", "Retour à l'accueil"]));
  } catch (e) { console.error("[adminpath]", e.message); }
  route(req, res).catch((e) => {
    console.error("[err]", req.method, req.url.split("?")[0], e.message);
    if (!res.headersSent) send(res, e.status || 500, V.simplePage("Erreur", e.status === 413 ? e.message : "Erreur interne."));
  });
}));
server.requestTimeout = 30_000; server.headersTimeout = 10_000; server.maxHeadersCount = 50;
server.listen(PORT, "127.0.0.1", () => console.log(`admin en écoute sur 127.0.0.1:${PORT}${serveStatic ? " (site statique servi par Node : essai local)" : ""}`));

// Cycle automatique de monétisation (analyse IA facultative, synchronisation Creators API, nettoyage des données expirées)
setTimeout(() => MON() && affCycle().then((r) => r && rebuild()).catch((e) => console.error("[aff]", e.message)), 90_000).unref();
setInterval(() => MON() && affCycle().then((r) => r && rebuild()).catch((e) => console.error("[aff]", e.message)), 3600_000).unref();
setInterval(() => { try { if (!MON()) return; const r = affReport(); if (r) sendMail({ to: NOTIFY, subject: "Monétisation : rapport hebdomadaire", ...T.renderMail({ preheader: `${r.clicks} clic(s) cette semaine`, title: "Rapport hebdomadaire de monétisation", paragraphs: [`${r.clicks} clic(s) sur les encarts ces 7 derniers jours.`, `${r.active} recommandation(s) active(s), dont ${r.prods} produit(s) réel(s) (mode : ${r.mode === "api" ? "Creators API" : "recherches"}).`, r.top.length ? "Les plus cliquées : " + r.top.map((t) => `${t.title} (${t.n})`).join(", ") + "." : "Aucun clic cette semaine."], button: { label: "Ouvrir la monétisation", url: `${SITE_URL}/admin/monetisation` }, footer: "Rapport automatique, désactivable dans Monétisation → Automatisation." }) }).catch(() => {}); } catch (e) { console.error("[aff-report]", e.message); } }, 6 * 3600_000).unref();
// WAF : expiration des bannissements et bannissement automatique (toutes les minutes)
setInterval(() => { try { const t = wafTick(); if (t.changed) wafWrite(); const a = wafAlert(t); if (a) sendMail({ to: NOTIFY, subject: a.subject, ...T.renderMail({ preheader: a.lines[0], title: "Alerte du WAF", paragraphs: a.lines, button: { label: "Ouvrir le WAF", url: `${SITE_URL}/admin/waf/events` }, footer: "Alerte automatique (une par heure au maximum), réglable dans WAF → Règles." }) }).catch(() => {}); } catch (e) { console.error("[waf]", e.message); } }, 60_000).unref();
setInterval(safe("issue", startDueIssue), 60_000).unref();
setTimeout(() => staleReminder().catch(() => {}), 10 * 60_000).unref(); setInterval(() => staleReminder().catch(() => {}), 6 * 3600_000).unref();
setInterval(safe("newsletter", autoNewsletter), 60_000).unref();
setTimeout(safe("social", autoSocial), 20_000).unref(); setInterval(safe("social", autoSocial), 120_000).unref();
if (SITE_URL.startsWith("https://")) { setTimeout(() => { if (linkDue()) runLinkCheck(); }, 5 * 60_000).unref(); setInterval(() => { if (linkDue()) runLinkCheck(); }, 3600_000).unref(); }
// Alertes de santé par e-mail (au plus une fois par jour et par problème) : sauvegarde ancienne, disque presque plein, certificat proche de l'échéance.
const alerted = new Set();
async function healthAlerts() {
  const day = new Date().toISOString().slice(0, 10), problems = [];
  const bk = backupFiles()[0];
  if (BK() && (!bk || Date.now() - bk.mtime > 36 * 3600_000)) problems.push(["backup", "La dernière sauvegarde du blog date de plus de 36 heures (ou n'existe pas)."]);
  { const g = gitBackupState(); if (BK() && process.env.BACKUP_GIT_REMOTE && g.level === "bad") problems.push(["git", g.detail]); }
  { const r = remoteBackupState(); if (BK() && r.level === "bad") problems.push(["remote-backup", `${r.label} : ${r.detail}`]); }
  const di = diskInfo(); if (di && di.free / di.total < 0.1) problems.push(["disk", `Il reste moins de 10 % d'espace disque (${fmtBytes(di.free)}).`]);
  const cert = await certExpiry(); if (cert && cert - Date.now() < 10 * 86400_000) problems.push(["cert", `Le certificat HTTPS expire le ${cert.toLocaleDateString("fr-FR")} : vérifiez le renouvellement automatique.`]);
  for (const [k, text] of problems) {
    if (alerted.has(`${k}:${day}`)) continue;
    alerted.add(`${k}:${day}`);
    sendMail({ to: NOTIFY, subject: "Alerte du blog : " + text.slice(0, 60), ...T.renderMail({ preheader: text, title: "Alerte sur votre blog", paragraphs: [text, "Consultez la page Système de l'administration pour le détail."], button: { label: "Ouvrir l'état du système", url: `${SITE_URL}/admin/system` }, footer: "Alerte automatique (une par jour au maximum)." }) });
  }
  if (alerted.size > 50) for (const k of alerted) if (!k.endsWith(day)) alerted.delete(k);
}
setTimeout(() => healthAlerts().catch(() => {}), 120_000).unref();
if (SITE_URL.startsWith("https://")) { if (indexNowOn()) indexNowKey(DATA); setTimeout(() => indexNow(), 60_000).unref(); setInterval(() => indexNow(), 10 * 60_000).unref(); } // couvre aussi les publications programmées
setInterval(() => healthAlerts().catch(() => {}), 6 * 3600_000).unref();
// Publication programmée : dès qu'une échéance (date + heure de Paris) est franchie, le site est régénéré.
const parisKey = () => `${todayParis()} ${timeParis()}`;
let lastKey = parisKey();
setInterval(() => {
  try {
    const key = parisKey(), from = lastKey; lastKey = key;
    const due = listItems("post", { drafts: true }).filter((p) => { const k = `${p.date} ${p.time || "00:00"}`; return !p.draft && k > from && k <= key; });
    if (due.length) rebuild().then(() => console.log("[sched] publié :", due.map((p) => p.slug).join(", ")));
  } catch (e) { console.error("[sched]", e.message); }
}, 30_000).unref();
setInterval(safe("cleanup", async () => {
  await db.prepare("DELETE FROM sessions WHERE expires < ?").run(now());
  await db.prepare("DELETE FROM resets WHERE expires < ? OR used = 1").run(now());
  await db.prepare("DELETE FROM audit WHERE ts < ?").run(now() - 400 * 86400);
  for (const [k, c] of pkChallenges) if (c.exp < Date.now()) pkChallenges.delete(k);
  await db.prepare("DELETE FROM subscribers WHERE status = 'pending' AND created_at < ?").run(now() - 7 * 86400);
  sweep(hits, 3600_000); sweep(fails, 3600_000);   // purge sélective : un clear() remettait toutes les limites à zéro chaque heure
  try { await db.maintain(); } catch { /* base occupée : on réessaiera */ }
}), 3600_000).unref();
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(async () => { await db.close(); process.exit(0); }));

// ---------- Sauvegardes : alerte e-mail en cas d'échec (une fois par exécution) ; CDN : actualisation hebdomadaire des plages officielles ----------
const alertedFile = join(DATA, "backup-alerted.txt");
setInterval(() => {
  try {
    if (!BK()) return;
    const st = backupStatus(); if (!st || st.ok || !getBackup().alertOnFailure) return;
    let last = ""; try { last = readFileSync(alertedFile, "utf8").trim(); } catch { /* jamais alerté */ }
    if (last === st.at) return;
    writeFileSync(alertedFile, st.at);
    const why = st.error || Object.values(st.targets || {}).filter((t) => !t.ok).map((t) => t.msg).join(" ; ") || "cause inconnue";
    sendMail({ to: NOTIFY, subject: "Sauvegarde du blog en échec", ...T.renderMail({ preheader: why.slice(0, 90), title: "Sauvegarde en échec", paragraphs: [`La sauvegarde du ${new Date(st.at).toLocaleString("fr-FR")} a échoué :`, why], button: { label: "Ouvrir les sauvegardes", url: `${SITE_URL}/admin/sauvegardes/history` }, footer: "Alerte automatique, une fois par exécution en échec." }) }).catch(() => {});
  } catch (e) { console.error("[backup-alert]", e.message); }
}, 600_000).unref();
setInterval(async () => {
  try { if (!CACHE()) return; const c = getEdge(); if (c.cdn.provider === "none" || !c.cdn.realIp || Date.now() - c.cdn.rangesAt < 7 * 86400_000) return; if (await cdnRefresh().then(() => true, () => false)) edgeWrite(); } catch { /* réessai à la prochaine heure */ }
}, 3600_000).unref();

// Planification interne de la sauvegarde (hébergement mutualisé sans minuterie système) : une fois par jour après 3 h
setInterval(() => {
  try { if (!BK() || !backupDue()) return; const c = spawn(process.execPath, ["--no-warnings", join(ROOT, "scripts", "backup.mjs")], { cwd: ROOT, detached: true, stdio: "ignore" }); c.unref(); } catch (e) { console.error("[backup-auto]", e.message); }
}, 600_000).unref();

// Traduction automatique : un passage toutes les 5 minutes (2 articles au plus, budget quotidien respecté) ; reconstruction si des traductions sont publiées
setInterval(() => { translateRun({ rebuild, max: 2 }).catch((e) => console.error("[translate]", e.message)); }, 300_000).unref();
