// Service du site public statique (dist/) par le serveur Node lui-même, pour l'essai local (mode « local » de scripts/install.mjs).
// Activé par SERVE_STATIC=1. En production, laissez-le désactivé : nginx est plus rapide et applique CSP, WAF et cache.
import { createReadStream, realpathSync, statSync, existsSync } from "node:fs";
import { join, extname, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".pdf": "application/pdf", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".webm": "video/webm",
};
const IMMUTABLE = /^\/(media\/|assets\/avatar\.)|\.(css|js|svg|png|jpe?g|webp|avif|gif|ico|woff2?)$/i;
const COMPRESSIBLE = /\.(html|css|js|json|xml|txt|md|svg)$/i;

// Renvoie le chemin réel d'un fichier de `root` pour l'adresse demandée, ou null. Refuse « .. », les fichiers cachés (hors .well-known) et toute sortie du dossier via un lien symbolique.
export function resolveStatic(root, urlPath) {
  let p; try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes("\0") || p.includes("\\")) return null;
  const parts = p.split("/").filter(Boolean);
  if (parts.some((s) => s === ".." || s === "." || (s.startsWith(".") && s !== ".well-known"))) return null;
  // Redirection : chemin reconstruit, car « /%2F/x » (décodé « //x ») ne doit jamais devenir une redirection vers un autre site.
  let file = join(root, ...parts);
  try {
    if (statSync(file).isDirectory()) { if (!p.endsWith("/")) return { redirect: "/" + parts.map(encodeURIComponent).join("/") + "/" }; file = join(file, "index.html"); }
    const real = realpathSync(file);
    return real === root || real.startsWith(root + sep) ? { file: real } : null;
  } catch { return null; }
}

export function createStatic({ dist }) {
  return function serve(req, res) {
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }); res.end(); return true; }
    let root; try { root = realpathSync(dist); } catch { res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "retry-after": "60" }); res.end("Site en cours de génération."); return true; }   // lu à chaque requête : la bascule de « dist » est atomique
    const url = new URL(req.url, "http://x"), r = resolveStatic(root, url.pathname);
    if (r?.redirect) { res.writeHead(301, { location: r.redirect + url.search }); res.end(); return true; }
    let file = r?.file, status = 200;
    if (!file) { const nf = join(root, "404.html"); if (!existsSync(nf)) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Page introuvable."); return true; } file = nf; status = 404; }
    const st = statSync(file), type = TYPES[extname(file).toLowerCase()] || "application/octet-stream";
    const headers = { "content-type": type, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "vary": "Accept-Encoding" };
    if (url.pathname.startsWith("/relecture/")) headers["x-robots-tag"] = "noindex, nofollow, noarchive";
    headers["cache-control"] = status === 200 && IMMUTABLE.test(url.pathname) && (url.searchParams.has("v") || url.pathname.startsWith("/media/")) ? "public, max-age=31536000, immutable" : "no-cache";
    let send = file;
    if (COMPRESSIBLE.test(file) && /\bgzip\b/.test(String(req.headers["accept-encoding"] || "")) && existsSync(file + ".gz")) { send = file + ".gz"; headers["content-encoding"] = "gzip"; }
    const s2 = statSync(send); headers["content-length"] = s2.size;
    if (status === 200) {
      headers.etag = `W/"${s2.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}${send === file ? "" : "-gz"}"`;
      if (req.headers["if-none-match"] === headers.etag) { delete headers["content-length"]; res.writeHead(304, headers); res.end(); return true; }
    }
    res.writeHead(status, headers);
    if (req.method === "HEAD") res.end(); else createReadStream(send).on("error", () => res.destroy()).pipe(res);
    return true;
  };
}
