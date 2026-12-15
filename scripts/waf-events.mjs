// Lit la fin du journal du WAF (nginx) et écrit data/waf/events.json : derniers événements + agrégats. Lancé chaque minute par systemd (groupe adm).
import { openSync, readSync, fstatSync, closeSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../lib/config.mjs";

const LOG = "/var/log/nginx/blog-waf.log", DIR = join(DATA, "waf"), OUT = join(DIR, "events.json");
mkdirSync(DIR, { recursive: true });
let text = "";
try { const fd = openSync(LOG, "r"), size = fstatSync(fd).size, len = Math.min(size, 1_500_000), buf = Buffer.alloc(len); readSync(fd, buf, 0, len, size - len); closeSync(fd); text = buf.toString("utf8"); } catch { /* pas encore de journal */ }
const rows = [];
for (const l of text.split("\n").slice(-6000)) { try { const e = JSON.parse(l); if (e && e.ip && e.t) rows.push({ t: e.t, ip: String(e.ip).slice(0, 45), m: String(e.m).slice(0, 8), u: String(e.u).slice(0, 160), s: e.s, ua: String(e.ua || "").slice(0, 100), r: String(e.r).replace(/\|/g, " ").trim().replace(/\s+/g, "+").slice(0, 60), a: String(e.a).slice(0, 12) }); } catch { /* ligne tronquée */ } }
const day = Date.now() - 86400_000, ips = new Map(), reasons = {};
for (const e of rows) { if (Date.parse(e.t) < day) continue; const x = ips.get(e.ip) || { ip: e.ip, n: 0, last: e.t, reasons: new Set() }; x.n++; x.last = e.t; x.reasons.add(e.r); ips.set(e.ip, x); reasons[e.r] = (reasons[e.r] || 0) + 1; }
const out = { at: Date.now(), total: rows.length, recent: rows.slice(-300).reverse(), ips: [...ips.values()].sort((a, b) => b.n - a.n).slice(0, 30).map((x) => ({ ...x, reasons: [...x.reasons] })), reasons };
writeFileSync(`${OUT}.tmp`, JSON.stringify(out)); renameSync(`${OUT}.tmp`, OUT);
