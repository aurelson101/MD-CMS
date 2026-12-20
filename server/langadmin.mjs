// Rubrique « Langues » (administrateur) : langue par défaut, langues de traduction, langues ajoutées à la main, traduction automatique, état des traductions.
import { randomBytes } from "node:crypto";
import { esc } from "../lib/markdown.mjs";
import { CATALOG, UI_EN, allLanguages, getLangConfig, patchLangConfig, validCode, langInfo, uiDict, saveUiDict, uiCoverage } from "../lib/i18n.mjs";
import { PROVIDERS, getTranslateConfig, saveTranslateConfig, setTranslateKey, hasTranslateKey, translateConfigured, testTranslate, translateDict } from "./translate.mjs";
import { matrix, autoStatus, runAuto } from "./autotranslate.mjs";
import { listItems } from "../lib/content.mjs";

const NOTES = new Map();
const putNote = (t) => { const id = randomBytes(6).toString("hex"); NOTES.set(id, { t: String(t).slice(0, 300), exp: Date.now() + 120_000 }); for (const [k, v] of NOTES) if (v.exp < Date.now()) NOTES.delete(k); return id; };
const takeNote = (id) => { const n = NOTES.get(id); NOTES.delete(id); return n && n.exp > Date.now() ? n.t : ""; };
const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
const sel = (name, cur, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(cur) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const ICON = { published: ["✔", "Publiée"], draft: ["✎", "Brouillon à relire"], stale: ["⚠", "Obsolète : l'original a changé"], error: ["✘", "Erreur"], missing: ["—", "Pas encore traduit"] };

export function createLangAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit, rebuild } = D;
  const form = (ctx, action, inner, cls = "stack", confirm = "") => `<form method="post" action="/admin/langues/${action}" class="${cls}"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${inner}</form>`;
  const page = (body, ctx, x = {}) => V.layout("Langues", `<div class="bar"><h1>Langues</h1></div>
${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}${body}`, { ...ctx, active: "langues" });

  const view = (ctx, x) => {
    const c = getLangConfig(), tc = getTranslateConfig(), st = autoStatus(), all = allLanguages(c), def = langInfo(c.default, c), on = c.enabled.map((l) => langInfo(l, c)).filter(Boolean);
    const cand = all.filter((l) => l.code !== c.default);
    const rows = matrix(c.enabled).slice(0, 40);
    return page(`
<div class="card tight"><h2>1 · Langue du site</h2>
<p class="muted">Langue dans laquelle vos articles sont écrits. Elle sert d'original pour les traductions : ses adresses restent à la racine (<code>/mon-article/</code>) et elle est déclarée « par défaut » aux moteurs de recherche.</p>
${form(ctx, "default-save", `<div class="opts"><label class="chk top"><input type="radio" name="default" value="fr"${c.default === "fr" ? " checked" : ""}> <span><strong>Français</strong> (par défaut)</span></label>
<label class="chk top"><input type="radio" name="default" value="en"${c.default === "en" ? " checked" : ""}> <span><strong>English</strong><br><small class="muted">L'interface du site (menus, formulaires, messages) passe en anglais. Les articles que vous écrivez doivent être en anglais.</small></span></label></div>
<button class="btn">Enregistrer</button>`)}
<p class="muted">Langue actuelle : <strong>${esc(def?.native || c.default)}</strong>. Changer la langue du site ne modifie pas vos articles : seules les traductions vers l'ancienne langue deviennent sans objet.</p></div>

<div class="card tight"><h2>2 · Langues de traduction</h2>
<p class="muted">Cochez les langues dans lesquelles vous publiez des traductions. Chaque traduction a sa propre adresse (<code>/en/mon-article/</code>), son propre <em>canonical</em> et des liens <em>hreflang</em> réciproques vers toutes les versions, pour que Google propose la bonne langue au bon lecteur.</p>
${form(ctx, "langs-save", `<div class="langgrid">${cand.map((l) => { const cov = uiCoverage(l.code), isOn = c.enabled.includes(l.code); return `<div class="langrow"><label class="chk"><input type="checkbox" name="on_${l.code}" value="1"${isOn ? " checked" : ""}> <span><strong>${esc(l.native)}</strong> <small class="muted">${esc(l.name)} · <code>${l.code}</code>${l.dir === "rtl" ? " · droite→gauche" : ""}${c.custom.some((x) => x.code === l.code) ? " · ajoutée" : ""}</small></span></label>${isOn ? `<label class="chk"><input type="checkbox" name="auto_${l.code}" value="1"${c.auto.langs.includes(l.code) ? " checked" : ""}> <small class="muted">traduire automatiquement</small></label><small class="muted">Interface : ${cov.done}/${cov.total}</small>` : ""}</div>`; }).join("")}</div>
<button class="btn">Enregistrer les langues</button>`)}</div>

<div class="card tight"><h2>3 · Ajouter une autre langue</h2>
<p class="muted">Votre langue n'est pas dans la liste ? Ajoutez-la : le code est celui qui apparaîtra dans l'adresse (<code>/pt-br/…</code>).</p>
${form(ctx, "lang-add", `<div class="grid2">${V.field("Code de langue", `<input name="code" required maxlength="8" placeholder="pt-br" autocomplete="off" spellcheck="false">`, "2 ou 3 lettres, éventuellement une région : fr, pt-br, zh-hans.")}${V.field("Nom (en français)", `<input name="name" required maxlength="40" placeholder="Portugais du Brésil">`)}${V.field("Nom dans sa langue", `<input name="native" required maxlength="40" placeholder="Português (Brasil)">`)}${V.field("Locale Open Graph", `<input name="locale" maxlength="8" placeholder="pt_BR" autocomplete="off">`, "Facultatif (par défaut déduite du code).")}</div>
${chk("rtl", false, "Écriture de droite à gauche (arabe, hébreu…)")}<button class="btn">Ajouter</button>`)}
${c.custom.length ? `<p class="muted">Langues ajoutées : ${c.custom.map((l) => `<strong>${esc(l.native)}</strong> (<code>${l.code}</code>) ${form(ctx, "lang-del", `<input type="hidden" name="code" value="${l.code}"><button class="btn ghost sm">Retirer</button>`, "inl", `Retirer la langue ${l.native} ? Ses traductions restent sur le disque mais ne sont plus publiées.`)}`).join(" · ")}</p>` : ""}</div>

<div class="card tight"><h2>4 · Traduction automatique</h2>
<p class="muted">Un modèle de langage traduit vos articles (code, liens et images restent intacts) et l'interface publique. Les traductions arrivent en <strong>brouillon</strong> pour relecture, sauf si vous choisissez de les publier directement. Une traduction que vous avez modifiée à la main n'est jamais écrasée.</p>
${form(ctx, "auto-save", `<div class="grid2">${V.field("Fournisseur", sel("provider", tc.provider, Object.entries(PROVIDERS)))}${V.field("Modèle (facultatif)", `<input name="model" maxlength="80" value="${esc(tc.model)}" placeholder="par défaut">`)}${V.field("Clé API", `<input type="password" name="key" autocomplete="new-password" placeholder="${hasTranslateKey(tc.provider) ? "•••• enregistrée (laisser vide pour conserver)" : ""}">`, "Stockée chiffrée. Inutile pour Ollama.")}${V.field("Adresse d'Ollama", `<input name="ollamaUrl" maxlength="120" value="${esc(tc.ollamaUrl)}">`)}</div>
${chk("autoOn", c.auto.enabled, "Traduire automatiquement les nouveaux articles", "Pour les langues cochées « traduire automatiquement » ci-dessus ; un article modifié est retraduit s'il n'a pas été corrigé à la main.")}
${chk("autoPub", c.auto.publish, "Publier directement, sans relecture", "Déconseillé : une traduction automatique peut contenir des erreurs.")}
${V.field("Maximum de traductions par jour", `<input type="number" name="max" min="1" max="200" value="${c.auto.maxPerDay}">`, "Borne votre dépense : 1 article ≈ quelques centimes avec les modèles « mini ».")}
<button class="btn">Enregistrer</button>`)}
<div class="row start">${form(ctx, "auto-test", `<button class="btn ghost sm">Tester le fournisseur</button>`, "inl")}${form(ctx, "run-now", `<button class="btn ghost sm"${c.enabled.length ? "" : " disabled"}>Traduire maintenant les articles manquants</button>`, "inl", "Lancer la traduction des articles manquants dans toutes les langues cochées ? Cela utilise votre clé API.")}</div>
<p class="muted">Aujourd'hui : ${st.today}/${st.max} traduction(s)${st.pausedUntil > Date.now() ? ` · <strong>en pause</strong> jusqu'à ${new Date(st.pausedUntil).toLocaleTimeString("fr-FR")} (limite du fournisseur)` : ""}${translateConfigured() ? "" : ` · <span class="err">fournisseur non configuré</span>`}${st.last ? ` · dernier passage ${new Date(st.last.at).toLocaleString("fr-FR")} : ${st.last.done} traduite(s), ${st.last.errors} erreur(s)` : ""}.</p>
${st.errors.length ? `<details><summary>${st.errors.length} erreur(s)</summary><ul>${st.errors.slice(0, 10).map((e) => `<li><code>${esc(e.key)}</code> — ${esc(e.error)}</li>`).join("")}</ul></details>` : ""}</div>

${on.filter((l) => l.code !== "en" || true).length ? `<div class="card tight"><h2>5 · Interface du site dans chaque langue</h2>
<p class="muted">Menus, formulaires, boutons et messages des pages publiques. L'anglais est fourni ; pour les autres langues, traduisez l'interface automatiquement (une seule requête) puis corrigez si besoin.</p>
${on.map((l) => { const cov = uiCoverage(l.code); return `<details><summary><strong>${esc(l.native)}</strong> — ${cov.done}/${cov.total} phrases</summary>${form(ctx, "ui-translate", `<input type="hidden" name="code" value="${l.code}"><button class="btn ghost sm">Traduire automatiquement les phrases manquantes</button>`, "inl")}${form(ctx, "ui-save", `<input type="hidden" name="code" value="${l.code}"><textarea name="lines" rows="10" class="mono" spellcheck="false">${esc(Object.keys(UI_EN).map((k) => `${k} => ${uiDict(l.code)[k] || ""}`).join("\n"))}</textarea><small class="muted">Une phrase par ligne : <code>phrase française => traduction</code>. Laissez vide pour garder le français.</small><button class="btn ghost sm">Enregistrer</button>`)}</details>`; }).join("")}</div>` : ""}

<div class="card tight"><h2>6 · État des traductions</h2>
${rows.length && c.enabled.length ? `<table class="tbl wide"><thead><tr><th>Article</th>${c.enabled.map((l) => `<th>${esc(langInfo(l, c)?.native || l)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><td data-l="Article">${esc(r.title)}</td>${c.enabled.map((l) => { const cell = r.cells[l], [ic, tip] = ICON[cell.code]; return `<td data-l="${esc(l)}"><a href="/admin/posts/${esc(r.slug)}/translate?lang=${l}" title="${esc(tip + (cell.error ? " : " + cell.error : "") + (cell.manual ? " (relue à la main)" : ""))}">${ic}${cell.manual && cell.code !== "missing" ? " ✍" : ""}</a></td>`; }).join("")}</tr>`).join("")}</tbody></table>
<p class="muted">✔ publiée · ✎ brouillon · ⚠ obsolète · ✘ erreur · — absente · ✍ relue à la main. Cliquez une case pour ouvrir l'éditeur de traduction.</p>` : `<p class="muted">${c.enabled.length ? "Aucun article publié." : "Activez au moins une langue de traduction (étape 2)."}</p>`}</div>`, ctx, x);
  };
  const done = (ok) => ({ ok });

  async function act(sub, f, s, req) {
    const c = getLangConfig();
    switch (sub) {
      case "default-save": {
        const d = f.default === "en" ? "en" : "fr";
        patchLangConfig((x) => { x.default = d; x.enabled = x.enabled.filter((l) => l !== d); x.auto.langs = x.auto.langs.filter((l) => l !== d); });
        await audit(s.user.id, "lang_default", req, d); await rebuild?.(); return done(`Langue du site : ${d === "en" ? "English" : "Français"}. Le site a été reconstruit.`);
      }
      case "langs-save": {
        const codes = allLanguages(c).map((l) => l.code).filter((l) => l !== c.default);
        const enabled = codes.filter((l) => f["on_" + l] === "1"), auto = enabled.filter((l) => f["auto_" + l] === "1");
        const used = new Set([...listItems("post", { drafts: true }), ...listItems("page", { drafts: true })].map((i) => i.slug));
        const clash = enabled.find((l) => used.has(l)); if (clash) return { err: `L'adresse /${clash}/ est déjà utilisée par un article ou une page : renommez-le avant d'activer cette langue.` };
        patchLangConfig((x) => { x.enabled = enabled; x.auto.langs = auto; });
        await audit(s.user.id, "lang_enabled", req, enabled.join(",")); await rebuild?.(); return done(`${enabled.length} langue(s) de traduction activée(s). Le site a été reconstruit.`);
      }
      case "lang-add": {
        const code = String(f.code || "").trim().toLowerCase();
        if (!validCode(code)) return { err: "Code invalide : 2 ou 3 lettres, éventuellement suivies d'une région (pt-br). Certains mots sont réservés (admin, api, tags, media…)." };
        if (allLanguages(c).some((l) => l.code === code)) return { err: "Cette langue existe déjà." };
        if (c.custom.length >= 20) return { err: "20 langues ajoutées au maximum." };
        const name = String(f.name || "").replace(/[<>\r\n"]/g, " ").trim().slice(0, 40), native = String(f.native || "").replace(/[<>\r\n"]/g, " ").trim().slice(0, 40);
        if (!name || !native) return { err: "Indiquez le nom de la langue (en français et dans sa langue)." };
        const locale = /^[a-z]{2,3}_[A-Z]{2}$/.test(f.locale || "") ? f.locale : "";
        patchLangConfig((x) => { x.custom.push({ code, name, native, locale, dir: f.rtl === "1" ? "rtl" : "ltr" }); });
        await audit(s.user.id, "lang_add", req, code); return done(`Langue ajoutée : ${native} (${code}). Cochez-la dans l'étape 2 pour l'activer.`);
      }
      case "lang-del": {
        const code = String(f.code || ""); if (!c.custom.some((l) => l.code === code)) return { err: "Langue inconnue." };
        patchLangConfig((x) => { x.custom = x.custom.filter((l) => l.code !== code); x.enabled = x.enabled.filter((l) => l !== code); x.auto.langs = x.auto.langs.filter((l) => l !== code); });
        await audit(s.user.id, "lang_del", req, code); await rebuild?.(); return done("Langue retirée.");
      }
      case "auto-save": {
        const provider = PROVIDERS[f.provider] ? f.provider : "mistral", url = String(f.ollamaUrl || "").trim();
        if (url && !/^https?:\/\/[^\s]+$/.test(url)) return { err: "Adresse d'Ollama invalide." };
        saveTranslateConfig({ provider, model: String(f.model || "").replace(/[^\w.:/-]/g, "").slice(0, 80), ollamaUrl: url || "http://127.0.0.1:11434" });
        if (f.key) setTranslateKey(provider, String(f.key).trim().slice(0, 300));
        patchLangConfig((x) => { x.auto.enabled = f.autoOn === "1"; x.auto.publish = f.autoPub === "1"; x.auto.maxPerDay = clamp(f.max, 1, 200, 20); });
        await audit(s.user.id, "lang_auto", req, provider); return done("Réglages de traduction enregistrés.");
      }
      case "auto-test": { const r = await testTranslate(); return r.ok ? done(r.msg) : { err: "Test du fournisseur : " + r.msg }; }
      case "run-now": {
        if (!translateConfigured()) return { err: "Configurez d'abord un fournisseur de traduction (étape 4)." };
        runAuto({ rebuild, max: 8, force: true }).catch((e) => console.error("[translate]", e.message));
        await audit(s.user.id, "lang_run", req); return done("Traduction lancée en arrière-plan (jusqu'à 8 articles par passage, dans la limite du maximum quotidien). Actualisez la page dans une minute.");
      }
      case "ui-translate": {
        const code = String(f.code || ""); if (!c.enabled.includes(code)) return { err: "Langue non activée." };
        if (!translateConfigured()) return { err: "Configurez d'abord un fournisseur de traduction (étape 4)." };
        const cur = uiDict(code), missing = Object.keys(UI_EN).filter((k) => !cur[k]);
        if (!missing.length) return done("L'interface est déjà entièrement traduite.");
        const got = await translateDict(missing, code); saveUiDict(code, { ...cur, ...got }); await rebuild?.();
        await audit(s.user.id, "lang_ui", req, code); return done(`${Object.keys(got).length} phrase(s) traduite(s) sur ${missing.length}. Relisez-les ci-dessous.`);
      }
      case "ui-save": {
        const code = String(f.code || ""); if (!c.enabled.includes(code)) return { err: "Langue non activée." };
        const d = {}; for (const line of String(f.lines || "").split(/\r?\n/)) { const i = line.indexOf(" => "); if (i < 0) continue; const k = line.slice(0, i).trim(), v = line.slice(i + 4).trim(); if (UI_EN[k] !== undefined && v && v.length < 300 && !/[<>]/.test(v)) d[k] = v; }
        saveUiDict(code, d); await rebuild?.(); await audit(s.user.id, "lang_ui_save", req, code); return done("Interface enregistrée.");
      }
    }
    return { err: "Action inconnue." };
  }

  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/langues\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams;
    if (req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 200_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/langues");
      let r; try { r = await act(sub, f, s, req); } catch (e) { r = { err: "Erreur : " + String(e.message).slice(0, 200) }; }
      if (r.err) return send(res, 400, view(ctx, { err: r.err }));
      return redirect(res, `/admin/langues?ok=1&note=${putNote(r.ok)}`);
    }
    if (sub) return redirect(res, "/admin/langues");
    return send(res, 200, view(ctx, { ok: q.get("note") ? takeNote(String(q.get("note")).slice(0, 12)) : "" }));
  };
}
