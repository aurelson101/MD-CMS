// Téléchargement d'images externes (import dans la médiathèque) protégé contre le SSRF :
// HTTPS uniquement, port 443, pas d'IP littérale, adresses privées/locales refusées AU MOMENT de la connexion
// (donc aussi après redirection ou changement DNS), taille et durée bornées.
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

const v4Private = (a, b) => a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;

// IPv6 → 16 octets (gère « :: » et la notation pointée finale), ou null.
const v6bytes = (ip) => {
  let x = ip.toLowerCase().split("%")[0], tail = [];
  const dot = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(x);
  if (dot) { tail = dot.slice(1).map(Number); x = x.slice(0, dot.index) + "0:0"; }
  const [h, t = null] = x.split("::"), head = h ? h.split(":") : [], rest = t === null ? [] : t ? t.split(":") : [];
  if (t === null && head.length !== 8) return null;
  const mid = t === null ? [] : Array(8 - head.length - rest.length).fill("0");
  const g = [...head, ...mid, ...rest];
  if (g.length !== 8 || g.some((q) => !/^[0-9a-f]{1,4}$/.test(q))) return null;
  const out = g.flatMap((q) => [parseInt(q, 16) >> 8, parseInt(q, 16) & 255]);
  if (tail.length) out.splice(12, 4, ...tail);
  return out;
};

// Vrai pour toute adresse non publique, y compris IPv4 emballée dans IPv6 (::ffff:7f00:1, NAT64, 6to4, Teredo).
export const isPrivate = (ip) => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split(".").map(Number); return v4Private(a, b); }
  const o = v6bytes(ip);
  if (!o) return true;                                                       // illisible : refusée
  const zeros = (n) => o.slice(0, n).every((v) => v === 0);
  if (zeros(10) && o[10] === 255 && o[11] === 255) return v4Private(o[12], o[13]);   // ::ffff:a.b.c.d (IPv4-mapped)
  if (zeros(12)) return true;                                                // :: , ::1 et ::a.b.c.d (IPv4-compatible)
  if (o[0] === 0 && o[1] === 0x64 && o[2] === 0xff && o[3] === 0x9b && o.slice(4, 12).every((v) => v === 0)) return v4Private(o[12], o[13]);   // 64:ff9b::/96 (NAT64)
  if (o[0] === 0x20 && o[1] === 0x02) return v4Private(o[2], o[3]);          // 2002::/16 (6to4) : IPv4 intégrée
  if (o[0] === 0x20 && o[1] === 0x01 && o[2] === 0 && o[3] === 0) return true;   // 2001::/32 (Teredo)
  if (o[0] === 0x20 && o[1] === 0x01 && o[2] === 0x0d && o[3] === 0xb8) return true;   // 2001:db8::/32 (documentation)
  if ((o[0] & 0xfe) === 0xfc || (o[0] === 0xfe && (o[1] & 0xc0) !== 0x00 && (o[1] & 0xc0) !== 0x40) || o[0] === 0xff) return true;   // fc00::/7, fe80::/10 et fec0::/10, ff00::/8
  return false;
};

const safeLookup = (host, opts, cb) =>
  dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = addrs.filter((a) => !isPrivate(a.address));
    if (!ok.length) return cb(new Error("adresse non autorisée"));
    if (opts && opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });

const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
// Certains hébergeurs refusent (403/429) les clients sans User-Agent de navigateur : on réessaie une fois
export async function fetchImage(urlStr, opts = {}) {
  try { return await fetchOnce(urlStr, opts); }
  catch (e) {
    if (!/HTTP (403|429)/.test(e.message)) throw e;
    return fetchOnce(urlStr, { ...opts, ua: BROWSER_UA });
  }
}
function fetchOnce(urlStr, { max = 12 * 1024 * 1024, redirects = 3, timeout = 15_000, ua = "blog-image-import/1.0" } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { return reject(new Error("URL invalide")); }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || net.isIP(u.hostname.replace(/^\[|\]$/g, ""))) return reject(new Error("URL non autorisée (HTTPS, port 443, nom de domaine requis)"));
    const req = https.get(u, { lookup: safeLookup, timeout, headers: { "user-agent": ua, accept: "image/png,image/jpeg,image/webp,image/gif,image/*;q=0.8,*/*;q=0.5", "accept-language": "fr,en;q=0.8" } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error("trop de redirections"));
        return fetchOnce(new URL(res.headers.location, u).href, { max, redirects: redirects - 1, timeout, ua }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      const len = Number(res.headers["content-length"] || 0);
      if (len > max) { res.resume(); return reject(new Error("image trop lourde")); }
      const chunks = []; let size = 0;
      res.on("data", (c) => { size += c.length; if (size > max) { req.destroy(new Error("image trop lourde")); } else chunks.push(c); });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("délai dépassé")));
    req.on("error", reject);
  });
}

// Contrôle d'un lien externe (liens cassés) : mêmes protections SSRF que l'import d'images.
// Renvoie { status } ou { error } ; HEAD d'abord, GET partiel si le serveur refuse HEAD.
export async function checkUrl(urlStr, { redirects = 4, timeout = 12_000 } = {}) {
  const once = (method, href) => new Promise((resolve) => {
    let u;
    try { u = new URL(href); } catch { return resolve({ error: "adresse invalide" }); }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || net.isIP(u.hostname.replace(/^\[|\]$/g, ""))) return resolve({ skip: true });
    const req = https.request(u, { method, lookup: safeLookup, timeout, headers: { "user-agent": BROWSER_UA, accept: "text/html,*/*;q=0.5", "accept-language": "fr,en;q=0.8" } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    });
    req.on("timeout", () => req.destroy(new Error("délai dépassé")));
    req.on("error", (e) => resolve({ error: String(e.code || e.message).slice(0, 60) }));
    req.end();
  });
  let href = urlStr;
  for (let i = 0; i <= redirects; i++) {
    let r = await once("HEAD", href);
    if (r.skip) return { skip: true };
    if (r.status === 405 || r.status === 501 || r.status === 403 || r.status === 404 || r.error) { const g = await once("GET", href); if (!g.error || r.error) r = g; }
    if ([301, 302, 303, 307, 308].includes(r.status) && r.location) { href = new URL(r.location, href).href; continue; }
    return r;
  }
  return { error: "trop de redirections" };
}
