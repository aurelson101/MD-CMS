// Thèmes sur disque : thèmes livrés (themes/), thèmes importés (data/themes/), thème actif (config/theme.json).
// Un thème est de la donnée validée par lib/theme.mjs ; ici seulement lecture, installation atomique, activation, suppression.
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync, rmSync, cpSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { ROOT, DATA } from "./config.mjs";
import { compileLayout, validateCss, validateManifest, validatePackage, themeFileOk, THEME_ID } from "./theme.mjs";

export const DEFAULT_THEME = "classic";
export const BUILTIN_DIR = join(ROOT, "themes");
export const userDir = () => join(DATA, "themes");
const ACTIVE = () => join(ROOT, "config", "theme.json");
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const dirOf = (id) => (existsSync(join(BUILTIN_DIR, id, "theme.json")) ? { dir: join(BUILTIN_DIR, id), builtin: true } : existsSync(join(userDir(), id, "theme.json")) ? { dir: join(userDir(), id), builtin: false } : null);

// Charge et revalide un thème depuis le disque (un fichier modifié à la main après l'import est donc contrôlé de nouveau).
export function loadTheme(id) {
  if (typeof id !== "string" || !THEME_ID.test(id)) throw new Error("Identifiant de thème invalide.");
  const loc = dirOf(id); if (!loc) throw new Error(`Thème « ${id} » introuvable.`);
  const manifest = validateManifest(readJson(join(loc.dir, "theme.json"), null));
  if (manifest.id !== id) throw new Error("L'identifiant du manifeste ne correspond pas au dossier.");
  const f = (n) => (existsSync(join(loc.dir, n)) ? readFileSync(join(loc.dir, n), "utf8") : null);
  const layoutSrc = f("layout.html"), css = f("style.css");
  const layout = layoutSrc ? compileLayout(layoutSrc) : null;
  if (css) validateCss(css);
  return { ...loc, manifest, layout, css, cssHash: css ? createHash("md5").update(css).digest("hex").slice(0, 8) : "" };
}

export function listThemes() {
  const active = activeThemeId(), out = [];
  for (const [root, builtin] of [[BUILTIN_DIR, true], [userDir(), false]]) {
    if (!existsSync(root)) continue;
    for (const e of readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;   // fichiers isolés, dossiers temporaires d'import (.id.tmp) : pas des thèmes
      const id = e.name;
      try {
        const t = loadTheme(id), shot = ["png", "jpg", "jpeg", "webp"].map((e) => `screenshot.${e}`).find((n) => existsSync(join(t.dir, n)));
        out.push({ id, ...t.manifest, builtin: t.builtin, active: id === active, hasLayout: Boolean(t.layout), hasCss: Boolean(t.css), screenshot: shot || "" });
      } catch (err) { out.push({ id, name: id, version: "?", builtin, active: false, broken: String(err.message).slice(0, 160) }); }   // un thème déposé à la main et invalide doit se voir, où qu'il soit
    }
  }
  return out.sort((a, b) => (b.active - a.active) || (b.builtin - a.builtin) || a.name.localeCompare(b.name));
}
export function activeThemeId() { const id = readJson(ACTIVE(), {}).active; return typeof id === "string" && THEME_ID.test(id) && dirOf(id) ? id : DEFAULT_THEME; }

// Thème actif prêt pour le générateur. Un thème cassé ne doit jamais empêcher de publier : repli sur Classic, avec un avertissement.
export function loadActiveTheme(warn = console.warn) {
  const id = activeThemeId();
  try { const t = loadTheme(id); return { ...t, layout: t.layout || loadTheme(DEFAULT_THEME).layout }; }
  catch (e) { warn(`[thème] « ${id} » ignoré : ${e.message}. Thème Classic utilisé.`); const c = loadTheme(DEFAULT_THEME); return c; }
}
export function setActiveTheme(id) {
  loadTheme(id);                                                                   // refuse un thème absent ou invalide
  mkdirSync(join(ROOT, "config"), { recursive: true });
  const tmp = `${ACTIVE()}.tmp`; writeFileSync(tmp, JSON.stringify({ active: id }, null, 1)); renameSync(tmp, ACTIVE());
}

// Installe un thème validé (voir validatePackage) : écriture dans un dossier temporaire puis renommage.
export function installTheme(pkg) {
  const { manifest, files } = pkg, id = manifest.id;
  if (existsSync(join(BUILTIN_DIR, id))) throw new Error(`« ${id} » est le nom d'un thème livré avec MD-CMS : renommez l'identifiant dans theme.json.`);
  const root = userDir(), tmp = join(root, `.${id}.tmp`), dest = join(root, id);
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true, mode: 0o755 });
  try {
    for (const [name, data] of files) { if (!themeFileOk(name)) continue; const p = join(tmp, name); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, data); }
    const replaced = existsSync(dest); rmSync(dest, { recursive: true, force: true }); renameSync(tmp, dest);
    return { id, replaced };
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e; }
}
export function removeTheme(id) {
  if (typeof id !== "string" || !THEME_ID.test(id)) throw new Error("Identifiant invalide.");
  if (existsSync(join(BUILTIN_DIR, id))) throw new Error("Un thème livré avec MD-CMS ne se supprime pas.");
  if (activeThemeId() === id) throw new Error("Ce thème est actif : activez-en un autre avant de le supprimer.");
  if (!existsSync(join(userDir(), id))) throw new Error("Thème introuvable.");
  rmSync(join(userDir(), id), { recursive: true, force: true });
}
// Fichiers d'un thème prêts à être archivés (même liste blanche qu'à l'import) : sert à l'export, point de départ pour créer son propre thème.
export function themeFiles(id) {
  const t = loadTheme(id), out = [], walk = (rel) => {
    for (const n of readdirSync(join(t.dir, rel))) {
      const name = rel ? `${rel}/${n}` : n, full = join(t.dir, name), st = statSync(full);
      if (st.isDirectory()) { if (name === "assets") walk(name); continue; }
      if (st.isFile() && themeFileOk(name)) out.push({ name, data: readFileSync(full) });
    }
  };
  walk("");
  return out;
}
export { validatePackage };

// Fichiers publics du thème (feuille de style, images, polices) copiés dans le site généré : dist/themes/<id>/
export function copyThemeAssets(theme, out) {
  const dest = join(out, "themes", theme.manifest.id); let n = 0;
  for (const name of ["style.css", ...(existsSync(join(theme.dir, "assets")) ? readdirSync(join(theme.dir, "assets")).map((x) => `assets/${x}`) : [])]) {
    const src = join(theme.dir, name); if (!themeFileOk(name) || !existsSync(src) || !statSync(src).isFile()) continue;
    mkdirSync(join(dest, name, ".."), { recursive: true }); cpSync(src, join(dest, name)); n++;
  }
  return n;
}
