// SFTP : épinglage de l'empreinte du serveur (comme known_hosts). Sans cela, rien ne prouve qu'on parle au bon serveur.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const LINE = /^(\[[\w.:-]+\]:\d+|[\w.:-]+) (ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/;
export async function scanHostKeys(host, port = 22) {
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(host) || !(port >= 1 && port <= 65535)) throw new Error("Hôte ou port invalide.");
  let out = ""; try { out = (await run("ssh-keyscan", ["-T", "8", "-t", "ed25519,ecdsa,rsa", "-p", String(port), host], { timeout: 20000 })).stdout; } catch { /* sortie vide */ }
  const lines = out.split("\n").map((l) => l.trim()).filter((l) => LINE.test(l));
  if (!lines.length) throw new Error("Impossible de lire la clé du serveur (hôte injoignable ou port fermé).");
  const prints = [];
  for (const l of lines) prints.push(await fingerprint(l));
  return { lines, prints };
}
export const fingerprint = (line) => new Promise((resolve) => {
  const p = spawn("ssh-keygen", ["-lf", "-"], { stdio: ["pipe", "pipe", "ignore"] }); let o = "";
  p.stdout.on("data", (d) => (o += d)); p.on("close", () => resolve(o.trim().split(" ").slice(0, 2).join(" ") + " " + (o.match(/\((\w+)\)/) || [])[1])); p.stdin.end(line + "\n");
});
export const validHostKeys = (arr) => Array.isArray(arr) && arr.length > 0 && arr.length <= 6 && arr.every((l) => LINE.test(l));
