// Hôte d'un plugin tiers : lancé par lib/extplugins.mjs dans un processus Node SÉPARÉ, sous le modèle de permissions (--permission) :
// lecture limitée au dossier du plugin et à ce fichier, aucune écriture, aucun sous-processus, aucun thread, aucun module natif, environnement vide.
// Il lit une requête JSON sur l'entrée standard, appelle handle(event, payload, ctx) du plugin et écrit UNE ligne JSON sur la sortie standard.
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [dir] = process.argv.slice(2);
const reply = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) { input += chunk; if (input.length > 600_000) { reply({ ok: false, error: "Requête trop volumineuse." }); process.exit(2); } }
try {
  const req = JSON.parse(input);
  const mod = await import(pathToFileURL(join(dir, "index.mjs")).href);
  if (typeof mod.handle !== "function") throw new Error("index.mjs doit exporter une fonction handle(event, payload, ctx).");
  const result = await mod.handle(String(req.event), req.payload ?? {}, { id: String(req.id), settings: req.settings ?? {} });
  reply({ ok: true, result: result ?? null });
} catch (e) { reply({ ok: false, error: String(e?.message || e).slice(0, 300) }); }
process.exit(0);
