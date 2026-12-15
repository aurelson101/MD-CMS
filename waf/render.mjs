// Génère le fichier nginx (contexte http) à partir des réglages. Le script root de déploiement n'accepte QUE cette grammaire fermée.
import { createHash } from "node:crypto";
import { parseCidr, RULE_KEYS } from "./config.mjs";
import { AI_TRAIN, AI_SEARCH, SEO_BOTS } from "./bots.mjs";

export const LOG_FORMAT = `log_format blog_waf escape=json '{"t":"$time_iso8601","ip":"$remote_addr","m":"$request_method","u":"$request_uri","s":$status,"ua":"$http_user_agent","r":"$waf_reason","a":"$waf_action"}';`;

const SCANNER_UA = ["sqlmap", "nikto", "nmap", "masscan", "zgrab", "nuclei", "acunetix", "nessus", "openvas", "wpscan", "dirbuster", "gobuster", "feroxbuster", "ffuf", "havij", "hydra", "metasploit", "jaeles", "arachni", "w3af", "netsparker", "burpcollaborator", "dirsearch", "whatweb", "xsstrike"];
const SCRIPTED_UA = ["curl/", "wget/", "python-requests", "python-urllib", "go-http-client", "libwww-perl", "java/", "okhttp", "scrapy", "aiohttp", "httpclient", "node-fetch", "axios/"];
const SP = "(%20|\\+| )";
const REGEX = {
  scanPaths: "^/(wp-(admin|login|content|includes|json)|xmlrpc\\.php|wordpress/|phpmyadmin|pma/|myadmin|adminer|cgi-bin|vendor/phpunit|actuator|\\.env|\\.git|\\.svn|\\.hg|\\.ds_store|\\.aws|\\.ssh|\\.htaccess|\\.htpasswd|server-status|solr/|jenkins|manager/html|boaform|hnap1|owa/|ecp/|autodiscover|config\\.(php|json|yml)|backup\\.(zip|sql|tar)|dump\\.sql|id_rsa)|\\.(php|asp|aspx|jsp|cgi)(\\?|$)",
  sqli: `(union${SP}+(all${SP}+)?select|select${SP}+.+${SP}+from|information_schema|(sleep|benchmark|pg_sleep|waitfor)${SP}*(\\(|delay)|(%27|')${SP}*(or|and)${SP}+[0-9a-z'%]+${SP}*(=|like)|drop${SP}+table|;${SP}*--)`,
  xss: `((<|%3c)${SP}*(script|img|svg|iframe|body|object)|javascript(:|%3a)|on(error|load|click|mouseover)${SP}*(=|%3d)|document\\.(cookie|location))`,
  traversal: "(\\.\\./|\\.\\.%2f|%2e%2e(/|%2f|%5c)|%252e%252e|/etc/(passwd|shadow)|/proc/self|boot\\.ini|win\\.ini)",
  rce: `((;|%3b|\\||%7c|%60|\\$\\(|%24%28)${SP}*(cat|ls|id|whoami|uname|wget|curl|bash|sh|nc|python|perl|php)(${SP}|;|$)|\\$\\{jndi|%24%7bjndi|/bin/(ba)?sh|cmd\\.exe|powershell)`,
};
const lit = (s) => s.replace(/[.*+?^$|()[\]{}\\]/g, "\\$&");                  // sous-chaîne littérale -> regex sûre
export const cleanUa = (s) => /^[A-Za-z0-9._\-\/ ]{2,60}$/.test(s) ? s : null;      // saisie utilisateur : aucun caractère spécial
export const cleanPath = (s) => /^[A-Za-z0-9._\-\/%]{2,80}$/.test(s) ? s : null;

