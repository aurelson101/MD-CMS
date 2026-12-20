// Moteur de sauvegarde : jeu local (base + contenu + secrets), contrôles d'intégrité, envoi chiffré vers les destinations, rétention, statut.
import { DatabaseSync } from "node:sqlite";
import { dumpDatabase, verifyDumpFile } from "../server/dbdump.mjs";
import { dbConfig } from "../server/db.mjs";
import { mkdirSync, chmodSync, readdirSync, rmSync, existsSync, statSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, writeSync, constants } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";
import { join } from "node:path";
import { ROOT, DATA } from "../lib/config.mjs";
import { getBackup, patchBackup, DEFAULT_KEEP } from "./config.mjs";
import { prune, dateOf } from "./retention.mjs";
import * as remotes from "./remotes.mjs";

export const DIR = process.env.BACKUP_DIR || join(DATA, "backups"), ENC = join(DIR, "..", "backups-enc");
const STATUS = join(DATA, "backup-status.json"), HISTORY = join(DATA, "backup-history.json"), LOCK = join(DATA, "backup.lock");
const NAME = /^(blog|content|extras|manifest)-(\d{4}-\d{2}-\d{2})\.(db|tar\.gz|json)$/;
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const writeJson = (f, o) => { writeFileSync(`${f}.tmp`, JSON.stringify(o)); renameSync(`${f}.tmp`, f); };
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
export const status = () => readJson(STATUS, null);
// Planification interne (hébergement mutualisé : ni systemd ni accès au cron) : l'application lance elle-même la sauvegarde, une fois par jour après 3 h.
export const selfScheduled = (cfg = getBackup()) => cfg.schedule === "app" || (cfg.schedule !== "external" && !existsSync("/run/systemd/system"));
export function dueNow(now = new Date(), cfg = getBackup()) {
  if (!selfScheduled(cfg) || isRunning() || now.getHours() < 3) return false;
  const st = status(); return !st || now - Date.parse(st.at) > 22 * 3600_000;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
// En cours = le verrou existe ET son processus est vivant (un verrou orphelin après un redémarrage est ignoré)
export const isRunning = () => {
  try { const age = Date.now() - statSync(LOCK).mtimeMs, pid = Number(readFileSync(LOCK, "utf8")) || 0; return pid ? alive(pid) && age < 6 * 3600_000 : age < 10_000; } catch { return false; }
};
export const history = () => readJson(HISTORY, []);

export function listLocal() {
  if (!existsSync(DIR)) return [];
  const sets = {};
  for (const f of readdirSync(DIR)) { const m = f.match(NAME); if (!m) continue; const s = statSync(join(DIR, f)); (sets[m[2]] ||= { date: m[2], files: [], bytes: 0 }); sets[m[2]].files.push(f); sets[m[2]].bytes += s.size; }
  return Object.values(sets).sort((a, b) => b.date.localeCompare(a.date));
}
export function pruneLocal(keep = getBackup().local) {
  const sets = listLocal(), { remove } = prune(sets.map((s) => s.date), { last: keep.keepLast, days: keep.keepDays, weekly: keep.keepWeekly, monthly: keep.keepMonthly });
  for (const d of remove) for (const f of sets.find((s) => s.date === d).files) rmSync(join(DIR, f), { force: true });
  return remove.length;
}

// Jeu local : copie cohérente de la base (VACUUM INTO), archives du contenu et des secrets chiffrés, manifeste des empreintes. Contrôles d'intégrité inclus.
export function createLocalSet(stamp = new Date().toISOString().slice(0, 10)) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const db = join(DIR, `blog-${stamp}.db`), tar = join(DIR, `content-${stamp}.tar.gz`), ext = join(DIR, `extras-${stamp}.tar.gz`), man = join(DIR, `manifest-${stamp}.json`);
  rmSync(db, { force: true });
  const dumped = dumpDatabase(db);   // SQLite : VACUUM INTO + integrity_check ; PostgreSQL / MySQL : pg_dump / mysqldump (vérifié avant de continuer)
  const integ = dumped.integrity;
  if (!dumped.ok) { rmSync(db, { force: true }); throw new Error("La copie de la base est corrompue (" + (dumped.detail || integ) + ")."); }
  execFileSync("tar", ["czf", tar, "-C", ROOT, ...["posts", "pages", "media", "files", "config"].filter((p) => existsSync(join(ROOT, p)))]);
  execFileSync("tar", ["tzf", tar], { stdio: "ignore" });
  const extra = ["secrets.json", "affiliate-secrets.json", "edge-secrets.json", "waf/lists.json"].filter((p) => existsSync(join(DATA, p)));
  // Avec PostgreSQL / MySQL, le module de monétisation garde son propre petit fichier SQLite : copie cohérente jointe aux extras.
  let affSnap = null;
  if (dbConfig().dialect !== "sqlite" && existsSync(join(DATA, "affiliate.db"))) {
    affSnap = join(DIR, `.aff-${stamp}.db`); rmSync(affSnap, { force: true });
    const a = new DatabaseSync(join(DATA, "affiliate.db")); try { a.prepare("VACUUM INTO ?").run(affSnap); } finally { a.close(); }
  }
  if (extra.length || affSnap) {
    const stage = join(DIR, `.stage-${stamp}`); rmSync(stage, { recursive: true, force: true }); mkdirSync(stage, { mode: 0o700 });
    try {
      if (affSnap) renameSync(affSnap, join(stage, "affiliate.db"));
      execFileSync("tar", ["czf", ext, "-C", DATA, ...extra, "-C", stage, ...(affSnap ? ["affiliate.db"] : [])]); execFileSync("tar", ["tzf", ext], { stdio: "ignore" });
    } finally { rmSync(stage, { recursive: true, force: true }); }
  }
  const files = [db, tar, ...(extra.length || affSnap ? [ext] : [])];
  writeJson(man, { date: stamp, created: new Date().toISOString(), integrity: integ, files: files.map((f) => ({ name: f.split("/").pop(), size: statSync(f).size, sha256: sha(f) })) });
  for (const f of [...files, man]) chmodSync(f, 0o600);
  return { date: stamp, files: [...files, man].map((f) => ({ name: f.split("/").pop(), path: f, size: statSync(f).size })) };
}

