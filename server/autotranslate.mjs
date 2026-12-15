// Traduction automatique des articles : état par (article, langue), file d'attente bornée, budget quotidien, reprise après limite du fournisseur.
// Une traduction relue/éditée à la main (« manuelle ») n'est JAMAIS écrasée automatiquement ; une traduction automatique devenue obsolète
// (article d'origine modifié) est retraduite. Les traductions sont créées en brouillon, ou publiées d'office si l'administrateur l'a choisi.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DATA } from "../lib/config.mjs";
import { listItems, readItem, readTranslation, saveTranslation, scanTranslations, todayParis } from "../lib/content.mjs";
import { getLangConfig, patchLangConfig, langInfo } from "../lib/i18n.mjs";
import { translateArticle, translateConfigured } from "./translate.mjs";

const stateFile = () => process.env.TRANSLATE_STATE_FILE || join(DATA, "translations.json");
const blank = () => ({ day: "", count: 0, pausedUntil: 0, last: null, items: {} });
export const getState = () => { let s = {}; try { s = JSON.parse(readFileSync(stateFile(), "utf8")); } catch { /* neuf */ } return { ...blank(), ...s, items: s.items || {} }; };
const saveState = (s) => { mkdirSync(join(stateFile(), ".."), { recursive: true }); writeFileSync(`${stateFile()}.tmp`, JSON.stringify(s)); renameSync(`${stateFile()}.tmp`, stateFile()); };
const key = (slug, lang) => `${slug}|${lang}`;
export const srcHash = (it) => createHash("sha1").update(`${it.title}\n${it.description || ""}\n${it.body}`).digest("hex").slice(0, 16);

// Marque une traduction comme éditée à la main (jamais écrasée par l'automatique)
export function markManual(slug, lang, it) {
  const s = getState(); s.items[key(slug, lang)] = { ...(s.items[key(slug, lang)] || {}), manual: true, hash: srcHash(it), at: Date.now() }; saveState(s);
}
export function forget(slug, lang) { const s = getState(); if (lang) delete s.items[key(slug, lang)]; else for (const k of Object.keys(s.items)) if (k.startsWith(slug + "|")) delete s.items[k]; saveState(s); }

// Statut d'une cellule : absent | brouillon | publié | obsolète (+ manuelle ?) | erreur
export function cellStatus(it, lang, st = getState(), tr = readTranslation(it.slug, lang)) {
  const rec = st.items[key(it.slug, lang)];
  if (!tr) return { code: rec?.error ? "error" : "missing", error: rec?.error, manual: false };
  const stale = Boolean(rec?.hash && rec.hash !== srcHash(it));
  return { code: stale ? "stale" : tr.draft ? "draft" : "published", draft: Boolean(tr.draft), stale, manual: rec ? Boolean(rec.manual) : true, auto: Boolean(rec?.auto) };
}
// Tableau articles × langues (articles publiés uniquement)
export function matrix(langs = getLangConfig().enabled) {
  const st = getState();
  return listItems("post").map((it) => ({ slug: it.slug, title: it.title, cells: Object.fromEntries(langs.map((l) => [l, cellStatus(it, l, st)])) }));
}

// Traduit un article vers une langue et l'enregistre. `ask` : injection pour les tests.
export async function translateOne(slug, lang, { publish = false, auto = true, ask, from } = {}) {
  const it = readItem("post", slug); if (!it) throw new Error("Article introuvable.");
  const cfg = getLangConfig(); if (lang === cfg.default || !langInfo(lang, cfg)) throw new Error("Langue de traduction invalide.");
  const t = await translateArticle({ title: it.title, description: it.description, body: it.body }, { from: from || cfg.default, to: lang, ...(ask ? { ask } : {}) });
  saveTranslation(slug, { ...t, date: it.date, draft: !publish }, lang);
  const s = getState(); s.items[key(slug, lang)] = { hash: srcHash(it), at: Date.now(), auto, manual: false }; delete s.items[key(slug, lang)].error; saveState(s);
  return { published: publish };
}

// Un passage de la file d'attente : jusqu'à `max` traductions (budget quotidien respecté). Retourne { done, errors, published, paused }.
let busy = false;
export async function runAuto({ rebuild, max = 2, ask, now = Date.now(), force = false } = {}) {
  const out = { done: 0, errors: 0, published: 0, paused: false, skipped: "" };
  const cfg = getLangConfig();
  if (!force && (!cfg.auto.enabled || !cfg.auto.langs.length)) { out.skipped = "désactivée"; return out; }
  if (force && !cfg.enabled.length) { out.skipped = "aucune langue activée"; return out; }
  if (!ask && !translateConfigured()) { out.skipped = "non configurée"; return out; }
  if (busy) { out.skipped = "déjà en cours"; return out; }
  busy = true;
  try {
    const st = getState(), today = todayParis();
    if (st.day !== today) { st.day = today; st.count = 0; }
    if (st.pausedUntil > now) { out.paused = true; out.skipped = "pause"; saveState(st); return out; }
    const langs = force ? cfg.enabled : cfg.auto.langs.filter((l) => cfg.enabled.includes(l));
    const todo = [];
    for (const it of listItems("post")) for (const l of langs) {
      const c = cellStatus(it, l, st); const rec = st.items[key(it.slug, l)];
      if (c.code === "missing" && !(rec?.error && now - (rec.errAt || 0) < 6 * 3600_000)) todo.push([it.slug, l]);       // une erreur n'est retentée qu'après 6 h
      else if (c.code === "stale" && !c.manual) todo.push([it.slug, l]);
    }
    for (const [slug, l] of todo) {
      if (out.done >= max || st.count >= cfg.auto.maxPerDay) break;
      try { const r = await translateOne(slug, l, { publish: cfg.auto.publish, auto: true, ask }); st.count++; out.done++; if (r.published) out.published++; Object.assign(st, { ...getState(), day: st.day, count: st.count, pausedUntil: st.pausedUntil }); }
      catch (e) {
        out.errors++; const msg = String(e.message).slice(0, 200), cur = getState(); cur.day = st.day; cur.count = st.count;
        cur.items[key(slug, l)] = { ...(cur.items[key(slug, l)] || {}), error: msg, errAt: now };
        if (/Limite|Clé API/.test(msg)) { cur.pausedUntil = now + 3600_000; out.paused = true; }
        Object.assign(st, cur); saveState(cur); if (out.paused) break;
      }
    }
    st.last = { at: now, done: out.done, errors: out.errors }; saveState(st);
    if (out.published && rebuild) await rebuild();
  } finally { busy = false; }
  return out;
}
export const autoStatus = () => { const s = getState(), c = getLangConfig(); return { today: s.day === todayParis() ? s.count : 0, max: c.auto.maxPerDay, pausedUntil: s.pausedUntil, last: s.last, errors: Object.entries(s.items).filter(([, v]) => v.error).map(([k, v]) => ({ key: k, error: v.error })) }; };
export { patchLangConfig, scanTranslations };
