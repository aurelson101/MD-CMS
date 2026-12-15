// Tâches de fond (serveur) : IA facultative, synchronisation Creators API, nettoyage, expiration, clics, revenus.
import { affDb, logAff, today, setState, getState } from "./store.mjs";
import { getAffConfig, patchAffConfig, engineOn } from "./config.mjs";
import { searchUrl, itemId, verifyUrl } from "./engine.mjs";
import * as api from "./creators.mjs";
import { aiSuggest, aiAvailable } from "./ai.mjs";
import { listItems } from "../lib/content.mjs";

const words = (s) => new Set(String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 2));
const overlap = (q, t) => { const a = words(q), b = words(t); let n = 0; for (const w of a) if (b.has(w)) n++; return a.size ? n / a.size : 0; };

// Mode effectif : « api » seulement si les credentials sont validés, le compte éligible et le coupe-circuit fermé
export function effectiveMode(c = getAffConfig()) {
  if (c.amazon.mode === "search") return "search";
  const st = api.apiStatus();
  const usable = st.configured && st.test?.ok && st.test.eligible !== false && !st.circuit.open;
  if (usable) return "api";
  return c.amazon.fallback || c.amazon.mode === "auto" ? "search" : "off";
}

// Enrichissement IA (propositions de requêtes), mis en cache par hash du contenu
export async function aiPass(cfg = getAffConfig()) {
  if (!aiAvailable(cfg)) return 0;
  const db = affDb(); let n = 0;
  for (const p of listItems("post")) {
    const row = db.prepare("SELECT hash, ai_hash, disabled FROM aff_articles WHERE slug = ?").get(p.slug);
    if (!row || row.disabled || row.ai_hash === row.hash) continue;           // inchangé depuis la dernière analyse IA
    const r = await aiSuggest(p, cfg); if (!r) break;                          // budget / erreur => on s'arrête, le local reste
    db.prepare("UPDATE aff_articles SET ai_hash = ?, ai_json = ? WHERE slug = ?").run(row.hash, JSON.stringify(r), p.slug);
    if (r.commercial) for (const q of r.queries) {
      if (q.score < cfg.engine.minScore || cfg.exclusions.queries.includes(q.q)) continue;
      const id = itemId(p.slug, "search", q.q);
      if (db.prepare("SELECT 1 FROM aff_items WHERE id = ?").get(id)) continue;
      const have = db.prepare("SELECT COUNT(*) n FROM aff_items WHERE slug = ? AND status IN ('active','pending')").get(p.slug).n;
      if (have >= cfg.engine.maxPerArticle) break;
      if (db.prepare("SELECT 1 FROM aff_items WHERE slug = ? AND category = ?").get(p.slug, q.category)) continue;   // pas de doublon de famille
      db.prepare(`INSERT INTO aff_items (id, slug, kind, title, description, category, query, url, icon, keywords, topic, score, source, created, status, position) VALUES (?, ?, 'search', ?, ?, ?, ?, ?, ?, ?, 'ia', ?, 'ai', ?, ?, 9)`)
        .run(id, p.slug, q.label, `Recherche Amazon : ${q.q}`, q.category, q.q, searchUrl(cfg, q.q), q.icon, q.q, q.score, Date.now(), cfg.mode === "auto" ? "active" : "pending");
      n++;
    }
  }
  if (n) logAff("info", "ai_pass", `${n} recommandation(s) proposée(s) par l'IA`);
  return n;
}

