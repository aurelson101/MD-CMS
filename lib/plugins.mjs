// Plugins : registre des plugins livrés avec MD-CMS et leur état (activé / désactivé), mémorisé dans config/plugins.json.
// Un plugin livré est du code du dépôt, relu et testé avec le reste : l'activer ne charge rien d'extérieur, il ouvre ou ferme une fonction.
// Les plugins tiers (code importé) ne sont volontairement pas pris en charge : voir docs/EXTENSIONS.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.mjs";

export const PLUGINS = [
  {
    id: "wordpress-import", name: "Import WordPress", version: "1.0.0", author: "MD-CMS", area: "migration", defaultActive: false, docs: "docs/MIGRATION-WORDPRESS.md",
    description: "Importe un export WordPress (fichier .xml) : articles, pages, brouillons, images, commentaires, menu, descriptions Yoast / Rank Math et anciennes adresses redirigées. Vérifie votre blog avant et guide la suite après.",
    does: ["Lit le fichier d'export que vous envoyez (supprimé après l'import)", "Télécharge les images depuis votre ancien site", "Écrit des articles, des pages et des commentaires", "Ajoute des redirections d'anciennes adresses", "Peut remplacer le menu du site (l'ancien est conservé dans config/menu.avant-wordpress.json)"],
    menu: { group: "outils", area: "migration", label: "Migration WordPress", icon: "tool" },
  },
];
const FILE = () => join(ROOT, "config", "plugins.json");
const state = () => { try { return JSON.parse(readFileSync(FILE(), "utf8")).active || {}; } catch { return {}; } };
export const findPlugin = (id) => PLUGINS.find((p) => p.id === id);
export const isActive = (id) => { const p = findPlugin(id); if (!p) return false; const s = state(); return id in s ? s[id] === true : p.defaultActive; };
export const listPlugins = () => PLUGINS.map((p) => ({ ...p, active: isActive(p.id) }));
export function setActive(id, on) {
  if (!findPlugin(id)) throw new Error("Plugin inconnu.");
  const active = { ...state(), [id]: Boolean(on) };
  mkdirSync(join(ROOT, "config"), { recursive: true });
  const tmp = `${FILE()}.tmp`; writeFileSync(tmp, JSON.stringify({ active }, null, 1)); renameSync(tmp, FILE());
}
// Entrées de menu des plugins actifs, au format de server/menu.mjs (provideMenu)
export const activeMenus = () => PLUGINS.filter((p) => isActive(p.id) && p.menu).map((p) => ({ group: p.menu.group, area: p.menu.area, label: p.menu.label, icon: p.menu.icon, order: 50 }));
export const areaPlugin = (area) => PLUGINS.find((p) => p.area === area);
