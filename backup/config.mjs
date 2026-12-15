// Sauvegardes : réglages (config/backup.json, sans secret) + secrets des destinations (data/backup-secrets.json, chiffrés AES-GCM).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ROOT, DATA } from "../lib/config.mjs";
import { encrypt, decrypt } from "../server/auth.mjs";

const cfgFile = process.env.BACKUP_CONFIG_FILE || join(ROOT, "config", "backup.json");
const sfile = process.env.BACKUP_SECRETS_FILE || join(DATA, "backup-secrets.json");

// Pilotes natifs (Node pur, sans binaire ni droits root : hébergement mutualisé) ; les autres exigent rclone
export const NEEDS_RCLONE = new Set(["sftp", "drive", "onedrive"]);
export const TYPES = {
  sftp: { label: "SFTP (SSH)", secrets: ["pass", "key"] },
  ftp: { label: "FTP / FTPS", secrets: ["pass"] },
  s3: { label: "S3 (AWS, Scaleway, Wasabi, Cloudflare R2, MinIO…)", secrets: ["accessKey", "secretKey"] },
  webdav: { label: "WebDAV (Nextcloud, ownCloud…)", secrets: ["pass"] },
  drive: { label: "Google Drive", secrets: ["section"], oauth: true },
  onedrive: { label: "Microsoft OneDrive", secrets: ["section"], oauth: true },
  pcloud: { label: "pCloud", secrets: ["token"] },
};
export const S3_PROVIDERS = { AWS: "Amazon S3", Cloudflare: "Cloudflare R2", Scaleway: "Scaleway", Wasabi: "Wasabi", Minio: "MinIO", Other: "Autre (compatible S3)" };
// Clés autorisées dans une section rclone collée par l'administrateur (jamais d'autre clé : pas de crypt, alias, local…)
export const OAUTH_KEYS = {
  drive: ["client_id", "client_secret", "scope", "token", "root_folder_id", "team_drive"],
  onedrive: ["client_id", "client_secret", "token", "drive_id", "drive_type", "region"],
};

export const DEFAULTS = () => ({
  local: { keepLast: 14, keepDays: 14, keepWeekly: 0, keepMonthly: 0 },
  frequency: "daily",                 // daily | weekly (dimanche) : la sauvegarde locale reste quotidienne ; les envois suivent ce rythme
  alertOnFailure: true,
  schedule: "auto",                   // auto : l'application se déclenche seule si le serveur n'a pas de minuterie systemd (mutualisé) ; app : toujours ; external : cron/systemd seulement
  targets: [],                        // { id, type, name, enabled, path, host, port, user, bucket, endpoint, region, s3provider, url, vendor, tls, hostKeys, keep:{last,days,weekly,monthly} }
});
export const DEFAULT_KEEP = () => ({ last: 7, days: 30, weekly: 4, monthly: 6 });

export const getBackup = () => { let s = {}; try { s = JSON.parse(readFileSync(cfgFile, "utf8")); } catch { /* défauts */ } const d = DEFAULTS(); return { ...d, ...s, local: { ...d.local, ...(s.local || {}) }, targets: Array.isArray(s.targets) ? s.targets : [] }; };
export const saveBackup = (c) => { writeFileSync(`${cfgFile}.tmp`, JSON.stringify(c, null, 2)); renameSync(`${cfgFile}.tmp`, cfgFile); };
export const patchBackup = (fn) => { const c = getBackup(); fn(c); saveBackup(c); return c; };
export const newId = () => randomBytes(4).toString("hex");

const raw = () => { try { return JSON.parse(readFileSync(sfile, "utf8")); } catch { return {}; } };
export const getSecret = (id, name) => { const v = raw()[`${id}.${name}`]; if (!v) return ""; try { return decrypt(v); } catch { return ""; } };
export const hasSecret = (id, name) => Boolean(getSecret(id, name));
export const setSecret = (id, name, value) => {
  mkdirSync(DATA, { recursive: true });
  const o = raw(); if (value) o[`${id}.${name}`] = encrypt(String(value)); else delete o[`${id}.${name}`];
  writeFileSync(`${sfile}.tmp`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${sfile}.tmp`, sfile);
};
export const dropSecrets = (id) => { const o = raw(); for (const k of Object.keys(o)) if (k.startsWith(id + ".")) delete o[k]; writeFileSync(`${sfile}.tmp`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${sfile}.tmp`, sfile); };

// Validations (jeu de caractères restreint : ces valeurs finissent dans une configuration rclone)
export const okHost = (s) => /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(s) || /^[0-9a-fA-F:]{2,45}$/.test(s);
export const okPath = (s) => /^[A-Za-z0-9._\/ -]{0,100}$/.test(s) && !s.split("/").includes("..");
export const okName = (s) => /^[A-Za-z0-9._-]{1,63}$/.test(s);
export const okUser = (s) => /^[A-Za-z0-9._@\\-]{1,80}$/.test(s);
export const okUrl = (s) => { try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password && s.length < 200; } catch { return false; } };

// Analyse d'une section rclone collée : "[nom]\ntype = drive\ntoken = {...}". Retourne { type, values } ou lève une erreur.
export function parseSection(text, expected) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const values = {};
  for (const l of lines) {
    if (/^\[[^\]]{1,60}\]$/.test(l) || l.startsWith("#")) continue;
    const m = l.match(/^([a-z_]{2,30})\s*=\s*(.*)$/); if (!m) throw new Error("Ligne non reconnue dans la section rclone.");
    if (m[2].length > 4000 || /[\u0000-\u0008]/.test(m[2])) throw new Error("Valeur trop longue ou invalide.");
    values[m[1]] = m[2];
  }
  if (values.type !== expected) throw new Error(`La section doit contenir « type = ${expected} ».`);
  const bad = Object.keys(values).filter((k) => k !== "type" && !OAUTH_KEYS[expected].includes(k));
  if (bad.length) throw new Error(`Clé non autorisée : ${bad[0]}.`);
  if (!values.token) throw new Error("La section ne contient pas de « token » (lancez « rclone config » ou « rclone authorize » sur votre ordinateur).");
  try { const t = JSON.parse(values.token); if (!t.access_token && !t.refresh_token) throw 0; } catch { throw new Error("Le token n'est pas un JSON rclone valide."); }
  return { type: expected, values };
}
