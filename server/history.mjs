// Historique des versions : un instantané de l'ancien fichier est conservé à chaque enregistrement (30 versions max).
import { mkdirSync, copyFileSync, readdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, DATA } from "../lib/config.mjs";
import { SLUG_RE } from "../lib/content.mjs";

const fileOf = (kind, slug) => join(ROOT, kind === "page" ? "pages" : "posts", `${slug}.md`);
const dirOf = (kind, slug) => join(DATA, "history", kind === "page" ? "page" : "post", slug);
const MAX = 30;

export function versions(kind, slug) {
  if (!SLUG_RE.test(slug) || !existsSync(dirOf(kind, slug))) return [];
  return readdirSync(dirOf(kind, slug)).filter((f) => /^\d{10,14}\.md$/.test(f)).map((f) => Number(f.slice(0, -3))).sort((a, b) => b - a);
}

export function readVersion(kind, slug, ts) {
  if (!SLUG_RE.test(slug) || !/^\d{10,14}$/.test(String(ts))) return null;
  const f = join(dirOf(kind, slug), `${ts}.md`);
  return existsSync(f) ? readFileSync(f, "utf8") : null;
}

export function snapshot(kind, slug) {
  if (!SLUG_RE.test(slug) || !existsSync(fileOf(kind, slug))) return;
  const [latest] = versions(kind, slug);
  const current = readFileSync(fileOf(kind, slug), "utf8");
  if (latest && readVersion(kind, slug, latest) === current) return; // identique : pas de doublon
  mkdirSync(dirOf(kind, slug), { recursive: true, mode: 0o700 });
  copyFileSync(fileOf(kind, slug), join(dirOf(kind, slug), `${Date.now()}.md`));
  for (const old of versions(kind, slug).slice(MAX)) rmSync(join(dirOf(kind, slug), `${old}.md`), { force: true });
}

export const rawFile = (kind, slug) => (SLUG_RE.test(slug) && existsSync(fileOf(kind, slug)) ? readFileSync(fileOf(kind, slug), "utf8") : null);

// Différences ligne à ligne entre deux textes (plus longue sous-suite commune ; limité pour rester rapide).
export function lineDiff(a, b) {
  const A = String(a).split("\n").slice(0, 1500), B = String(b).split("\n").slice(0, 1500), n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { out.push([" ", A[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", A[i++]]); else out.push(["+", B[j++]]); }
  while (i < n) out.push(["-", A[i++]]);
  while (j < m) out.push(["+", B[j++]]);
  return out;
}
