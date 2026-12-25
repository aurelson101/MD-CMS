// Hôte d'un plugin tiers : lancé par lib/extplugins.mjs dans un processus Node SÉPARÉ, sous le modèle de permissions (--permission) :
// lecture limitée au dossier du plugin et à ce fichier, aucune écriture, aucun sous-processus, aucun thread, aucun module natif, environnement vide.
// Il lit une requête JSON sur l'entrée standard, appelle handle(event, payload, ctx) du plugin et écrit UNE ligne JSON sur la sortie standard.
import { pathToFileURL } from "node:url";
import { join } from "node:path";

// Le modèle de permissions de Node n'interdit PAS d'envoyer des signaux : un plugin (même utilisateur système) pourrait tuer le serveur MD-CMS, son parent.
// On retire donc ces fonctions AVANT de charger le plugin, de façon non modifiable. process.binding est déjà refusé : le plugin ne peut pas les retrouver.
{
  const refuse = (nom) => { const f = function () { const e = new Error(`${nom} est interdit aux plugins (signaux et priorités de processus).`); e.code = "ERR_ACCESS_DENIED"; throw e; }; return f; };
  const gel = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: false, configurable: false, enumerable: true });
  gel(process, "kill", refuse("process.kill")); gel(process, "_kill", refuse("process._kill"));
  const os = process.getBuiltinModule("node:os"); gel(os, "setPriority", refuse("os.setPriority"));
  process.getBuiltinModule("node:module").syncBuiltinESMExports();
}
const [dir] = process.argv.slice(2);
// On ne quitte qu'APRÈS l'écriture complète : process.exit() juste après write() tronquait toute réponse de plus de 64 Ko (taille du tuyau) quand le lecteur est lent.
const reply = (o) => new Promise((fini) => process.stdout.write(`${JSON.stringify(o)}\n`, () => fini()));
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) { input += chunk; if (input.length > 600_000) { await reply({ ok: false, error: "Requête trop volumineuse." }); process.exit(2); } }
try {
  const req = JSON.parse(input);
  const mod = await import(pathToFileURL(join(dir, "index.mjs")).href);
  if (typeof mod.handle !== "function") throw new Error("index.mjs doit exporter une fonction handle(event, payload, ctx).");
  const result = await mod.handle(String(req.event), req.payload ?? {}, { id: String(req.id), settings: req.settings ?? {} });
  await reply({ ok: true, result: result ?? null });
} catch (e) { await reply({ ok: false, error: String(e?.message || e).slice(0, 300) }); }
process.exit(0);