// Synchronisation Creators API : remplace progressivement les recherches par de vrais produits
export async function syncApi(cfg = getAffConfig()) {
  const mode = effectiveMode(cfg);
  if (mode !== "api" || !cfg.automation.sync) return { ok: false, mode, replaced: 0 };
  const nomatch = getState("nomatch", {});                                  // recherches sans résultat pertinent : nouvel essai après 7 jours (économise le quota)
  const weekAgo = Date.now() - 7 * 86400_000;
  for (const k of Object.keys(nomatch)) if (nomatch[k] < weekAgo) delete nomatch[k];
  const db = affDb(); let replaced = 0, calls = 0;
  const ttl = Math.min(24, Math.max(1, cfg.amazon.dataTtlHours)) * 3600_000, now = Date.now();
  try {
    // 1) rafraîchir les produits existants (ASIN réels) avant qu'ils n'expirent
    const prods = db.prepare("SELECT * FROM aff_items WHERE kind = 'product' AND status = 'active' AND (expires IS NULL OR expires < ?)").all(now + 6 * 3600_000);
    for (let i = 0; i < prods.length; i += 10) {
      const chunk = prods.slice(i, i + 10), got = await api.getItems(chunk.map((p) => p.asin)); calls++;
      for (const p of chunk) {
        const f = got.find((g) => g.asin === p.asin);
        if (!f) { db.prepare("UPDATE aff_items SET status = 'expired' WHERE id = ?").run(p.id); db.prepare("UPDATE aff_items SET status = 'active' WHERE id = ? AND status = 'replaced'").run(p.parent); continue; }   // produit indisponible : retour à la recherche
        db.prepare("UPDATE aff_items SET title = ?, url = ?, image = ?, price = ?, price_at = ?, availability = ?, brand = ?, synced = ?, expires = ? WHERE id = ?").run(f.title, f.url, f.image, f.price, f.price ? now : null, f.availability, f.brand, now, now + ttl, p.id);
      }
    }
    // 2) associer de vrais produits aux recherches générées
    const targets = db.prepare("SELECT * FROM aff_items WHERE kind = 'search' AND status = 'active' AND locked = 0 ORDER BY score DESC").all();
    for (const s of targets) {
      if (!cfg.automation.replace || !cfg.automation.associate || nomatch[s.id] || db.prepare("SELECT 1 FROM aff_items WHERE parent = ? AND kind = 'product' AND status = 'active'").get(s.id)) continue;
      const found = (await api.searchItems(s.query, 5)).map((x) => ({ ...x, rel: overlap(s.query, x.title) })).filter((x) => x.rel >= 0.34).sort((a, b) => b.rel - a.rel); calls++;
      const best = found[0]; if (!best) { nomatch[s.id] = Date.now(); continue; }
      const id = itemId(s.slug, "product", best.asin);
      db.prepare(`INSERT OR REPLACE INTO aff_items (id, slug, kind, asin, title, description, category, brand, query, url, icon, image, price, price_at, availability, keywords, topic, score, source, created, synced, expires, status, parent, position)
        VALUES (?, ?, 'product', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'api', ?, ?, ?, 'active', ?, ?)`)
        .run(id, s.slug, best.asin, best.title, s.category, best.brand, s.query, best.url, s.icon, best.image, best.price, best.price ? now : null, best.availability, s.keywords, s.topic, Math.round(s.score * (0.8 + 0.2 * best.rel)), now, now, now + ttl, s.id, s.position);
      db.prepare("UPDATE aff_items SET status = 'replaced' WHERE id = ?").run(s.id);
      replaced++;
    }
    setState("nomatch", nomatch); setState("last_sync", { at: now, calls, replaced });
    logAff("info", "api_sync", `${calls} appel(s), ${replaced} produit(s) associé(s)`);
    return { ok: true, mode, replaced, calls };
  } catch (e) {
    logAff("warn", "api_sync_fail", e.message);
    return { ok: false, mode: "search", replaced, error: e.message };
  }
}

// Nettoyage : données Amazon expirées (y compris dans la base sauvegardée), doublons, produits orphelins
export function cleanup(cfg = getAffConfig()) {
  const db = affDb(), now = Date.now();
  // Les produits expirés repassent en recherche générique ; prix/image/titre officiels sont effacés
  const exp = db.prepare("SELECT id, parent FROM aff_items WHERE kind = 'product' AND status = 'active' AND (expires IS NULL OR expires < ?)").all(now);
  for (const e of exp) { db.prepare("UPDATE aff_items SET status = 'expired', price = NULL, price_at = NULL, image = NULL, availability = NULL WHERE id = ?").run(e.id); if (e.parent) db.prepare("UPDATE aff_items SET status = 'active' WHERE id = ? AND status = 'replaced'").run(e.parent); }
  db.prepare("UPDATE aff_items SET price = NULL, price_at = NULL, availability = NULL WHERE price IS NOT NULL AND (price_at IS NULL OR price_at < ?)").run(now - cfg.amazon.dataTtlHours * 3600_000);
  db.prepare("DELETE FROM aff_items WHERE kind = 'product' AND status = 'expired' AND expires < ?").run(now - 3 * 86400_000);
  db.prepare("DELETE FROM aff_clicks WHERE day < date('now', '-800 day')").run();
  // Auto-réparation : un lien de recherche invalide (tag modifié, base altérée) est reconstruit proprement
  for (const r of db.prepare("SELECT id, query, url FROM aff_items WHERE kind = 'search'").all()) if (!verifyUrl(cfg, r.url).ok && r.query) { db.prepare("UPDATE aff_items SET url = ? WHERE id = ?").run(searchUrl(cfg, r.query), r.id); logAff("warn", "link_repaired", r.id); }
  // Si l'API est indisponible, tout produit réel est rendu inactif par le rendu (expires) ; les recherches reprennent la main
  logAff("info", "cleanup", `${exp.length} élément(s) expiré(s)`);
  return exp.length;
}

