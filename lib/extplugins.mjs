// Plugins tiers (dossier plugins/ ou archive importée dans data/plugins/) : détection, validation, activation, suppression et exécution ISOLÉE.
//
// Principe : un plugin est du code, donc jamais chargé dans le processus du blog. Il est détecté « inactif » ; l'activation fige l'empreinte SHA-256 de tous ses fichiers
// (un fichier modifié ensuite le suspend) ; chaque appel lance un processus Node séparé sous --permission (lecture limitée à son dossier, aucune écriture,
// aucun sous-processus, environnement vide) avec un délai maximal. Il ne reçoit que ce que son manifeste demande (permissions) et que l'administrateur a approuvé en l'activant.
// Limite connue : Node 22-24 ne sait pas verrouiller le réseau d'un processus ; les données confiées à un plugin peuvent donc être envoyées ailleurs. Voir docs/EXTENSIONS.md.
import { existsSync, readFileSync, readdirSync, lstatSync, writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROOT, DATA } from "./config.mjs";
import { findPlugin } from "./plugins.mjs";
import { markdown, esc } from "./markdown.mjs";
import { validateCss } from "./theme.mjs";

export const PLUGIN_ID = /^[a-z][a-z0-9-]{1,20}$/;
export const PERMISSIONS = {
  "admin-page": "Afficher une page dans l'administration (texte mis en forme, sans code)",
  "read-content": "Lire la liste de vos contenus publiés (titre, adresse, date, étiquettes, description), sans le texte ni les brouillons",
  events: "Être prévenu à chaque publication d'un contenu (titre, adresse, date)",
  // « Modifier le site » : quatre droits distincts, pour ne donner que le nécessaire. Rien n'est jamais repris tel quel : balises et texte sont validés ou rendus par MD-CMS.
  "site-head": "Ajouter des balises discrètes dans l'en-tête de TOUTES les pages (métadonnées, flux, liens d'identité qui rattachent votre site à un profil, données structurées), jamais de script ni de code de validation Search Console",
  "site-blocks": "Afficher du texte mis en forme dans le pied de page, la colonne latérale ou à la fin des articles (liens externes en nofollow, images externes retirées)",
  "site-pages": "Publier de nouvelles pages sur votre site, à des adresses encore libres : elles apparaissent dans Google et le plan du site, mais ne peuvent remplacer aucune page existante",
  "site-style": "Ajouter une feuille de style à TOUT le site (sans ressource externe) : elle peut changer ou masquer l'apparence de n'importe quelle page",
};
export const SITE_PERMS = ["site-head", "site-blocks", "site-pages", "site-style"];
export const MENU_GROUPS = ["contenu", "outils", "reglages", "securite", "suivi"];
const SETTING_TYPES = ["text", "bool", "number"], FILE_OK = /\.(mjs|json|md|txt)$/i, MAX_FILES = 100, MAX_BYTES = 1_500_000, MAX_DEPTH = 3;
const HOST = fileURLToPath(new URL("./plugin-host.mjs", import.meta.url));
export const dirs = () => [{ root: join(ROOT, "plugins"), uploaded: false }, { root: join(DATA, "plugins"), uploaded: true }];
const STATE = () => join(ROOT, "config", "plugins-external.json");
const readState = () => { try { const j = JSON.parse(readFileSync(STATE(), "utf8")); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
const writeState = (s) => { mkdirSync(join(ROOT, "config"), { recursive: true }); const f = STATE(); writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 1)); renameSync(`${f}.tmp`, f); };
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// Le modèle de permissions de Node est-il disponible ? (stable depuis Node 22.13, exigé par package.json) ; le réseau n'est verrouillable que si --allow-net existe
export const isolation = () => ({ available: process.allowedNodeEnvironmentFlags.has("--permission"), network: process.allowedNodeEnvironmentFlags.has("--allow-net") });