// Chiffrement AES-256-GCM (format BKP1, déchiffrable avec scripts/decrypt-backup.mjs). Les manifestes (noms, tailles, empreintes) restent en clair.
export function encryptFile(file, pass) {
  const size = statSync(file).size; if (size > 1.5e9) throw new Error("Fichier trop volumineux pour le chiffrement en mémoire (1,5 Go).");
  mkdirSync(ENC, { recursive: true, mode: 0o700 });
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv), body = Buffer.concat([c.update(readFileSync(file)), c.final()]);
  const out = join(ENC, file.split("/").pop() + ".enc"); writeFileSync(out, Buffer.concat([Buffer.from("BKP1"), salt, iv, c.getAuthTag(), body]), { mode: 0o600 });
  return out;
}
export function decryptFile(inp, outp, pass) {
  const b = readFileSync(inp); if (b.subarray(0, 4).toString() !== "BKP1") throw new Error("Format inconnu.");
  const d = createDecipheriv("aes-256-gcm", scryptSync(pass, b.subarray(4, 20), 32), b.subarray(20, 32)); d.setAuthTag(b.subarray(32, 48));
  try { writeFileSync(outp, Buffer.concat([d.update(b.subarray(48)), d.final()]), { mode: 0o600 }); } catch { throw new Error("Phrase de chiffrement incorrecte ou fichier altéré."); }
}

// Seuls les fichiers produits par ce moteur sont lus, comptés et supprimés sur une destination (le dossier peut contenir autre chose)
export const isOurs = (n) => /^(blog|content|extras)-\d{4}-\d{2}-\d{2}\.(db|tar\.gz)\.enc$/.test(n) || /^manifest-\d{4}-\d{2}-\d{2}\.json$/.test(n);
export const remoteName = (f) => (f.startsWith("manifest-") ? f : f + ".enc");
// Envoi d'un jeu vers une destination : upload, contrôle des tailles, rétention distante. Retourne { ok, msg, count }.
export async function pushTarget(t, set, pass) {
  const t0 = Date.now();
  try {
    for (const f of set.files) if (!f.name.startsWith("manifest-")) encryptFile(f.path, pass);
    for (const f of set.files) await remotes.upload(t, f.name.startsWith("manifest-") ? f.path : join(ENC, f.name + ".enc"), remoteName(f.name));
    const listed = (await remotes.list(t)).filter((x) => isOurs(x.Name)), bad = [];
    for (const f of set.files) { const want = f.name.startsWith("manifest-") ? statSync(f.path).size : statSync(join(ENC, f.name + ".enc")).size, got = listed.find((x) => x.Name === remoteName(f.name)); if (!got || got.Size !== want) bad.push(f.name); }
    if (bad.length) throw new Error("Contrôle de taille échoué après envoi : " + bad.join(", "));
    const k = { ...DEFAULT_KEEP(), ...(t.keep || {}) }, dates = listed.map((x) => dateOf(x.Name)).filter(Boolean), { remove } = prune(dates, k);
    const del = listed.filter((x) => remove.includes(dateOf(x.Name))).map((x) => x.Name);
    if (del.length) await remotes.remove(t, del);
    return { ok: true, msg: `${set.files.length} fichier(s) envoyés et vérifiés${del.length ? `, ${remove.length} ancienne(s) sauvegarde(s) supprimée(s)` : ""}.`, count: new Set(dates.filter((d) => !remove.includes(d))).size, ms: Date.now() - t0 };
  } catch (e) { return { ok: false, msg: String(e.message).slice(0, 240), ms: Date.now() - t0 }; }
}

