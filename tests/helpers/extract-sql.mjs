// Extrait les requêtes SQL écrites en dur dans le code (db.prepare("…"), db.get/all/run("…")) pour les faire valider par chaque moteur.
import { readFileSync } from "node:fs";

// Analyse très simple : repère db.prepare( / db.get( / db.all( / db.run( suivi d'un littéral, y compris « "…" + variable » ignoré.
export function extractSql(file) {
  const src = readFileSync(file, "utf8"), out = [], re = /\bdb\s*\.\s*(?:prepare|get|all|run)\(\s*(["'`])/g;
  let m;
  while ((m = re.exec(src))) {
    const q = m[1]; let i = m.index + m[0].length, buf = "", ok = true;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "\\") { buf += src[i + 1] === q ? q : "\\" + src[i + 1]; i++; continue; }
      if (c === q) break;
      if (q === "`" && c === "$" && src[i + 1] === "{") {   // ${…} : fragment dynamique remplacé par une valeur neutre
        let d = 1, j = i + 2; while (j < src.length && d) { if (src[j] === "{") d++; else if (src[j] === "}") d--; j++; }
        buf += /WHERE\s*$/i.test(buf) ? "1 = 1" : "'1'"; i = j - 1; continue;
      }
      buf += c;
    }
    const rest = src.slice(i + 1, i + 6).trimStart();
    if (rest.startsWith("+")) ok = false;                                   // concaténation : non évaluable ici
    if (ok && /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(buf)) out.push(buf.replace(/\s+/g, " ").trim());
  }
  return [...new Set(out)];
}