// ---------- Manifeste ----------
export function validateManifest(raw, folder) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("plugin.json illisible ou absent.");
  const id = String(raw.id ?? "");
  if (!PLUGIN_ID.test(id)) throw new Error("Identifiant invalide : 2 à 21 caractères, lettres minuscules, chiffres et tirets, commençant par une lettre.");
  if (folder && folder !== id) throw new Error("L'identifiant du manifeste ne correspond pas au nom du dossier.");
  if (findPlugin(id)) throw new Error(`« ${id} » est le nom d'un plugin livré avec MD-CMS : choisissez un autre identifiant.`);
  const name = clean(raw.name, 40); if (!name) throw new Error("Le nom du plugin est obligatoire.");
  const perms = Array.isArray(raw.permissions) ? [...new Set(raw.permissions.map(String))] : [];
  const unknown = perms.filter((p) => !PERMISSIONS[p]); if (unknown.length) throw new Error(`Permission inconnue : ${unknown.join(", ").slice(0, 60)}.`);
  let menu = null;
  if (raw.menu) {
    if (!perms.includes("admin-page")) throw new Error("Une entrée de menu demande la permission « admin-page ».");
    if (!MENU_GROUPS.includes(raw.menu.group)) throw new Error(`Groupe de menu inconnu (${MENU_GROUPS.join(", ")}).`);
    const label = clean(raw.menu.label, 40); if (!label || /[&"]/.test(label)) throw new Error("Libellé de menu invalide (40 caractères, sans & ni guillemets).");
    menu = { group: raw.menu.group, label, icon: clean(raw.menu.icon || "puzzle", 20) };
  }
  const settings = (Array.isArray(raw.settings) ? raw.settings : []).slice(0, 10).map((s) => {
    const key = String(s?.key ?? ""), type = String(s?.type ?? "text");
    if (!/^[a-z][a-z0-9_]{0,24}$/.test(key) || !SETTING_TYPES.includes(type)) throw new Error("Réglage invalide : clé a-z0-9_ (25 caractères) et type text, bool ou number.");
    return { key, type, label: clean(s.label || key, 60), default: type === "bool" ? Boolean(s.default) : type === "number" ? Number(s.default) || 0 : clean(s.default ?? "", 200) };
  });
  return { id, name, version: clean(raw.version || "0.0.0", 20), author: clean(raw.author, 60), description: clean(raw.description, 400), license: clean(raw.license, 30), permissions: perms, menu, settings };
}

// ---------- Fichiers et empreinte ----------
// Parcours strict : pas de lien symbolique, pas de fichier caché (sauf .DS_Store ignoré), extensions et tailles bornées. Renvoie [{ rel, data }] triés.
const cache = new Map();   // dossier → { sig, files } : évite de relire et de hacher les fichiers à chaque page d'administration (signature = noms, tailles, dates)
export function filesOf(root, { fresh = true } = {}) {
  const out = []; let total = 0, sig = "";
  const walk = (dir, rel, depth) => {
    if (depth > MAX_DEPTH) throw new Error("Dossiers trop profonds.");
    for (const e of readdirSync(dir).sort()) {
      const p = join(dir, e), r = rel ? `${rel}/${e}` : e, st = lstatSync(p);
      if (e === ".DS_Store") continue;
      if (e.startsWith(".")) throw new Error(`Fichier caché interdit : ${r}`);
      if (st.isSymbolicLink()) throw new Error(`Lien symbolique interdit : ${r}`);
      if (st.isDirectory()) { walk(p, r, depth + 1); continue; }
      if (!st.isFile() || !FILE_OK.test(e)) throw new Error(`Type de fichier non autorisé : ${r} (seuls .mjs, .json, .md et .txt sont acceptés).`);
      total += st.size; if (out.length >= MAX_FILES || total > MAX_BYTES) throw new Error("Plugin trop volumineux (100 fichiers, 1,5 Mo au plus).");
      sig += `${r}:${st.size}:${st.mtimeMs};`;
      out.push({ rel: r, data: null, p });
    }
  };
  walk(root, "", 0);
  const hit = !fresh && cache.get(root); if (hit && hit.sig === sig) return hit.files;   // listage : le cache suffit ; une EXÉCUTION relit toujours tout (fresh)
  for (const f of out) { f.data = readFileSync(f.p); delete f.p; }
  cache.set(root, { sig, files: out });
  return out;
}
export const hashOf = (files) => createHash("sha256").update(files.map((f) => `${f.rel}\0${createHash("sha256").update(f.data).digest("hex")}\n`).join("")).digest("hex");

// ---------- Inventaire ----------
// Chaque dossier de plugins/ et de data/plugins/ ; un doublon d'identifiant ou un plugin invalide est listé avec son erreur, jamais activable.
export function list({ fresh = false } = {}) {
  const st = readState(), seen = new Set(), out = [];
  for (const { root, uploaded } of dirs()) {
    if (!existsSync(root)) continue;
    for (const e of readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const dir = join(root, e.name), base = { id: e.name, dir, uploaded };
      try {
        const files = filesOf(dir, { fresh }), manifestFile = files.find((f) => f.rel === "plugin.json");
        if (!manifestFile) throw new Error("plugin.json absent.");
        if (!files.some((f) => f.rel === "index.mjs")) throw new Error("index.mjs absent.");
        const m = validateManifest(JSON.parse(manifestFile.data.toString("utf8")), e.name);
        if (seen.has(m.id)) throw new Error("Identifiant déjà utilisé par un autre dossier.");
        seen.add(m.id);
        const hash = hashOf(files), s = st[m.id] || {};
        out.push({ ...base, ...m, hash, files: files.length, activatedAt: s.at || "", active: s.active === true && s.hash === hash, suspended: s.active === true && s.hash !== hash, approved: s.perms || null, settingsValues: s.settings || {} });
      } catch (err) { out.push({ ...base, name: e.name, version: "?", broken: String(err.message).slice(0, 200), active: false }); }
    }
  }
  return out.sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
}
export const find = (id, o) => list(o).find((p) => p.id === id);

// ---------- Activation, suppression, installation ----------
export function activate(id) {
  const p = find(id, { fresh: true }); if (!p) throw new Error("Plugin introuvable.");   // l'empreinte figée est celle des fichiers lus à l'instant
  if (p.broken) throw new Error(`Plugin invalide : ${p.broken}`);
  if (!isolation().available) throw new Error("Ce Node ne propose pas le modèle de permissions : l'isolation des plugins est impossible, activation refusée.");
  const st = readState(); st[id] = { active: true, hash: p.hash, perms: p.permissions, at: new Date().toISOString(), settings: st[id]?.settings || {} };
  writeState(st);
}
export function deactivate(id) { const st = readState(); if (st[id]) { st[id].active = false; writeState(st); } }
export function remove(id) {
  const p = find(id); if (!p) throw new Error("Plugin introuvable.");
  if (!p.uploaded) throw new Error(`Ce plugin est dans le dossier plugins/ : supprimez le dossier plugins/${p.id} à la main.`);
  if (p.active) throw new Error("Ce plugin est actif : désactivez-le avant de le supprimer.");
  rmSync(p.dir, { recursive: true, force: true });
  const st = readState(); delete st[id]; writeState(st);
}
// entries : [{ name, data }] d'une archive déjà lue (limites de taille posées par l'appelant). Un dossier unique englobant est retiré. Écriture atomique dans data/plugins/<id>.
export function install(entries) {
  const names = entries.map((e) => e.name.replace(/^\.\//, "")), top = new Set(names.map((n) => n.split("/")[0])), wrapped = top.size === 1 && !names.some((n) => !n.includes("/")) ? `${[...top][0]}/` : "";
  const files = entries.filter((e) => !e.name.endsWith("/")).map((e) => ({ rel: e.name.replace(/^\.\//, "").slice(wrapped.length), data: Buffer.from(e.data) })).filter((f) => f.rel && !f.rel.endsWith(".DS_Store"));
  if (files.length > MAX_FILES || files.reduce((a, f) => a + f.data.length, 0) > MAX_BYTES) throw new Error("Plugin trop volumineux (100 fichiers, 1,5 Mo au plus).");
  for (const f of files) {
    if (f.rel.startsWith("/") || f.rel.split("/").some((s) => s === ".." || s === "." || s.startsWith("."))) throw new Error(`Nom de fichier refusé : ${f.rel.slice(0, 60)}`);
    if (f.rel.split("/").length > MAX_DEPTH + 1) throw new Error("Dossiers trop profonds.");
    if (!FILE_OK.test(f.rel)) throw new Error(`Type de fichier non autorisé : ${f.rel.slice(0, 60)} (seuls .mjs, .json, .md et .txt sont acceptés).`);
  }
  const mf = files.find((f) => f.rel === "plugin.json"); if (!mf) throw new Error("plugin.json absent de l'archive.");
  if (!files.some((f) => f.rel === "index.mjs")) throw new Error("index.mjs absent de l'archive.");
  let raw; try { raw = JSON.parse(mf.data.toString("utf8")); } catch { throw new Error("plugin.json illisible."); }
  const m = validateManifest(raw, null);
  if (existsSync(join(ROOT, "plugins", m.id))) throw new Error(`Un dossier plugins/${m.id} existe déjà : supprimez-le à la main avant d'importer ce plugin.`);
  const base = join(DATA, "plugins"), tmp = join(base, `.${m.id}.tmp`), dest = join(base, m.id);
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  try {
    for (const f of files) { const p = join(tmp, f.rel); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, f.data); }
    filesOf(tmp);   // revalidation sur disque
    const replaced = existsSync(dest); rmSync(dest, { recursive: true, force: true }); renameSync(tmp, dest);
    return { id: m.id, name: m.name, replaced };   // un plugin actif remplacé change d'empreinte : il est suspendu jusqu'à une nouvelle activation
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e; }
}

// ---------- Réglages déclarés par le manifeste ----------
export function saveSettings(id, form) {
  const p = find(id); if (!p || p.broken) throw new Error("Plugin introuvable.");
  const values = {};
  for (const s of p.settings) {
    const v = form[s.key];
    values[s.key] = s.type === "bool" ? v === "1" || v === "on" || v === true : s.type === "number" ? (Number.isFinite(Number(v)) && String(v ?? "").trim() !== "" ? Number(v) : s.default) : clean(v ?? s.default, 200);
  }
  const st = readState(); st[id] = { ...(st[id] || { active: false }), settings: values }; writeState(st);
}
export const settingsOf = (p) => Object.fromEntries(p.settings.map((s) => [s.key, s.key in (p.settingsValues || {}) ? p.settingsValues[s.key] : s.default]));
export const extMenus = () => list().filter((p) => p.active && p.menu && p.permissions.includes("admin-page")).map((p) => ({ group: p.menu.group, area: `ext-${p.id}`, href: `/admin/ext/${p.id}`, label: p.menu.label, icon: p.menu.icon, order: 60 }));

// ---------- Exécution isolée ----------
let running = 0;
export const lastRun = new Map();   // id → { at, event, ok, error } : visible dans l'administration
export function run(id, event, payload = {}, { timeoutMs = Number(process.env.PLUGIN_TIMEOUT_MS) || 5000 } = {}) {
  return new Promise((resolve) => {
    const done = (r) => { lastRun.set(id, { at: new Date().toISOString(), event, ok: r.ok, error: r.error || "" }); resolve(r); };
    const p = find(id, { fresh: true });   // exécution : fichiers relus et empreinte recalculée à chaque appel
    if (!p || p.broken) return done({ ok: false, error: "Plugin introuvable ou invalide." });
    if (p.suspended) return done({ ok: false, error: "Fichiers modifiés depuis l'activation : relisez-les puis réactivez le plugin." });
    if (!p.active) return done({ ok: false, error: "Plugin inactif." });
    if (!isolation().available) return done({ ok: false, error: "Isolation indisponible sur ce Node." });
    if (running >= 4) return done({ ok: false, error: "Trop d'appels de plugins en cours." });
    running++;
    // Lecture limitée au dossier du plugin et à l'hôte ; aucune écriture, aucun sous-processus, aucun thread ; 96 Mo de mémoire ; environnement vide
    const child = spawn(process.execPath, ["--permission", `--allow-fs-read=${p.dir}`, `--allow-fs-read=${HOST}`, "--max-old-space-size=96", "--no-warnings", HOST, p.dir], { cwd: p.dir, env: {}, stdio: ["pipe", "pipe", "ignore"] });
    const chunks = []; let size = 0, finished = false;
    const end = (r) => { if (finished) return; finished = true; clearTimeout(timer); running--; try { child.kill("SIGKILL"); } catch { /* déjà terminé */ } done(r); };
    const timer = setTimeout(() => end({ ok: false, error: `Délai dépassé (${Math.round(timeoutMs / 1000)} s).` }), timeoutMs);
    child.stdout.on("data", (d) => { size += d.length; if (size > 300_000) return end({ ok: false, error: "Réponse trop volumineuse." }); chunks.push(d); });
    child.on("error", (e) => end({ ok: false, error: `Lancement impossible : ${String(e.message).slice(0, 80)}` }));
    child.on("close", () => {
      const line = Buffer.concat(chunks).toString("utf8").split("\n").filter(Boolean).pop() || "";
      try { const j = JSON.parse(line); end(j && j.ok ? { ok: true, result: j.result } : { ok: false, error: String(j?.error || "Erreur du plugin.").slice(0, 300) }); } catch { end({ ok: false, error: "Le plugin n'a pas répondu correctement." }); }
    });
    child.stdin.on("error", () => { /* le plugin a fini avant de lire */ });
    child.stdin.end(JSON.stringify({ id, event, payload, settings: settingsOf(p) }));
  });
}
// Prévient les plugins qui ont la permission « events » (sans attendre ni propager une erreur)
export function emit(event, payload) { for (const p of list()) if (p.active && p.permissions.includes("events")) run(p.id, event, payload).catch(() => {}); }

// ---------- Modifier le site (build) ----------
// À chaque génération du site, les plugins qui ont une permission « site-* » sont appelés (événement « site.build ») et renvoient des CONTRIBUTIONS DÉCLARATIVES :
//   { head: [{ tag: "meta"|"link"|"jsonld", … }], blocks: [{ place: "footer"|"post-end"|"sidebar", title?, markdown }], pages: [{ slug, title, description?, markdown, noindex? }], css }
// Tout est revalidé ici, selon les permissions APPROUVÉES du manifeste : une contribution hors permission, invalide ou trop grosse est ignorée (et signalée dans l'administration).
// Un plugin ne peut ni injecter de script, ni de HTML brut, ni de ressource externe, ni remplacer une page existante. Un plugin en échec ne fait jamais échouer la génération.
export const BLOCK_PLACES = ["footer", "post-end", "sidebar"];
const META_OK = new Set(["theme-color", "keywords", "application-name", "apple-mobile-web-app-title", "format-detection", "fediverse:creator"]), META_PROPRIETE = /verif|validate|domain_verify/i;   // codes de validation de propriété (Search Console, Bing, Yandex, Pinterest, Facebook…) : réservés à l'administrateur (SEO & GEO → Réglages)
const FEED_TYPES = new Set(["application/rss+xml", "application/atom+xml", "application/feed+json"]), LINK_REL = new Set(["me", "author", "alternate"]);
const urlOk = (u) => typeof u === "string" && /^(https:\/\/[^\s"'<>\\]{1,300}|\/(?!\/)[^\s"'<>\\]{0,300})$/.test(u);
const text = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
// Markdown → HTML assaini par notre moteur, puis : plus d'image qui ne vienne pas de ce site (pixel espion), liens externes en nofollow ugc
export function pluginHtml(md) {
  return markdown(String(md ?? "").slice(0, 100_000))
    .replace(/<img\b[^>]*>/gi, (t) => { const m = t.match(/\bsrc="([^"]*)"/i); return m && /^\/(?!\/)/.test(m[1]) ? t : ""; })
    .replace(/<a\b([^>]*?)\bhref="(https?:[^"]*|\/\/[^"]*)"([^>]*)>/gi, (_t, a, h, b) => `<a${a.replace(/\brel="[^"]*"\s*/i, "")}href="${h}"${b.replace(/\s*\brel="[^"]*"/i, "")} rel="nofollow ugc noopener">`);
}
export function sanitizeSite(out, perms = []) {
  const res = { head: [], blocks: [], pages: [], css: "", ignored: [] }, ign = (m) => { if (res.ignored.length < 12) res.ignored.push(m); };
  if (!out || typeof out !== "object" || Array.isArray(out)) { ign("réponse sans contributions"); return res; }
  const has = (p) => perms.includes(p);
  if (out.head !== undefined) {
    if (!has("site-head")) ign("« head » sans la permission site-head");
    else if (!Array.isArray(out.head)) ign("« head » doit être une liste");
    else {
      let ld = 0;
      for (const h of out.head.slice(0, 20)) {
        if (h?.tag === "meta" && META_PROPRIETE.test(String(h.name))) ign(`balise « ${text(h.name, 40)} » refusée : un code de validation de propriété donnerait au plugin la main sur votre site dans les moteurs de recherche (à saisir dans SEO & GEO → Réglages)`);
        else if (h?.tag === "meta" && META_OK.has(h.name) && typeof h.content === "string" && h.content.length <= 300) res.head.push(`<meta name="${esc(h.name)}" content="${esc(text(h.content, 300))}">`);
        else if (h?.tag === "link" && LINK_REL.has(h.rel) && urlOk(h.href) && (h.rel !== "alternate" || FEED_TYPES.has(h.type))) res.head.push(`<link rel="${h.rel}" href="${esc(h.href)}"${h.rel === "alternate" ? ` type="${h.type}"` : ""}${h.title ? ` title="${esc(text(h.title, 100))}"` : ""}>`);
        else if (h?.tag === "jsonld" && h.data && typeof h.data === "object" && ld < 5) { const j = JSON.stringify(h.data); if (j.length <= 20_000) { ld++; res.head.push(`<script type="application/ld+json">${j.replace(/</g, "\\u003c")}</script>`); } else ign("jsonld trop volumineux (20 Ko)"); }
        else ign(`balise refusée : ${text(JSON.stringify(h), 70)}`);
      }
      if (out.head.length > 20) ign("plus de 20 balises : le reste est ignoré");
    }
  }
  if (out.blocks !== undefined) {
    if (!has("site-blocks")) ign("« blocks » sans la permission site-blocks");
    else if (!Array.isArray(out.blocks)) ign("« blocks » doit être une liste");
    else for (const b of out.blocks.slice(0, 5)) {
      if (BLOCK_PLACES.includes(b?.place) && typeof b.markdown === "string" && b.markdown.length <= 20_000) res.blocks.push({ place: b.place, title: text(b.title, 80), html: pluginHtml(b.markdown) });
      else ign(`bloc refusé (emplacement ${text(b?.place, 20)})`);
    }
  }
  if (out.pages !== undefined) {
    if (!has("site-pages")) ign("« pages » sans la permission site-pages");
    else if (!Array.isArray(out.pages)) ign("« pages » doit être une liste");
    else for (const g of out.pages.slice(0, 10)) {
      if (g && /^[a-z0-9][a-z0-9-]{1,60}$/.test(String(g.slug)) && typeof g.markdown === "string" && text(g.title, 120)) res.pages.push({ slug: g.slug, title: text(g.title, 120), description: text(g.description, 300), html: pluginHtml(g.markdown), noindex: g.noindex === true });
      else ign(`page refusée : ${text(g?.slug, 40)}`);
    }
  }
  if (out.css !== undefined) {
    if (!has("site-style")) ign("« css » sans la permission site-style");
    else if (typeof out.css !== "string" || out.css.length > 50_000) ign("css trop volumineux (50 Ko) ou invalide");
    else { try { validateCss(out.css); res.css = out.css; } catch (e) { ign(`css refusé : ${String(e.message).slice(0, 100)}`); } }
  }
  return res;
}
const REPORT = () => join(DATA, "plugins-build.json");
export const buildReport = () => { try { return JSON.parse(readFileSync(REPORT(), "utf8")); } catch { return {}; } };
// Appelée par build.mjs une seule fois, avant la génération des pages. site : informations publiques ; posts : liste publique (donnée seulement aux plugins ayant « read-content »).
export async function collectSite(payload, { timeoutMs = 3000 } = {}) {
  const all = { head: [], blocks: [], pages: [], css: [], report: {} }, owner = new Map();
  if (!isolation().available) return all;
  // Ordre = date d'activation : un plugin récent ne peut pas prendre l'adresse d'un plugin plus ancien (ni l'ordre alphabétique décider qui possède une adresse)
  const active = list({ fresh: true }).filter((p) => p.active && p.permissions.some((x) => SITE_PERMS.includes(x))).sort((a, b) => a.activatedAt.localeCompare(b.activatedAt) || a.id.localeCompare(b.id)).slice(0, 8);
  for (const p of active) {
    const at = new Date().toISOString(), r = await run(p.id, "site.build", { site: payload.site, ...(p.permissions.includes("read-content") ? { posts: payload.posts } : {}) }, { timeoutMs });
    if (!r.ok) { all.report[p.id] = { at, error: r.error }; continue; }
    const c = sanitizeSite(r.result, p.permissions);
    // Une balise <meta name="…"> n'a de sens qu'une fois par page (deux « theme-color » = le navigateur en choisit une au hasard) : la plus ancienne l'emporte, comme pour les adresses de pages
    c.head = c.head.filter((html) => {
      const k = /^<meta name="([^"]+)"/.exec(html)?.[1]?.toLowerCase(); if (!k) return true;
      if (!owner.has(k)) { owner.set(k, p.id); return true; }
      c.ignored.push(`balise « ${k} » : déjà définie par le plugin « ${owner.get(k)} » (activé avant)`); return false;
    });
    all.head.push(...c.head.map((html) => ({ id: p.id, html }))); all.blocks.push(...c.blocks.map((b) => ({ id: p.id, ...b }))); all.pages.push(...c.pages.map((g) => ({ id: p.id, ...g }))); if (c.css) all.css.push({ id: p.id, css: c.css });
    all.report[p.id] = { at, head: c.head.length, blocks: c.blocks.length, pages: c.pages.map((g) => g.slug), css: Boolean(c.css), ignored: c.ignored };
  }
  all.head.splice(60); all.pages.splice(30);
  saveReport(all.report);
  return all;
}
export function saveReport(report) { try { mkdirSync(DATA, { recursive: true }); writeFileSync(`${REPORT()}.tmp`, JSON.stringify(report)); renameSync(`${REPORT()}.tmp`, REPORT()); } catch { /* compte rendu facultatif */ } }
