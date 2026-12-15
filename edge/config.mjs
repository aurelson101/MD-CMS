// Cache, compression et CDN : réglages (config/edge.json, sans secret) + secrets chiffrés AES-GCM (data/edge-secrets.json).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, DATA } from "../lib/config.mjs";
import { encrypt, decrypt } from "../server/auth.mjs";

export const EDGE_DIR = join(DATA, "edge");
const cfgFile = process.env.EDGE_CONFIG_FILE || join(ROOT, "config", "edge.json");
const sfile = process.env.EDGE_SECRETS_FILE || join(DATA, "edge-secrets.json");

export const CDNS = {
  none: { label: "Aucun CDN", ipHeader: "", lists: [] },
  cloudflare: { label: "Cloudflare", ipHeader: "CF-Connecting-IP", lists: ["https://www.cloudflare.com/ips-v4", "https://www.cloudflare.com/ips-v6"], purge: true },
  bunny: { label: "Bunny.net", ipHeader: "X-Forwarded-For", lists: ["https://api.bunny.net/system/edgeserverlist"], purge: true },
  fastly: { label: "Fastly", ipHeader: "X-Forwarded-For", lists: ["https://api.fastly.com/public-ip-list"], purge: true },
  cloudfront: { label: "Amazon CloudFront", ipHeader: "X-Forwarded-For", lists: ["https://ip-ranges.amazonaws.com/ip-ranges.json"], purge: false },
  other: { label: "Autre CDN ou proxy (plages à saisir)", ipHeader: "X-Forwarded-For", lists: [], purge: false },
};
export const IP_HEADERS = ["CF-Connecting-IP", "X-Forwarded-For", "True-Client-IP", "X-Real-IP"];

export const DEFAULTS = () => ({
  nginx: { html: "revalidate", htmlSeconds: 300, imgDays: 30, openFileCache: false, gzipLevel: 9 },
  app: { driver: "disk", ttlMin: 60, maxMb: 100, redis: { host: "127.0.0.1", port: 6379, db: 0, tls: false, prefix: "blog:" } },
  cdn: { provider: "none", realIp: false, header: "", ranges: [], rangesAt: 0, sMaxAge: 3600, purgeOnBuild: true, zoneId: "", serviceId: "", pullZoneId: "" },
});

const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b || {})) o[k] = a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) && b[k] && typeof b[k] === "object" ? merge(a[k], b[k]) : b[k]; return o; };
export const getEdge = () => { let s = {}; try { s = JSON.parse(readFileSync(cfgFile, "utf8")); } catch { /* défauts */ } return merge(DEFAULTS(), s); };
export const saveEdge = (c) => { writeFileSync(`${cfgFile}.tmp`, JSON.stringify(c, null, 2)); renameSync(`${cfgFile}.tmp`, cfgFile); };
export const patchEdge = (fn) => { const c = getEdge(); fn(c); saveEdge(c); return c; };

const raw = () => { try { return JSON.parse(readFileSync(sfile, "utf8")); } catch { return {}; } };
export const getSecret = (n) => { const v = raw()[n]; if (!v) return ""; try { return decrypt(v); } catch { return ""; } };
export const setSecret = (n, v) => {
  mkdirSync(DATA, { recursive: true });
  const o = raw(); if (v) o[n] = encrypt(String(v)); else delete o[n];
  writeFileSync(`${sfile}.tmp`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${sfile}.tmp`, sfile);
};
export const hasSecret = (n) => Boolean(getSecret(n));

// Valeur de l'en-tête Cache-Control des pages HTML, selon le mode choisi (jeu de caractères volontairement restreint : validé aussi par le script root)
export function htmlCacheControl(c) {
  const n = c.nginx, s = Math.min(86400, Math.max(60, n.htmlSeconds | 0));
  if (c.cdn.provider !== "none" && n.html === "cdn") return `public, max-age=0, s-maxage=${Math.min(604800, Math.max(60, c.cdn.sMaxAge | 0))}, stale-while-revalidate=60`;
  if (n.html === "short") return `public, max-age=${s}`;
  return "no-cache";
}
export const imgCacheControl = (c) => `public, max-age=${Math.min(365, Math.max(1, c.nginx.imgDays | 0)) * 86400}`;
