// Parcours documenté « essai sur votre ordinateur » : assistant d'installation, puis serveur, puis premières pages.
// Non couvert : « git clone » et « npm ci » (réseau) ; les dépendances du dépôt sont réutilisées.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, symlinkSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("installation locale → blog servi et page de connexion", async (t) => {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "mdcms-first-")));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(ROOT, copy, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git|\.github|data|dist|releases|\.env(?!\.example)[^\\/]*)$/.test(s) });
  symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules"));
  const port = await new Promise((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }), site = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  for (const k of ["APP_KEY", "SITE_URL", "PORT", "DATA_DIR", "DATABASE_URL", "SERVE_STATIC", "SMTP_USER", "SMTP_TOKEN", "ADMIN_NOTIFY"]) delete env[k];
  const out = execFileSync(process.execPath, ["--no-warnings", "scripts/install.mjs", "--mode", "local", "--url", site, "--port", String(port), "--email", "moi@example.com", "--yes"], { cwd: copy, env, encoding: "utf8" });
  assert.match(out, /Installation terminée/);
  assert.match(out, /Mot de passe temporaire/);
  const child = spawn(process.execPath, ["--no-warnings", "server/server.mjs"], { cwd: copy, env }); let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d)); t.after(() => child.kill("SIGKILL"));
  for (let i = 0; i < 100 && !/en écoute/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(log, /en écoute/, log);
  const home = await fetch(site + "/"); assert.equal(home.status, 200); assert.match(await home.text(), /<html/);
  const login = await fetch(site + "/admin/login"); assert.equal(login.status, 200); assert.match(await login.text(), /password/);
});
