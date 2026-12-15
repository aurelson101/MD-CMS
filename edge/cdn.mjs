// CDN : plages d'adresses officielles (pour restaurer l'IP réelle des visiteurs) et purge du cache après chaque publication.
// Aucune donnée du blog n'est envoyée : seules des listes publiques sont lues et une demande de purge est émise avec VOTRE jeton (stocké chiffré).
import { parseCidr } from "../waf/config.mjs";
import { CDNS, getEdge, getSecret, patchEdge } from "./config.mjs";

export const BASES = { cloudflare: process.env.EDGE_API_CLOUDFLARE || "https://api.cloudflare.com", bunny: process.env.EDGE_API_BUNNY || "https://api.bunny.net", fastly: process.env.EDGE_API_FASTLY || "https://api.fastly.com" };
const ID = /^[A-Za-z0-9_-]{6,64}$/;

// Extrait des plages CIDR valides d'une réponse de fournisseur. Tout ce qui n'est pas une plage valide est ignoré (jamais interprété).
export function parseRanges(provider, text) {
  let list = [];
  if (provider === "cloudflare") list = text.split(/\s+/);
  else {
    let j; try { j = JSON.parse(text); } catch { return []; }
    if (provider === "bunny") list = Array.isArray(j) ? j.filter((x) => typeof x === "string") : [];
    else if (provider === "fastly") list = [...(j.addresses || []), ...(j.ipv6_addresses || [])];
    else if (provider === "cloudfront") list = [...(j.prefixes || []).filter((p) => p.service === "CLOUDFRONT").map((p) => p.ip_prefix), ...(j.ipv6_prefixes || []).filter((p) => p.service === "CLOUDFRONT").map((p) => p.ipv6_prefix)];
  }
  const out = new Set();
  for (const x of list) { const s = String(x || "").trim(); if (!s) continue; const c = parseCidr(s); if (c) out.add(c.text.includes("/") ? c.text : `${c.ip}/${c.fam === 4 ? 32 : 128}`); }
  return [...out];
}
export const validRanges = (arr) => (arr || []).map((x) => parseCidr(x)).filter(Boolean).map((c) => (c.text.includes("/") ? c.text : `${c.ip}/${c.fam === 4 ? 32 : 128}`));

export async function fetchRanges(provider, fetchFn = fetch) {
  const def = CDNS[provider]; if (!def?.lists.length) throw new Error("Ce fournisseur n'a pas de liste publique : saisissez les plages à la main.");
  let all = [];
  for (const u of def.lists) {
    const r = await fetchFn(u, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "blog-edge-ranges" } });
    if (!r.ok) throw new Error(`Liste ${new URL(u).host} : HTTP ${r.status}`);
    if (Number(r.headers.get("content-length") || 0) > 5e6) throw new Error("Réponse anormalement volumineuse : refusée.");
    const body = await r.text(); if (body.length > 5e6) throw new Error("Réponse anormalement volumineuse : refusée.");
    all = all.concat(parseRanges(provider, body));
  }
  all = [...new Set(all)];
  if (all.length < 3) throw new Error("Liste de plages vide ou illisible : rien n'a été modifié.");
  if (all.length > 2000) throw new Error("Liste de plages anormalement longue : refusée.");
  return all;
}
export async function refreshRanges(fetchFn = fetch) {
  const p = getEdge().cdn.provider, ranges = await fetchRanges(p, fetchFn);
  patchEdge((c) => { c.cdn.ranges = ranges; c.cdn.rangesAt = Date.now(); });
  return ranges.length;
}

