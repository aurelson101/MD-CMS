// Enregistre SMTP_TOKEN dans .env sans jamais l'afficher.
// - Terminal interactif : saisie masquée.   - stdin redirigé : lit le jeton depuis l'entrée standard.
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const env = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");

function save(token) {
  token = token.trim();
  if (!/^[\w.\-]{8,200}$/.test(token)) { console.error("Format de jeton invalide : rien n'a été enregistré."); process.exit(1); }
  const lines = existsSync(env) ? readFileSync(env, "utf8").split("\n").filter(Boolean) : [];
  const i = lines.findIndex((l) => l.startsWith("SMTP_TOKEN="));
  if (i >= 0) lines[i] = `SMTP_TOKEN=${token}`; else lines.push(`SMTP_TOKEN=${token}`);
  writeFileSync(env, `${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(env, 0o600);
  console.log("Jeton enregistré dans .env (non affiché). Redémarrez le service : sudo systemctl restart md-cms");
}

if (!process.stdin.isTTY) {
  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { data += c; if (data.length > 500) process.exit(1); });
  process.stdin.on("end", () => save(data));
} else {
  process.stdout.write("Jeton SMTP (saisie masquée) : ");
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
  let token = "";
  process.stdin.on("data", (c) => {
    for (const ch of c) {
      if (ch === "\r" || ch === "\n") { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); return save(token); }
      if (ch === "\u0003") process.exit(130);
      token = ch === "\u007f" ? token.slice(0, -1) : token + ch;
    }
  });
}
