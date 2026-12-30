// Ce que l'export / import ne conserve pas : fichiers manquants ou écartés, champs d'en-tête non pris en charge.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const KNOWN = new Set(["title", "date", "time", "order", "description", "tags", "series", "newsletter", "pinned", "start", "changes", "checked", "image", "focus", "draft", "comments",
  ...["title", "description", "keyword", "canonical", "noindex", "nofollow", "image", "type", "keywords", "og_title", "og_description"].map((k) => `seo_${k}`)]);
const TRANSLATED = new Set(["title", "date", "description", "draft"]);   // seuls champs relus d'une traduction (slug.langue.md)
export const NOT_INCLUDED = ["commentaires, abonnés, comptes et mots de passe (base de données)", "clés et secrets (.env)", "historique des versions et statistiques",
  "thèmes et plugins ajoutés", "réglages absents du dossier config/ de l'archive"];
export const NOT_IMPORTED = ["config/emails.json : repris seulement si les réglages du site sont importés ; une variable inconnue fait écarter le modèle"];

export function unknownFields(raw, translation = false) {
  const head = raw.replace(/\r\n/g, "\n").match(/^﻿?---\n([\s\S]*?)\n---/)?.[1] || "";
  return [...head.matchAll(/^([\w-]+):/gm)].map((m) => m[1]).filter((k) => !(translation ? TRANSLATED : KNOWN).has(k));
}

const names = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")) : []);

export function exportReport(root, mediaDir, mediaRe) {
  const media = new Set(names(mediaDir).filter((e) => e.isFile() && mediaRe.test(e.name)).map((e) => e.name));
  const skippedFiles = names(mediaDir).filter((e) => !media.has(e.name)).map((e) => `media/${e.name}`), used = new Set(), unsupportedFields = {};
  for (const dir of ["posts", "pages"]) for (const e of names(join(root, dir))) {
    if (!e.isFile() || !e.name.endsWith(".md")) { skippedFiles.push(`${dir}/${e.name}`); continue; }
    const raw = readFileSync(join(root, dir, e.name), "utf8"), extra = unknownFields(raw, e.name.slice(0, -3).includes("."));
    if (extra.length) unsupportedFields[`${dir}/${e.name}`] = extra;
    for (const m of raw.matchAll(/(?:\/media\/|^(?:image|seo_image):\s*)([a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp|gif|avif|pdf))/gm)) used.add(m[1]);
  }
  const json = (name) => { try { return JSON.parse(readFileSync(join(root, "config", name), "utf8")); } catch { return null; } };
  const albums = json("albums.json");
  for (const n of [...(Array.isArray(albums) ? albums : []).flatMap((a) => a?.images || []), json("site.json")?.headerImage]) if (typeof n === "string" && mediaRe.test(n)) used.add(n);
  return { missingMedia: [...used].filter((n) => !media.has(n)).sort(), skippedFiles: skippedFiles.sort(), unsupportedFields };
}
