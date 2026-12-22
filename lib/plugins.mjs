// Plugins : registre des plugins livrés avec MD-CMS et leur état (activé / désactivé), mémorisé dans config/plugins.json.
// Un plugin livré est du code du dépôt, relu et testé avec le reste : l'activer ne charge rien d'extérieur, il ouvre ou ferme une fonction.
// Les plugins tiers (code importé) ne sont volontairement pas pris en charge : voir docs/EXTENSIONS.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.mjs";

export const PLUGINS = [
  {
    id: "backup", name: "Sauvegardes", version: "1.0.0", author: "MD-CMS", area: "sauvegardes", defaultActive: true, docs: "docs/CACHE-BACKUP.md",
    description: "Sauvegarde quotidienne de la base, des articles, des médias, des réglages et des secrets chiffrés, avec contrôles d'intégrité, copies chiffrées vers des destinations distantes (SFTP, S3, WebDAV, Drive…), rétention réglable, alertes d'échec et vérification de restauration.",
    does: ["Crée chaque nuit un jeu local dans data/backups (base cohérente, contenu, secrets chiffrés, manifeste d'empreintes SHA-256)", "Chiffre (AES-256-GCM) et envoie ce jeu vers les destinations que vous activez, puis contrôle les tailles reçues", "Supprime les anciens jeux selon la rétention choisie", "Vous prévient par e-mail en cas d'échec et signale une sauvegarde absente ou ancienne dans l'accueil et la page Système", "Désactivé : plus aucune sauvegarde n'est créée ni envoyée (les jeux existants restent sur le disque)"],
    offConfirm: "Désactiver les sauvegardes ? Plus aucune sauvegarde ne sera créée ni envoyée tant que vous ne réactivez pas ce plugin. Les jeux existants restent sur le disque.",
    menu: { group: "securite", area: "sauvegardes", label: "Sauvegardes", icon: "shield" },
  },
  {
    id: "seo", name: "SEO & GEO", version: "1.0.0", author: "MD-CMS", area: "seo", defaultActive: true, docs: "docs/SEO.md",
    description: "Référencement type Yoast / Rank Math : titre et méta description par contenu avec aperçu Google, requête principale et analyse (SEO, lisibilité), redirections 301/302/410 réelles, balisage structuré, plan du site et robots.txt, et visibilité auprès des moteurs IA (llms.txt, Markdown, politique des robots d'IA).",
    does: ["Ajoute un panneau SEO dans l'éditeur (aperçu Google, analyse en direct) et des champs « seo_* » dans le front matter des contenus", "Écrit le balisage JSON-LD, le plan du site, le robots.txt, llms.txt, llms-full.txt et les versions Markdown", "Gère les redirections (301, 302, 307, 308, 410), y compris celles d'une migration, en vrais codes HTTP sur nginx ou Apache", "Génère data/seo/redirects-server.conf, appliqué par un assistant root après validation (nginx -t)", "Désactivé : le site garde titre, description, canonical et Open Graph, sans balisage ni fichiers pour les IA ni redirections"],
    menu: { group: "contenu", area: "seo", label: "Référencement", icon: "search" },
  },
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
