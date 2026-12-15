// Logique serveur : génération du snippet nginx (surveillé par une unité systemd root qui valide puis recharge), purge CDN, état.
import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { EDGE_DIR, CDNS, getEdge, htmlCacheControl, imgCacheControl } from "./config.mjs";
import { validRanges } from "./cdn.mjs";

const OUT = join(EDGE_DIR, "edge-server.conf"), STATUS = join(EDGE_DIR, "apply-status.json");
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };

export function renderServer(c = getEdge()) {
  const L = ["# Généré par l'administration (Cache & CDN) : ne pas modifier à la main", `set $blog_cc_html "${htmlCacheControl(c)}";`, `set $blog_cc_img "${imgCacheControl(c)}";`];
  L.push(c.nginx.openFileCache ? "open_file_cache max=2000 inactive=30s;\nopen_file_cache_valid 5s;\nopen_file_cache_min_uses 1;\nopen_file_cache_errors on;" : "open_file_cache off;");
  const ranges = c.cdn.provider !== "none" && c.cdn.realIp ? validRanges(c.cdn.ranges) : [];
  if (ranges.length) {
    const h = c.cdn.header || CDNS[c.cdn.provider].ipHeader || "X-Forwarded-For";
    L.push(`# IP réelle du visiteur, lue dans ${h} UNIQUEMENT pour les connexions venant de ces plages`);
    for (const r of ranges) L.push(`set_real_ip_from ${r};`);
    L.push(`real_ip_header ${h};`, "real_ip_recursive on;");
  }
  const text = L.join("\n") + "\n";
  return { text, sha: createHash("sha256").update(text).digest("hex").slice(0, 16), ranges: ranges.length };
}
export function writeConfig() {
  mkdirSync(EDGE_DIR, { recursive: true, mode: 0o750 }); try { chmodSync(EDGE_DIR, 0o750); } catch { /* droits déjà corrects */ }
  const { text, sha } = renderServer();
  let cur = ""; try { cur = readFileSync(OUT, "utf8"); } catch { /* première fois */ }
  if (cur !== text) { writeFileSync(`${OUT}.tmp`, text); renameSync(`${OUT}.tmp`, OUT); }
  return sha;
}
export const applyStatus = () => readJson(STATUS, null);
export const expectedSha = () => renderServer().sha;
export const installed = () => { const s = applyStatus(); return Boolean(s); };
