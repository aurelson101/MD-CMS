// Menu de l'administration : registre déclaratif (rubriques, sous-rubriques, icônes, droits).
// Le menu n'est plus codé en dur dans le gabarit : un futur plugin ou thème y ajoute son entrée avec registerMenuItem(),
// et le rendu (views.mjs) ne dépend que de ce modèle. Les droits restent ceux du serveur (ROLE_AREAS) : cacher une entrée
// n'est jamais une protection, la route est refusée de toute façon à un rôle qui n'y a pas accès.

// Icônes : tracés simples 24×24 (trait seul, couleur héritée), intégrés au HTML : aucune bibliothèque, aucune requête.
export const ICONS = {
  home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  doc: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7",
  message: "M4 4h16v12H9l-5 4z",
  brush: "M12 3a9 9 0 100 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a3 3 0 003-3c0-6-4-11-8-11zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01",
  puzzle: "M10 4a2 2 0 114 0v2h4v4h-2a2 2 0 100 4h2v4h-4v-2a2 2 0 10-4 0v2H6v-4h2a2 2 0 100-4H6V6h4z",
  tool: "M14.5 6.5a4 4 0 00-5 5L3 18l3 3 6.5-6.5a4 4 0 005-5l-2.5 2.5-2.5-.5-.5-2.5z",
  users: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-3.5 3-6 7-6s7 2.5 7 6M17 5a3 3 0 010 6M18 14c2.5.5 4 2.3 4 5",
  cog: "M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-4.5-4.5",
};

// area : nom de la rubrique côté serveur (premier segment après /admin/), qui sert aussi au contrôle des droits.
// Une rubrique avec items est un groupe (accordéon) ; sans items, c'est un lien direct.
const BASE = [
  { id: "dashboard", label: "Accueil", icon: "home", area: "dashboard" },
  { id: "contenu", label: "Contenu", icon: "doc", items: [
    { area: "posts", label: "Articles" }, { area: "pages", label: "Pages" }, { area: "media", label: "Médias" }, { area: "albums", label: "Albums" }, { area: "quality", label: "Qualité" }] },
  { id: "echanges", label: "Échanges", icon: "message", badge: "pending", items: [
    { area: "comments", label: "Commentaires", badge: "pending" }, { area: "feedback", label: "Avis" }, { area: "newsletter", label: "Newsletter" }, { area: "emails", label: "E-mails" }] },
  { id: "apparence", label: "Apparence", icon: "brush", items: [{ area: "themes", label: "Thèmes" }, { area: "widgets", label: "Widgets" }, { area: "menu", label: "Menus du site" }] },
  { id: "extensions", label: "Extensions", icon: "puzzle", area: "extensions" },
  { id: "outils", label: "Outils", icon: "tool", items: [{ area: "transfer", label: "Export / import" }] },
  { id: "utilisateurs", label: "Utilisateurs", icon: "users", items: [{ area: "users", label: "Comptes" }, { area: "profile", label: "Mon profil" }] },
  { id: "reglages", label: "Réglages", icon: "cog", items: [{ area: "settings", label: "Général" }, { area: "langues", label: "Langues" }, { area: "monetisation", label: "Monétisation" }] },
  { id: "securite", label: "Sécurité", icon: "shield", items: [{ area: "securite", label: "Accès et sécurité" }, { area: "waf", label: "Pare-feu (WAF)" }, { area: "cache", label: "Cache et CDN" }, { area: "sauvegardes", label: "Sauvegardes" }] },
  { id: "suivi", label: "Suivi", icon: "activity", items: [{ area: "stats", label: "Statistiques" }, { area: "system", label: "Système" }, { area: "audit", label: "Journal" }] },
];

const ID = /^[a-z][a-z0-9-]{1,30}$/, AREA = /^[a-z][a-z0-9-]{1,30}$/;
const plugins = [];   // entrées ajoutées par des extensions : { group, item, order }
const provided = [];  // entrées des plugins livrés actifs (voir lib/plugins.mjs)

// Ajout d'une entrée par une extension. group = id d'un groupe existant (« outils », « reglages »…) ou id d'un nouveau groupe créé à la volée.
// Les valeurs sont validées ici : une extension ne peut ni injecter de HTML, ni pointer hors de l'administration.
function normalise(group, { area, label, href, order = 100, icon = "puzzle", groupLabel }) {
  if (!ID.test(String(group)) || !AREA.test(String(area))) throw new Error("Entrée de menu invalide (identifiants : a-z, 0-9, tirets).");
  const text = String(label || "").trim();
  if (!text || text.length > 40 || /[<>&"]/.test(text)) throw new Error("Libellé de menu invalide (40 caractères, sans < > & \").");
  if (href !== undefined && !/^\/admin\/[a-z0-9][a-z0-9/-]{0,80}$/.test(href)) throw new Error("Adresse de menu invalide : elle doit rester dans /admin/.");
  if (!ICONS[icon]) throw new Error(`Icône inconnue : ${icon}`);
  return { group, item: { area, label: text, href }, order: Number(order) || 100, icon, groupLabel: groupLabel ? String(groupLabel).slice(0, 30) : "" };
}
const taken = (area) => [...BASE, ...plugins.map((p) => p.item), ...provided.map((p) => p.item)].some((x) => x.area === area || x.items?.some((i) => i.area === area));
export function registerMenuItem(group, opts) {
  const e = normalise(group, opts);
  if (taken(e.item.area)) throw new Error(`La rubrique « ${e.item.area} » existe déjà.`);
  plugins.push(e);
}
// Entrées des plugins livrés actifs : remplacées en bloc à chaque activation ou désactivation (le registre ci-dessus reste pour les extensions futures).
export function provideMenu(list) {
  const next = list.map((o) => normalise(o.group, o));
  provided.length = 0; provided.push(...next);
}
export const resetMenuPlugins = () => { plugins.length = 0; provided.length = 0; };   // tests

// Modèle prêt à afficher, filtré par droits : [{ id, label, icon, href?, items?, open, cur, badge }]
// active : rubrique courante ; pending : nombre de commentaires à modérer ; can(area) : droit de l'utilisateur.
export function menuModel({ active, pending = 0, can }) {
  const groups = BASE.map((g) => (g.items ? { ...g, items: [...g.items] } : { ...g }));
  for (const p of [...plugins, ...provided].sort((a, b) => a.order - b.order)) {
    let g = groups.find((x) => x.id === p.group);
    if (!g) { g = { id: p.group, label: p.groupLabel || p.group, icon: p.icon, items: [] }; groups.splice(groups.length - 1, 0, g); }   // avant « Suivi »
    if (!g.items) g.items = [{ area: g.area, label: g.label }], delete g.area;
    g.items.push(p.item);
  }
  const out = [];
  for (const g of groups) {
    const link = (i) => ({ area: i.area, label: i.label, href: i.href || `/admin/${i.area}`, current: active === i.area, badge: i.badge === "pending" ? pending : 0 });
    if (!g.items) { if (can(g.area)) out.push({ id: g.id, label: g.label, icon: g.icon, ...link(g), cur: active === g.area }); continue; }
    const items = g.items.filter((i) => can(i.area)).map(link);
    if (!items.length) continue;
    const cur = items.some((i) => i.current);
    out.push({ id: g.id, label: g.label, icon: g.icon, items, cur, open: cur, badge: g.badge === "pending" ? pending : 0 });
  }
  return out;
}
export const allAreas = () => [...BASE.flatMap((g) => (g.items ? g.items.map((i) => i.area) : [g.area])), ...plugins.map((p) => p.item.area), ...provided.map((p) => p.item.area)];
