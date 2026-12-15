// Destinations distantes via rclone (FTP, SFTP, S3, WebDAV, Google Drive, OneDrive, pCloud) : un seul outil éprouvé, une seule logique.
// La configuration rclone est écrite dans un dossier temporaire (0700, fichier 0600) supprimé juste après ; aucun secret en ligne de commande.
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { getSecret, setSecret, parseSection } from "./config.mjs";
import { nativeDriver } from "./drivers.mjs";

const run = promisify(execFile), BIN = () => process.env.RCLONE_BIN || "rclone";
const oneLine = (s) => String(s).replace(/[\r\n]+/g, " ");

// Ce que cet hébergement permet : rclone est facultatif (SFTP, Google Drive, OneDrive) ; les pilotes natifs fonctionnent partout.
export async function capabilities() { const rc = await rcloneVersion(); return { rclone: rc, native: true }; }
export async function rcloneVersion() {
  try { const { stdout } = await run(BIN(), ["version"], { timeout: 10000 }); return (stdout.match(/rclone v?([\w.+-]+)/) || [])[1] || "inconnue"; } catch { return null; }
}
async function obscure(plain) {
  return new Promise((resolve, reject) => {
    const p = execFile(BIN(), ["obscure", "-"], { timeout: 10000 }, (e, out) => (e ? reject(new Error("rclone obscure a échoué")) : resolve(out.trim())));
    p.stdin.end(plain);
  });
}
const remotePath = (t) => (t.type === "s3" ? [t.bucket, t.path].filter(Boolean).join("/") : t.path || "");

export async function buildConfig(t, dir) {
  const L = ["[t]", `type = ${t.type}`];
  const add = (k, v) => { if (v !== undefined && v !== "") L.push(`${k} = ${oneLine(v)}`); };
  if (t.type === "sftp") {
    add("host", t.host); add("port", t.port || 22); add("user", t.user);
    const pass = getSecret(t.id, "pass"), key = getSecret(t.id, "key");
    if (pass) add("pass", await obscure(pass));
    if (key) add("key_pem", key.replace(/\r/g, "").trim().replace(/\n/g, "\\n"));
    if (!t.hostKeys?.length) throw new Error("Empreinte du serveur non enregistrée : enregistrez-la d'abord (protection contre l'usurpation).");
    writeFileSync(join(dir, "known_hosts"), t.hostKeys.join("\n") + "\n", { mode: 0o600 }); add("known_hosts_file", join(dir, "known_hosts"));
    add("set_modtime", "false");
  } else if (t.type === "ftp") {
    add("host", t.host); add("port", t.port || 21); add("user", t.user); add("pass", await obscure(getSecret(t.id, "pass")));
    if (t.tls !== false) add("explicit_tls", "true");
  } else if (t.type === "s3") {
    add("provider", t.s3provider || "AWS"); add("access_key_id", getSecret(t.id, "accessKey")); add("secret_access_key", getSecret(t.id, "secretKey"));
    add("region", t.region); add("endpoint", t.endpoint); add("no_check_bucket", "true"); add("env_auth", "false");
  } else if (t.type === "webdav") {
    add("url", t.url); add("vendor", t.vendor || "other"); add("user", t.user); add("pass", await obscure(getSecret(t.id, "pass")));
  } else {
    const { values } = parseSection(getSecret(t.id, "section"), t.type);
    for (const [k, v] of Object.entries(values)) if (k !== "type") add(k, v);
  }
  const file = join(dir, "rclone.conf"); writeFileSync(file, L.join("\n") + "\n", { mode: 0o600 });
  return file;
}