// Exécution complète. opts.only = id d'une destination ; opts.force = ignore la fréquence.
export async function runAll({ only = "", force = false, now = new Date() } = {}) {
  let fd; try { fd = openSync(LOCK, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600); } catch { if (isRunning()) return { ok: false, msg: "Une sauvegarde est déjà en cours." }; rmSync(LOCK, { force: true }); fd = openSync(LOCK, "wx", 0o600); }
  writeSync(fd, String(process.pid));
  const t0 = Date.now(), cfg = getBackup(), out = { at: new Date().toISOString(), ok: true, targets: {}, running: false };
  try {
    const set = createLocalSet(now.toISOString().slice(0, 10));
    out.set = set.date; out.files = set.files.map((f) => ({ name: f.name, size: f.size })); out.bytes = set.files.reduce((a, f) => a + f.size, 0);
    out.pruned = pruneLocal(cfg.local);
    const pass = process.env.BACKUP_PASSPHRASE || "", weeklyDay = now.getUTCDay() === 0;
    for (const t of cfg.targets) {
      if (!t.enabled || (only && t.id !== only)) continue;
      if (!force && !only && cfg.frequency === "weekly" && !weeklyDay) { out.targets[t.id] = { ok: true, skipped: true, msg: "Envoi hebdomadaire : prochain dimanche." }; continue; }
      if (pass.length < 16) { out.targets[t.id] = { ok: false, msg: "BACKUP_PASSPHRASE absente ou trop courte (16 caractères) : l'envoi chiffré est impossible." }; continue; }
      out.targets[t.id] = { ...(await pushTarget(t, set, pass)), at: new Date().toISOString() };
    }
    out.ok = Object.values(out.targets).every((x) => x.ok);
  } catch (e) { out.ok = false; out.error = String(e.message).slice(0, 300); }
  finally { closeSync(fd); rmSync(LOCK, { force: true }); }
  out.ms = Date.now() - t0; writeJson(STATUS, out);
  try { for (const f of readdirSync(ENC)) if (Date.now() - statSync(join(ENC, f)).mtimeMs > 2 * 86400_000) rmSync(join(ENC, f), { force: true }); } catch { /* dossier absent */ }
  // Chaque destination mémorise son dernier résultat (le statut global est remplacé à chaque exécution)
  const prev = readJson(STATUS + ".targets", {}); for (const [id, r] of Object.entries(out.targets)) if (!r.skipped) prev[id] = { ...r, at: out.at }; writeJson(STATUS + ".targets", prev);
  writeJson(HISTORY, [{ at: out.at, ok: out.ok, set: out.set, bytes: out.bytes, ms: out.ms, error: out.error, targets: Object.fromEntries(Object.entries(out.targets).map(([k, v]) => [k, { ok: v.ok, msg: v.msg }])) }, ...history()].slice(0, 60));
  return out;
}
export const targetStatus = () => readJson(STATUS + ".targets", {});

// Vérification de restauration : relit la dernière sauvegarde, la déchiffre si elle est distante, contrôle l'empreinte et l'intégrité SQLite.
export async function verifyRestore(target) {
  const os = await import("node:os"), tmp = join(os.tmpdir(), "blogv-" + randomBytes(4).toString("hex")); mkdirSync(tmp, { mode: 0o700 });
  try {
    let dbPath, man;
    if (!target) {
      const s = listLocal()[0]; if (!s) throw new Error("Aucune sauvegarde locale.");
      dbPath = join(DIR, `blog-${s.date}.db`); man = readJson(join(DIR, `manifest-${s.date}.json`), null);
      if (!existsSync(dbPath)) throw new Error("Fichier de base absent du dernier jeu.");
    } else {
      const pass = process.env.BACKUP_PASSPHRASE || ""; if (pass.length < 16) throw new Error("BACKUP_PASSPHRASE absente : impossible de déchiffrer.");
      const l = (await remotes.list(target)).map((x) => x.Name).filter(isOurs), dates = [...new Set(l.map(dateOf).filter(Boolean))].sort(), d = dates.at(-1); if (!d) throw new Error("Aucune sauvegarde sur la destination.");
      await remotes.download(target, `blog-${d}.db.enc`, join(tmp, "db.enc")); decryptFile(join(tmp, "db.enc"), join(tmp, "blog.db"), pass); dbPath = join(tmp, "blog.db");
      if (l.includes(`manifest-${d}.json`)) { await remotes.download(target, `manifest-${d}.json`, join(tmp, "m.json")); man = readJson(join(tmp, "m.json"), null); }
    }
    const want = man?.files?.find((f) => f.name.startsWith("blog-"))?.sha256;
    if (want && want !== sha(dbPath)) throw new Error("Empreinte SHA-256 différente de celle du manifeste : fichier altéré ou incomplet.");
    const v = verifyDumpFile(dbPath);   // fichier SQLite (integrity_check) ou export SQL de PostgreSQL / MySQL (fin de fichier, tables)
    if (!v.ok) throw new Error(v.kind === "sqlite" ? "integrity_check : " + v.integrity : "export SQL : " + v.detail);
    return { ok: true, msg: `Restauration vérifiée : base lisible (${v.tables} tables, ${v.kind === "sqlite" ? "integrity_check ok" : "export SQL complet"})${want ? ", empreinte conforme" : ", sans manifeste"}.`, date: man?.date };
  } catch (e) { return { ok: false, msg: String(e.message).slice(0, 240) }; }
  finally { rmSync(tmp, { recursive: true, force: true }); }
}
