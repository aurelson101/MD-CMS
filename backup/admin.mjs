// Rubrique « Sauvegardes » de l'administration (administrateur uniquement).
import { spawn } from "node:child_process";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { esc } from "../lib/markdown.mjs";

// Messages détaillés à usage unique : l'adresse ne contient qu'un identifiant aléatoire, jamais le texte (un lien forgé ne peut pas afficher un message arbitraire)
const NOTES = new Map();
const putNote = (t) => { const id = randomBytes(6).toString("hex"); NOTES.set(id, { t: String(t).slice(0, 300), exp: Date.now() + 120_000 }); for (const [k, v] of NOTES) if (v.exp < Date.now()) NOTES.delete(k); return id; };
const takeNote = (id) => { const n = NOTES.get(id); NOTES.delete(id); return n && n.exp > Date.now() ? n.t : ""; };
import { ROOT } from "../lib/config.mjs";
import { getBackup, patchBackup, TYPES, S3_PROVIDERS, newId, setSecret, hasSecret, dropSecrets, okHost, okPath, okName, okUser, okUrl, parseSection, DEFAULT_KEEP, NEEDS_RCLONE } from "./config.mjs";
import { listLocal, status, history, targetStatus, verifyRestore, isRunning, selfScheduled } from "./run.mjs";
import * as remotes from "./remotes.mjs";
import { pcloudLogin } from "./drivers.mjs";
import { existsSync } from "node:fs";
import { scanHostKeys, validHostKeys } from "./hostkey.mjs";

