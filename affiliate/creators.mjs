// Connecteur Amazon Creators API (documentation officielle : affiliate-program.amazon.com/creatorsapi/docs).
// - Jeton OAuth2 « client_credentials » (scope creatorsapi::default), valable 1 h, mis en cache pendant toute sa durée.
// - Version 3.1 = Amérique du Nord, 3.2 = Europe (dont amazon.fr), 3.3 = Extrême-Orient ; le point d'accès du jeton ne dépend que de la version.
// - Opérations : POST https://creatorsapi.amazon/catalog/v1/{searchItems,getItems}, en-têtes Authorization: Bearer + x-marketplace.
// - Limites : 1 requête/s au départ, 429 = ThrottleException ; éligibilité : « AssociateNotEligible » (403).
// Ancien PA-API (signature AWS SigV4) volontairement non utilisé.
import { getAffConfig, getSecret } from "./config.mjs";
import { cached, defaultTtl } from "../edge/cache.mjs";
import { addUsage, usageToday, logAff, getState, setState } from "./store.mjs";

const TOKEN_URL = { "3.1": "https://api.amazon.com/auth/o2/token", "3.2": "https://api.amazon.co.uk/auth/o2/token", "3.3": "https://api.amazon.co.jp/auth/o2/token" };
const BASE = "https://creatorsapi.amazon/catalog/v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CreatorsError extends Error { constructor(msg, { status = 0, type = "", reason = "" } = {}) { super(msg); Object.assign(this, { status, type, reason }); } }

let token = null;           // { value, exp }
let lastCall = 0;           // cadence : 1 requête/s
const breaker = { fails: 0, openUntil: 0, reason: "" };

export const configured = () => Boolean(getSecret("credentialId") && getSecret("credentialSecret") && TOKEN_URL[normVersion(getSecret("credentialVersion"))]);
const normVersion = (v) => { const s = String(v || "").trim(); return /^\d\.\d$/.test(s) ? s : ""; };

export const circuit = () => ({ open: Date.now() < breaker.openUntil, until: breaker.openUntil, reason: breaker.reason, fails: breaker.fails });
const trip = (ms, reason) => { breaker.openUntil = Date.now() + ms; breaker.reason = reason; setState("creators_breaker", { until: breaker.openUntil, reason }); logAff("warn", "api_circuit_open", reason); };
export const resetCircuit = () => { breaker.fails = 0; breaker.openUntil = 0; breaker.reason = ""; setState("creators_breaker", { until: 0, reason: "" }); };
{ const b = getStateSafe(); if (b?.until > Date.now()) { breaker.openUntil = b.until; breaker.reason = b.reason; } }
function getStateSafe() { try { return getState("creators_breaker"); } catch { return null; } }

async function http(url, init, timeoutMs = 15000) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non JSON */ }
  return { status: r.status, json, headers: r.headers, text };
}

async function getToken(force = false) {
  if (!force && token && token.exp - 60_000 > Date.now()) return token.value;
  const ver = normVersion(getSecret("credentialVersion"));
  if (!TOKEN_URL[ver]) throw new CreatorsError("Version d'identifiants invalide (attendu : 3.1, 3.2 ou 3.3 ; 3.2 pour la France).", { type: "config" });
  const r = await http(TOKEN_URL[ver], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "client_credentials", client_id: getSecret("credentialId"), client_secret: getSecret("credentialSecret"), scope: "creatorsapi::default" }) });
  if (r.status === 429) throw new CreatorsError("Trop de demandes de jeton (le jeton doit être mis en cache).", { status: 429, type: "ThrottleException" });
  if (r.status !== 200 || !r.json?.access_token) throw new CreatorsError("Identifiants refusés par Amazon (Credential ID / Secret / Version).", { status: r.status, type: "UnauthorizedException", reason: "InvalidClient" });
  token = { value: r.json.access_token, exp: Date.now() + (Number(r.json.expires_in) || 3600) * 1000 };
  return token.value;
}

