import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = process.env.DATA_DIR || join(ROOT, "data");

try { process.loadEnvFile(join(ROOT, ".env")); } catch { /* .env optionnel */ }

const readJson = (name, fallback) => {
  try { return JSON.parse(readFileSync(join(ROOT, "config", name), "utf8")); } catch { return fallback; }
};

export const getSite = () => ({
  title: "Mon blog",
  description: "Un blog propulsé par MD-CMS.",
  url: process.env.SITE_URL || "https://blog.example.com",
  lang: "fr",
  recent: 5,
  perPage: 6,
  newsletter: false,
  social: [],
  links: [],
  ...readJson("site.json", {}),
});

// Personnalisation des e-mails : { brand: { head, btn }, templates: { <clé>: { subject, title, intro, … } } }
export const getEmails = () => readJson("emails.json", {});
export const getMenu = () => readJson("menu.json", null);
// Métadonnées des images : { "<fichier>.webp": { w, h, v: [480, 960], alt, bytes, orig } }
export const getMediaMeta = () => readJson("media.json", {});
// Albums : [{ slug, title, description, images: [fichiers], cover }]
export const getAlbums = () => readJson("albums.json", []);
// Liens de relecture secrets : { "<slug>": "<jeton>" }
export const getPreviews = () => readJson("previews.json", {});

// Widgets des barres latérales : { widgets: [{ id, type, side: left|right|off, title, … }], archivesPage: month|year }
export const WIDGET_TYPES = ["recent", "archives", "albums", "links", "author", "newsletter", "tags", "follow", "text"];
export const DEFAULT_WIDGETS = [
  { id: "recent", type: "recent", side: "left", title: "Récents", count: 5 },
  { id: "archives", type: "archives", side: "left", title: "Archives", mode: "month", limit: 0 },
  { id: "albums", type: "albums", side: "left", title: "Albums", limit: 8 },
  { id: "links", type: "links", side: "left", title: "Liens" },
  { id: "author", type: "author", side: "right", title: "Auteur" },
  { id: "newsletter", type: "newsletter", side: "right", title: "Newsletter" },
  { id: "tags", type: "tags", side: "right", title: "Tags", limit: 0, sort: "alpha" },
  { id: "follow", type: "follow", side: "right", title: "Suivre" },
];
export const getWidgets = () => {
  const saved = readJson("widgets.json", null);
  const defaults = DEFAULT_WIDGETS.map((w) => (w.type === "recent" ? { ...w, count: Number(getSite().recent) || 5 } : { ...w }));
  if (!saved || !Array.isArray(saved.widgets)) return { widgets: defaults, archivesPage: "month" };
  const valid = saved.widgets.filter((w) => w && WIDGET_TYPES.includes(w.type) && typeof w.id === "string");
  const have = new Set(valid.filter((w) => w.type !== "text").map((w) => w.type));
  const extra = defaults.filter((d) => !have.has(d.type)).map((d) => ({ ...d, side: "off" })); // nouveaux types : masqués par défaut
  return { widgets: [...valid, ...extra], archivesPage: saved.archivesPage === "year" ? "year" : "month" };
};
