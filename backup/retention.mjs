// Politique de rétention (pure, testable) : garde l'union des N dernières sauvegardes, de celles des X derniers jours,
// de la plus récente de chacune des S dernières semaines et de chacun des M derniers mois. Garde TOUJOURS au moins la plus récente.
const dayMs = 86400_000;
const week = (d) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const dow = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - dow); return t.toISOString().slice(0, 10); };
export function prune(dates, keep, now = Date.now()) {
  const list = [...new Set(dates)].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().reverse();   // plus récent d'abord
  const k = new Set(), n = (v) => Math.max(0, v | 0);
  list.slice(0, n(keep.last)).forEach((x) => k.add(x));
  if (n(keep.days)) for (const x of list) if (now - Date.parse(x + "T00:00:00Z") < n(keep.days) * dayMs) k.add(x);
  const bucket = (fn, count) => { if (!count) return; const seen = []; for (const x of list) { const b = fn(new Date(x + "T00:00:00Z")); if (!seen.includes(b)) { seen.push(b); if (seen.length <= count) k.add(x); } } };
  bucket(week, n(keep.weekly)); bucket((d) => d.toISOString().slice(0, 7), n(keep.monthly));
  if (list.length) k.add(list[0]);
  return { keep: list.filter((x) => k.has(x)), remove: list.filter((x) => !k.has(x)) };
}
export const dateOf = (name) => (name.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
