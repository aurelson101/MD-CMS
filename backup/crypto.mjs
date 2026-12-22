// Chiffrement et empreintes des sauvegardes, sans autre dépendance que Node : utilisé par le moteur (run.mjs) ET par scripts/decrypt-backup.mjs,
// qui doit rester utilisable seul pour restaurer après un sinistre.
// Format BKP1 : "BKP1" · sel (16) · IV (12) · étiquette GCM (16) · données chiffrées. Lecture et écriture par blocs de 4 Mo : la mémoire ne dépend plus de la taille du fichier.
import { createReadStream } from "node:fs";
import { openSync, closeSync, readSync, writeSync, fstatSync, mkdirSync, renameSync, rmSync, chmodSync } from "node:fs";
import { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";
import { dirname } from "node:path";

const CHUNK = 4 * 1024 * 1024, HEADER = 48;
// Parcourt un fichier bloc par bloc (lecture synchrone) ; from : position de départ
function* chunks(fd, from = 0) {
  const buf = Buffer.allocUnsafe(CHUNK); let pos = from;
  for (;;) { const n = readSync(fd, buf, 0, CHUNK, pos); if (!n) return; pos += n; yield buf.subarray(0, n); }
}
export function sha256File(file) {
  const h = createHash("sha256"), fd = openSync(file, "r");
  try { for (const c of chunks(fd)) h.update(c); } finally { closeSync(fd); }
  return h.digest("hex");
}
// Version asynchrone, pour le serveur web : ne bloque pas les requêtes pendant le contrôle d'un jeu de plusieurs Go
export const sha256FileAsync = (file) => new Promise((resolve, reject) => { const h = createHash("sha256"); createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject); });
export function encryptTo(file, out, pass) {
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv), inp = openSync(file, "r"), tmp = `${out}.tmp`, fd = openSync(tmp, "w", 0o600);
  try {
    writeSync(fd, Buffer.concat([Buffer.from("BKP1"), salt, iv, Buffer.alloc(16)]));             // l'étiquette n'est connue qu'à la fin : emplacement réservé
    for (const part of chunks(inp)) writeSync(fd, c.update(part));
    writeSync(fd, c.final()); writeSync(fd, c.getAuthTag(), 0, 16, 32);
  } catch (e) { rmSync(tmp, { force: true }); throw e; } finally { closeSync(inp); closeSync(fd); }
  renameSync(tmp, out); chmodSync(out, 0o600);
  return out;
}
export function decryptTo(file, out, pass) {
  const inp = openSync(file, "r"), head = Buffer.alloc(HEADER);
  try {
    if (readSync(inp, head, 0, HEADER, 0) < HEADER || head.subarray(0, 4).toString() !== "BKP1") throw new Error("Format inconnu.");
    const d = createDecipheriv("aes-256-gcm", scryptSync(pass, head.subarray(4, 20), 32), head.subarray(20, 32)), tmp = `${out}.tmp`, fd = openSync(tmp, "w", 0o600);
    d.setAuthTag(head.subarray(32, 48));
    let ok = false;
    try { for (const part of chunks(inp, HEADER)) writeSync(fd, d.update(part)); writeSync(fd, d.final()); ok = true; }
    catch { /* étiquette invalide : ci-dessous */ } finally { closeSync(fd); }
    if (!ok) { rmSync(tmp, { force: true }); throw new Error("Phrase de chiffrement incorrecte ou fichier altéré."); }   // jamais de fichier clair à moitié écrit
    renameSync(tmp, out); chmodSync(out, 0o600);
  } finally { closeSync(inp); }
}
export const fileSize = (file) => { const fd = openSync(file, "r"); try { return fstatSync(fd).size; } finally { closeSync(fd); } };