// Exécute fn({ rc(args), remote }) avec une configuration temporaire ; réenregistre (chiffré) un jeton OAuth renouvelé par rclone.
export async function withRemote(t, fn) {
  const dir = mkdtempSync(join(tmpdir(), "blogrc-")); let conf;
  try {
    conf = await buildConfig(t, dir);
    const base = remotePath(t), remote = `t:${base}`;
    const rc = async (args, o = {}) => { try { return (await run(BIN(), ["--config", conf, "--retries", o.fast ? "1" : "2", "--low-level-retries", o.fast ? "1" : "3", "--contimeout", o.fast ? "8s" : "20s", "--timeout", o.fast ? "15s" : "60s", ...args], { timeout: o.timeout || 600_000, maxBuffer: 20e6, env: { PATH: process.env.PATH, HOME: dir } })).stdout; } catch (e) { throw new Error(clean(e)); } };
    return await fn({ rc, remote });
  } finally {
    try { if (conf && TYPES_OAUTH.has(t.type)) saveToken(t, conf); } catch { /* jeton inchangé */ }
    rmSync(dir, { recursive: true, force: true });
  }
}
const TYPES_OAUTH = new Set(["drive", "onedrive", "pcloud"]);
function saveToken(t, conf) {
  const txt = readFileSync(conf, "utf8"), m = txt.match(/^token = (.+)$/m); if (!m) return;
  const cur = getSecret(t.id, "section");
  if (cur && !cur.includes(m[1])) setSecret(t.id, "section", cur.replace(/^token\s*=.*$/m, () => `token = ${m[1]}`));
}
// Message d'erreur lisible, sans secret ni chemin interne
function clean(e) {
  if (e && e.code === "ENOENT") return "rclone n'est pas installé sur ce serveur : cette destination n'est pas disponible ici.";
  const m = String(e.stderr || e.message || e).split("\n").filter((l) => /(ERROR|Failed|error|NOTICE|couldn't|permission|denied|refused|timeout|no such)/i.test(l)).pop() || String(e.message || e).split("\n")[0];
  return oneLine(m).replace(/^\d{4}\/\d{2}\/\d{2} [\d:]+ (ERROR|NOTICE|Failed) ?:? ?/i, "").replace(/\/tmp\/blogrc-\w+/g, "…").slice(0, 220);
}

export const list = (t) => nativeDriver(t)?.list() ?? withRemote(t, async ({ rc, remote }) => {
  try { return JSON.parse(await rc(["lsjson", "--files-only", remote], { timeout: 120_000 })); } catch (e) { if (/directory not found|object not found|doesn't exist|does not exist/i.test(e.message)) return []; throw e; }
});
export const upload = (t, file, name) => nativeDriver(t)?.put(file, name) ?? withRemote(t, async ({ rc, remote }) => { await rc(["mkdir", remote], { timeout: 60_000 }); await rc(["copyto", file, `${remote}/${name}`]); });
export const remove = (t, names) => nativeDriver(t)?.del(names) ?? withRemote(t, async ({ rc, remote }) => { for (const n of names) await rc(["deletefile", `${remote}/${n}`], { timeout: 120_000 }); });
export const download = (t, name, dest) => nativeDriver(t)?.get(name, dest) ?? withRemote(t, async ({ rc, remote }) => { mkdirSync(join(dest, ".."), { recursive: true }); await rc(["copyto", `${remote}/${name}`, dest]); });

// Test complet : connexion, écriture, lecture, comparaison, suppression d'un petit fichier ; espace libre si le service l'indique.
export async function test(t) {
  const t0 = Date.now(), name = `.blog-test-${Date.now()}.txt`, body = `test ${new Date().toISOString()}`;
  const dir = mkdtempSync(join(tmpdir(), "blogt-")), src = join(dir, "a.txt"), back = join(dir, "b.txt");
  try {
    writeFileSync(src, body);
    const nd = nativeDriver(t);
    if (nd) {
      await nd.put(src, name); const l = await nd.list(), got = l.find((x) => x.Name === name);
      if (!got || got.Size !== Buffer.byteLength(body)) { await nd.del([name]).catch(() => {}); throw new Error("Le fichier écrit n'est pas retrouvé avec la bonne taille."); }
      await nd.get(name, back); const ok = readFileSync(back, "utf8") === body; await nd.del([name]);
      if (!ok) throw new Error("Le fichier relu est différent du fichier écrit.");
      return { ok: true, ms: Date.now() - t0, free: null, msg: "Connexion, écriture, lecture et suppression réussies." };
    }
    return await withRemote(t, async ({ rc, remote }) => {
      await rc(["mkdir", remote], { timeout: 22_000, fast: true });
      await rc(["copyto", src, `${remote}/${name}`], { timeout: 22_000, fast: true });
      await rc(["copyto", `${remote}/${name}`, back], { timeout: 22_000, fast: true });
      const ok = readFileSync(back, "utf8") === body;
      await rc(["deletefile", `${remote}/${name}`], { timeout: 22_000, fast: true });
      if (!ok) throw new Error("Le fichier relu est différent du fichier écrit.");
      let free = null; try { const a = JSON.parse(await rc(["about", "--json", `t:`], { timeout: 15_000, fast: true })); free = a.free ?? null; } catch { /* non pris en charge */ }
      return { ok: true, ms: Date.now() - t0, free, msg: "Connexion, écriture, lecture et suppression réussies." };
    });
  } catch (e) { return { ok: false, ms: Date.now() - t0, msg: e.message }; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