// Appel avec cadence, quota quotidien, nouvel essai à backoff exponentiel et coupe-circuit
async function call(op, body, { retries = 3 } = {}) {
  const cfg = getAffConfig();
  if (!configured()) throw new CreatorsError("Credentials Creators API non configurés.", { type: "config" });
  if (Date.now() < breaker.openUntil) throw new CreatorsError(`Coupe-circuit ouvert : ${breaker.reason}`, { type: "circuit" });
  if (usageToday("api") >= cfg.amazon.dailyCallBudget) throw new CreatorsError("Budget quotidien d'appels atteint.", { type: "quota" });
  let attempt = 0;
  for (;;) {
    const wait = 1100 - (Date.now() - lastCall); if (wait > 0) await sleep(wait);
    lastCall = Date.now(); addUsage("api");
    try {
      const t = await getToken();
      const r = await http(`${BASE}/${op}`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json", "x-marketplace": cfg.amazon.marketplace }, body: JSON.stringify({ partnerTag: cfg.amazon.partnerTag, marketplace: cfg.amazon.marketplace, languagesOfPreference: [cfg.amazon.language.replace("-", "_")], currencyOfPreference: cfg.amazon.currency, ...body }) });
      if (r.status === 200) { breaker.fails = 0; return r.json || {}; }
      const type = r.json?.type || r.json?.__type || "", reason = r.json?.reason || r.json?.message || "";
      if (r.status === 401 && attempt === 0) { token = null; attempt++; continue; }        // jeton expiré : un renouvellement
      if (r.status === 403 && /AssociateNotEligible/i.test(JSON.stringify(r.json))) { trip(24 * 3600_000, "compte non éligible (10 ventes qualifiées sur 30 jours requises)"); throw new CreatorsError("Compte Associés non éligible à l'API.", { status: 403, type: "AccessDeniedException", reason: "AssociateNotEligible" }); }
      if (r.status === 429 || r.status >= 500) {
        if (++attempt > retries) { if (++breaker.fails >= 5) trip(15 * 60_000, `erreurs répétées (HTTP ${r.status})`); throw new CreatorsError(`Amazon indisponible ou limité (HTTP ${r.status}).`, { status: r.status, type }); }
        await sleep(Math.min(30000, 1000 * 2 ** attempt) + Math.random() * 400); continue;       // exponential backoff + gigue
      }
      throw new CreatorsError(`Erreur API Amazon (HTTP ${r.status}${type ? " " + type : ""}).`, { status: r.status, type, reason: String(reason).slice(0, 120) });
    } catch (e) {
      if (e instanceof CreatorsError) throw e;
      if (++attempt > retries) { if (++breaker.fails >= 5) trip(15 * 60_000, "réseau indisponible"); throw new CreatorsError("Réseau ou délai dépassé vers Amazon.", { type: "network" }); }
      await sleep(Math.min(30000, 1000 * 2 ** attempt));
    }
  }
}

const RES = ["itemInfo.title", "images.primary.medium", "offersV2.listings.price", "offersV2.listings.availability", "itemInfo.byLineInfo", "browseNodeInfo.browseNodes"];
// Normalisation défensive : on ne retient que les champs réellement présents dans la réponse
export const normalizeItem = (it) => {
  if (!it?.asin || !it?.detailPageURL) return null;
  const listing = it.offersV2?.listings?.[0], m = listing?.price?.money || listing?.price;
  return {
    asin: String(it.asin), title: String(it.itemInfo?.title?.displayValue || "").slice(0, 200), url: String(it.detailPageURL),   // detailPageURL est conservé tel quel (attribution)
    image: it.images?.primary?.medium?.url || null, brand: it.itemInfo?.byLineInfo?.brand?.displayValue || null,
    price: m?.displayAmount || null, availability: listing?.availability?.message || listing?.availability?.type || null,
    category: it.browseNodeInfo?.browseNodes?.[0]?.displayName || null,
  };
};
// Réponses mises en cache (disque par défaut, Redis en option) : économise le quota (1 requête/s) ; durée réglable dans Cache et CDN, 24 h au plus
const ttl = () => Math.min(86400, defaultTtl());
export async function searchItems(keywords, itemCount = 5, { fresh = false } = {}) {
  const run = async () => { const j = await call("searchItems", { keywords, itemCount, resources: RES, availability: "Available" }); return (j.searchResult?.items || []).map(normalizeItem).filter((x) => x && x.title); };
  return fresh ? run() : cached("creators-search", `${keywords}|${itemCount}`, ttl(), run);
}
export async function getItems(asins) {
  const ids = asins.slice(0, 10);
  return cached("creators-get", ids.join(","), ttl(), async () => { const j = await call("getItems", { itemIds: ids, itemIdType: "ASIN", resources: RES }); return (j.itemResults?.items || []).map(normalizeItem).filter((x) => x && x.title); });
}

// Test de connexion : jeton + requête minimale ; classe l'éligibilité sans rien simuler
export async function testConnection() {
  const out = { ok: false, token: false, eligible: null, message: "" };
  try {
    if (!configured()) { out.message = "Credentials absents ou incomplets : Credential ID, Secret et Version (3.2 pour la France) sont requis."; setState("creators_test", { ...out, at: Date.now() }); logAff("warn", "api_test", out.message); return out; }
    resetCircuit(); await getToken(true); out.token = true;
    await searchItems("ordinateur", 1, { fresh: true }); out.ok = true; out.eligible = true; out.message = "Connexion réussie : jeton valide, SearchItems autorisé.";
  } catch (e) {
    out.message = e.message;
    if (e.reason === "AssociateNotEligible") out.eligible = false;
    else if (e.type === "UnauthorizedException" || e.type === "config") out.token = false;
    else if (e.status === 400 || e.status === 403) out.token = true;
  }
  setState("creators_test", { ...out, at: Date.now() }); logAff(out.ok ? "info" : "warn", "api_test", out.message);
  return out;
}
export const apiStatus = () => ({ configured: configured(), circuit: circuit(), test: getState("creators_test"), usedToday: usageToday("api") });