// Purge complète du cache du CDN. Retourne { ok, msg }.
export async function purgeAll(c = getEdge(), fetchFn = fetch, bases = BASES) {
  const p = c.cdn.provider, tok = getSecret("cdnToken");
  if (!CDNS[p]?.purge) return { ok: false, msg: "La purge automatique n'est pas disponible pour ce fournisseur : purgez depuis son tableau de bord." };
  if (!tok) return { ok: false, msg: "Jeton d'API du CDN non renseigné." };
  const init = (headers) => ({ method: "POST", signal: AbortSignal.timeout(15000), headers: { "content-type": "application/json", ...headers } });
  let url, req;
  if (p === "cloudflare") { if (!ID.test(c.cdn.zoneId)) return { ok: false, msg: "Identifiant de zone (Zone ID) invalide." }; url = `${bases.cloudflare}/client/v4/zones/${c.cdn.zoneId}/purge_cache`; req = { ...init({ authorization: `Bearer ${tok}` }), body: JSON.stringify({ purge_everything: true }) }; }
  else if (p === "bunny") { if (!/^\d{1,12}$/.test(c.cdn.pullZoneId)) return { ok: false, msg: "Identifiant de Pull Zone invalide (nombre)." }; url = `${bases.bunny}/pullzone/${c.cdn.pullZoneId}/purgeCache`; req = init({ AccessKey: tok }); }
  else if (p === "fastly") { if (!ID.test(c.cdn.serviceId)) return { ok: false, msg: "Identifiant de service Fastly invalide." }; url = `${bases.fastly}/service/${c.cdn.serviceId}/purge_all`; req = init({ "Fastly-Key": tok, accept: "application/json" }); }
  try {
    const r = await fetchFn(url, req);
    if (r.status >= 200 && r.status < 300) return { ok: true, msg: `Cache ${CDNS[p].label} purgé.` };
    return { ok: false, msg: `${CDNS[p].label} a refusé la purge (HTTP ${r.status}) : vérifiez le jeton et les identifiants.` };
  } catch (e) { return { ok: false, msg: "Purge impossible : " + String(e.message).slice(0, 120) }; }
}

// Vérifie le jeton et l'identifiant SANS rien modifier (lecture de la zone / du service). Retourne { ok, msg }.
export async function testCdn(c = getEdge(), fetchFn = fetch, bases = BASES) {
  const p = c.cdn.provider, tok = getSecret("cdnToken"), def = CDNS[p];
  if (!def?.purge) return { ok: true, msg: "Rien à vérifier pour ce fournisseur (pas de purge automatique)." };
  if (!tok) return { ok: false, msg: "Jeton d'API non renseigné." };
  let url, headers;
  if (p === "cloudflare") { if (!ID.test(c.cdn.zoneId)) return { ok: false, msg: "Zone ID invalide : copiez-le depuis la page « Vue d'ensemble » de votre domaine chez Cloudflare." }; url = `${bases.cloudflare}/client/v4/zones/${c.cdn.zoneId}`; headers = { authorization: `Bearer ${tok}` }; }
  else if (p === "bunny") { if (!/^\d{1,12}$/.test(c.cdn.pullZoneId)) return { ok: false, msg: "Identifiant de Pull Zone invalide (un nombre, visible dans l'adresse de la page de la zone)." }; url = `${bases.bunny}/pullzone/${c.cdn.pullZoneId}`; headers = { AccessKey: tok }; }
  else { if (!ID.test(c.cdn.serviceId)) return { ok: false, msg: "Identifiant de service Fastly invalide." }; url = `${bases.fastly}/service/${c.cdn.serviceId}`; headers = { "Fastly-Key": tok, accept: "application/json" }; }
  try {
    const r = await fetchFn(url, { headers, signal: AbortSignal.timeout(15000) });
    if (r.status >= 200 && r.status < 300) return { ok: true, msg: `Connexion à ${def.label} réussie : jeton et identifiant valides.` };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: `${def.label} refuse ce jeton (HTTP ${r.status}) : vérifiez qu'il est valide et autorisé sur cette zone.` };
    if (r.status === 404) return { ok: false, msg: `${def.label} ne trouve pas cet identifiant (HTTP 404) : vérifiez-le.` };
    return { ok: false, msg: `${def.label} a répondu HTTP ${r.status}.` };
  } catch (e) { return { ok: false, msg: "Connexion impossible : " + String(e.message).slice(0, 100) }; }
}
