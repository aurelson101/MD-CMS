// Hébergement mutualisé (Apache / LiteSpeed) : aucun accès root, aucun nginx à piloter. Le build écrit un fichier .htaccess dans le site statique,
// qui donne les mêmes en-têtes de cache que sur le serveur dédié. Module pur (aucune dépendance) : utilisé par build.mjs.
// Chaque bloc est protégé par <IfModule> : si un module manque, la directive est ignorée au lieu de provoquer une erreur 500.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (root) => { try { return JSON.parse(readFileSync(join(root, "config", "edge.json"), "utf8")); } catch { return {}; } };
export const cacheValues = (c = {}) => {
  const n = c.nginx || {}, cdn = c.cdn || {}, s = Math.min(86400, Math.max(60, n.htmlSeconds | 0 || 300));
  let html = "no-cache";
  if (cdn.provider && cdn.provider !== "none" && n.html === "cdn") html = `public, max-age=0, s-maxage=${Math.min(604800, Math.max(60, cdn.sMaxAge | 0 || 3600))}, stale-while-revalidate=60`;
  else if (n.html === "short") html = `public, max-age=${s}`;
  return { html, img: `public, max-age=${Math.min(365, Math.max(1, n.imgDays | 0 || 30)) * 86400}` };
};
// « server » : le blog pilote nginx (assistant root installé) ; « shared » : hébergement mutualisé. « auto » : détecté à la présence de l'assistant root.
export function hostingOf(c, root) {
  const h = (c || {}).hosting;
  if (h === "server" || h === "shared") return h;
  return existsSync(join(root, "data", "edge", "apply-status.json")) ? "server" : "shared";
}
export function htaccess(c = {}) {
  const v = cacheValues(c);
  return `# Généré par le blog (Cache et CDN) : ne pas modifier à la main, il est réécrit à chaque publication.
<IfModule mod_headers.c>
  <FilesMatch "\\.(html|xml|txt|json|md)$">
    Header set Cache-Control "${v.html}"
  </FilesMatch>
  <FilesMatch "\\.(css|js)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </FilesMatch>
  <FilesMatch "\\.(png|jpe?g|webp|avif|gif|svg|ico)$">
    Header set Cache-Control "${v.img}"
  </FilesMatch>
</IfModule>
<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/plain text/css text/xml application/xml application/javascript application/json image/svg+xml
</IfModule>
`;
}
export const edgeConfig = read;
