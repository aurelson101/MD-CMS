// Statistiques respectueuses de la vie privée : agrège le journal nginx du blog (lecture incrémentale).
// Aucune adresse IP ni user-agent n'est conservé : seuls des compteurs par jour (pages, référents, 404) sont écrits.
import { openSync, readSync, closeSync, fstatSync, writeFileSync, renameSync, readFileSync, existsSync, chownSync, chmodSync, statSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA, ROOT } from "../lib/config.mjs";

const LOG = process.env.STATS_LOG || "/var/log/nginx/blog.example.com.access.log";
const OWN_HOST = new URL(process.env.SITE_URL || "https://blog.example.com").hostname;
const KEEP_DAYS = 90, TOP = 60;
const MONTHS = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
const LINE = /^(\S+) \S+ \S+ \[(\d{2})\/(\w{3})\/(\d{4}):[^\]]+\] "(\S+) (\S+) [^"]*" (\d{3}) \d+ "([^"]*)" "([^"]*)"/;
const BOT = /bot|crawl|spider|slurp|curl|wget|python|monitor|headless|preview|fetch|axios|go-http|scan|uptime|feed|lighthouse|facebookexternalhit|bytespider/i;

// Adresses d'administration : /admin, plus l'adresse personnalisée (et celle en cours de vérification) de config/security.json. Elles ne sont ni des pages vues
// ni des 404 à rediriger, et ne doivent surtout pas être recopiées dans les statistiques (l'adresse personnalisée est un secret relatif).
const ADMIN = (() => {
  let c = {}; try { c = JSON.parse(readFileSync(process.env.SECURITY_CONFIG_FILE || join(ROOT, "config", "security.json"), "utf8")); } catch { /* adresse par défaut */ }
  const segs = ["admin", c.adminPath, c.pending].filter((x) => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x));
  return new RegExp(`^/(${segs.join("|")})(/|$)`);
})();
mkdirSync(DATA, { recursive: true });
const statsFile = join(DATA, "stats.json"), stateFile = join(DATA, "stats-state.json");
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const stats = read(statsFile, { days: {} }), state = read(stateFile, { ino: 0, offset: 0 });

if (!existsSync(LOG)) { console.log("Journal absent : rien à faire."); process.exit(0); }

// Lit les lignes complètes de `file` à partir de `offset` ; renvoie aussi le nouvel offset et l'inode
function chunk(file, offset) {
  const fd = openSync(file, "r");
  try {
    const st = fstatSync(fd);
    if (offset > st.size) offset = 0;
    const buf = Buffer.alloc(st.size - offset);
    if (buf.length) readSync(fd, buf, 0, buf.length, offset);
    const text = buf.toString("utf8"), nl = text.lastIndexOf("\n");
    return { lines: nl < 0 ? [] : text.slice(0, nl).split("\n"), offset: offset + (nl < 0 ? 0 : Buffer.byteLength(text.slice(0, nl + 1))), ino: st.ino };
  } finally { closeSync(fd); }
}

const curIno = statSync(LOG).ino;
let lines = [], offset = 0;
if (state.ino && curIno !== state.ino && existsSync(`${LOG}.1`) && statSync(`${LOG}.1`).ino === state.ino) {
  lines = chunk(`${LOG}.1`, state.offset).lines; // rotation : on termine d'abord l'ancien fichier
}
const start = curIno === state.ino ? state.offset : 0;
const cur = chunk(LOG, start);
lines = lines.concat(cur.lines); offset = cur.offset;
const st = { ino: cur.ino };

const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
for (const line of lines) {
  const m = LINE.exec(line);
  if (!m) continue;
  const [, , dd, mon, yyyy, method, rawPath, status, ref, ua] = m;
  if (method !== "GET" && method !== "HEAD") continue;
  const day = `${yyyy}-${MONTHS[mon]}-${dd}`;
  const d = (stats.days[day] ??= { views: 0, bots: 0, pages: {}, refs: {}, nf: {}, status: {} });
  const path = rawPath.split("?")[0].slice(0, 120);
  bump(d.status, `${status[0]}xx`);
  const pageLike = (path.endsWith("/") || !/\.[a-z0-9]{2,5}$/i.test(path)) && !ADMIN.test(path) && !/^\/(api|relecture|\.well-known)(\/|$)/.test(path);   // avec borne : un article « admin-aide » ou « api-rest » est une vraie page
  if (status === "404") { if (!ADMIN.test(path)) bump(d.nf, path); continue; }
  if (!pageLike || !["200", "304"].includes(status) || method !== "GET") continue;
  if (BOT.test(ua)) { d.bots++; continue; }
  d.views++;
  bump(d.pages, path);
  try { const h = new URL(ref).hostname; if (h && h !== OWN_HOST) bump(d.refs, h.replace(/^www\./, "")); } catch { /* pas de référent */ }
}

// Conserver le haut du classement et 90 jours
const days = Object.keys(stats.days).sort();
for (const day of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete stats.days[day];
for (const d of Object.values(stats.days)) for (const key of ["pages", "refs", "nf"]) {
  const top = Object.entries(d[key]).sort((a, b) => b[1] - a[1]).slice(0, TOP);
  d[key] = Object.fromEntries(top);
}
stats.updated = new Date().toISOString();

const write = (f, obj) => { writeFileSync(`${f}.tmp`, JSON.stringify(obj)); renameSync(`${f}.tmp`, f); };
write(statsFile, stats); write(stateFile, { ino: st.ino, offset });
// Le script peut tourner en root (lecture du journal) : les fichiers restent la propriété du service
try { const o = statSync(DATA); for (const f of [statsFile, stateFile]) { chownSync(f, o.uid, o.gid); chmodSync(f, 0o640); } } catch { /* déjà au bon propriétaire */ }
console.log(`Stats : ${lines.length} ligne(s) traitée(s), ${Object.keys(stats.days).length} jour(s) en base.`);
