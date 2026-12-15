// Logique serveur du WAF : écriture de la configuration nginx, lecture des événements, bannissement automatique.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { getWaf, getLists, saveLists, WAF_DIR, parseCidr, inCidr, isPrivate, net64 } from "./config.mjs";
import { renderHttp } from "./render.mjs";

const F2B = join(WAF_DIR, "f2b.env"), OUT = join(WAF_DIR, "waf-http.conf"), STATUS = join(WAF_DIR, "apply-status.json"), EVENTS = join(WAF_DIR, "events.json");
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };

// Réécrit le fichier surveillé par l'unité systemd (qui valide, teste nginx -t, recharge ou restaure). Retourne l'empreinte attendue.
export function writeConfig() {
  mkdirSync(WAF_DIR, { recursive: true, mode: 0o750 }); try { chmodSync(WAF_DIR, 0o750); } catch { /* droits déjà corrects */ }
  const { text, sha } = renderHttp(getWaf(), getLists());
  let cur = ""; try { cur = readFileSync(OUT, "utf8"); } catch { /* première fois */ }
  if (cur !== text) { writeFileSync(`${OUT}.tmp`, text); renameSync(`${OUT}.tmp`, OUT); }
  // Paramètres de l'escalade fail2ban : nombres uniquement (le script root revalide chaque ligne)
  const f = getWaf().f2b, env = `enabled=${f.enabled && getWaf().mode === "block" ? 1 : 0}\nmaxretry=${Math.min(999, Math.max(2, f.maxretry | 0))}\nfindtime=${Math.min(86400, Math.max(60, (f.findtimeMin | 0) * 60))}\nbantime=${Math.min(2_592_000, Math.max(300, (f.banHours | 0) * 3600))}\n`;
  let curEnv = ""; try { curEnv = readFileSync(F2B, "utf8"); } catch { /* première fois */ }
  if (curEnv !== env) { writeFileSync(`${F2B}.tmp`, env); renameSync(`${F2B}.tmp`, F2B); }
  return sha;
}
export const f2bStatus = () => readJson(join(WAF_DIR, "f2b-status.json"), null);   // { ok, msg, enabled, banned, ts }
export const applyStatus = () => readJson(STATUS, null);           // { ok, msg, sha, ts }
export const expectedSha = () => renderHttp(getWaf(), getLists()).sha;
export const events = () => readJson(EVENTS, { at: 0, recent: [], ips: [], reasons: {}, total: 0 });

// Cette IP est-elle protégée (liste blanche, réseau privé) ?
export const isAllowed = (ip, lists = getLists()) => isPrivate(ip) || lists.allow.some((e) => inCidr(ip, e.ip));

// Ajout à la liste noire (manuel ou automatique). Refuse de bloquer une IP autorisée.
export function addBlack(ipRaw, { note = "", hours = 0, source = "manual", selfIp = "" } = {}) {
  const c = parseCidr(ipRaw); if (!c) throw new Error("Adresse IP ou plage CIDR invalide (IPv4 /8 à /32, IPv6 /16 à /128).");
  const lists = getLists();
  if (isAllowed(c.ip, lists) && c.pre === (c.fam === 4 ? 32 : 128)) throw new Error("Cette adresse est en liste blanche ou privée : elle ne peut pas être bloquée.");
  if (selfIp && inCidr(selfIp, c)) throw new Error("Vous vous bloqueriez vous-même : cette entrée contient votre adresse actuelle.");
  if (lists.allow.some((e) => { const a = parseCidr(e.ip); return a && inCidr(a.ip, c); })) throw new Error("Cette plage contient une adresse de la liste blanche.");
  if (lists.black.length >= 3000) throw new Error("Liste noire pleine (3000 entrées).");
  const n = lists.black.find((e) => e.ip === c.text);
  const entry = { ip: c.text, note: String(note).replace(/[\r\n<>]/g, " ").slice(0, 80), added: Date.now(), expires: hours > 0 ? Date.now() + hours * 3600_000 : 0, source };
  if (n) Object.assign(n, entry); else lists.black.push(entry);
  saveLists(lists); return entry;
}
export function addAllow(ipRaw, note = "") {
  const c = parseCidr(ipRaw); if (!c) throw new Error("Adresse IP ou plage CIDR invalide.");
  const lists = getLists();
  if (lists.allow.length >= 300) throw new Error("Liste blanche pleine (300 entrées).");
  if (!lists.allow.some((e) => e.ip === c.text)) lists.allow.push({ ip: c.text, note: String(note).replace(/[\r\n<>]/g, " ").slice(0, 80), added: Date.now() });
  lists.black = lists.black.filter((e) => { const b = parseCidr(e.ip); return !(b && inCidr(b.ip, c)); });   // autoriser une plage retire les bannissements qu'elle contient
  saveLists(lists);
}
export function removeFrom(kind, ip) { const l = getLists(); l[kind === "allow" ? "allow" : "black"] = l[kind === "allow" ? "allow" : "black"].filter((e) => e.ip !== ip); saveLists(l); }

