// Cache applicatif : disque (défaut), Redis ou mémoire. Sert à ne pas rappeler une API (Amazon Creators, traduction, IA) pour la même demande.
// Les pages du blog sont statiques : elles sont servies par nginx, jamais par ce cache. Aucune dépendance : client Redis (RESP2) intégré.
// Toute erreur du cache est silencieuse : on retombe sur l'appel réel (le cache ne doit jamais casser le site).
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";
import { getEdge, getSecret } from "./config.mjs";

const stats = { hit: 0, miss: 0, set: 0, err: 0 };
const key = (ns, k) => `${ns}:${createHash("sha256").update(String(k)).digest("hex").slice(0, 40)}`;

// ---- Mémoire ----
const mem = new Map();
const memDriver = (maxMb) => ({
  name: "memory",
  async get(k) { const e = mem.get(k); if (!e) return null; if (e.exp < Date.now()) { mem.delete(k); return null; } return e.v; },
  async set(k, v, ttl) { mem.set(k, { v, exp: Date.now() + ttl * 1000 }); if (mem.size > 2000 || approx() > maxMb * 1e6) for (const x of [...mem.keys()].slice(0, 500)) mem.delete(x); },
  async clear() { mem.clear(); },
  async info() { return { entries: mem.size, bytes: approx() }; },
  async ping() { return true; },
});
const approx = () => { let n = 0; for (const e of mem.values()) n += String(e.v).length; return n; };

// ---- Disque ----
export const CACHE_DIR = process.env.EDGE_CACHE_DIR || join(DATA, "cache");
const diskDriver = (maxMb) => {
  const f = (k) => join(CACHE_DIR, k.replace(/:/g, "-") + ".json");
  const prune = () => {   // supprime les périmés puis les plus anciens au-delà de la taille maximale
    const all = readdirSync(CACHE_DIR).map((n) => { const p = join(CACHE_DIR, n); const s = statSync(p); return { p, size: s.size, t: s.mtimeMs }; });
    let total = all.reduce((a, x) => a + x.size, 0);
    for (const x of all.sort((a, b) => a.t - b.t)) { if (total <= maxMb * 1e6 * 0.8) break; rmSync(x.p, { force: true }); total -= x.size; }
  };
  let writes = 0;
  return {
    name: "disk",
    async get(k) {
      try { const e = JSON.parse(readFileSync(f(k), "utf8")); if (e.exp < Date.now()) { rmSync(f(k), { force: true }); return null; } return e.v; } catch { return null; }
    },
    async set(k, v, ttl) {
      mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
      const p = f(k); writeFileSync(`${p}.tmp`, JSON.stringify({ exp: Date.now() + ttl * 1000, v }), { mode: 0o600 }); renameSync(`${p}.tmp`, p);
      if (++writes % 50 === 0) prune();
    },
    async clear() { rmSync(CACHE_DIR, { recursive: true, force: true }); },
    async info() { if (!existsSync(CACHE_DIR)) return { entries: 0, bytes: 0 }; const l = readdirSync(CACHE_DIR).filter((n) => n.endsWith(".json")); return { entries: l.length, bytes: l.reduce((a, n) => a + statSync(join(CACHE_DIR, n)).size, 0) }; },
    async ping() { mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 }); return true; },
  };
};

