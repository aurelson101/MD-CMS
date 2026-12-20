// Traitement des images envoyées : orientation corrigée, métadonnées (EXIF/GPS) supprimées,
// conversion WebP et déclinaisons 480/720/960/1920 px. Les GIF/WebP animés sont conservés tels quels.
import sharp from "sharp";
import { mkdirSync, writeFileSync, existsSync, unlinkSync, readFileSync, renameSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { snapshot } from "./history.mjs";
import { ROOT } from "../lib/config.mjs";

sharp.cache(false);
sharp.concurrency(1);

export const MEDIA_DIR = join(ROOT, "media");
export const MEDIA_RE = /^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif)$/;
const VARIANT_RE = /-(480|720|960)\.webp$/;
const FULL = 1920, SIZES = [960, 720, 480];

const META_FILE = join(ROOT, "config", "media.json");
export const readMeta = () => { try { return JSON.parse(readFileSync(META_FILE, "utf8")); } catch { return {}; } };
export function writeMeta(meta) {
  mkdirSync(join(ROOT, "config"), { recursive: true });
  writeFileSync(`${META_FILE}.tmp`, JSON.stringify(meta, null, 2));
  renameSync(`${META_FILE}.tmp`, META_FILE);
}

const sha = (b) => createHash("sha256").update(b).digest("hex");