// Tâche périodique (1 min) : expiration des bannissements, bannissement automatique des récidivistes.
// IPv6 : on compte et on bannit par réseau /64 (une même machine change d'adresse à volonté dans son /64).
// Retourne { changed, banned: [{ ip, n }], expired }.
export function tick() {
  const cfg = getWaf(), out = { changed: false, banned: [], expired: 0 };
  if (cfg.mode === "off") return out;
  const lists = getLists(); let now = Date.now();
  const before = lists.black.length;
  lists.black = lists.black.filter((e) => !e.expires || e.expires > now);
  out.expired = before - lists.black.length; if (out.expired) out.changed = true;
  if (cfg.auto.enabled) {
    const ev = events(), since = now - cfg.auto.windowMin * 60_000, per = new Map();
    for (const e of ev.recent || []) if (e.a !== "allowed" && Date.parse(e.t) >= since && !String(e.r).startsWith("blacklist") && parseCidr(e.ip)) { const k = net64(e.ip); per.set(k, (per.get(k) || 0) + 1); }
    for (const [key, n] of per) {
      const kc = parseCidr(key); if (!kc || n < cfg.auto.threshold || isPrivate(kc.ip)) continue;
      const overlapsAllow = lists.allow.some((a) => { const ac = parseCidr(a.ip); return ac && (inCidr(ac.ip, kc) || inCidr(kc.ip, ac)); });
      if (overlapsAllow || lists.black.some((b) => { const c = parseCidr(b.ip); return c && inCidr(kc.ip, c); })) continue;
      if (lists.black.length >= 3000) break;
      lists.black.push({ ip: key, note: `Auto : ${n} requêtes suspectes en ${cfg.auto.windowMin} min`, added: now, expires: now + cfg.auto.banHours * 3600_000, source: "auto" });
      out.banned.push({ ip: key, n }); out.changed = true;
    }
  }
  if (out.changed) saveLists(lists);
  return out;
}

// Alerte e-mail (au plus une par heure) : nouveaux bannissements automatiques ou pic d'événements. Retourne { subject, lines } ou null.
const ALERT = join(WAF_DIR, "alert-state.json");
export function alertFor(t) {
  const cfg = getWaf(); if (cfg.mode === "off" || !cfg.alerts.enabled) return null;
  const st = readJson(ALERT, { at: 0 }), now = Date.now(); if (now - st.at < 3600_000) return null;
  const since = now - cfg.alerts.windowMin * 60_000, recent = (events().recent || []).filter((e) => Date.parse(e.t) >= since && e.a !== "allowed");
  const lines = [];
  if (cfg.alerts.onBan && t.banned.length) lines.push(`${t.banned.length} adresse(s) bannie(s) automatiquement : ${t.banned.slice(0, 5).map((b) => `${b.ip} (${b.n} requêtes)`).join(", ")}.`);
  if (recent.length >= cfg.alerts.spike) lines.push(`Pic d'activité suspecte : ${recent.length} requêtes détectées en ${cfg.alerts.windowMin} minutes (mode ${cfg.mode === "block" ? "blocage" : "détection"}).`);
  if (!lines.length) return null;
  writeFileSync(`${ALERT}.tmp`, JSON.stringify({ at: now })); renameSync(`${ALERT}.tmp`, ALERT);
  return { subject: "Alerte WAF du blog : " + (t.banned.length ? "adresses bannies" : "pic d'activité"), lines };
}
export const status = () => {
  const st = applyStatus(), exp = expectedSha(), mode = getWaf().mode;
  return { applied: Boolean(st?.ok && st.sha === exp), pending: !st || st.sha !== exp, error: st && !st.ok ? st.msg : "", ts: st?.ts || 0, mode, installed: existsSync(STATUS) };
};