// ---- Redis (RESP2 minimal : AUTH, SELECT, GET, SET EX, SCAN, DEL, DBSIZE, PING) ----
function resp(parts) { return `*${parts.length}\r\n` + parts.map((p) => { const s = String(p); return `$${Buffer.byteLength(s)}\r\n${s}\r\n`; }).join(""); }
// Analyse d'une réponse RESP ; retourne [valeur, octets lus] ou null si incomplète
export function parseResp(buf, o = 0) {
  if (o >= buf.length) return null;
  const t = String.fromCharCode(buf[o]), e = buf.indexOf("\r\n", o);
  if (e < 0) return null;
  const line = buf.toString("utf8", o + 1, e);
  if (t === "+") return [line, e + 2 - o];
  if (t === "-") return [new Error(line), e + 2 - o];
  if (t === ":") return [Number(line), e + 2 - o];
  if (t === "$") {
    const n = Number(line); if (n < 0) return [null, e + 2 - o];
    if (buf.length < e + 2 + n + 2) return null;
    return [buf.toString("utf8", e + 2, e + 2 + n), e + 2 + n + 2 - o];
  }
  if (t === "*") {
    const n = Number(line); if (n < 0) return [null, e + 2 - o];
    const arr = []; let p = e + 2;
    for (let i = 0; i < n; i++) { const r = parseResp(buf, p); if (!r) return null; arr.push(r[0]); p += r[1]; }
    return [arr, p - o];
  }
  throw new Error("réponse Redis inconnue");
}
export function redisCall(cfg, password, commands, timeoutMs = 3000) {   // une connexion par appel : simple et robuste pour un faible volume
  return new Promise((resolve, reject) => {
    const sock = (cfg.tls ? tlsConnect : netConnect)({ host: cfg.host, port: cfg.port, ...(cfg.tls ? { servername: cfg.host } : {}) });
    const cmds = [...(password ? [["AUTH", password]] : []), ...(cfg.db ? [["SELECT", cfg.db]] : []), ...commands];
    const skip = cmds.length - commands.length, out = [];
    let buf = Buffer.alloc(0), done = false;
    const end = (err, v) => { if (done) return; done = true; clearTimeout(tm); sock.destroy(); err ? reject(err) : resolve(v); };
    const tm = setTimeout(() => end(new Error("Redis : délai dépassé")), timeoutMs);
    sock.on("error", (e) => end(new Error("Redis : " + (e.code || e.message))));
    sock.on(cfg.tls ? "secureConnect" : "connect", () => sock.write(cmds.map(resp).join("")));
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      try { for (;;) { const r = parseResp(buf); if (!r) break; out.push(r[0]); buf = buf.subarray(r[1]); } } catch (e) { return end(e); }
      if (out.length >= cmds.length) { const bad = out.slice(0, skip).find((x) => x instanceof Error); if (bad) return end(new Error("Redis : " + bad.message.replace(/^(ERR|WRONGPASS|NOAUTH)\s*/, ""))); end(null, out.slice(skip)); }
    });
  });
}
const redisDriver = (c) => {
  const r = c.app.redis, pw = () => getSecret("redisPassword"), call = (cmds) => redisCall(r, pw(), cmds);
  const pref = r.prefix || "blog:";
  return {
    name: "redis",
    async get(k) { const [v] = await call([["GET", pref + k]]); if (v instanceof Error) throw v; return v === null ? null : JSON.parse(v); },
    async set(k, v, ttl) { const [x] = await call([["SET", pref + k, JSON.stringify(v), "EX", Math.max(1, Math.round(ttl))]]); if (x instanceof Error) throw x; },
    async clear() {   // uniquement nos clés (préfixe) : jamais FLUSHDB sur un Redis partagé
      let cur = "0";
      do { const [res] = await call([["SCAN", cur, "MATCH", pref + "*", "COUNT", 500]]); if (res instanceof Error) throw res; cur = res[0]; if (res[1].length) await call([["DEL", ...res[1]]]); } while (cur !== "0");
    },
    async info() { const [res] = await call([["SCAN", "0", "MATCH", pref + "*", "COUNT", 1000]]); return { entries: Array.isArray(res) ? res[1].length : 0, bytes: 0, partial: Array.isArray(res) && res[0] !== "0" }; },
    async ping() { const [x] = await call([["PING"]]); if (x instanceof Error) throw new Error("Redis : " + x.message.replace(/^(NOAUTH|WRONGPASS|ERR)\s*/, "")); if (x !== "PONG") throw new Error("Redis : réponse inattendue " + x); return true; },
  };
};

export function driverFor(c = getEdge()) {
  const d = c.app.driver;
  if (d === "redis") return redisDriver(c);
  if (d === "memory") return memDriver(c.app.maxMb);
  if (d === "disk") return diskDriver(c.app.maxMb);
  return null;
}

// cached("creators", "recherche linux", 3600, () => appel) : retourne la valeur en cache ou l'appel réel (puis la met en cache). Les erreurs ne sont jamais mises en cache.
export async function cached(ns, k, ttlSec, fn, c = getEdge()) {
  const d = driverFor(c), kk = key(ns, k);
  if (!d || ttlSec <= 0) return fn();
  try { const v = await d.get(kk); if (v !== null) { stats.hit++; return v; } } catch { stats.err++; }
  stats.miss++;
  const v = await fn();
  if (v !== undefined && v !== null) d.set(kk, v, ttlSec).then(() => stats.set++, () => stats.err++);
  return v;
}
export const defaultTtl = (c = getEdge()) => Math.max(60, c.app.ttlMin * 60);
export const cacheStats = () => ({ ...stats });
export const resetStats = () => { stats.hit = stats.miss = stats.set = stats.err = 0; };
export async function clearCache(c = getEdge()) { const d = driverFor(c); if (!d) return false; await d.clear(); return true; }
export async function cacheInfo(c = getEdge()) { const d = driverFor(c); if (!d) return { driver: "off", entries: 0, bytes: 0 }; try { return { driver: d.name, ...(await d.info()) }; } catch (e) { return { driver: d.name, error: e.message }; } }
// Test de bout en bout : écriture, lecture, suppression d'une clé de test
export async function selfTest(c = getEdge()) {
  const d = driverFor(c); if (!d) return { ok: false, msg: "Cache désactivé." };
  const t0 = Date.now(), k = key("selftest", Math.random());
  try { await d.ping(); await d.set(k, { ok: 1 }, 30); const v = await d.get(k); if (v?.ok !== 1) throw new Error("relecture différente"); return { ok: true, msg: `Écriture et lecture réussies (${d.name}, ${Date.now() - t0} ms).` }; }
  catch (e) { return { ok: false, msg: String(e.message).slice(0, 160) }; }
}