const TABS = [["", "Vue d'ensemble"], ["dest", "Destinations"], ["retention", "Rétention et rythme"], ["history", "Historique"]];
const OK = { saved: "Réglages enregistrés.", added: "Destination ajoutée : lancez un test.", removed: "Destination supprimée.", started: "Sauvegarde lancée en arrière-plan : actualisez dans une minute.", done: "Action effectuée." };
const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const fdate = (t) => (t ? new Date(t).toLocaleString("fr-FR") : "—");
const size = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + " Go" : n >= 1e6 ? (n / 1e6).toFixed(1) + " Mo" : Math.round(n / 1e3) + " Ko");
const chk = (name, on, label, hint = "") => `<label class="chk"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}> <span>${label}${hint ? `<br><small class="muted">${hint}</small>` : ""}</span></label>`;
const clean = (s, n = 80) => String(s || "").replace(/[\r\n<>"]/g, " ").trim().slice(0, n);

export function createBackupAdmin(D) {
  const { V, send, redirect, gate, ctxOf, csrfOk, badCsrf, readBody, audit } = D;
  const form = (ctx, action, inner, cls = "stack", confirm = "") => `<form method="post" action="/admin/sauvegardes/${action}" class="${cls}"${confirm ? ` data-confirm="${esc(confirm)}"` : ""}>${V.csrfField(ctx.csrf)}${inner}</form>`;
  const base = (title, sub, body, ctx, x = {}) => V.layout(`Sauvegardes — ${title}`, `
<div class="bar"><h1>Sauvegardes</h1></div>
<nav class="row filt" aria-label="Sections">${TABS.map(([k, l]) => `<a class="tabl${k === sub ? " on" : ""}" href="/admin/sauvegardes${k ? "/" + k : ""}"${k === sub ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
${x.ok ? `<p class="flash ok" role="status">${esc(x.ok)}</p>` : ""}${x.err ? `<p class="flash err" role="alert">${esc(x.err)}</p>` : ""}${body}`, { ...ctx, active: "sauvegardes" });
  const keepFields = (k) => `<div class="grid2">${V.field("Dernières sauvegardes", `<input type="number" name="kl" min="0" max="365" value="${k.last}">`, "Nombre minimal conservé")}${V.field("Jours", `<input type="number" name="kd" min="0" max="3650" value="${k.days}">`, "Tout ce qui a moins de N jours")}${V.field("Semaines", `<input type="number" name="kw" min="0" max="520" value="${k.weekly}">`, "La plus récente de chaque semaine")}${V.field("Mois", `<input type="number" name="km" min="0" max="240" value="${k.monthly}">`, "La plus récente de chaque mois")}</div>`;
  const keepOf = (f) => ({ last: clamp(f.kl, 0, 365, 7), days: clamp(f.kd, 0, 3650, 30), weekly: clamp(f.kw, 0, 520, 4), monthly: clamp(f.km, 0, 240, 6) });

  const overview = (ctx, x) => {
    const st = status(), sets = listLocal(), cfg = getBackup(), ts = targetStatus(), env = Boolean((process.env.BACKUP_PASSPHRASE || "").length >= 16);
    const ageH = st ? (Date.now() - Date.parse(st.at)) / 3600_000 : Infinity;
    const level = isRunning() ? "En cours" : !st ? "Aucune" : !st.ok ? "Échec" : ageH > 36 ? "Ancienne" : "OK";
    return base("Vue d'ensemble", "", `
<div class="kpis"><div class="card stat"><span class="muted">Dernière exécution</span><strong>${level}</strong><small class="muted">${st ? fdate(Date.parse(st.at)) : "—"}</small></div>
<div class="card stat"><span class="muted">Jeux locaux</span><strong>${sets.length}</strong><small class="muted">${size(sets.reduce((a, s) => a + s.bytes, 0))} sur le disque</small></div>
<div class="card stat"><span class="muted">Destinations actives</span><strong>${cfg.targets.filter((t) => t.enabled).length}</strong><small class="muted">sur ${cfg.targets.length}</small></div>
<div class="card stat"><span class="muted">Chiffrement</span><strong>${env ? "Actif" : "Absent"}</strong><small class="muted">${env ? "AES-256-GCM avant tout envoi" : "BACKUP_PASSPHRASE manquante"}</small></div></div>
${st && !st.ok ? `<p class="flash err" role="alert">Dernière exécution en échec : ${esc(st.error || Object.values(st.targets || {}).find((t) => !t.ok)?.msg || "voir l'historique")}</p>` : ""}
${!env && cfg.targets.some((t) => t.enabled) ? `<p class="flash err" role="alert">BACKUP_PASSPHRASE (16 caractères minimum) est absente du fichier .env : aucun envoi distant n'est possible.</p>` : ""}
<div class="card tight"><h2>Comment ça marche</h2><p class="muted">Chaque nuit (vers 3 h 15), le blog crée un <strong>jeu</strong> : copie cohérente de la base de données, archive des articles, pages, médias et réglages, archive des secrets chiffrés, et un manifeste d'empreintes SHA-256. La copie de la base est contrôlée (<code>integrity_check</code>) et les archives sont relues. Le jeu est conservé <strong>sur le disque</strong> (destination par défaut), puis envoyé <strong>chiffré</strong> à chaque destination activée, qui applique sa propre rétention.</p></div>
<div class="card tight"><h2>Planification</h2><p class="muted">${selfScheduled(cfg) ? "<strong>Automatique par l'application</strong> : ce serveur n'a pas de minuterie système, le blog lance donc lui-même la sauvegarde une fois par jour (après 3 h), tant qu'il est en marche. Vous pouvez aussi utiliser une tâche planifiée (cron) de votre hébergeur : <code>node scripts/backup.mjs</code>, puis choisir « externe » dans « Rétention et rythme »." : "<strong>Minuterie système</strong> (systemd, vers 3 h 15) : rien à configurer."}</p></div>
<div class="card tight"><h2>Actions</h2><div class="row start">${form(ctx, "run", `<button class="btn">Sauvegarder maintenant</button>`, "inl")}${form(ctx, "verify-local", `<button class="btn ghost">Vérifier la dernière sauvegarde locale</button>`, "inl")}</div></div>
<div class="card tight"><h2>Jeux sur le disque</h2><table class="tbl wide"><thead><tr><th>Date</th><th>Fichiers</th><th>Taille</th></tr></thead><tbody>${sets.slice(0, 20).map((s) => `<tr><td data-l="Date">${esc(s.date)}</td><td data-l="Fichiers">${s.files.length}</td><td data-l="Taille">${size(s.bytes)}</td></tr>`).join("") || '<tr><td colspan="3" class="muted">Aucune sauvegarde.</td></tr>'}</tbody></table></div>
<div class="card tight"><h2>Destinations</h2>${cfg.targets.map((t) => `<p><strong>${esc(t.name)}</strong> (${esc(TYPES[t.type]?.label || t.type)}) — ${t.enabled ? "active" : "désactivée"} — ${ts[t.id] ? `${ts[t.id].ok ? "✔" : "✘"} ${esc(ts[t.id].msg)} <small class="muted">${fdate(Date.parse(ts[t.id].at))}</small>` : "jamais exécutée"}</p>`).join("") || '<p class="muted">Aucune destination distante : seule la copie sur le disque du serveur existe. En cas de perte du serveur, elle disparaît aussi. Ajoutez une destination.</p>'}</div>`, ctx, x);
  };

  const NATIVE_TYPES = ["pcloud", "ftp", "s3", "webdav"], ADV_TYPES = ["sftp", "drive", "onedrive"];
  const HINT = { pcloud: "Le plus simple : votre e-mail et mot de passe pCloud, une seule fois.", ftp: "Le choix classique d'un hébergement mutualisé (OVH, o2switch, IONOS, Hostinger…) : les identifiants FTP de votre espace.", s3: "Amazon S3, Scaleway, OVH, Wasabi, Cloudflare R2, Backblaze B2…", webdav: "Nextcloud, ownCloud, kDrive (Infomaniak), HiDrive (IONOS), Koofr…", sftp: "Connexion SSH par fichiers : nécessite rclone sur le serveur.", drive: "Nécessite rclone sur le serveur et une autorisation faite sur votre ordinateur.", onedrive: "Nécessite rclone sur le serveur et une autorisation faite sur votre ordinateur." };
  const LABEL = { pcloud: "pCloud", ftp: "FTP / FTPS (hébergement mutualisé)", s3: "S3 (stockage objet)", webdav: "WebDAV (Nextcloud, kDrive, HiDrive…)", sftp: "SFTP (SSH)", drive: "Google Drive", onedrive: "Microsoft OneDrive" };
  const typeForm = (ctx, type) => {
    const f = (l, n, extra = "", h = "") => V.field(l, `<input name="${n}" ${extra} autocomplete="off" spellcheck="false">`, h);
    const common = `<input type="hidden" name="type" value="${type}">${f("Nom de cette destination", "name", 'required maxlength="40" placeholder="Ma sauvegarde"')}`;
    const folder = f("Dossier de destination", "path", 'maxlength="100" value="sauvegardes/blog"', "Créé automatiquement s'il n'existe pas.");
    const body = {
      pcloud: `${V.field("Région de votre compte", `<select name="region"><option value="eu">Europe (compte créé sur pcloud.com en Europe)</option><option value="us">États-Unis</option></select>`, "En cas d'échec de connexion, essayez l'autre région.")}${f("E-mail pCloud", "email", 'type="email" required maxlength="120"')}${V.field("Mot de passe pCloud", `<input type="password" name="pass" required autocomplete="new-password">`, "Utilisé UNE fois pour obtenir une clé d'accès ; le mot de passe n'est pas conservé. Compte avec double authentification : utilisez plutôt WebDAV.")}${folder}`,
      ftp: `<div class="grid2">${f("Serveur FTP", "host", 'required maxlength="253" placeholder="ftp.mon-hebergeur.fr"')}${f("Port (vide = automatique)", "port", 'type="number" min="1" max="65535"')}</div>${V.field("Chiffrement", `<select name="mode"><option value="explicit">FTPS explicite, port 21 (recommandé)</option><option value="implicit">FTPS implicite, port 990</option><option value="plain">FTP simple, NON chiffré (déconseillé)</option></select>`)}<div class="grid2">${f("Identifiant", "user", 'required maxlength="80"')}${V.field("Mot de passe", `<input type="password" name="pass" required autocomplete="new-password">`)}</div>${folder}${chk("insecure", false, "Mon hébergeur utilise un certificat que le navigateur ne reconnaît pas", "À cocher seulement si le test échoue avec une erreur de certificat (fréquent en mutualisé : le certificat est au nom de l'hébergeur). La connexion reste chiffrée mais le serveur n'est plus authentifié.")}`,
      s3: `<div class="grid2">${f("Bucket", "bucket", 'required maxlength="63" placeholder="mon-bucket"')}${V.field("Service", `<select name="s3provider">${Object.entries(S3_PROVIDERS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>`)}</div><div class="grid2">${f("Région", "region", 'maxlength="30" placeholder="eu-west-3"', "Exactement celle du bucket.")}${f("Adresse du service (sauf Amazon)", "endpoint", 'maxlength="150" placeholder="https://s3.fr-par.scw.cloud"', "Fournie par votre hébergeur de stockage.")}</div><div class="grid2">${f("Access key ID", "accessKey", 'required maxlength="100"')}${V.field("Secret access key", `<input type="password" name="secretKey" required autocomplete="new-password">`, "Créez une clé dédiée limitée à ce seul bucket.")}</div>${f("Dossier dans le bucket", "path", 'maxlength="100" value="blog"')}`,
      webdav: `<div class="grid2">${f("Adresse WebDAV (https)", "url", 'required maxlength="200" placeholder="https://cloud.exemple.fr/remote.php/dav/files/moi"')}${f("Identifiant", "user", 'required maxlength="80"')}</div>${V.field("Mot de passe d'application", `<input type="password" name="pass" required autocomplete="new-password">`, "Créez-en un dédié dans les paramètres de sécurité de votre service plutôt que d'utiliser votre mot de passe principal.")}${folder}${chk("insecure", false, "Certificat non reconnu (auto-signé)", "À cocher seulement si le test échoue avec une erreur de certificat.")}`,
      sftp: `<div class="grid2">${f("Serveur", "host", 'required maxlength="253"')}${f("Port", "port", 'type="number" min="1" max="65535" value="22"')}${f("Identifiant", "user", 'required maxlength="80"')}${folder}</div>${V.field("Mot de passe", `<input type="password" name="pass" autocomplete="new-password">`)}${V.field("ou clé privée (PEM, sans phrase secrète)", `<textarea name="key" rows="4" class="mono" maxlength="6000" spellcheck="false"></textarea>`, "Après l'ajout, enregistrez l'empreinte du serveur (protection contre l'usurpation).")}`,
    }[type] || `${folder}${V.field("Section rclone", `<textarea name="section" rows="7" class="mono" required maxlength="8000" spellcheck="false" placeholder="[remote]\ntype = ${type}\ntoken = {...}"></textarea>`, `Sur votre ordinateur : installez rclone, lancez <code>rclone config</code> (remote de type « ${type} », connexion dans le navigateur), puis <code>rclone config show</code> et collez ici la section du remote. Le jeton est stocké chiffré et renouvelé automatiquement.`)}`;
    return form(ctx, "dest-add", `${common}${body}<button class="btn">Tester et ajouter</button><p class="muted">La destination n'est enregistrée que si le test (écriture, lecture, suppression d'un petit fichier) réussit.</p>`);
  };

  const dest = async (ctx, x) => {
    const cfg = getBackup(), ts = targetStatus(), caps = await remotes.capabilities();
    return base("Destinations", "dest", `
<p class="muted">Vos sauvegardes sont toujours gardées sur le disque du serveur, et — si vous ajoutez une destination — copiées <strong>chiffrées</strong> chez un second endroit (indispensable : une copie sur le même serveur disparaît avec lui). Le fournisseur ne voit que des fichiers illisibles.</p>
${cfg.targets.map((t) => {
      const s = ts[t.id], k = { ...DEFAULT_KEEP(), ...(t.keep || {}) }, off = NEEDS_RCLONE.has(t.type) && !caps.rclone;
      return `<div class="card tight"><h2>${esc(t.name)} <small class="muted">${esc(LABEL[t.type] || t.type)}</small></h2>
<p>${t.enabled ? '<span class="pill ok">Active</span>' : '<span class="pill warn">Désactivée</span>'} ${s ? `${s.ok ? "✔" : "✘"} ${esc(s.msg)} <small class="muted">${fdate(Date.parse(s.at))}</small>` : '<small class="muted">Jamais exécutée</small>'}</p>
${off ? `<p class="flash err">rclone n'est pas installé sur ce serveur : cette destination ne peut pas fonctionner. Remplacez-la par FTP, S3, WebDAV ou pCloud.</p>` : ""}
<p class="muted">${esc([t.host && `${t.host}${t.port ? ":" + t.port : ""}`, t.bucket && `bucket ${t.bucket}`, t.url, t.path && `/${t.path}`].filter(Boolean).join(" · "))}</p>
${t.type === "sftp" ? `<p class="muted">Empreinte du serveur : ${t.hostKeys?.length ? `enregistrée (${t.hostKeys.length} clé(s))` : "<strong>non enregistrée</strong> — la destination ne fonctionnera pas."}</p>${form(ctx, "dest-pin", `<input type="hidden" name="id" value="${t.id}"><button class="btn ghost sm">${t.hostKeys?.length ? "Relire" : "Lire"} l'empreinte du serveur</button>`, "inl")}` : ""}
<div class="row start">${["dest-test:Tester", "dest-run:Envoyer maintenant", "dest-verify:Vérifier la restauration"].map((a) => form(ctx, a.split(":")[0], `<input type="hidden" name="id" value="${t.id}"><button class="btn ghost sm">${a.split(":")[1]}</button>`, "inl")).join("")}${form(ctx, "dest-toggle", `<input type="hidden" name="id" value="${t.id}"><button class="btn ghost sm">${t.enabled ? "Désactiver" : "Activer"}</button>`, "inl")}${form(ctx, "dest-del", `<input type="hidden" name="id" value="${t.id}"><button class="btn ghost sm">Supprimer</button>`, "inl", "Supprimer cette destination ? Les fichiers déjà envoyés restent chez le fournisseur.")}</div>
<details><summary>Combien de sauvegardes garder ici ?</summary>${form(ctx, "dest-keep", `<input type="hidden" name="id" value="${t.id}">${keepFields(k)}<button class="btn ghost sm">Enregistrer</button>`)}</details></div>`;
    }).join("") || '<div class="card tight"><p class="flash err" role="status">Aucune copie hors du serveur pour l\'instant : en cas de perte du serveur, vos sauvegardes disparaissent avec lui. Ajoutez une destination ci-dessous.</p></div>'}
<div class="card tight"><h2>Ajouter une destination</h2>
${NATIVE_TYPES.map((t) => `<details><summary><strong>${esc(LABEL[t])}</strong> — <span class="muted">${esc(HINT[t])}</span></summary>${typeForm(ctx, t)}</details>`).join("")}
<h3>Autres (nécessitent rclone)</h3>
${caps.rclone ? ADV_TYPES.map((t) => `<details><summary><strong>${esc(LABEL[t])}</strong> — <span class="muted">${esc(HINT[t])}</span></summary>${typeForm(ctx, t)}</details>`).join("") : `<p class="muted">SFTP, Google Drive et OneDrive utilisent le programme libre <code>rclone</code>, qui n'est pas installé sur cet hébergement. Ils sont donc indisponibles ici ; FTP, S3, WebDAV et pCloud fonctionnent partout.</p>`}</div>`, ctx, x);
  };

  const retention = (ctx, x) => {
    const c = getBackup();
    return base("Rétention et rythme", "retention", form(ctx, "ret-save", `<div class="card tight"><h2>Sur le disque du serveur</h2><p class="muted">Une sauvegarde est conservée si elle répond à <strong>au moins un</strong> critère. La plus récente n'est jamais supprimée.</p>${keepFields({ last: c.local.keepLast, days: c.local.keepDays, weekly: c.local.keepWeekly, monthly: c.local.keepMonthly })}
<h2>Rythme des envois distants</h2>${V.field("Fréquence", `<select name="frequency"><option value="daily"${c.frequency === "daily" ? " selected" : ""}>Chaque nuit</option><option value="weekly"${c.frequency === "weekly" ? " selected" : ""}>Le dimanche</option></select>`, "La copie locale reste quotidienne.")}
${V.field("Déclenchement de la sauvegarde quotidienne", `<select name="schedule"><option value="auto"${c.schedule === "auto" ? " selected" : ""}>Automatique (recommandé)</option><option value="app"${c.schedule === "app" ? " selected" : ""}>Par l'application elle-même</option><option value="external"${c.schedule === "external" ? " selected" : ""}>Externe : systemd ou tâche cron de mon hébergeur</option></select>`, "Automatique : l'application s'en charge seulement si le serveur n'a pas de minuterie système.")}
${chk("alert", c.alertOnFailure, "M'écrire en cas d'échec")}<button class="btn">Enregistrer</button></div>`), ctx, x);
  };

  const hist = (ctx, x) => base("Historique", "history", `<table class="tbl wide"><thead><tr><th>Date</th><th>Résultat</th><th>Jeu</th><th>Taille</th><th>Durée</th><th>Détail</th></tr></thead><tbody>${history().map((h) => `<tr><td data-l="Date">${fdate(Date.parse(h.at))}</td><td data-l="Résultat"><span class="pill ${h.ok ? "ok" : "warn"}">${h.ok ? "OK" : "Échec"}</span></td><td data-l="Jeu">${esc(h.set || "—")}</td><td data-l="Taille">${h.bytes ? size(h.bytes) : "—"}</td><td data-l="Durée">${h.ms ? Math.round(h.ms / 1000) + " s" : "—"}</td><td data-l="Détail">${esc(h.error || Object.values(h.targets || {}).map((t) => (t.ok ? "✔ " : "✘ ") + t.msg).join(" · ") || "")}</td></tr>`).join("") || '<tr><td colspan="6" class="muted">Aucun historique.</td></tr>'}</tbody></table>`, ctx, x);

  const find = (id) => getBackup().targets.find((t) => t.id === String(id));
  const detach = (args) => { const c = spawn(process.execPath, ["--no-warnings", join(ROOT, "scripts", "backup.mjs"), ...args], { cwd: ROOT, detached: true, stdio: "ignore" }); c.unref(); };

  async function act(sub, f, s, req) {
    switch (sub) {
      case "run": await audit(s.user.id, "backup_run", req); detach(["--now"]); return { ok: "started" };
      case "verify-local": { const r = await verifyRestore(null); return r.ok ? { ok: "done", note: r.msg } : { err: r.msg }; }
      case "ret-save": patchBackup((c) => { const k = keepOf(f); c.local = { keepLast: k.last, keepDays: k.days, keepWeekly: k.weekly, keepMonthly: k.monthly }; c.frequency = f.frequency === "weekly" ? "weekly" : "daily"; c.alertOnFailure = f.alert === "1"; c.schedule = ["auto", "app", "external"].includes(f.schedule) ? f.schedule : "auto"; }); await audit(s.user.id, "backup_retention", req); return { ok: "saved" };
      case "dest-add": {
        const type = TYPES[f.type] ? f.type : null; if (!type) return { err: "Type inconnu." };
        if (NEEDS_RCLONE.has(type) && !(await remotes.capabilities()).rclone) return { err: "rclone n'est pas installé sur cet hébergement : choisissez FTP, S3, WebDAV ou pCloud." };
        const name = clean(f.name, 40), path = String(f.path || "").trim().replace(/^\/+|\/+$/g, "");
        if (!okName(name.replace(/ /g, "-"))) return { err: "Nom invalide : lettres, chiffres, point, tiret et espace." };
        if (!okPath(path)) return { err: "Dossier invalide : lettres, chiffres, point, tiret, espace et « / » seulement." };
        if (getBackup().targets.length >= 8) return { err: "8 destinations au maximum." };
        const t = { id: newId(), type, name, enabled: false, path, keep: keepOf({ kl: 7, kd: 30, kw: 4, km: 6 }) }, secrets = {};
        if (type === "pcloud") {
          if (!/^[^@\s]{1,64}@[^@\s]{1,120}$/.test(f.email || "") || !f.pass) return { err: "E-mail et mot de passe pCloud requis." };
          t.region = f.region === "us" ? "us" : "eu";
          try { secrets.token = (await pcloudLogin(t.region, f.email.trim(), f.pass)).token; } catch (e) { return { err: e.message + " Rien n'a été enregistré." }; }
        } else if (type === "sftp" || type === "ftp") {
          if (!okHost(String(f.host || ""))) return { err: "Serveur invalide (nom de domaine ou adresse IP)." }; if (!okUser(String(f.user || ""))) return { err: "Identifiant invalide." };
          Object.assign(t, { host: f.host.trim(), user: f.user.trim() });
          if (type === "sftp") { t.port = clamp(f.port, 1, 65535, 22); if (!f.pass && !f.key) return { err: "Mot de passe ou clé privée requis." }; if (f.key && !/^-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+-----END [A-Z ]*PRIVATE KEY-----\s*$/.test(f.key.trim())) return { err: "Clé privée invalide (format PEM attendu)." }; secrets.pass = f.pass; secrets.key = f.key; }
          else {
            if (!f.pass) return { err: "Mot de passe requis." };
            const mode = ["explicit", "implicit", "plain"].includes(f.mode) ? f.mode : "explicit";
            Object.assign(t, { tls: mode !== "plain", ftpsMode: mode === "implicit" ? "implicit" : "explicit", port: clamp(f.port, 1, 65535, mode === "implicit" ? 990 : 21), insecureTls: f.insecure === "1" }); secrets.pass = f.pass;
          }
        } else if (type === "s3") {
          if (!S3_PROVIDERS[f.s3provider]) return { err: "Service S3 inconnu." }; if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(f.bucket || "")) return { err: "Nom de bucket invalide (minuscules, chiffres, point, tiret)." };
          if (f.region && !/^[a-z0-9-]{2,30}$/.test(f.region)) return { err: "Région invalide (par exemple eu-west-3)." }; if (f.endpoint && !okUrl(f.endpoint)) return { err: "Adresse du service invalide (elle doit commencer par https://)." };
          if (f.s3provider !== "AWS" && !f.endpoint) return { err: "Indiquez l'adresse du service (sauf pour Amazon S3)." };
          if (!/^[A-Za-z0-9/+=._-]{8,128}$/.test(f.accessKey || "") || !f.secretKey) return { err: "Access key ID et Secret access key requis." };
          Object.assign(t, { s3provider: f.s3provider, bucket: f.bucket, region: f.region || "", endpoint: (f.endpoint || "").replace(/\/+$/, "") }); secrets.accessKey = f.accessKey; secrets.secretKey = f.secretKey;
        } else if (type === "webdav") {
          if (!okUrl(f.url || "")) return { err: "Adresse WebDAV invalide : elle doit commencer par https://." }; if (!okUser(f.user || "") || !f.pass) return { err: "Identifiant et mot de passe requis." };
          Object.assign(t, { url: f.url.trim(), vendor: "other", user: f.user.trim(), insecureTls: f.insecure === "1" }); secrets.pass = f.pass;
        } else {
          try { const { values } = parseSection(f.section, type); secrets.section = Object.entries({ type, ...Object.fromEntries(Object.entries(values).filter(([k]) => k !== "type")) }).map(([k, v]) => `${k} = ${v}`).join("\n"); } catch (e) { return { err: e.message }; }
        }
        for (const [k, v] of Object.entries(secrets)) if (v) setSecret(t.id, k, String(v).trim());
        if (type === "sftp") patchBackup((c) => { c.targets.push(t); }); // l'empreinte du serveur doit d'abord être enregistrée : pas de test automatique
        else {
          const r = await remotes.test(t);
          if (!r.ok) { dropSecrets(t.id); return { err: `${name} : ${r.msg} Rien n'a été enregistré.` }; }
          t.enabled = true; patchBackup((c) => { c.targets.push(t); });
        }
        await audit(s.user.id, "backup_dest_add", req, `${type} ${name}`);
        return type === "sftp" ? { ok: "added", note: "Destination ajoutée. Enregistrez maintenant l'empreinte du serveur, puis testez." } : { ok: "added", note: `${name} ajoutée et activée : ${"écriture, lecture et suppression réussies"}. Elle recevra la prochaine sauvegarde (ou cliquez « Envoyer maintenant »).` };
      }
      case "dest-keep": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; patchBackup((c) => { c.targets.find((x) => x.id === t.id).keep = keepOf(f); }); return { ok: "saved" }; }
      case "dest-toggle": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; patchBackup((c) => { const x = c.targets.find((y) => y.id === t.id); x.enabled = !x.enabled; }); await audit(s.user.id, "backup_dest_toggle", req, t.name); return { ok: "saved" }; }
      case "dest-del": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; patchBackup((c) => { c.targets = c.targets.filter((x) => x.id !== t.id); }); dropSecrets(t.id); await audit(s.user.id, "backup_dest_del", req, t.name); return { ok: "removed" }; }
      case "dest-pin": { const t = find(f.id); if (!t || t.type !== "sftp") return { err: "Destination inconnue." }; const r = await scanHostKeys(t.host, t.port); if (!validHostKeys(r.lines)) return { err: "Clés reçues invalides." }; patchBackup((c) => { c.targets.find((x) => x.id === t.id).hostKeys = r.lines; }); await audit(s.user.id, "backup_hostkey", req, t.name); return { ok: "done", note: "Empreinte enregistrée : " + r.prints.join(" ; ") + ". Comparez-la avec celle de votre hébergeur." }; }
      case "dest-test": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; const r = await remotes.test(t); return r.ok ? { ok: "done", note: `${r.msg} (${r.ms} ms${r.free != null ? ", " + size(r.free) + " libres" : ""})` } : { err: `${t.name} : ${r.msg}` }; }
      case "dest-run": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; if (!t.enabled) return { err: "Activez d'abord la destination." }; await audit(s.user.id, "backup_run_one", req, t.name); detach(["--now", `--only=${t.id}`]); return { ok: "started" }; }
      case "dest-verify": { const t = find(f.id); if (!t) return { err: "Destination inconnue." }; const r = await verifyRestore(t); return r.ok ? { ok: "done", note: r.msg } : { err: `${t.name} : ${r.msg}` }; }
    }
    return { err: "Action inconnue." };
  }

  return async function handle(req, res, path) {
    const s = await gate(req, res); if (!s) return;
    const sub = path.replace(/^\/admin\/sauvegardes\/?/, "").replace(/\/$/, ""), ctx = await ctxOf(s), q = new URL(req.url, "http://x").searchParams;
    const x = { ok: (q.get("note") && takeNote(String(q.get("note")).slice(0, 12))) || OK[q.get("ok")] || "" };
    if (req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams((await readBody(req, 60_000)).toString("utf8")).entries());
      if (!csrfOk(req, s, f)) return badCsrf(res, "/admin/sauvegardes");
      let r; try { r = await act(sub, f, s, req); } catch (e) { r = { err: "Erreur : " + String(e.message).slice(0, 200) }; }
      const to = /^(dest-|ret-)/.test(sub) ? (sub.startsWith("ret-") ? "/retention" : "/dest") : "";
      if (r.err) return send(res, 400, await ({ "": overview, "/dest": dest, "/retention": retention }[to])(ctx, { err: r.err }));
      return redirect(res, `/admin/sauvegardes${to}?ok=${r.ok}${r.note ? "&note=" + putNote(r.note) : ""}`);
    }
    const page = { "": overview, dest, retention, history: hist }[sub];
    if (!page) return send(res, 404, V.simplePage("Introuvable", "Page inconnue.", ["/admin/sauvegardes", "Retour"]));
    return send(res, 200, await page(ctx, x));
  };
}