export async function processUpload(buf, kind, base) {
  mkdirSync(MEDIA_DIR, { recursive: true });
  // Même image déjà dans la médiathèque (empreinte de l'original) : on la réutilise au lieu de créer un doublon
  const srcHash = sha(buf), known = readMeta();
  const same = Object.keys(known).find((n) => known[n].src === srcHash && existsSync(join(MEDIA_DIR, n)));
  if (same) return { name: same, url: `/media/${same}`, w: known[same].w, h: known[same].h, duplicate: true };
  const probe = await sharp(buf, { limitInputPixels: 40_000_000, animated: true }).metadata();
  const animated = (probe.pages || 1) > 1;
  let name, info = { w: 0, h: 0 }, bytes, v = [], avif = false;

  if (kind === "gif" || animated) {
    // Animation conservée : pas de réencodage
    name = `${base}.${kind === "gif" ? "gif" : "webp"}`;
    writeFileSync(join(MEDIA_DIR, name), buf, { mode: 0o644 });
    info = { w: probe.width, h: probe.pageHeight || probe.height };
    bytes = buf.length;
  } else {
    name = `${base}.webp`;
    const img = sharp(buf, { limitInputPixels: 40_000_000 }).rotate(); // rotate() applique l'orientation EXIF ; aucune métadonnée n'est réécrite
    const full = await img.clone().resize({ width: FULL, height: FULL, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer({ resolveWithObject: true });
    writeFileSync(join(MEDIA_DIR, name), full.data, { mode: 0o644 });
    info = { w: full.info.width, h: full.info.height };
    bytes = full.data.length;
    for (const w of SIZES) {
      if (full.info.width <= w) continue;
      const out = await img.clone().resize({ width: w, withoutEnlargement: true }).webp({ quality: 84, effort: 4 }).toBuffer();
      writeFileSync(join(MEDIA_DIR, `${base}-${w}.webp`), out, { mode: 0o644 });
      v.push(w);
    }
    v.sort((a, b) => a - b);
    // AVIF (30 à 50 % plus léger que WebP) : servi par <picture>, WebP reste le repli. Un échec n'empêche pas l'envoi.
    try {
      const targets = [[FULL, base], ...v.map((w) => [w, `${base}-${w}`])];
      for (const [w, file] of targets) {
        const out = await img.clone().resize({ width: w, height: w === FULL ? FULL : undefined, fit: "inside", withoutEnlargement: true }).avif({ quality: 62, effort: 4 }).toBuffer();
        writeFileSync(join(MEDIA_DIR, `${file}.avif`), out, { mode: 0o644 });
      }
      avif = true;
    } catch (e) { console.error("[media] AVIF ignoré :", e.message); }
  }
  const meta = readMeta();
  meta[name] = { w: info.w, h: info.h, v, avif, alt: "", bytes, orig: buf.length, src: srcHash, hash: sha(readFileSync(join(MEDIA_DIR, name))) };
  writeMeta(meta);
  return { name, url: `/media/${name}`, ...info };
}

// Image de profil ou logo : réencodée (métadonnées EXIF/GPS supprimées, orientation appliquée), bornée en pixels et en taille.
// Un GIF devient un PNG (première image). Renvoie { buf, ext } ; lève une erreur si l'image est illisible ou trop grande.
export async function cleanImage(buf, kind, maxSide) {
  const img = sharp(buf, { limitInputPixels: 40_000_000 }).rotate().resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
  if (kind === "jpg") return { buf: await img.jpeg({ quality: 88, mozjpeg: true }).toBuffer(), ext: "jpg" };
  if (kind === "webp") return { buf: await img.webp({ quality: 88 }).toBuffer(), ext: "webp" };
  return { buf: await img.png({ compressionLevel: 9 }).toBuffer(), ext: "png" };
}

export function deleteMedia(name) {
  const meta = readMeta(), m = meta[name];
  const stem = name.replace(/\.[^.]+$/, "");
  const files = [name, ...(m?.v || []).map((w) => `${stem}-${w}.webp`)];
  if (m?.avif) files.push(`${stem}.avif`, ...(m.v || []).map((w) => `${stem}-${w}.avif`));
  for (const f of files) { const p = join(MEDIA_DIR, f); if (/^[a-z0-9][a-z0-9._-]{0,100}\.(png|jpg|webp|gif|avif)$/.test(f) && existsSync(p)) unlinkSync(p); }
  delete meta[name];
  writeMeta(meta);
}

export function listMedia() {
  if (!existsSync(MEDIA_DIR)) return [];
  const meta = readMeta();
  return readdirSync(MEDIA_DIR)
    .filter((n) => MEDIA_RE.test(n) && !VARIANT_RE.test(n))
    .map((n) => ({ name: n, mtime: statSync(join(MEDIA_DIR, n)).mtimeMs, size: statSync(join(MEDIA_DIR, n)).size, ...(meta[n] || {}), thumb: (meta[n]?.v || []).includes(480) ? n.replace(/\.webp$/, "-480.webp") : n }))
    .sort((a, b) => b.mtime - a.mtime);
}

export function setAlt(name, alt) {
  const meta = readMeta();
  if (!meta[name]) meta[name] = { w: 0, h: 0, v: [], alt: "", bytes: 0, orig: 0 };
  meta[name].alt = String(alt).replace(/\s+/g, " ").trim().slice(0, 200);
  writeMeta(meta);
}

// ---------- Doublons ----------
// Deux fichiers sont des doublons s'ils ont le même contenu stocké (ou la même image d'origine). On garde le plus ancien.
function groupDuplicates() {
  const meta = readMeta(), files = readdirSync(MEDIA_DIR).filter((n) => MEDIA_RE.test(n) && !VARIANT_RE.test(n));
  let dirty = false;
  const info = files.map((n) => {
    const m = meta[n] || (meta[n] = { w: 0, h: 0, v: [], alt: "", bytes: 0, orig: 0 });
    if (!m.hash) { m.hash = sha(readFileSync(join(MEDIA_DIR, n))); dirty = true; }
    return { n, m, t: statSync(join(MEDIA_DIR, n)).mtimeMs };
  }).sort((a, b) => a.t - b.t);
  if (dirty) writeMeta(meta);
  const keepBy = new Map(), groups = [];
  for (const it of info) {
    const key = it.m.hash, srcKey = it.m.src ? "s:" + it.m.src : null;
    const keep = keepBy.get(key) || (srcKey && keepBy.get(srcKey));
    if (keep) { let g = groups.find((x) => x.keep === keep); if (!g) groups.push((g = { keep, drop: [] })); g.drop.push(it.n); }
    else { keepBy.set(key, it.n); if (srcKey) keepBy.set(srcKey, it.n); }
  }
  return groups;
}

function rewriteRefs(from, to) {
  const swap = (txt) => txt.split("/media/" + from).join("/media/" + to).split("image: " + from).join("image: " + to);
  for (const dir of ["posts", "pages"]) {
    const d = join(ROOT, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!f.endsWith(".md")) continue;
      const p = join(d, f), txt = readFileSync(p, "utf8"), out = swap(txt);
      if (out !== txt) writeFileSync(p, out);
    }
  }
  for (const f of ["albums.json", "site.json"]) {
    const p = join(ROOT, "config", f);
    if (!existsSync(p)) continue;
    const txt = readFileSync(p, "utf8"), out = txt.split('"' + from + '"').join('"' + to + '"');
    if (out === txt) continue;
    let final = out;
    if (f === "albums.json") { // pas deux fois la même image dans un album
      try { const a = JSON.parse(out); for (const al of a) if (Array.isArray(al.images)) al.images = [...new Set(al.images)]; final = JSON.stringify(a, null, 2); } catch { /* JSON illisible : laissé tel quel */ }
    }
    writeFileSync(p, final);
  }
}

// Supprime les doublons en réécrivant les références (articles, pages, albums, image d'en-tête). Renvoie le nombre supprimé.
export function dedupeMedia() {
  if (!existsSync(MEDIA_DIR)) return 0;
  let removed = 0;
  for (const g of groupDuplicates()) {
    const meta = readMeta();
    for (const dup of g.drop) {
      if (!meta[g.keep]?.alt && meta[dup]?.alt) { meta[g.keep].alt = meta[dup].alt; writeMeta(meta); }
      rewriteRefs(dup, g.keep);
      deleteMedia(dup);
      removed++;
    }
  }
  return removed;
}

// ---------- Usage des images ----------
const baseName = (n) => n.replace(/-(480|720|960)\.(webp|avif)$/, ".webp");
const MEDIA_REF = /\/media\/([a-z0-9][a-z0-9._-]*\.(?:png|jpg|webp|gif))/g;
const readText = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const readJsonSafe = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };

// Où chaque image est-elle utilisée ? Map nom -> [{ kind: post|page|album|site|widget, slug, title }]
export function mediaUsage() {
  const usage = new Map();
  const add = (name, ref) => {
    const n = baseName(name);
    if (!usage.has(n)) usage.set(n, []);
    if (!usage.get(n).some((r) => r.kind === ref.kind && r.slug === ref.slug)) usage.get(n).push(ref);
  };
  for (const [dir, kind] of [["posts", "post"], ["pages", "page"]]) {
    const d = join(ROOT, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!f.endsWith(".md")) continue;
      const raw = readText(join(d, f)), slug = f.slice(0, -3), title = (raw.match(/^title:\s*(.*)$/m)?.[1] || slug).replace(/^["']|["']$/g, "");
      const draft = /^draft:\s*true/m.test(raw), ref = { kind, slug, title: title + (draft ? " (brouillon)" : "") };
      for (const m of raw.matchAll(MEDIA_REF)) add(m[1], ref);
      const cover = raw.match(/^image:\s*(\S+)/m)?.[1];
      if (cover) add(cover.replace(/^\/media\//, ""), ref);
    }
  }
  for (const a of readJsonSafe(join(ROOT, "config", "albums.json"), [])) {
    const ref = { kind: "album", slug: a.slug, title: a.title || a.slug };
    for (const n of [...(a.images || []), a.cover].filter(Boolean)) add(n, ref);
  }
  const site = readJsonSafe(join(ROOT, "config", "site.json"), {});
  if (site.headerImage) add(site.headerImage, { kind: "site", slug: "settings", title: "Image d'en-tête" });
  for (const w of readJsonSafe(join(ROOT, "config", "widgets.json"), {}).widgets || []) {
    if (w.type === "text") for (const m of String(w.body || "").matchAll(MEDIA_REF)) add(m[1], { kind: "widget", slug: "widgets", title: "Widget « " + (w.title || w.id) + " »" });
  }
  return usage;
}

// Retire une image de tous les contenus qui l'utilisent (une version précédente de chaque article reste dans l'historique)
export function stripRefs(name) {
  const dots = name.replace(/\./g, "\\.");
  const stripText = (txt) => txt
    .replace(new RegExp("^[ \\t]*!\\[[^\\]]*\\]\\(/media/" + dots + "(?:\\s+\"[^\"]*\")?\\)[ \\t]*\\n?", "gm"), "")
    .replace(new RegExp("!\\[[^\\]]*\\]\\(/media/" + dots + "(?:\\s+\"[^\"]*\")?\\)", "g"), "")
    .replace(new RegExp("\\[([^\\]]*)\\]\\(/media/" + dots + "\\)", "g"), "$1")
    .replace(new RegExp("^image:\\s*(?:/media/)?" + dots + "[ \\t]*\\n", "m"), "")
    .replace(/:::gallery\s*\n\s*:::[ \t]*\n?/g, "")
    .replace(/\n{3,}/g, "\n\n");
  const touched = [];
  for (const [dir, kind] of [["posts", "post"], ["pages", "page"]]) {
    const d = join(ROOT, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!f.endsWith(".md")) continue;
      const p = join(d, f), raw = readText(p), out = stripText(raw);
      if (out === raw) continue;
      snapshot(kind, f.slice(0, -3));
      writeFileSync(p, out);
      touched.push(f.slice(0, -3));
    }
  }
  const ap = join(ROOT, "config", "albums.json");
  if (existsSync(ap)) {
    const albums = readJsonSafe(ap, []).map((a) => ({ ...a, images: (a.images || []).filter((n) => n !== name), ...(a.cover === name ? { cover: undefined } : {}) }));
    writeFileSync(ap, JSON.stringify(albums, null, 2));
  }
  const sp = join(ROOT, "config", "site.json"), site = readJsonSafe(sp, null);
  if (site && site.headerImage === name) { delete site.headerImage; writeFileSync(sp, JSON.stringify(site, null, 2)); }
  const wp = join(ROOT, "config", "widgets.json"), wcfg = readJsonSafe(wp, null);
  if (wcfg?.widgets) { for (const w of wcfg.widgets) if (w.type === "text" && w.body) w.body = stripText(String(w.body)); writeFileSync(wp, JSON.stringify(wcfg, null, 2)); }
  return touched;
}

// Régénère les déclinaisons (480/720/960) et les versions AVIF de toutes les images fixes, à partir du fichier WebP de la médiathèque.
// L'image principale n'est jamais ré-encodée (pas de perte supplémentaire) ; les GIF et WebP animés sont ignorés.
export async function regenerateVariants() {
  const meta = readMeta(); let done = 0;
  for (const [name, m] of Object.entries(meta)) {
    if (!name.endsWith(".webp") || !existsSync(join(MEDIA_DIR, name))) continue;
    try {
      const file = join(MEDIA_DIR, name), stem = name.slice(0, -5), info = await sharp(file, { limitInputPixels: 40_000_000 }).metadata();
      if ((info.pages || 1) > 1) continue;
      const v = [];
      for (const w of SIZES) {
        if (info.width <= w) continue;
        writeFileSync(join(MEDIA_DIR, `${stem}-${w}.webp`), await sharp(file).resize({ width: w, withoutEnlargement: true }).webp({ quality: 84, effort: 4 }).toBuffer(), { mode: 0o644 });
        v.push(w);
      }
      v.sort((a, b) => a - b);
      for (const [w, f] of [[info.width, stem], ...v.map((x) => [x, `${stem}-${x}`])])
        writeFileSync(join(MEDIA_DIR, `${f}.avif`), await sharp(file).resize({ width: w, withoutEnlargement: true }).avif({ quality: 62, effort: 4 }).toBuffer(), { mode: 0o644 });
      meta[name] = { ...m, v, avif: true };
      done++;
    } catch (e) { console.error("[media] régénération ignorée pour", name, e.message); }
  }
  writeMeta(meta);
  return done;
}