// Rapport hebdomadaire (interrupteur « Rapports périodiques ») : texte prêt à envoyer par le serveur, ou null
export function weeklyReport(cfg = getAffConfig()) {
  if (!cfg.automation.reports || !engineOn(cfg)) return null;
  const last = getState("last_report", 0); if (Date.now() - last < 6.5 * 86400_000) return null;
  const db = affDb(), q = (sql) => db.prepare(sql).get();
  const clicks = q("SELECT COALESCE(SUM(n),0) n FROM aff_clicks WHERE day >= date('now','-7 day')").n;
  const top = db.prepare("SELECT i.title, SUM(c.n) n FROM aff_clicks c JOIN aff_items i ON i.id = c.item_id WHERE c.day >= date('now','-7 day') GROUP BY c.item_id ORDER BY n DESC LIMIT 3").all();
  const active = q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active'").n, prods = q("SELECT COUNT(*) n FROM aff_items WHERE status = 'active' AND kind = 'product'").n;
  setState("last_report", Date.now());
  return { clicks, top, active, prods, mode: effectiveMode(cfg) };
}

// Contrôle de rémunération : structure de tous les liens + test réseau d'un échantillon (Amazon répond souvent 202/503 aux robots : non concluant)
export async function linkAudit(cfg = getAffConfig()) {
  const rows = affDb().prepare("SELECT id, slug, url, kind FROM aff_items WHERE status = 'active'").all();
  const bad = rows.map((r) => ({ r, v: verifyUrl(cfg, r.url) })).filter((x) => !x.v.ok);
  const sample = [...new Map(rows.map((r) => [r.kind, r])).values()].slice(0, 2);
  const net = [];
  for (const r of sample) {
    try {
      const res = await fetch(r.url, { redirect: "follow", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0 (compatible; verification-lien-affilie)" } });
      const keep = new URL(res.url).searchParams.get("tag") === cfg.amazon.partnerTag;
      net.push({ kind: r.kind, status: res.status, tagKept: keep, conclusive: res.status === 200 });
    } catch (e) { net.push({ kind: r.kind, status: 0, tagKept: null, conclusive: false }); }
  }
  const out = { at: Date.now(), total: rows.length, invalid: bad.length, examples: bad.slice(0, 3).map((x) => `${x.r.slug} : ${x.v.reason}`), net };
  setState("link_check", out); logAff(bad.length ? "error" : "info", "link_audit", `${rows.length} lien(s), ${bad.length} invalide(s)`);
  return out;
}

export function recordClick(id, slug) {
  const db = affDb();
  const it = db.prepare("SELECT id, slug FROM aff_items WHERE id = ? AND status = 'active'").get(id);
  if (!it) return false;
  db.prepare("INSERT INTO aff_clicks (day, item_id, slug, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, item_id) DO UPDATE SET n = n + 1").run(today(), id, it.slug);
  db.prepare("UPDATE aff_items SET clicks = clicks + 1 WHERE id = ?").run(id);
  return true;
}

// Cycle automatique : appelé toutes les heures par le serveur. Retourne true si le site doit être régénéré.
export async function cycle() {
  const cfg = getAffConfig(); if (!engineOn(cfg)) return false;
  let rebuild = false;
  if (cfg.automation.analyze && cfg.engine.autoRefresh && Date.now() - (cfg.lastRun.analyze || 0) > 6 * 3600_000) {
    if (await aiPass(cfg)) rebuild = true;
    patchAffConfig((c) => { c.lastRun.analyze = Date.now(); });
  }
  if (cfg.automation.sync && Date.now() - (cfg.lastRun.sync || 0) > 8 * 3600_000) {
    const r = await syncApi(cfg); if (r.ok || r.replaced) rebuild = true;
    patchAffConfig((c) => { c.lastRun.sync = Date.now(); });
  }
  if (cfg.automation.cleanup && cleanup(cfg) > 0) rebuild = true;
  return rebuild && cfg.automation.publish;
}
