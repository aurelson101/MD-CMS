// Rubriques « Extensions » et « Thèmes » (administrateur uniquement).
//  - Plugins : ceux livrés avec MD-CMS s'activent et se désactivent ; l'import de plugins tiers est volontairement fermé (docs/EXTENSIONS.md).
//  - Thèmes : Classic est livré et actif par défaut ; on peut importer un thème (archive .zip : style, gabarit de page, images), l'activer, le supprimer.
// Un thème est de la donnée vérifiée (lib/theme.mjs), jamais du code exécuté.
import { readFileSync, existsSync, statSync, readdirSync, rmSync, renameSync, mkdirSync, realpathSync } from "node:fs";
import { join, sep, extname } from "node:path";
import { execFile } from "node:child_process";
import { ROOT, DATA } from "../lib/config.mjs";
import { esc, markdown } from "../lib/markdown.mjs";
import * as XP from "../lib/extplugins.mjs";
import { listPlugins, findPlugin, setActive, isActive, activeMenus } from "../lib/plugins.mjs";
import { listThemes, loadTheme, themeFiles, setActiveTheme, installTheme, removeTheme, validatePackage, activeThemeId } from "../lib/themes.mjs";
import { THEME_ID } from "../lib/theme.mjs";
import { provideMenu, ICONS } from "./menu.mjs";
import { readZip, writeZip } from "./zip.mjs";

const CORE = [["waf", "Pare-feu (WAF)", "Règles nginx, détection et blocage"], ["langues", "Langues", "Traductions et interface multilingue"]];

// À appeler au démarrage et après chaque (dés)activation : le menu reflète les plugins actifs
export const syncMenus = () => provideMenu([...activeMenus(), ...XP.extMenus().filter((m) => m.icon in ICONS)]);   // plugins livrés actifs + plugins tiers actifs

// Aperçu d'un thème : le site est généré avec ce thème dans data/theme-preview/<id>/ (build.mjs en mode PREVIEW_OUT), sans toucher au site publié, puis servi sous
// /admin/themes/preview/<id>/. Réponses : chemins confinés au dossier, CSP sans script en ligne (seuls les scripts du site, livrés avec MD-CMS), jamais mis en cache.
const PREVIEW_DIR = () => join(DATA, "theme-preview");
const MIME = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json", xml: "application/xml", txt: "text/plain; charset=utf-8", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", ico: "image/x-icon", svg: "image/svg+xml", woff: "font/woff", woff2: "font/woff2", webmanifest: "application/manifest+json" };
const PREVIEW_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// URL → fichier du dossier d'aperçu (jamais en dehors de lui, liens symboliques compris) ; « /dossier/ » sert son index.html
function previewFile(dir, urlPath) {
  let p; try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes("\0") || p.includes("\\") || p.split("/").includes("..")) return null;
  let f = join(dir, p); try { if (statSync(f).isDirectory()) f = join(f, "index.html"); const real = realpathSync(f), root = realpathSync(dir); return real.startsWith(root + sep) && statSync(real).isFile() ? real : null; } catch { return null; }
}
let previewBusy = false;
const buildPreview = (id) => new Promise((resolve, reject) => {
  if (previewBusy) return reject(new Error("Un aperçu est déjà en cours de génération : patientez quelques secondes."));
  previewBusy = true;
  const base = PREVIEW_DIR(), tmp = join(base, `.${id}.${Date.now()}`), dest = join(base, id);
  mkdirSync(base, { recursive: true });
  execFile(process.execPath, ["--no-warnings", join(ROOT, "build.mjs")], { cwd: ROOT, timeout: 120_000, env: { ...process.env, PREVIEW_OUT: tmp, PREVIEW_THEME: id } }, (err, out, errOut) => {
    previewBusy = false;
    if (err) { rmSync(tmp, { recursive: true, force: true }); return reject(new Error(`Génération de l'aperçu impossible : ${String(errOut || out || err.message).split("\n").filter(Boolean).pop()?.slice(0, 160) || "erreur"}`)); }
    try {
      rmSync(dest, { recursive: true, force: true }); renameSync(tmp, dest);
      for (const n of readdirSync(base)) { const d = join(base, n); if (n !== id && Date.now() - statSync(d).mtimeMs > 3_600_000) rmSync(d, { recursive: true, force: true }); }   // vieux aperçus et restes d'échec
      resolve(dest);
    } catch (e) { reject(e); }
  });
});
export const removePreview = (id) => { if (THEME_ID.test(String(id))) rmSync(join(PREVIEW_DIR(), id), { recursive: true, force: true }); };

