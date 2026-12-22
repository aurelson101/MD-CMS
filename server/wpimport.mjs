// Rubrique « Migration WordPress » (administrateur uniquement) : import d'un export WordPress (WXR, XML) vers MD-CMS.
//   1. Envoi du fichier (par /admin/transfer/import, qui accepte déjà les gros corps) → analyse, rien n'est écrit dans le blog.
//   2. Choix des options → import en tâche de fond : images téléchargées dans la médiathèque, articles et pages convertis en Markdown,
//      commentaires approuvés, anciennes adresses redirigées. Le site n'est régénéré qu'à la fin : pendant l'import, les visiteurs ne voient rien.
// Aucune route publique : tout passe par /admin/… (session, MFA, CSRF, rôle administrateur).
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, chmodSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { DATA, ROOT } from "../lib/config.mjs";
import { slugify } from "../lib/markdown.mjs";
import { saveItem, readItem, listItems, RESERVED, todayParis } from "../lib/content.mjs";
import { history as backupHistory } from "../backup/run.mjs";
import { allLanguages } from "../lib/i18n.mjs";
import { buildMenu, parseWxr, prepare, toMarkdown, imageUrls, describe } from "../lib/wordpress.mjs";
import { fetchImage } from "./fetchimg.mjs";
import { processUpload } from "./media.mjs";
import { snapshot } from "./history.mjs";

const DIR = join(DATA, "migration"), XML = join(DIR, "export.xml"), STATUS = join(DIR, "status.json");
const MAX_UPLOAD = 64 * 1024 * 1024, MAX_XML = 256 * 1024 * 1024, MAX_IMAGES = 3000, MAX_REDIRECTS = 5000, DEADLINE_MS = 45 * 60_000;
const REDIRECTS = join(ROOT, "config", "redirects.json");
const CONFLICT = new Set(["skip", "rename", "replace"]);

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const writeSecret = (f, data) => { mkdirSync(DIR, { recursive: true, mode: 0o700 }); const tmp = `${f}.tmp`; writeFileSync(tmp, data, { mode: 0o600 }); renameSync(tmp, f); try { chmodSync(f, 0o600); } catch { /* Windows */ } };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const normPath = (p) => { let x = p; try { x = decodeURIComponent(p); } catch { /* tel quel */ } return x.replace(/\/+$/, "").toLowerCase() || "/"; };
const sizeless = (u) => u.replace(/-\d{2,4}x\d{2,4}(\.[a-z0-9]{3,4})(\?.*)?$/i, "$1$2");   // photo-300x200.jpg → photo.jpg (l'original)