export function renderHttp(cfg, lists) {
  const L = [`# Généré par le blog (WAF). Ne pas modifier à la main : réécrit à chaque changement dans l'administration.`];
  const now = Date.now();
  const allow = lists.allow.map((e) => parseCidr(e.ip)).filter(Boolean);
  const black = lists.black.filter((e) => !e.expires || e.expires > now).map((e) => parseCidr(e.ip)).filter(Boolean);
  if (cfg.mode === "off") {                                                    // variables neutres : le vhost reste valide, aucune règle active
    L.push(LOG_FORMAT, 'map "$request_method" $waf_reason {', '    default "";', "}", 'map "$request_method" $waf_action {', '    default "";', "}", 'map "$request_method" $waf_block {', "    default 0;", "}", 'map "$request_method" $waf_logit {', "    default 0;", "}");
  } else {
    const r = cfg.rules;
    L.push(LOG_FORMAT, "geo $waf_allow {", "    default 0;", "    127.0.0.1 1;", "    ::1 1;", ...allow.map((c) => `    ${c.text} 1;`), "}");
    L.push("geo $waf_bl_ip {", "    default 0;", ...black.map((c) => `    ${c.text} 1;`), "}");
    L.push('map "$waf_bl_ip" $waf_r_ip {', '    "1" "blacklist";', '    default "";', "}");
    // User-Agent
    const ua = [...(r.scanners ? SCANNER_UA : []), ...(r.scripted ? SCRIPTED_UA : [])].map(lit);
    const cu = cfg.customUa.map(cleanUa).filter(Boolean).map(lit);
    L.push("map $http_user_agent $waf_r_ua {", "    default \"\";");
    if (r.emptyUa) L.push('    "" "empty-ua";');
    const bots = (list, on, label) => { if (on) L.push(`    "~*(${list.ua.map(lit).join("|")})" "${label}";`); };
    if (ua.length) L.push(`    "~*(${ua.join("|")})" "bad-ua";`);
    bots(AI_TRAIN, r.aiTrain, "ai-train"); bots(AI_SEARCH, r.aiSearch, "ai-search"); bots(SEO_BOTS, r.seoBots, "seo-bot");
    if (cu.length) L.push(`    "~*(${cu.join("|")})" "custom-ua";`);
    L.push("}");
    // URL (brute, non décodée : on couvre aussi les variantes encodées). Une table par règle, pour pouvoir exempter une règle sur un chemin précis.
    const exc = (cfg.exceptions || []).map((e) => ({ rule: e.rule, path: cleanPath(e.path) })).filter((e) => e.path && e.path.startsWith("/"));
    const uriVars = [];
    const ruleMap = (key, v, regex, label) => {
      uriVars.push(v);
      L.push(`map $request_uri $waf_r_${v} {`, '    default "";', '    "~^/\\.well-known/acme-challenge/" "";');      // le renouvellement Let's Encrypt n'est jamais bloqué
      for (const e of exc) if (e.rule === key || e.rule === "*") L.push(`    "~^${lit(e.path)}" "";`);
      L.push(`    "~*${regex}" "${label}";`, "}");
    };
    const V = { scanPaths: "scan", sqli: "sqli", xss: "xss", traversal: "trav", rce: "rce" };
    for (const k of RULE_KEYS) if (r[k]) ruleMap(k, V[k], REGEX[k], k);
    const cp = cfg.customPaths.map(cleanPath).filter(Boolean).map(lit);
    if (cp.length) ruleMap("custom-path", "cpath", `(${cp.join("|")})`, "custom-path");
    L.push("map $request_method $waf_r_meth {", r.methods ? '    default "method";\n    GET "";\n    HEAD "";\n    POST "";\n    OPTIONS "";' : '    default "";', "}");
    const parts = ["$waf_r_ip", "$waf_r_ua", ...uriVars.map((v) => `$waf_r_${v}`), "$waf_r_meth"], key = `"${parts.join("|")}"`;
    L.push(`map ${key} $waf_hit {`, `    "${"|".repeat(parts.length - 1)}" 0;`, "    default 1;", "}");
    L.push(`map ${key} $waf_reason {`, `    default "${parts.join("|")}";`, "}");
    const blockVal = cfg.status === 444 ? "blocked444" : "blocked403";
    L.push('map "$waf_allow$waf_hit" $waf_action {', '    "01" "' + (cfg.mode === "block" ? blockVal : "detected") + '";', '    "11" "allowed";', '    default "";', "}");
    L.push("map $waf_action $waf_block {", "    blocked403 1;", "    blocked444 2;", "    default 0;", "}");
    L.push("map $waf_action $waf_logit {", '    "" 0;', "    default 1;", "}");
  }
  const body = L.join("\n") + "\n";
  return { text: body, sha: createHash("sha256").update(body).digest("hex").slice(0, 16) };
}