export function createExtensions(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, readBody, json, audit, rebuild, publishedPosts = () => [] } = D;
  const flash = (x) => `${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}`;
  const post = (ctx, action, fields, label, cls = "btn ghost sm", confirm = "") => `<form method="post" action="${action}" class="inl"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("")}<button class="${cls}">${label}</button></form>`;

  // Plugins tiers (dossier plugins/ ou archive importée) : voir lib/extplugins.mjs
  const permList = (perms) => (perms.length ? `<ul>${perms.map((k) => `<li>${esc(XP.PERMISSIONS[k] || k)}</li>`).join("")}</ul>` : "<p class=\"muted\">Aucune permission : ce plugin ne reçoit aucune donnée du blog.</p>");
  // Ce que le plugin a réellement publié sur le site à la dernière génération (écrit par build.mjs) : transparence sur l'effet des permissions « site-* »
  const siteReport = (p) => {
    if (!p.permissions.some((x) => XP.SITE_PERMS.includes(x))) return "";
    const r = XP.buildReport()[p.id]; if (!r) return '<p class="muted">Site : pas encore de génération depuis l\'activation (publiez ou cliquez sur « Republier »).</p>';
    if (r.error) return `<p class="flash err" role="alert">Dernière génération du site : le plugin a échoué (${esc(r.error)}). Le site a été publié sans ses contributions.</p>`;
    const parts = [r.head ? `${r.head} balise(s) d'en-tête` : "", r.blocks ? `${r.blocks} bloc(s) de texte` : "", r.pages?.length ? `page(s) ${r.pages.map((g) => `<code>/${esc(g)}/</code>`).join(", ")}` : "", r.css ? "une feuille de style" : ""].filter(Boolean);
    return `<p class="muted">Site, dernière génération (${esc(new Date(r.at).toLocaleString("fr-FR"))}) : ${parts.length ? parts.join(", ") : "aucune contribution"}.</p>${r.ignored?.length ? `<p class="flash" role="status">Ignoré par MD-CMS : ${r.ignored.map(esc).join(" ; ")}</p>` : ""}`;
  };
  const touchesSite = (p) => Boolean(p && !p.broken && p.permissions.some((x) => XP.SITE_PERMS.includes(x)));
  const thirdParty = (ctx) => {
    const iso = XP.isolation(), items = XP.list(), lr = (id) => XP.lastRun.get(id);
    const card = (p) => p.broken
      ? `<li class="plugin"><div class="plug-head"><strong>${esc(p.name)}</strong> <span class="pill bad">Invalide</span> <span class="muted">${p.uploaded ? "importé" : "dossier plugins/"}</span></div><p class="flash err">${esc(p.broken)}</p><p class="row">${p.uploaded ? post(ctx, "/admin/extensions/plugin-delete", { id: p.id }, "Supprimer", "btn bad sm", `Supprimer le dossier ${p.name} ?`) : `<span class="muted">Corrigez ou supprimez le dossier <code>plugins/${esc(p.id)}</code> à la main.</span>`}</p></li>`
      : `<li class="plugin${p.active ? " on" : ""}"><div class="plug-head"><strong>${esc(p.name)}</strong> <span class="muted">v${esc(p.version)}${p.author ? ` · ${esc(p.author)}` : ""}</span> <span class="pill ${p.active ? "ok" : p.suspended ? "bad" : "warn"}">${p.active ? "Actif" : p.suspended ? "Suspendu" : "Inactif"}</span> <span class="muted">${p.uploaded ? "importé" : "dossier plugins/"}</span></div>
${p.suspended ? '<p class="flash err" role="alert">Les fichiers ont changé depuis l\'activation : le plugin est suspendu. Relisez-les, puis réactivez-le.</p>' : ""}<p>${esc(p.description)}</p><details${p.active ? "" : " open"}><summary>Permissions demandées</summary>${permList(p.permissions)}</details>
${p.active && lr(p.id) && !lr(p.id).ok ? `<p class="flash err">Dernier appel en échec : ${esc(lr(p.id).error)}</p>` : ""}${p.active ? siteReport(p) : ""}<p class="row">${p.active ? post(ctx, "/admin/extensions/plugin-deactivate", { id: p.id }, "Désactiver", "btn ghost sm") : post(ctx, "/admin/extensions/plugin-activate", { id: p.id }, p.suspended ? "Réactiver" : "Activer", "btn sm", `Activer « ${p.name} » ? Ce plugin est du code tiers. Il s'exécutera isolé, avec seulement ces droits : ${p.permissions.map((k) => XP.PERMISSIONS[k]).join(" ; ") || "aucun"}. Ses fichiers (${p.files}) sont figés : toute modification le suspendra.`)}${p.active && p.permissions.includes("admin-page") ? `<a class="btn ghost sm" href="/admin/ext/${esc(p.id)}">Ouvrir</a>` : ""}${!p.active && p.uploaded ? post(ctx, "/admin/extensions/plugin-delete", { id: p.id }, "Supprimer", "btn bad sm", `Supprimer le plugin ${p.name} ?`) : ""}</p></li>`;
    return `<div class="card"><h2>Plugins tiers</h2><p class="muted">Déposez un dossier dans <code>plugins/</code> (avec <code>plugin.json</code> et <code>index.mjs</code>) ou importez une archive .zip : le plugin apparaît ici, <strong>inactif</strong>. L'activation fige ses fichiers et l'exécute <strong>dans un processus isolé</strong> : il ne peut lire que son dossier, rien écrire, rien lancer, et ne voit ni la base de données, ni les secrets, ni les sauvegardes. Il ne reçoit que les données de ses permissions.</p>
${iso.available ? "" : '<p class="flash err" role="alert">Ce Node ne propose pas le modèle de permissions : les plugins tiers ne peuvent pas être activés.</p>'}${iso.available && !iso.network ? '<p class="flash" role="status"><strong>Réseau non verrouillé :</strong> cette version de Node ne permet pas d\'interdire l\'accès réseau à un plugin. Une permission de lecture donne donc des données qu\'il pourrait envoyer ailleurs : n\'activez que du code que vous avez relu.</p>' : ""}
${items.length ? `<ul class="plugins">${items.map(card).join("")}</ul>` : '<p class="muted">Aucun plugin tiers installé.</p>'}
<form id="plugin-form" class="stack"><label>Archive du plugin (.zip)<input type="file" id="plugin-file" accept=".zip,application/zip"></label><p><button class="btn" id="plugin-go" type="submit">Importer le plugin</button></p></form><div id="plugin-out" hidden aria-live="polite"></div>
<p class="muted">Format et exemples : <a href="https://github.com/aurelson101/MD-CMS/blob/main/docs/EXTENSIONS.md">docs/EXTENSIONS.md</a>.</p></div>`;
  };
  const extensionsPage = (ctx, x = {}) => V.layout("Extensions", `<div class="bar"><h1>Extensions</h1></div>${flash(x)}
<div class="card"><h2>Plugins</h2><p class="muted">Les plugins ajoutent des fonctions à MD-CMS. Ils sont livrés avec le logiciel et ne chargent rien d'extérieur : la plupart sont actifs par défaut, l'import WordPress est à activer quand vous en avez besoin.</p>
<ul class="plugins">${listPlugins().map((p) => `<li class="plugin${p.active ? " on" : ""}"><div class="plug-head"><strong>${esc(p.name)}</strong> <span class="muted">v${esc(p.version)} · ${esc(p.author)}</span> <span class="pill ${p.active ? "ok" : "warn"}">${p.active ? "Actif" : "Inactif"}</span></div>
<p>${esc(p.description)}</p><details><summary>Ce que fait ce plugin</summary><ul>${p.does.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></details>
<p class="row">${post(ctx, "/admin/extensions/toggle", { id: p.id, active: p.active ? "0" : "1" }, p.active ? "Désactiver" : "Activer", p.active ? "btn ghost sm" : "btn sm", p.active ? p.offConfirm || "" : "")}${p.active ? `<a class="btn ghost sm" href="/admin/${esc(p.area)}">Ouvrir</a>` : ""}${p.docs ? `<span class="muted">Documentation : <code>${esc(p.docs)}</code></span>` : ""}</p></li>`).join("")}</ul></div>
${thirdParty(ctx)}
<div class="card"><h2>Modules du cœur</h2><p class="muted">Séparés du reste du code mais toujours présents : ils ne se désactivent pas ici.</p>
<ul class="stack">${CORE.map(([a, l, d]) => `<li><a href="/admin/${a}">${esc(l)}</a> <span class="muted">— ${esc(d)}</span></li>`).join("")}</ul></div>`, { ...ctx, active: "extensions" });

  const themesPage = (ctx, x = {}) => V.layout("Thèmes", `<div class="bar"><h1>Thèmes</h1></div>${flash(x)}
<div class="card"><h2>Thèmes installés</h2><p class="muted">Un thème change l'apparence et la structure des pages de votre site. Les couleurs, le logo et l'en-tête se règlent dans <a href="/admin/settings">Réglages</a>, les colonnes latérales dans <a href="/admin/widgets">Widgets</a>.</p>
<ul class="themes">${listThemes().map((t) => `<li class="theme${t.active ? " on" : ""}">${t.screenshot ? `<img class="shot" src="/admin/themes/shot/${esc(t.id)}" alt="Aperçu du thème ${esc(t.name)}" loading="lazy" width="240" height="150">` : `<div class="shot none" aria-hidden="true">${esc(t.name.slice(0, 2))}</div>`}
<div><strong>${esc(t.name)}</strong> <span class="muted">v${esc(t.version)}${t.author ? ` · ${esc(t.author)}` : ""}</span> ${t.active ? '<span class="pill ok">Actif</span>' : ""}${t.builtin ? ' <span class="pill">Livré</span>' : ""}
${t.broken ? `<p class="flash err">Thème invalide : ${esc(t.broken)}${t.builtin ? ` — dossier <code>themes/${esc(t.id)}</code> : corrigez-le ou supprimez-le à la main.` : ""}</p>` : `<p>${esc(t.description || "")}</p><p class="muted">${[t.hasLayout ? "gabarit de page" : "", t.hasCss ? "feuille de style" : ""].filter(Boolean).join(" · ") || "—"}</p>`}
<p class="row">${t.active || t.broken ? "" : post(ctx, "/admin/themes/preview", { id: t.id }, "Prévisualiser", "btn ghost sm")}${t.broken ? "" : `<a class="btn ghost sm" href="/admin/themes/export/${esc(t.id)}" download>Exporter (.zip)</a>`}${t.active || t.broken ? "" : post(ctx, "/admin/themes/activate", { id: t.id }, "Activer", "btn sm", "Activer ce thème ? Le site sera régénéré avec ce thème.")}${t.builtin || t.active ? "" : post(ctx, "/admin/themes/delete", { id: t.id }, "Supprimer", "btn bad sm", `Supprimer le thème ${t.name} ?`)}</p></div></li>`).join("")}</ul></div>
<div class="card"><h2>Importer un thème</h2><p class="muted">Archive <code>.zip</code> (8 Mo maximum) contenant <code>theme.json</code> et au moins un <code>layout.html</code> (gabarit de page) ou un <code>style.css</code>, plus des images et polices dans <code>assets/</code>. Un thème est de la <strong>donnée</strong>, pas du code : pas de script, pas de ressource externe, gabarit limité à des balises autorisées. Il est vérifié à l'import et installé <strong>inactif</strong> : l'activer est un second geste. Format et exemple : <code>docs/THEMES.md</code>.</p>
<form id="theme-form" class="stack"><label>Archive du thème<input type="file" id="theme-file" accept=".zip,application/zip"></label><p><button class="btn" id="theme-go" type="submit">Importer le thème</button></p></form><div id="theme-out" hidden aria-live="polite"></div></div>`, { ...ctx, active: "themes" });

  const back = (res, path, x) => redirect(res, `${path}?m=${x}`);
  async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/(extensions|themes)\/?/, "").replace(/\/$/, ""), area = path.startsWith("/admin/themes") ? "themes" : "extensions", ctx = await ctxOf(s);
    const q = new URL(req.url, "http://x").searchParams;
    if (req.method === "GET") {
      if (area === "themes" && sub.startsWith("shot/")) {                                   // aperçu : fichier fixe du thème, identifiant validé
        const id = sub.slice(5); if (!THEME_ID.test(id)) return send(res, 404, "");
        try { const t = loadTheme(id), n = ["png", "jpg", "jpeg", "webp"].map((e) => `screenshot.${e}`).find((e) => existsSync(join(t.dir, e))); if (!n) return send(res, 404, "");
          const mime = n.endsWith("png") ? "image/png" : n.endsWith("webp") ? "image/webp" : "image/jpeg", buf = readFileSync(join(t.dir, n));
          res.writeHead(200, { "content-type": mime, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'", "content-length": buf.length }); return res.end(buf);
        } catch { return send(res, 404, ""); }
      }
      if (area === "themes" && sub.startsWith("export/")) {                                  // export .zip : identifiant validé, fichiers filtrés par la liste blanche
        const id = sub.slice(7); if (!THEME_ID.test(id)) return send(res, 404, "");
        try { const buf = writeZip(themeFiles(id)); await audit(s.user.id, "theme_export", req, id);
          res.writeHead(200, { "content-type": "application/zip", "content-disposition": `attachment; filename="${id}.zip"`, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": buf.length }); return res.end(buf);
        } catch { return send(res, 404, ""); }
      }
      if (area === "themes" && sub.startsWith("preview/")) {
        const m = path.match(/^\/admin\/themes\/preview\/([a-z0-9][a-z0-9-]{0,40})(\/.*)?$/); if (!m || !THEME_ID.test(m[1])) return send(res, 404, "");
        const dir = join(PREVIEW_DIR(), m[1]);
        if (!existsSync(dir)) return redirect(res, `/admin/themes?e=${encodeURIComponent("Aperçu non généré : cliquez sur Prévisualiser.")}`);
        const file = previewFile(dir, m[2] || "/"); if (!file) return send(res, 404, "");
        const ext = extname(file).slice(1).toLowerCase(), head = { "content-type": MIME[ext] || "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "content-security-policy": PREVIEW_CSP, "referrer-policy": "no-referrer" };
        if (ext === "woff" || ext === "woff2") head["access-control-allow-origin"] = "*";
        let body = readFileSync(file);
        if (ext === "html") {                                                    // liens vers les fichiers de l'aperçu : restent dans l'aperçu ; le reste (médias…) pointe vers le site publié
          const prefix = `/admin/themes/preview/${m[1]}`;
          let html = body.toString("utf8").replace(/\b(href|src|action|poster)="(\/(?!\/)[^"#?]*)([^"]*)"/g, (all, attr, pth, rest) => (previewFile(dir, pth) ? `${attr}="${prefix}${pth}${rest}"` : all));
          const bar = `<div style="position:sticky;top:0;z-index:99999;background:#1f2937;color:#fff;font:14px system-ui,sans-serif;padding:.5rem 1rem;display:flex;gap:1rem;justify-content:space-between"><span>Aperçu du thème <strong>${esc(m[1])}</strong> — rien n'est publié</span><a style="color:#9ad" href="/admin/themes">← Retour aux thèmes</a></div>`;
          html = html.replace(/<body[^>]*>/, (b) => b + bar); body = Buffer.from(html);
        }
        head["content-length"] = body.length; res.writeHead(200, head); return res.end(body);
      }
      if (sub) return redirect(res, `/admin/${area}`);
      const x = { ok: V.MESSAGES[q.get("m")] || "", err: q.get("e") ? String(q.get("e")).slice(0, 200) : "" };
      return send(res, 200, area === "themes" ? themesPage(ctx, x) : extensionsPage(ctx, x));
    }
    if (req.method !== "POST") return redirect(res, `/admin/${area}`);
    const f = Object.fromEntries(new URLSearchParams((await readBody(req, 20_000)).toString("utf8")).entries());
    if (!csrfOk(req, s, f)) return send(res, 403, V.simplePage("Requête invalide", "Jeton CSRF invalide.", [`/admin/${area}`, "Retour"]));
    try {
      if (area === "extensions" && sub === "toggle") {
        const p = findPlugin(String(f.id)); if (!p) throw new Error("Plugin inconnu.");
        const on = f.active === "1"; setActive(p.id, on); syncMenus();
        if (["seo", "monetisation", "cache"].includes(p.id)) await rebuild();                                  // le site change (balisage, redirections, fichiers pour les IA)
        await audit(s.user.id, on ? "plugin_on" : "plugin_off", req, p.id); return back(res, "/admin/extensions", on ? "plugin-on" : "plugin-off");
      }
      if (area === "extensions" && (sub === "plugin-activate" || sub === "plugin-deactivate" || sub === "plugin-delete")) {
        const id = String(f.id || ""); if (!XP.PLUGIN_ID.test(id)) throw new Error("Identifiant de plugin invalide.");
        const site = touchesSite(XP.find(id));                                  // un plugin qui modifie le site : le site est régénéré pour refléter l'activation ou le retrait
        if (sub === "plugin-activate") XP.activate(id); else if (sub === "plugin-deactivate") XP.deactivate(id); else XP.remove(id);
        syncMenus(); if (site) await rebuild(); await audit(s.user.id, { "plugin-activate": "plugin_ext_on", "plugin-deactivate": "plugin_ext_off", "plugin-delete": "plugin_ext_delete" }[sub], req, id);
        return back(res, "/admin/extensions", sub === "plugin-activate" ? "plugin-on" : sub === "plugin-deactivate" ? "plugin-off" : "plugin-del");
      }
      if (area === "themes" && sub === "activate") {
        const id = String(f.id); setActiveTheme(id);
        await audit(s.user.id, "theme_activate", req, id); await rebuild(); return back(res, "/admin/themes", "theme-on");
      }
      if (area === "themes" && sub === "preview") {
        const id = String(f.id); if (!THEME_ID.test(id)) throw new Error("Identifiant de thème invalide."); loadTheme(id);       // refuse un thème absent ou invalide
        await buildPreview(id); await audit(s.user.id, "theme_preview", req, id); return redirect(res, `/admin/themes/preview/${id}/`);
      }
      if (area === "themes" && sub === "delete") { const id = String(f.id); removeTheme(id); removePreview(id); await audit(s.user.id, "theme_delete", req, id); return back(res, "/admin/themes", "theme-del"); }
    } catch (e) { return redirect(res, `/admin/${area}?e=${encodeURIComponent(String(e.message).slice(0, 180))}`); }
    return redirect(res, `/admin/${area}`);
  }

  // Page d'un plugin tiers actif dans l'administration (/admin/ext/<id>) : texte Markdown fourni par le plugin, rendu par NOTRE moteur (aucun HTML du plugin n'est repris tel quel)
  async function handleExt(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const m = path.match(/^\/admin\/ext\/([a-z][a-z0-9-]{1,20})(\/settings)?\/?$/);
    const p = m && XP.find(m[1]);
    if (!p || p.broken || !p.active) return send(res, 404, V.simplePage("Plugin inactif", "Ce plugin n'est pas installé ou pas activé.", ["/admin/extensions", "Extensions"]));
    if (s.user.role !== "admin") return send(res, 403, V.simplePage("Accès refusé", "Les plugins sont réservés à l'administrateur.", ["/admin/dashboard", "Retour"]));
    const ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams;
    if (m[2]) {
      if (req.method !== "POST") return redirect(res, `/admin/ext/${p.id}`);
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 20_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return send(res, 403, V.simplePage("Requête invalide", "Jeton CSRF invalide.", [`/admin/ext/${p.id}`, "Retour"]));
      XP.saveSettings(p.id, f); await audit(s.user.id, "plugin_ext_settings", req, p.id); if (touchesSite(p)) await rebuild(); return redirect(res, `/admin/ext/${p.id}?saved=1`);
    }
    let body = "", title = p.name;
    if (p.permissions.includes("admin-page")) {
      const r = await XP.run(p.id, "admin.page", { query: Object.fromEntries([...q.entries()].slice(0, 10).map(([k, v]) => [k.slice(0, 40), v.slice(0, 200)])), ...(p.permissions.includes("read-content") ? { posts: publishedPosts().slice(0, 500) } : {}) });
      const out = r.ok && r.result && typeof r.result === "object" ? r.result : null;
      body = out && typeof out.markdown === "string" ? `<div class="card prose">${markdown(out.markdown.slice(0, 100_000))}</div>` : `<p class="flash err" role="alert">Le plugin n'a pas pu afficher sa page : ${esc(r.ok ? "réponse sans texte (attendu : { title, markdown })" : r.error)}</p>`;
      if (out && typeof out.title === "string" && out.title.trim()) title = out.title.trim().slice(0, 80);
    }
    const set = p.settings.length ? `<div class="card"><h2>Réglages</h2><form method="post" action="/admin/ext/${esc(p.id)}/settings" class="stack">${V.csrfField(ctx.csrf)}${p.settings.map((st) => { const v = XP.settingsOf(p)[st.key]; return st.type === "bool" ? `<label class="chk"><input type="checkbox" name="${esc(st.key)}" value="1"${v ? " checked" : ""}> <span>${esc(st.label)}</span></label>` : V.field(esc(st.label), `<input name="${esc(st.key)}" type="${st.type === "number" ? "number" : "text"}" maxlength="200" value="${esc(v)}">`); }).join("")}<p><button class="btn">Enregistrer</button></p></form></div>` : "";
    return send(res, 200, V.layout(esc(title), `<div class="bar"><h1>${esc(title)}</h1></div>${q.get("saved") ? '<p class="flash ok" role="status">Réglages enregistrés.</p>' : ""}${body}${set}<p class="muted">Plugin tiers « ${esc(p.name)} » v${esc(p.version)} : exécuté isolé, sans accès à la base ni aux secrets.</p>`, { ...ctx, active: `ext-${p.id}` }));
  }
  // Envoi d'une archive de plugin tiers : mêmes limites que les thèmes ; le plugin est installé INACTIF
  async function uploadPlugin(req, res, s) {
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    let buf; try { buf = await readBody(req, 4 * 1024 * 1024); } catch (e) { return json(res, e.status || 400, { error: "Archive trop volumineuse (4 Mo maximum)." }); }
    try {
      const r = XP.install(readZip(buf, { maxEntries: 200, maxEntry: 1_600_000, maxTotal: 3_000_000 }).map((e) => ({ name: e.name, data: e.read() })));
      syncMenus();
      if (r.replaced) await rebuild();   // un plugin actif remplacé est suspendu : ses contributions quittent le site
      await audit(s.user.id, "plugin_ext_import", req, `${r.id}${r.replaced ? " (remplacé)" : ""}`);
      return json(res, 200, { ok: true, id: r.id, name: r.name, replaced: r.replaced });
    } catch (e) { return json(res, 400, { error: String(e.message).slice(0, 300) }); }
  }

  // Envoi d'une archive de thème : même route que les autres imports (/admin/transfer/import), qui accepte déjà les gros corps côté nginx
  async function uploadTheme(req, res, s) {
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    let buf; try { buf = await readBody(req, 8 * 1024 * 1024); } catch (e) { return json(res, e.status || 400, { error: "Archive trop volumineuse (8 Mo maximum)." }); }
    try {
      const entries = readZip(buf, { maxEntries: 400, maxEntry: 2_100_000, maxTotal: 12_000_000 });
      const names = entries.map((e) => e.name.replace(/^\.\//, "")), top = new Set(names.map((n) => n.split("/")[0]));
      // Archive qui contient un dossier unique (cas courant d'un zip de dossier) : on le retire
      const wrapped = top.size === 1 && !names.some((n) => !n.includes("/")) ? [...top][0] + "/" : "";
      const pkg = validatePackage(wrapped ? entries.map((e) => ({ ...e, name: e.name.replace(/^\.\//, "").slice(wrapped.length) })) : entries);
      const r = installTheme(pkg);
      await audit(s.user.id, "theme_import", req, `${r.id}${r.replaced ? " (remplacé)" : ""}`);
      return json(res, 200, { ok: true, id: r.id, name: pkg.manifest.name, replaced: r.replaced, layout: Boolean(pkg.layout), css: Boolean(pkg.css) });
    } catch (e) { return json(res, 400, { error: String(e.message).slice(0, 300) }); }
  }
  return { handle, handleExt, uploadTheme, uploadPlugin, syncMenus, isActive, activeThemeId };
}