export function createWpImport(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, json, audit, rebuild, db, sniff } = D;
  const getImage = D.fetchImage || fetchImage, putImage = D.processUpload || processUpload;   // injectables : les tests n'ont pas de réseau
  let job = readJson(STATUS, {}).job || null, cancel = false, lastSave = 0;
  if (job?.state === "running") job = { ...job, state: "error", error: "Interrompu par un redémarrage du serveur : relancez l'import (les éléments déjà importés sont ignorés)." };

  const persist = (force = false) => {
    if (!force && Date.now() - lastSave < 1500) return;
    lastSave = Date.now(); const cur = readJson(STATUS, {});
    writeSecret(STATUS, JSON.stringify({ analysis: cur.analysis || null, job }));
  };
  const setJob = (patch, force = false) => { job = { ...job, ...patch }; persist(force); };

  // ---------- Analyse (aucune écriture dans le blog) ----------
  function analyse(buf) {
    let raw = buf;
    if (raw[0] === 0x1f && raw[1] === 0x8b) { try { raw = gunzipSync(raw, { maxOutputLength: MAX_XML }); } catch { throw new Error("Archive .gz illisible ou trop volumineuse."); } }
    const xml = raw.toString("utf8");
    if (!/<rss[\s>]/.test(xml.slice(0, 4000))) throw new Error("Ce fichier n'est pas un export WordPress : attendu le fichier .xml de « Outils → Exporter → Tout le contenu ».");
    const wx = parseWxr(xml), count = (st) => wx.posts.filter((p) => st.includes(p.status)).length;
    const exists = (kind, list) => list.filter((it) => readItem(kind, it.slug)).map((it) => it.slug);
    const a = {
      at: new Date().toISOString(), site: wx.site,
      counts: { posts: wx.posts.length, pages: wx.pages.length, published: count(["publish"]), drafts: count(["draft", "pending"]), scheduled: count(["future"]), private: count(["private"]),
        attachments: wx.attachments.size, comments: wx.posts.reduce((n, p) => n + p.comments.filter((c) => c.approved).length, 0), tags: new Set(wx.posts.flatMap((p) => p.tags)).size },
      conflicts: { posts: exists("post", wx.posts).slice(0, 50), pages: exists("page", wx.pages).slice(0, 50) },
      other: wx.other, skipped: wx.skipped, menus: [...wx.menus].map(([name, l]) => ({ name, count: l.length })).slice(0, 20),
      sample: wx.posts.slice(0, 6).map((p) => ({ title: p.title, slug: p.slug, date: p.date, status: p.status })),
    };
    writeSecret(XML, xml);
    writeSecret(STATUS, JSON.stringify({ analysis: a, job: null })); job = null;
    return a;
  }

  // ---------- Vérifications avant import : ce que l'administrateur doit savoir avant de lancer ----------
  async function preflight() {
    let sharp = false; try { await import("sharp"); sharp = true; } catch { /* conversion d'images indisponible */ }
    let backup = null; try { const h = backupHistory().find((x) => x.ok); backup = h ? { at: h.at } : null; } catch { /* module de sauvegarde absent */ }
    let free = null; try { const st = statfsSync(ROOT); free = st.bavail * st.bsize; } catch { /* non disponible sur cette plateforme */ }
    let posts = 0, pages = 0; try { posts = listItems("post", { drafts: true }).length; pages = listItems("page", { drafts: true }).length; } catch { /* dossier vide */ }
    return { sharp, backup, free, posts, pages };
  }

  // ---------- Import ----------
  async function run(o, userId, req) {
    if (job?.state === "running") throw new Error("Un import est déjà en cours.");
    if (!existsSync(XML)) throw new Error("Aucun fichier analysé : envoyez d'abord l'export WordPress.");
    cancel = false;
    const wx = parseWxr(readFileSync(XML, "utf8")), base = wx.site.link || "", siteHost = host(base);
    const rep = { created: [], replaced: [], skipped: [], errors: [], warnings: [], images: { done: 0, failed: 0, remote: 0 }, comments: 0, redirects: 0 };
    const t0 = Date.now(); job = { state: "running", phase: "Préparation", done: 0, total: 0, started: new Date().toISOString(), options: o, report: rep }; persist(true);
    const warn = (m) => { if (rep.warnings.length < 60 && !rep.warnings.includes(m)) rep.warnings.push(m); };
    const err = (m) => { if (rep.errors.length < 60) rep.errors.push(m); };

    try {
      const wanted = (it) => (it.password ? o.private : false) || (!it.password && (it.status === "publish" || it.status === "future")) || (o.drafts && (it.status === "draft" || it.status === "pending")) || (o.private && it.status === "private");
      const items = [...(o.posts ? wx.posts.filter(wanted).map((x) => ({ ...x, kind: "post" })) : []), ...(o.pages ? wx.pages.filter(wanted).map((x) => ({ ...x, kind: "page" })) : [])];
      if (!items.length) throw new Error("Rien à importer avec ces options.");
      const langs = new Set(allLanguages().map((l) => l.code)), used = new Set();

      // 1. Adresses : conflits avec l'existant, doublons dans l'export, mots réservés
      setJob({ phase: "Adresses des articles" });
      const free = (s) => !RESERVED.has(s) && !langs.has(s) && !used.has(s) && s.length <= 80;
      const plan = [];
      for (const it of items) {
        let slug = it.slug, mode = "new";
        const clash = (readItem("post", slug) || readItem("page", slug)) && true;
        if (clash && !RESERVED.has(slug) && !langs.has(slug) && !used.has(slug)) {
          if (o.onConflict === "skip") { rep.skipped.push({ slug, title: it.title, why: "existe déjà" }); continue; }
          if (o.onConflict === "replace" && readItem(it.kind, slug)) mode = "replace";
          else slug = null;
        } else if (!free(slug)) slug = null;
        if (!slug) { let n = 2, s; const root = it.slug.slice(0, 74); do { s = `${root}-${n++}`; } while (!(free(s) && !readItem("post", s) && !readItem("page", s))); slug = s; mode = "renamed"; }
        used.add(slug); plan.push({ it, slug, mode });
      }
      const linkMap = new Map(), byId = new Map();
      for (const p of plan) {
        try { const u = new URL(p.it.link); if (host(u.href) === siteHost) linkMap.set(normPath(u.pathname), `/${p.slug}/`); } catch { /* lien absent */ }
        byId.set(`${p.it.type === "page" ? "page_id" : "p"}=${p.it.id}`, `/${p.slug}/`);
      }
      const attUrls = new Set([...wx.attachments.values()].map((a) => a.url));

      // 2. Conversion HTML (arbre) et inventaire des images
      setJob({ phase: "Analyse des contenus", total: plan.length, done: 0 });
      const prepared = new Map(), want = new Set();
      for (const p of plan) {
        const { tree, warnings } = prepare(p.it.html, { attachments: wx.attachments, postId: p.it.id });
        for (const w of warnings) warn(`Shortcode ${w} supprimé (contenu fourni par une extension WordPress).`);
        prepared.set(p.it.id, tree);
        if (o.images) for (const u of imageUrls(tree, base)) want.add(u);
        const th = wx.attachments.get(p.it.thumb); if (o.images && th) want.add(th.url);
      }

      // 3. Images : celles du site d'origine (et de son CDN WordPress) sont copiées dans la médiathèque ; les autres restent des liens distants
      const local = new Map();
      if (o.images) {
        const ours = (u) => { const h = host(u); return h === siteHost || h.endsWith(".wp.com") || h === "wp.com" || attUrls.has(u); };
        const todo = [...want].filter((u) => /^https?:/.test(u));
        const mine = todo.filter(ours).slice(0, MAX_IMAGES); rep.images.remote = todo.length - mine.length;
        if (todo.length > MAX_IMAGES && mine.length === MAX_IMAGES) warn(`Plus de ${MAX_IMAGES} images : les suivantes restent hébergées sur l'ancien site.`);
        // Une seule récupération par image d'origine, même si le contenu cite plusieurs de ses miniatures
        const groups = new Map(); for (const u of mine) { const k = sizeless(u); groups.set(k, [...(groups.get(k) || []), u]); }
        const queue = [...groups.entries()];
        setJob({ phase: "Téléchargement des images", total: queue.length, done: 0 });
        let next = 0, doneN = 0;
        const worker = async () => {
          for (;;) {
            const g = queue[next++]; if (g === undefined || cancel || Date.now() - t0 > DEADLINE_MS) return;
            const [key, urls] = g;
            try {
              let buf, lastErr;
              for (const cand of new Set([key, ...urls])) {
                for (const c of new Set([cand, cand.replace(/^http:/, "https:")])) { try { buf = await getImage(c); break; } catch (e) { lastErr = e; } }
                if (buf) break;
              }
              if (!buf) throw lastErr || new Error("introuvable");
              const kind = sniff(buf); if (!kind) throw new Error("format non pris en charge");
              let b = "image"; try { b = slugify(decodeURIComponent(new URL(key).pathname.split("/").pop() || "").replace(/\.[^.]+$/, "")).slice(0, 40) || "image"; } catch { /* nom illisible */ }
              const url = (await putImage(buf, kind, `${b}-${randomBytes(3).toString("hex")}`)).url;
              local.set(key, url); for (const u of urls) local.set(u, url); rep.images.done++;
            } catch (e) { rep.images.failed++; if (rep.images.failed <= 15) err(`Image ${key.slice(0, 120)} : ${String(e.message).slice(0, 80)}`); }
            setJob({ done: ++doneN });
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        if (cancel) throw new Error("Import annulé.");
        if (Date.now() - t0 > DEADLINE_MS) warn("Délai dépassé pendant le téléchargement : les images restantes restent sur l'ancien site.");
      }
      const mapImg = (abs) => local.get(abs) || local.get(sizeless(abs)) || null;
      const mapLink = (abs) => {
        try { const u = new URL(abs); if (host(abs) !== siteHost) return null; const q = u.searchParams.get("p") ? `p=${u.searchParams.get("p")}` : u.searchParams.get("page_id") ? `page_id=${u.searchParams.get("page_id")}` : ""; return (q && byId.get(q)) || linkMap.get(normPath(u.pathname)) || null; }
        catch { return null; }
      };

      // 4. Écriture des articles et pages
      setJob({ phase: "Écriture des articles", total: plan.length, done: 0 });
      const saved = [], redirects = {}, files = new Set(), nested = [];
      for (const [k, p] of plan.entries()) {
        if (cancel) throw new Error("Import annulé.");
        const { it, slug, mode } = p;
        try {
          const md = toMarkdown(prepared.get(it.id), { base, mapImg, mapLink, attachmentUrls: attUrls });
          for (const m of md.matchAll(/\]\((https?:\/\/[^)\s]+\/wp-content\/uploads\/[^)\s]+\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|gz|epub|csv|mp3|mp4|mov|m4a|ogg|webm))\)/gi)) if (host(m[1]) === siteHost) files.add(m[1]);
          const th = wx.attachments.get(it.thumb), cover = (th && local.get(th.url)) || (md.match(/!\[[^\]]*\]\((\/media\/[a-z0-9._-]+)\)/) || [])[1] || "";
          const draft = Boolean(o.allDraft) || it.password || it.status === "draft" || it.status === "pending" || it.status === "private";   // un contenu protégé par mot de passe n'est jamais publié tel quel
          if (mode === "replace" && readItem(it.kind, slug)) snapshot(it.kind, slug);
          saveItem(it.kind, {
            slug, title: (it.title || slug).slice(0, 200), pinned: it.sticky ? "1" : "", date: it.date || todayParis(), time: it.kind === "post" && it.status === "future" ? it.time : "", description: describe(it, md),
            tags: [...it.tags, ...it.categories].slice(0, 15).join(", "), image: it.kind === "post" ? cover : "", order: it.order || 99, draft, comments: it.commentsOpen, body: md,
          });
          (mode === "replace" ? rep.replaced : rep.created).push({ slug, title: it.title, kind: it.kind, ...(mode === "renamed" ? { renamed: it.slug } : {}), ...(draft ? { draft: true } : {}) });
          saved.push(p);
          try { const old = normPath(new URL(it.link).pathname); if (host(it.link) === siteHost && old !== normPath(`/${slug}/`) && old !== "/" && Object.keys(redirects).length < MAX_REDIRECTS) redirects[`${old}/`] = `/${slug}/`; } catch { /* lien absent */ }
          if (it.parent) nested.push(it.title || slug);
        } catch (e) { err(`${it.title || it.slug} : ${String(e.message).slice(0, 120)}`); }
        setJob({ done: k + 1 });
      }

      // 5. Commentaires approuvés (adresse e-mail non conservée)
      if (o.comments) {
        setJob({ phase: "Commentaires", total: saved.length, done: 0 });
        for (const [k, p] of saved.entries()) {
          if (p.it.kind !== "post") continue;
          const map = new Map();
          for (const c of [...p.it.comments].filter((x) => x.approved && x.body.length >= 2).sort((a, b) => a.id - b.id)) {
            try {
              const ts = c.ts || Math.floor(Date.now() / 1000), dup = await db.prepare("SELECT id FROM comments WHERE slug = ? AND name = ? AND created_at = ? AND body = ?").get(p.slug, c.author, ts, c.body);
              if (dup) { map.set(c.id, dup.id); continue; }
              const r = await db.prepare("INSERT INTO comments (slug, name, email, body, status, created_at, ip_hash, parent_id, is_author, notify) VALUES (?, ?, NULL, ?, 'approved', ?, NULL, ?, 0, 0)")
                .run(p.slug, c.author, c.body, ts, map.get(c.parent) ?? null);
              map.set(c.id, Number(r.lastInsertRowid)); rep.comments++;
            } catch (e) { err(`Commentaire de ${c.author} : ${String(e.message).slice(0, 80)}`); }
          }
          setJob({ done: k + 1 });
        }
      }

      // 6. Anciennes adresses → nouvelles (pages de redirection créées à la génération du site)
      if (o.redirects && Object.keys(redirects).length) {
        const cur = readJson(REDIRECTS, {}); mkdirSync(join(ROOT, "config"), { recursive: true });
        const merged = { ...cur, ...redirects }; rep.redirects = Object.keys(redirects).length;
        writeFileSync(`${REDIRECTS}.tmp`, JSON.stringify(merged, null, 1)); renameSync(`${REDIRECTS}.tmp`, REDIRECTS);
      }

      if (nested.length) warn(`${nested.length} page(s) étaient des sous-pages d'une autre (${nested.slice(0, 3).map((t) => `« ${t} »`).join(", ")}${nested.length > 3 ? "…" : ""}) : MD-CMS n'a pas de hiérarchie de pages, elles sont à plat. Reprenez la structure dans le menu (l'import du menu la conserve).`);
      if (files.size) { rep.files = [...files].slice(0, 100); warn(`${files.size} fichier(s) lié(s) (PDF, archives, audio…) restent hébergés sur votre ancien site : gardez-le en ligne, ou téléchargez-les puis déposez-les vous-même. Exemple : ${[...files][0]}`); }

      // 7. Menu du site (facultatif) : l'ancien menu est conservé dans config/menu.avant-wordpress.json
      if (o.menu && wx.menus.has(o.menu)) {
        const hidden = (it) => o.allDraft || it.password || ["draft", "pending", "private"].includes(it.status);
        const byId = new Map([...wx.posts, ...wx.pages].map((it) => [it.id, it])), savedIds = new Map(saved.map((p) => [p.it.id, p]));
        const resolve = (id) => {
          const sv = savedIds.get(id); if (sv) return hidden(sv.it) ? null : { url: `/${sv.slug}/`, title: sv.it.title };
          const it = byId.get(id);                                           // déjà présent dans le blog (conflit « ne pas toucher »)
          return it && !hidden(it) && readItem(it.type, it.slug) ? { url: `/${it.slug}/`, title: it.title } : null;
        };
        const tagSlugs = new Set(saved.filter((p) => p.it.kind === "post" && !hidden(p.it)).flatMap((p) => [...p.it.tags, ...p.it.categories]).map((t) => slugify(t)));
        const m = buildMenu(wx.menus.get(o.menu), { resolve, term: (id) => wx.terms.get(id) || "", hasTag: (slug) => tagSlugs.has(slug), base });
        if (!m.items.length) warn(`Menu « ${o.menu} » : aucune entrée reprise (contenus non importés ou liens vides). Le menu actuel est conservé.`);
        else {
          const f = join(ROOT, "config", "menu.json"); mkdirSync(join(ROOT, "config"), { recursive: true });
          if (existsSync(f)) writeFileSync(join(ROOT, "config", "menu.avant-wordpress.json"), readFileSync(f));
          writeFileSync(`${f}.tmp`, JSON.stringify(m.items, null, 2)); renameSync(`${f}.tmp`, f);
          rep.menu = { name: o.menu, items: m.items.length, skipped: m.skipped };
          if (m.skipped) warn(`Menu : ${m.skipped} entrée(s) non reprise(s) (contenu non importé, lien vide ou adresse refusée).`);
        }
      }

      setJob({ phase: "Publication du site" }, true);
      await rebuild();
      await audit(userId, "wp_import", req, `${rep.created.length} créés, ${rep.replaced.length} remplacés, ${rep.images.done} images, ${rep.comments} commentaires`);
      rmSync(XML, { force: true });                                      // le fichier d'export n'a plus de raison de rester sur le serveur
      setJob({ state: "done", phase: "Terminé", finished: new Date().toISOString() }, true);
    } catch (e) {
      setJob({ state: "error", error: String(e.message).slice(0, 300), finished: new Date().toISOString() }, true);
      try { if (rep.created.length || rep.replaced.length) await rebuild(); } catch { /* déjà signalé */ }   // ce qui a été importé reste cohérent et publié selon son statut
    }
  }

  // ---------- Page ----------
  const page = (ctx) => V.layout("Migration WordPress", `<div class="bar"><h1>Migration WordPress</h1></div>
<div class="card tight" id="wp-pre"><h2>Avant de commencer</h2><ul id="wp-pre-list" class="stack"><li class="muted">Vérification…</li></ul></div>
<div class="card tight"><h2>1 · Exporter depuis WordPress</h2>
<p class="muted">Dans l'administration de WordPress : <strong>Outils → Exporter → Tout le contenu → Télécharger le fichier d'exportation</strong>. Vous obtenez un fichier <code>.xml</code> (64 Mo maximum, <code>.xml.gz</code> accepté). Vos articles, pages, brouillons, catégories, étiquettes, commentaires et la liste des images y figurent ; les images elles-mêmes sont téléchargées depuis votre ancien site, qui doit donc rester en ligne pendant l'import.</p></div>
<div class="card tight"><h2>2 · Envoyer et analyser</h2>
<form id="wp-form" class="stack"><label>Fichier d'export<input type="file" id="wp-file" accept=".xml,.gz,text/xml,application/xml,application/gzip"></label>
<p><button class="btn" id="wp-analyse" type="submit">Analyser le fichier</button> <small class="muted">Rien n'est modifié à cette étape.</small></p></form>
<div id="wp-analysis" hidden></div></div>
<div class="card tight" id="wp-options" hidden><h2>3 · Importer</h2>
<form id="wp-run" class="stack">
<div class="opts">
<label class="chk"><input type="checkbox" name="posts" checked> <span>Articles</span></label>
<label class="chk"><input type="checkbox" name="pages" checked> <span>Pages</span></label>
<label class="chk"><input type="checkbox" name="drafts"> <span>Brouillons<br><small class="muted">Importés comme brouillons, invisibles des visiteurs.</small></span></label>
<label class="chk"><input type="checkbox" name="private"> <span>Contenus privés<br><small class="muted">Importés comme brouillons.</small></span></label>
<label class="chk"><input type="checkbox" name="images" checked> <span>Copier les images dans la médiathèque<br><small class="muted">Converties en WebP, métadonnées (GPS…) supprimées. Image à la une récupérée.</small></span></label>
<label class="chk"><input type="checkbox" name="comments" checked> <span>Commentaires approuvés<br><small class="muted">L'adresse e-mail des auteurs n'est pas conservée.</small></span></label>
<label class="chk"><input type="checkbox" name="redirects" checked> <span>Rediriger les anciennes adresses<br><small class="muted">Par exemple /2021/05/mon-article/ vers /mon-article/ : le référencement est conservé. Avec le plugin SEO &amp; GEO (actif), ce sont de vrais codes 301.</small></span></label>
<label class="chk"><input type="checkbox" name="allDraft"> <span>Tout importer en brouillon<br><small class="muted">Pour relire avant de publier.</small></span></label>
</div>
<label hidden>Reprendre un menu WordPress<select name="menu" id="wp-menu"><option value="">Ne pas toucher au menu actuel</option></select><small class="muted">Remplace le menu du site (l'ancien est gardé dans config/menu.avant-wordpress.json). Seuls les contenus importés ou déjà présents sont repris.</small></label>
<label>Si une adresse existe déjà dans le blog<select name="onConflict"><option value="skip">Ne pas toucher à l'existant (recommandé)</option><option value="rename">Importer sous une adresse voisine (…-2)</option><option value="replace">Remplacer (l'ancienne version reste dans l'historique)</option></select></label>
<p><button class="btn" id="wp-go" type="submit">Lancer l'import</button> <button class="btn ghost" id="wp-clear" type="button">Effacer le fichier envoyé</button></p></form></div>
<div class="card tight" id="wp-job" hidden aria-live="polite"><h2>Avancement</h2><p id="wp-phase"></p><progress id="wp-bar" max="100" value="0"></progress><div id="wp-report"></div>
<p><button class="btn ghost" id="wp-cancel" type="button" hidden>Annuler</button></p></div>
<div class="card tight" id="wp-next" hidden><h2>Et maintenant ?</h2><div id="wp-next-body"></div></div>`, { ...ctx, active: "migration" });

  // ---------- Routes ----------
  async function upload(req, res, s) {
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    let buf; try { buf = await readBody(req, MAX_UPLOAD); } catch (e) { return json(res, e.status || 400, { error: e.message }); }
    if (job?.state === "running") return json(res, 409, { error: "Un import est en cours : attendez la fin avant d'envoyer un autre fichier." });
    try { const a = analyse(buf); await audit(s.user.id, "wp_analyse", req, `${a.counts.posts} articles, ${a.counts.pages} pages`); return json(res, 200, { analysis: a }); }
    catch (e) { return json(res, 400, { error: String(e.message).slice(0, 300) }); }
  }
  async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/migration\/?/, "").replace(/\/$/, "");
    if (req.method === "GET" && !sub) return send(res, 200, page(await ctxOf(s)));
    if (req.method === "GET" && sub === "status") { const cur = readJson(STATUS, {}); return json(res, 200, { preflight: await preflight(), analysis: cur.analysis || null, job: job ? { ...job, report: job.report } : null, hasFile: existsSync(XML) }); }
    if (req.method === "GET" && sub === "report") {                                  // rapport d'import à conserver (JSON) : éléments créés, ignorés, avertissements, erreurs
      const cur = readJson(STATUS, {}); if (!cur.job?.report) return send(res, 404, V.simplePage("Aucun rapport", "Lancez d'abord un import.", ["/admin/migration", "Retour"]));
      const body = Buffer.from(JSON.stringify({ site: cur.analysis?.site || null, state: cur.job.state, started: cur.job.started, finished: cur.job.finished, options: cur.job.options, report: cur.job.report }, null, 2));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="rapport-import-wordpress.json"', "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": body.length }); return res.end(body);
    }
    if (req.method !== "POST") return redirect(res, "/admin/migration");
    if (!csrfOk(req, s, null)) return json(res, 403, { error: "csrf" });
    if (sub === "run") {
      let o; try { o = JSON.parse((await readBody(req, 10_000)).toString("utf8") || "{}"); } catch { return json(res, 400, { error: "Requête invalide." }); }
      const opts = { posts: o.posts === true, pages: o.pages === true, drafts: o.drafts === true, private: o.private === true, images: o.images === true, comments: o.comments === true,
        redirects: o.redirects === true, menu: typeof o.menu === "string" ? o.menu.slice(0, 60) : "", allDraft: o.allDraft === true, onConflict: CONFLICT.has(o.onConflict) ? o.onConflict : "skip" };
      if (job?.state === "running") return json(res, 409, { error: "Un import est déjà en cours." });
      if (!existsSync(XML)) return json(res, 400, { error: "Envoyez d'abord le fichier d'export." });
      await audit(s.user.id, "wp_import_start", req, JSON.stringify(opts));
      run(opts, s.user.id, req).catch((e) => console.error("[wp-import]", e.message));       // en tâche de fond : la réponse part tout de suite
      return json(res, 202, { started: true });
    }
    if (sub === "cancel") { cancel = true; return json(res, 200, { ok: true }); }
    if (sub === "clear") {
      if (job?.state === "running") return json(res, 409, { error: "Un import est en cours." });
      rmSync(XML, { force: true }); rmSync(STATUS, { force: true }); job = null;
      await audit(s.user.id, "wp_clear", req); return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "inconnu" });
  }
  return { handle, upload, analyse, run };
}
