// Téléchargement d'images externes (import dans la médiathèque) protégé contre le SSRF :
// HTTPS uniquement, port 443, pas d'IP littérale, adresses privées/locales refusées AU MOMENT de la connexion
// (donc aussi après redirection ou changement DNS), taille et durée bornées.
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

const isPrivate = (ip) => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x === "::1" || x === "::") return true;
  if (x.startsWith("::ffff:")) return isPrivate(x.slice(7));
  return /^(fc|fd|fe[89ab]|ff)/.test(x);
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
