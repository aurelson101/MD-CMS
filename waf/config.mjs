// WAF du blog : réglages (config/waf.json, sans IP) et listes (data/waf/lists.json : IP bloquées / autorisées, sauvegardées chiffrées).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { isIP } from "node:net";
import { ROOT, DATA } from "../lib/config.mjs";

export const WAF_DIR = join(DATA, "waf");
const cfgFile = process.env.WAF_CONFIG_FILE || join(ROOT, "config", "waf.json"), listFile = join(WAF_DIR, "lists.json");

export const RULE_LABELS = {
  scanners: ["Scanners et outils d'attaque (User-Agent)", "sqlmap, nikto, nmap, masscan, nuclei, wpscan, gobuster, ffuf…"],
  scanPaths: ["Chemins typiques de scanners", "wp-login.php, xmlrpc.php, .env, .git, phpmyadmin, /cgi-bin, fichiers .php/.asp/.jsp… (le blog est statique : aucun n'existe)"],
  sqli: ["Injection SQL dans l'URL", "union select, information_schema, sleep(), ' or 1=1, drop table…"],
  xss: ["Injection de script (XSS) dans l'URL", "<script>, javascript:, onerror=, document.cookie…"],
  traversal: ["Traversée de répertoires", "../, %2e%2e/, /etc/passwd, /proc/self, win.ini…"],
  rce: ["Exécution de commandes / Log4Shell", "; cat, | sh, $(…), ${jndi:…}, cmd.exe, powershell…"],
  methods: ["Méthodes HTTP inhabituelles", "Refuse TRACE, PUT, DELETE, PATCH, CONNECT… (seules GET, HEAD, POST, OPTIONS passent)"],
  aiTrain: ["Robots d'entraînement d'IA", "GPTBot, ClaudeBot, CCBot, Bytespider, Meta-ExternalAgent… Refusés par le WAF ET par robots.txt. Votre blog les autorise aujourd'hui : les bloquer réduit sa visibilité dans les modèles d'IA"],
  aiSearch: ["Robots de recherche et assistants d'IA", "OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-User… Les bloquer retire le blog des réponses de ces assistants"],
  seoBots: ["Aspirateurs SEO", "AhrefsBot, SemrushBot, MJ12bot, DotBot, PetalBot… Sans intérêt pour un blog personnel, consomment de la bande passante"],
  scripted: ["Clients scriptés (curl, wget, python-requests…)", "Peut gêner vos outils de supervision : désactivé par défaut"],
  emptyUa: ["User-Agent vide", "Les navigateurs en envoient toujours un ; certains robots non"],
};

export const DEFAULTS = () => ({
  mode: "off",                                   // off | detect | block
  status: 403,                                   // 403 (page d'erreur) ou 444 (connexion fermée sans réponse)
  rules: { scanners: true, scanPaths: true, sqli: true, xss: true, traversal: true, rce: true, methods: true, scripted: false, emptyUa: false, aiTrain: false, aiSearch: false, seoBots: false },
  customUa: [], customPaths: [],                 // sous-chaînes littérales (jamais d'expression régulière saisie à la main)
  auto: { enabled: true, threshold: 8, windowMin: 10, banHours: 24 },
  f2b: { enabled: false, maxretry: 15, findtimeMin: 10, banHours: 24 },   // escalade vers fail2ban (bannissement pare-feu ufw) des adresses bloquées en rafale
  exceptions: [],                                // [{ rule: "sqli"|"xss"|…|"*", path: "/prefixe/", note }] : la règle est ignorée pour les URL qui commencent par ce chemin
  alerts: { enabled: true, onBan: true, spike: 60, windowMin: 10 },   // e-mail à l'administrateur (au plus un par heure)
});

