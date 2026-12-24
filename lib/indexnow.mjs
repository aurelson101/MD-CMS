// IndexNow (plugin SEO & GEO) : prévient Bing, Yandex, Seznam, Naver… des pages nouvelles, modifiées ou supprimées, sans attendre qu'ils repassent.
// Google n'utilise pas IndexNow. Seules les adresses publiques du plan du site sont envoyées (jamais un brouillon, un noindex ou une page de relecture).
// Module sans état global hors verrou : le dossier de données, l'adresse du site et la fonction réseau sont des paramètres (tests sans réseau).
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export const ENDPOINT = "https://api.indexnow.org/indexnow";
export const KEY_RE = /^[a-f0-9]{32}$/;
export const BATCH = 1000;   // la spécification en accepte 10 000 par requête ; des lots plus petits limitent la perte en cas d'échec
const keyFile = (dir) => join(dir, "indexnow-key"), stateFile = (dir) => join(dir, "indexnow-state.json");
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const writeJson = (f, v) => { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(v)); renameSync(`${f}.tmp`, f); };

// Clé : 32 caractères hexadécimaux dans data/indexnow-key (le fichier public <clé>.txt est écrit par le build). create = false : lecture seule.
export function getKey(dir, create = true) {
  try { const k = readFileSync(keyFile(dir), "utf8").trim(); if (KEY_RE.test(k)) return k; } catch { /* à créer */ }
  if (!create) return "";
  return newKey(dir);
}
export function newKey(dir) {
  const k = randomBytes(16).toString("hex");
  mkdirSync(dir, { recursive: true }); writeFileSync(keyFile(dir), `${k}\n`, { mode: 0o600 });
  return k;
}

// <loc> et <lastmod> du plan du site : { adresse: date }. Une entrée sans date compte quand même (valeur vide).
export function parseSitemap(xml) {
  const out = {};
  for (const m of String(xml).matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = (m[1].match(/<loc>([^<]+)<\/loc>/) || [])[1]; if (!loc) continue;
    out[loc.trim()] = ((m[1].match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1] || "").trim();
  }
  return out;
}
// Adresses à signaler : nouvelles ou modifiées (date différente), puis disparues du plan du site
export function diff(prev, cur) {
  const changed = Object.keys(cur).filter((u) => prev[u] !== cur[u]), removed = Object.keys(prev).filter((u) => !(u in cur));
  return { changed, removed };
}
const own = (siteUrl) => (u) => u === siteUrl || u === `${siteUrl}/` || u.startsWith(`${siteUrl}/`);

// État mémorisé : { urls: { adresse: date }, status: { at, ok, sent, code, error, mode } }. L'ancien format (simple table adresse → date) est repris tel quel.
export function readState(dir) {
  const raw = readJson(stateFile(dir), null);
  if (!raw || typeof raw !== "object") return null;
  if (raw.urls && typeof raw.urls === "object") return { urls: raw.urls, status: raw.status || null };
  return { urls: Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")), status: null };
}
export const status = (dir) => readState(dir)?.status || null;

let busy = false;
// mode : « auto » (modifications depuis la dernière fois ; premier passage = simple mémorisation), « changes » (idem mais manuel : refuse de ne rien envoyer en silence), « all » (tout le plan du site).
// Retour : { ok, sent, reason?, code?, error? } ; reason : https | sitemap | busy | baseline | nothing | failed
export async function submit({ siteUrl, dist, dir, mode = "auto", fetchFn = fetch, endpoint = ENDPOINT } = {}) {
  if (!String(siteUrl).startsWith("https://")) return { ok: false, sent: 0, reason: "https" };
  if (busy) return { ok: false, sent: 0, reason: "busy" };
  busy = true;
  try {
    let xml; try { xml = readFileSync(join(dist, "sitemap.xml"), "utf8"); } catch { return { ok: false, sent: 0, reason: "sitemap" }; }
    const ok = own(siteUrl), cur = Object.fromEntries(Object.entries(parseSitemap(xml)).filter(([u]) => ok(u)));
    if (!Object.keys(cur).length) return { ok: false, sent: 0, reason: "sitemap" };
    const st = readState(dir);
    if (!st && mode === "auto") { writeJson(stateFile(dir), { urls: cur, status: null }); return { ok: true, sent: 0, reason: "baseline" };  }   // première fois : on mémorise l'existant sans rien envoyer
    const urls = { ...(st?.urls || {}) }, { changed, removed } = mode === "all" ? { changed: Object.keys(cur), removed: Object.keys(urls).filter((u) => !(u in cur)) } : diff(urls, cur);
    const todo = [...changed, ...removed];
    if (!todo.length) return { ok: true, sent: 0, reason: "nothing" };
    const key = getKey(dir), host = new URL(siteUrl).host, at = new Date().toISOString();
    let sent = 0;
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH);
      let code = 0, error = "";
      try {
        const r = await fetchFn(endpoint, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, signal: AbortSignal.timeout(10_000), body: JSON.stringify({ host, key, keyLocation: `${siteUrl}/${key}.txt`, urlList: batch }) });
        code = r.status;
      } catch (e) { error = String(e?.message || e).slice(0, 120); }
      if (code === 200 || code === 202) {
        sent += batch.length;
        for (const u of batch) { if (u in cur) urls[u] = cur[u]; else delete urls[u]; }   // seules les adresses réellement signalées sont mémorisées : les autres seront retentées
        writeJson(stateFile(dir), { urls, status: { at, ok: true, sent, code, mode } });
      } else {
        writeJson(stateFile(dir), { urls, status: { at, ok: false, sent, code, error, mode } });
        return { ok: false, sent, reason: "failed", code, error };
      }
    }
    return { ok: true, sent };
  } finally { busy = false; }
}

// Le fichier public <clé>.txt répond-il avec la bonne clé ? (les moteurs le lisent pour vérifier que le site vous appartient)
export async function checkKey({ siteUrl, dir, fetchFn = fetch } = {}) {
  const key = getKey(dir, false);
  if (!key) return { ok: false, error: "Aucune clé n'existe encore." };
  try {
    const r = await fetchFn(`${siteUrl}/${key}.txt`, { signal: AbortSignal.timeout(8_000), redirect: "error" });
    const body = (await r.text()).trim();
    return r.status === 200 && body === key ? { ok: true } : { ok: false, error: r.status === 200 ? "Le fichier existe mais ne contient pas la bonne clé." : `Le fichier n'est pas accessible (réponse ${r.status}). Republiez le site.` };
  } catch (e) { return { ok: false, error: `Le site ne répond pas : ${String(e?.message || e).slice(0, 100)}` }; }
}
export const hasState = (dir) => existsSync(stateFile(dir));
