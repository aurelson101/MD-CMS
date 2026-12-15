// Configuration du moteur : config/affiliate.json (non secret) + data/affiliate-secrets.json (valeurs chiffrées AES-GCM, clé APP_KEY).
// Les variables d'environnement (AMAZON_*, AFFILIATE_*) fournissent les valeurs par défaut ; l'administration les remplace.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, DATA } from "../lib/config.mjs";
import { encrypt, decrypt } from "../server/auth.mjs";

const env = (k, d) => (process.env[k] ?? d);
const bool = (v, d) => (v === undefined || v === "" ? d : ["1", "true", "yes", "on"].includes(String(v).toLowerCase()));
const int = (v, d, lo, hi) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

export const DEFAULTS = () => ({
  enabled: bool(env("AFFILIATE_ENGINE_ENABLED"), false),        // interrupteur global (désactivation immédiate)
  firstActivationValidated: false,                              // la 1re activation en production doit être validée dans l'admin
  mode: "auto",                                                 // auto | semi | manual
  amazon: {
    enabled: bool(env("AMAZON_AFFILIATE_ENABLED"), false),
    mode: ["auto", "search", "api"].includes(env("AMAZON_AFFILIATE_MODE")) ? env("AMAZON_AFFILIATE_MODE") : "auto", // auto = API si dispo, sinon recherches
    partnerTag: env("AMAZON_PARTNER_TAG", "votretag-21"),
    marketplace: env("AMAZON_MARKETPLACE", "www.amazon.fr"),
    country: env("AMAZON_COUNTRY", "FR"), language: env("AMAZON_LANGUAGE", "fr-FR"), currency: env("AMAZON_CURRENCY", "EUR"),
    fallback: true, showPrices: false, dataTtlHours: 24, dailyCallBudget: 1000,
    linkTemplateValidated: false, siteDeclared: false,   // siteDeclared : le blog est déclaré dans le compte Partenaires                              // validation unique du modèle de lien (outil Link Checker)
  },
  engine: {
    autoMatch: bool(env("AFFILIATE_AUTO_MATCH"), true), autoRefresh: bool(env("AFFILIATE_AUTO_REFRESH"), true),
    maxPerArticle: int(env("AFFILIATE_MAX_PRODUCTS_PER_ARTICLE"), 3, 1, 6), minScore: int(env("AFFILIATE_MIN_RELEVANCE_SCORE"), 70, 30, 100),
    guaranteeAll: true,                                           // chaque article reçoit au moins un encart (repli sur des familles génériques si le sujet est peu commercial)
  },
  legal: { enabled: true, footerLink: true, title: "Programme Partenaires Amazon", body: "", disclosureFr: "", disclosureEn: "" },   // body vide = texte automatique ; phrases vides = phrases officielles par défaut
  shop: { enabled: false, title: "Boutique", intro: "", perSection: 6, hidden: [] },   // page /boutique/ : rayons générés depuis le dictionnaire, classés selon les sujets du blog
  placements: { english: true, afterIntro: false, middle: false, end: true, sidebar: false, home: false, categories: false, tags: false, hardwarePage: false },
  ai: {
    enabled: bool(env("AFFILIATE_AI_ENABLED"), false), provider: ["local", "mistral", "openai", "anthropic", "ollama"].includes(env("AFFILIATE_AI_PROVIDER")) ? env("AFFILIATE_AI_PROVIDER") : "local",
    model: "", ollamaUrl: "http://127.0.0.1:11434", maxTokensPerCall: 700, dailyTokens: 40000, monthlyTokens: 600000, timeoutMs: 20000, retries: 2,
  },
  automation: { analyze: true, links: true, associate: true, publish: true, sync: true, replace: true, cleanup: true, optimize: true, reports: false, fallback: true },
  exclusions: { topics: [], queries: [], slugs: [] },
  priorities: {},                                               // { <idSujet>: -10..+10 } ajustement éditorial
  lastRun: { analyze: 0, sync: 0, cleanup: 0 },
});

const file = process.env.AFFILIATE_CONFIG_FILE || join(ROOT, "config", "affiliate.json");
const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b || {})) o[k] = a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) && b[k] && typeof b[k] === "object" ? merge(a[k], b[k]) : b[k]; return o; };

export const getAffConfig = () => {
  let saved = {};
  try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { /* défauts */ }
  return merge(DEFAULTS(), saved);
};
export const saveAffConfig = (cfg) => { writeFileSync(`${file}.tmp`, JSON.stringify(cfg, null, 2)); renameSync(`${file}.tmp`, file); };
export const patchAffConfig = (fn) => { const c = getAffConfig(); fn(c); saveAffConfig(c); return c; };

// Moteur actif ? (interrupteur global + 1re activation validée)
export const engineOn = (c = getAffConfig()) => c.enabled && c.firstActivationValidated && c.amazon.enabled;

// ---- Secrets chiffrés (jamais renvoyés à l'interface, jamais journalisés) ----
const sfile = join(DATA, "affiliate-secrets.json");
const rawSecrets = () => { try { return JSON.parse(readFileSync(sfile, "utf8")); } catch { return {}; } };
export const getSecret = (name) => {
  const v = rawSecrets()[name];
  if (v) { try { return decrypt(v); } catch { return ""; } }
  const fromEnv = { credentialId: "AMAZON_CREDENTIAL_ID", credentialSecret: "AMAZON_CREDENTIAL_SECRET", credentialVersion: "AMAZON_CREDENTIAL_VERSION", openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" }[name];
  return fromEnv ? env(fromEnv, "") : "";
};
export const hasSecret = (name) => Boolean(getSecret(name));
export const setSecret = (name, value) => {
  mkdirSync(DATA, { recursive: true });
  const o = rawSecrets();
  if (value) o[name] = encrypt(String(value)); else delete o[name];
  writeFileSync(`${sfile}.tmp`, JSON.stringify(o), { mode: 0o600 });
  renameSync(`${sfile}.tmp`, sfile);
};
export const secretHint = (name) => { const v = getSecret(name); return v ? `•••• enregistré (${v.length} caractères)` : ""; };