const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b || {})) o[k] = a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) && b[k] && typeof b[k] === "object" ? merge(a[k], b[k]) : b[k]; return o; };
export const getWaf = () => { let s = {}; try { s = JSON.parse(readFileSync(cfgFile, "utf8")); } catch { /* défauts */ } return merge(DEFAULTS(), s); };
export const saveWaf = (c) => { writeFileSync(`${cfgFile}.tmp`, JSON.stringify(c, null, 2)); renameSync(`${cfgFile}.tmp`, cfgFile); };
export const patchWaf = (fn) => { const c = getWaf(); fn(c); saveWaf(c); return c; };

export const getLists = () => { let l = {}; try { l = JSON.parse(readFileSync(listFile, "utf8")); } catch { /* vide */ } return { black: Array.isArray(l.black) ? l.black : [], allow: Array.isArray(l.allow) ? l.allow : [] }; };
export const saveLists = (l) => { mkdirSync(WAF_DIR, { recursive: true }); writeFileSync(`${listFile}.tmp`, JSON.stringify(l)); renameSync(`${listFile}.tmp`, listFile); };

// ---- Adresses IP / CIDR ----
const v4 = (s) => s.split(".").reduce((n, x) => (n << 8n) + BigInt(x), 0n);
const v6 = (s) => { // forme étendue
  let [h, t] = s.split("::"); const a = h ? h.split(":") : [], b = t !== undefined && t ? t.split(":") : [];
  const mid = s.includes("::") ? Array(8 - a.length - b.length).fill("0") : [];
  return [...a, ...mid, ...b].reduce((n, x) => (n << 16n) + BigInt(parseInt(x || "0", 16)), 0n);
};
const num = (ip) => (isIP(ip) === 4 ? v4(ip) : v6(ip)), bits = (ip) => (isIP(ip) === 4 ? 32 : 128);
// Entrée valide : "1.2.3.4", "1.2.3.0/24", "2001:db8::/32". Préfixes trop larges refusés (on ne bloque pas la moitié d'Internet).
export function parseCidr(raw) {
  const s = String(raw || "").trim().toLowerCase();
  const [ip, p] = s.split("/");
  const fam = isIP(ip || "");
  if (!fam || ip.includes("%")) return null;
  const max = fam === 4 ? 32 : 128, min = fam === 4 ? 8 : 32, pre = p === undefined ? max : Number(p);
  if (!Number.isInteger(pre) || pre < min || pre > max || (p !== undefined && !/^\d{1,3}$/.test(p))) return null;
  return { text: p === undefined ? ip : `${ip}/${pre}`, ip, pre, fam };
}
export function inCidr(ip, cidr) {
  const c = typeof cidr === "string" ? parseCidr(cidr) : cidr, fam = isIP(ip);
  if (!c || !fam || fam !== c.fam) return false;
  const b = BigInt(bits(ip)), sh = b - BigInt(c.pre);
  return (num(ip) >> sh) === (num(c.ip) >> sh);
}
// Réseau /64 d'une adresse IPv6 (un attaquant change d'adresse à volonté à l'intérieur de son /64)
const fmt6 = (n) => {
  const g = Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(16 * (7 - i))) & 0xffffn));
  let best = [-1, 0], cur = [-1, 0];
  g.forEach((x, i) => { if (x === 0) { if (cur[0] < 0) cur = [i, 1]; else cur[1]++; if (cur[1] > best[1]) best = [...cur]; } else cur = [-1, 0]; });
  const h = g.map((x) => x.toString(16));
  if (best[1] < 2) return h.join(":");
  return `${h.slice(0, best[0]).join(":")}::${h.slice(best[0] + best[1]).join(":")}`;
};
export const net64 = (ip) => (isIP(ip) === 6 ? `${fmt6((v6(ip) >> 64n) << 64n)}/64` : ip);
export const RULE_KEYS = ["scanPaths", "sqli", "xss", "traversal", "rce"];
export const isPrivate = (ip) => ["10.0.0.0/8", "127.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "::1/128", "fc00::/7", "fe80::/10"].some((c) => inCidr(ip, c));
