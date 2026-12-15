// Pilotes de destination NATIFS (Node pur : aucun binaire, aucun accès root) : FTP/FTPS, S3, WebDAV, pCloud.
// Ils fonctionnent sur un hébergement mutualisé. Interface commune : list(), put(file, name), get(name, dest), del(names).
// Les pilotes qui exigent rclone (SFTP, Google Drive, OneDrive) restent dans remotes.mjs.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { createHash, createHmac } from "node:crypto";
import { createReadStream, createWriteStream, statSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { getSecret } from "./config.mjs";

const TIMEOUT = () => Number(process.env.BACKUP_IO_TIMEOUT_MS) || 60_000;
const cleanPath = (p) => String(p || "").split("/").filter(Boolean);
const xmlDec = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// ---------- HTTP(S) avec flux : envoi d'un fichier sans le charger en mémoire ----------
function request(urlStr, { method = "GET", headers = {}, body = null, file = null, toFile = null, maxBody = 20e6, insecureTls = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr), lib = u.protocol === "https:" ? https : http;
    const h = { ...headers }; if (file) h["content-length"] = statSync(file).size; else if (body != null) h["content-length"] = Buffer.byteLength(body);
    const rq = lib.request(u, { method, headers: h, rejectUnauthorized: !insecureTls }, (res) => {
      if (toFile && res.statusCode >= 200 && res.statusCode < 300) { mkdirSync(dirname(toFile), { recursive: true }); pipeline(res, createWriteStream(toFile, { mode: 0o600 })).then(() => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.alloc(0) }), reject); return; }
      const parts = []; let n = 0;
      res.on("data", (d) => { n += d.length; if (n > maxBody) { rq.destroy(new Error("Réponse trop volumineuse")); return; } parts.push(d); });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(parts) }));
      res.on("error", reject);
    });
    rq.setTimeout(TIMEOUT(), () => rq.destroy(new Error("Délai dépassé (le serveur ne répond pas)")));
    rq.on("error", (e) => reject(new Error(netMessage(e))));
    if (file) createReadStream(file).on("error", reject).pipe(rq); else rq.end(body);
  });
}
export function netMessage(e) {
  const c = e.code || "", m = String(e.message || e);
  if (c === "ENOTFOUND" || c === "EAI_AGAIN") return "Nom d'hôte introuvable : vérifiez l'adresse du serveur.";
  if (c === "ECONNREFUSED") return "Connexion refusée : vérifiez l'adresse et le port.";
  if (c === "ETIMEDOUT" || /Délai/.test(m)) return "Le serveur ne répond pas (délai dépassé).";
  if (/certificate|self.signed|CERT_|hostname/i.test(m) || /^ERR_TLS/.test(c)) return "Certificat du serveur non vérifiable (" + m.slice(0, 80) + "). Si le serveur est de confiance, cochez « accepter un certificat non vérifié ».";
  return m.slice(0, 160);
}
const sha256File = (f) => new Promise((resolve, reject) => { const h = createHash("sha256"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject); });

// ---------- S3 (signature AWS SigV4) ----------
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (k, d) => createHmac("sha256", k).update(d).digest();
export function sigV4({ method, host, path, query = {}, headers = {}, payloadHash, region, accessKey, secretKey, now = new Date() }) {
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, ""), date = amz.slice(0, 8);
  const hd = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host, "x-amz-content-sha256": payloadHash, "x-amz-date": amz };
  const names = Object.keys(hd).sort(), canonQuery = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join("&");
  const canonPath = "/" + cleanPath(path).map(enc).join("/") + (path.endsWith("/") && path !== "/" ? "/" : "");
  const canon = [method, canonPath, canonQuery, names.map((n) => `${n}:${hd[n]}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const scope = `${date}/${region}/s3/aws4_request`, sts = `AWS4-HMAC-SHA256\n${amz}\n${scope}\n${createHash("sha256").update(canon).digest("hex")}`;
  const key = hmac(hmac(hmac(hmac("AWS4" + secretKey, date), region), "s3"), "aws4_request");
  return { ...hd, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${hmac(key, sts).toString("hex")}`, canonPath, canonQuery };
}
function s3Driver(t) {
  const ak = getSecret(t.id, "accessKey"), sk = getSecret(t.id, "secretKey"), region = t.region || "us-east-1", prefix = cleanPath(t.path).join("/");
  let base;
  if (t.endpoint) base = new URL(t.endpoint); else base = new URL(`https://s3.${region}.amazonaws.com`);
  const virtual = !t.endpoint && !t.bucket.includes(".");
  const host = virtual ? `${t.bucket}.${base.host}` : base.host, root = virtual ? "" : `/${t.bucket}`;
  const call = async (method, key, { query = {}, file = null, toFile = null, body = null } = {}) => {
    const path = `${root}/${key}`.replace(/\/+/g, "/"), ph = file ? await sha256File(file) : createHash("sha256").update(body || "").digest("hex");
    const s = sigV4({ method, host, path, query, payloadHash: ph, region, accessKey: ak, secretKey: sk });
    const url = `${base.protocol}//${host}${s.canonPath}${s.canonQuery ? "?" + s.canonQuery : ""}`;
    const { canonPath, canonQuery, ...headers } = s; delete headers.host;
    const r = await request(url, { method, headers, file, body, toFile });
    if (r.status >= 300) throw new Error(s3Error(r));
    return r;
  };
  const k = (name) => [prefix, name].filter(Boolean).join("/");
  return {
    async list() {
      const out = []; let token = "";
      do {
        const r = await call("GET", "", { query: { "list-type": "2", delimiter: "/", prefix: prefix ? prefix + "/" : "", ...(token ? { "continuation-token": token } : {}) } }), x = r.buf.toString("utf8");
        for (const m of x.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) { const key = xmlDec((m[1].match(/<Key>([^<]*)<\/Key>/) || [])[1] || ""), size = Number((m[1].match(/<Size>(\d+)<\/Size>/) || [])[1] || 0); out.push({ Name: key.slice(prefix ? prefix.length + 1 : 0), Size: size }); }
        token = /<IsTruncated>true<\/IsTruncated>/.test(x) ? xmlDec((x.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/) || [])[1] || "") : "";
      } while (token);
      return out;
    },
    put: (file, name) => call("PUT", k(name), { file, body: null }),
    get: (name, dest) => call("GET", k(name), { toFile: dest }),
    async del(names) { for (const n of names) await call("DELETE", k(n)); },
  };
}
function s3Error(r) {
  const x = r.buf.toString("utf8"), code = (x.match(/<Code>([^<]+)<\/Code>/) || [])[1] || "", msg = (x.match(/<Message>([^<]+)<\/Message>/) || [])[1] || "";
  const hint = { InvalidAccessKeyId: "Clé d'accès inconnue.", SignatureDoesNotMatch: "Clé secrète incorrecte (ou région différente de celle du bucket).", NoSuchBucket: "Ce bucket n'existe pas.", AccessDenied: "Accès refusé : la clé n'a pas le droit d'écrire dans ce bucket.", AuthorizationHeaderMalformed: "Région incorrecte : indiquez la région exacte du bucket.", PermanentRedirect: "Le bucket est dans une autre région : indiquez-la." }[code];
  return `S3 : ${hint || msg || "erreur"} (HTTP ${r.status}${code ? " " + code : ""})`;
}

// ---------- WebDAV (Nextcloud, ownCloud, kDrive, HiDrive, Koofr…) ----------
function davDriver(t) {
  const base = t.url.replace(/\/+$/, ""), auth = "Basic " + Buffer.from(`${t.user}:${getSecret(t.id, "pass")}`).toString("base64"), dir = cleanPath(t.path);
  const url = (name = "") => `${base}/${[...dir, ...(name ? [name] : [])].map(encodeURIComponent).join("/")}`;
  const call = async (method, u, o = {}) => {
    const r = await request(u, { method, headers: { authorization: auth, ...(o.headers || {}) }, body: o.body, file: o.file, toFile: o.toFile, insecureTls: Boolean(t.insecureTls) });
    if (r.status === 401) throw new Error("Identifiants refusés (utilisateur ou mot de passe d'application incorrect).");
    return r;
  };
  const ensure = async () => { let p = base; for (const seg of dir) { p += "/" + encodeURIComponent(seg); const r = await call("MKCOL", p); if (![201, 405, 301, 302].includes(r.status) && r.status >= 300) throw new Error(`WebDAV : création du dossier impossible (HTTP ${r.status}).`); } };
  return {
    async list() {
      const r = await call("PROPFIND", url(), { headers: { depth: "1", "content-type": "application/xml" }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>' });
      if (r.status === 404) return [];
      if (r.status !== 207) throw new Error(`WebDAV : réponse inattendue (HTTP ${r.status}). Vérifiez l'URL.`);
      const out = [];
      for (const m of r.buf.toString("utf8").matchAll(/<(?:[\w-]+:)?response>([\s\S]*?)<\/(?:[\w-]+:)?response>/g)) {
        const b = m[1], href = xmlDec((b.match(/<(?:[\w-]+:)?href>([^<]*)</) || [])[1] || ""); if (/<(?:[\w-]+:)?collection\b/.test(b)) continue;
        const name = decodeURIComponent(href.replace(/\/+$/, "").split("/").pop() || ""); if (name) out.push({ Name: name, Size: Number((b.match(/<(?:[\w-]+:)?getcontentlength>(\d+)</) || [])[1] || 0) });
      }
      return out;
    },
    async put(file, name) { await ensure(); const r = await call("PUT", url(name), { file }); if (r.status >= 300) throw new Error(`WebDAV : envoi refusé (HTTP ${r.status}).`); },
    async get(name, dest) { const r = await call("GET", url(name), { toFile: dest }); if (r.status >= 300) throw new Error(`WebDAV : lecture impossible (HTTP ${r.status}).`); },
    async del(names) { for (const n of names) { const r = await call("DELETE", url(n)); if (r.status >= 300 && r.status !== 404) throw new Error(`WebDAV : suppression refusée (HTTP ${r.status}).`); } },
  };
}

// ---------- pCloud (API HTTP officielle) ----------
export const PCLOUD_HOSTS = { eu: "https://eapi.pcloud.com", us: "https://api.pcloud.com" };
export async function pcloudLogin(region, email, password, fetchFn = null) {
  const host = process.env.PCLOUD_API_BASE || PCLOUD_HOSTS[region] || PCLOUD_HOSTS.eu;
  const r = await request(`${host}/userinfo`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ getauth: "1", logout: "0", username: email, password }).toString() });
  let j; try { j = JSON.parse(r.buf.toString("utf8")); } catch { throw new Error("pCloud : réponse illisible."); }
  if (j.result !== 0 || !j.auth) throw new Error(pcloudMessage(j));
  return { token: j.auth, email: j.email || email, region };
}
const pcloudMessage = (j) => ({ 2000: "pCloud : e-mail ou mot de passe incorrect.", 2297: "pCloud : l'authentification à deux facteurs est activée sur ce compte — désactivez-la le temps de la connexion, ou utilisez WebDAV.", 4000: "pCloud : trop de tentatives, réessayez plus tard.", 1000: "pCloud : session expirée, reconnectez-vous.", 2094: "pCloud : session expirée, reconnectez-vous.", 2008: "pCloud : espace de stockage plein.", 2005: "pCloud : dossier introuvable." }[j.result] || `pCloud : ${String(j.error || "erreur").slice(0, 100)} (code ${j.result})`);
function pcloudDriver(t) {
  const host = process.env.PCLOUD_API_BASE || PCLOUD_HOSTS[t.region] || PCLOUD_HOSTS.eu, auth = () => getSecret(t.id, "token"), dir = "/" + cleanPath(t.path).join("/");
  const api = async (fn, params = {}, o = {}) => {
    const q = new URLSearchParams({ auth: auth(), ...params }).toString(), r = await request(`${host}/${fn}?${q}`, o);
    if (o.toFile) { if (r.status >= 300) throw new Error(`pCloud : lecture impossible (HTTP ${r.status}).`); return r; }
    let j; try { j = JSON.parse(r.buf.toString("utf8")); } catch { throw new Error(`pCloud : réponse illisible (HTTP ${r.status}).`); }
    if (j.result !== 0) throw Object.assign(new Error(pcloudMessage(j)), { code: j.result });
    return j;
  };
  const ensure = async () => { let p = ""; for (const seg of cleanPath(t.path)) { p += "/" + seg; await api("createfolderifnotexists", { path: p }); } };
  return {
    async list() { try { const j = await api("listfolder", { path: dir }); return (j.metadata?.contents || []).filter((x) => !x.isfolder).map((x) => ({ Name: x.name, Size: x.size })); } catch (e) { if (e.code === 2005) return []; throw e; } },
    async put(file, name) { await ensure(); await api("uploadfile", { path: dir, filename: name, nopartial: "1" }, { method: "PUT", file }); },
    async get(name, dest) { const j = await api("getfilelink", { path: `${dir}/${name}`.replace(/\/+/g, "/") }); const base = process.env.PCLOUD_API_BASE ? new URL(process.env.PCLOUD_API_BASE).origin : "https://" + j.hosts[0]; await request(base + j.path, { toFile: dest }); },
    async del(names) { for (const n of names) await api("deletefile", { path: `${dir}/${n}`.replace(/\/+/g, "/") }); },
  };
}

// ---------- FTP / FTPS explicite (client minimal : TLS avec reprise de session sur le canal de données) ----------
export class Ftp {
  constructor(o) { Object.assign(this, o); this.buf = ""; this.waiters = []; this.replies = []; }
  connect() {
    return new Promise((resolve, reject) => {
      // FTPS « implicite » (port 990) : TLS dès la connexion ; sinon FTP clair, éventuellement relevé en TLS par AUTH TLS (FTPS « explicite »)
      const s = this.implicit ? tls.connect({ host: this.host, port: this.port, servername: net.isIP(this.host) ? undefined : this.host, rejectUnauthorized: !this.insecureTls }) : net.connect({ host: this.host, port: this.port });
      this.sock = s; s.setTimeout(TIMEOUT(), () => s.destroy(new Error("Délai dépassé (le serveur ne répond pas)")));
      s.once("error", (e) => reject(new Error(netMessage(e)))); s.once(this.implicit ? "secureConnect" : "connect", () => { this.listen(s); resolve(); });
    }).then(() => this.reply(220));
  }
  listen(s) {
    s.on("data", (d) => { this.buf += d.toString("utf8"); let i; while ((i = this.buf.indexOf("\r\n")) >= 0) { const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 2); this.line(line); } });
    s.on("error", (e) => this.fail(new Error(netMessage(e)))); s.on("close", () => this.fail(new Error("Connexion fermée par le serveur")));
  }
  line(l) {
    if (this.multi) { if (l.startsWith(this.multi + " ")) { this.push({ code: +this.multi, text: this.text + l }); this.multi = null; } else this.text += l + "\n"; return; }
    const m = l.match(/^(\d{3})([ -])(.*)$/); if (!m) return;
    if (m[2] === "-") { this.multi = m[1]; this.text = l + "\n"; } else this.push({ code: +m[1], text: l });
  }
  push(r) { const w = this.waiters.shift(); if (w) w.resolve(r); else this.replies.push(r); }
  fail(e) { this.dead = e; for (const w of this.waiters.splice(0)) w.reject(e); }
  next() { if (this.replies.length) return Promise.resolve(this.replies.shift()); if (this.dead) return Promise.reject(this.dead); return new Promise((resolve, reject) => this.waiters.push({ resolve, reject })); }
  async reply(...ok) { let r = await this.next(); while (r.code >= 100 && r.code < 200 && !ok.includes(r.code)) r = await this.next(); if (ok.length && !ok.includes(r.code) && !(ok.includes(2) && r.code >= 200 && r.code < 300)) throw new Error(ftpMessage(r)); return r; }
  async cmd(c, ...ok) { this.sock.write(c + "\r\n"); return this.reply(...(ok.length ? ok : [2])); }
  async login() {
    if (this.tls && !this.implicit) {
      await this.cmd("AUTH TLS", 234);
      const plain = this.sock; plain.removeAllListeners("data"); plain.removeAllListeners("close"); plain.removeAllListeners("error");
      this.sock = await new Promise((resolve, reject) => { const s = tls.connect({ socket: plain, servername: net.isIP(this.host) ? undefined : this.host, rejectUnauthorized: !this.insecureTls }, () => resolve(s)); s.once("error", (e) => reject(new Error(netMessage(e)))); });
      this.listen(this.sock);
    }
    const u = await this.cmd(`USER ${this.user}`, 230, 331); if (u.code === 331) await this.cmd(`PASS ${this.pass}`, 230);
    // FTPS implicite : certains serveurs refusent PBSZ/PROT (le canal de données est protégé d'office) ; en explicite, c'est obligatoire
    this.dataTls = false;
    if (this.tls) { const soft = (c) => this.cmd(c).then(() => true, (e) => { if (!this.implicit) throw e; return false; }); await soft("PBSZ 0"); this.dataTls = await soft("PROT P"); }
    await this.cmd("TYPE I");
  }
  async cd(dirs) { for (const d of dirs) { try { await this.cmd(`CWD ${d}`, 250); } catch { await this.cmd(`MKD ${d}`, 257); await this.cmd(`CWD ${d}`, 250); } } }
  async data(command, handler) {
    let r = await this.cmd("EPSV", 229, 500, 501, 502).catch(() => null), port, hostD = this.host;
    if (r?.code === 229) port = +(r.text.match(/\|\|\|(\d+)\|/) || [])[1];
    if (!port) { r = await this.cmd("PASV", 227); const m = r.text.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/); port = +m[5] * 256 + +m[6]; }
    const d = await new Promise((resolve, reject) => { const s = net.connect({ host: hostD, port }, () => resolve(s)); s.setTimeout(TIMEOUT(), () => s.destroy(new Error("Délai dépassé (canal de données)"))); s.once("error", (e) => reject(new Error(netMessage(e)))); });
    try {
      this.sock.write(command + "\r\n"); await this.reply(125, 150);
      const ds = this.dataTls ? await new Promise((resolve, reject) => { const s = tls.connect({ socket: d, servername: net.isIP(this.host) ? undefined : this.host, session: this.sock.getSession?.(), rejectUnauthorized: !this.insecureTls }, () => resolve(s)); s.once("error", (e) => reject(new Error(netMessage(e)))); }) : d;
      const out = await handler(ds); ds.destroy(); await this.reply(226, 250); return out;
    } finally { d.destroy(); }
  }
  async close() { try { this.sock.write("QUIT\r\n"); } catch { /* déjà fermé */ } this.sock?.destroy(); }
}
const ftpMessage = (r) => ({ 530: "FTP : identifiants refusés.", 550: "FTP : fichier ou dossier inaccessible (droits ou chemin).", 553: "FTP : nom de fichier refusé.", 421: "FTP : serveur indisponible ou trop de connexions.", 452: "FTP : espace disque insuffisant.", 534: "FTP : le serveur refuse le chiffrement TLS.", 500: "FTP : commande non reconnue.", 504: "FTP : le serveur ne gère pas le chiffrement explicite (FTPS)." }[r.code] || `FTP : ${r.text.slice(0, 120)}`);
function ftpDriver(t) {
  const session = async (fn) => {
    const c = new Ftp({ host: t.host, port: t.port || 21, user: t.user, pass: getSecret(t.id, "pass"), tls: t.tls !== false, implicit: Number(t.port) === 990 || t.ftpsMode === "implicit", insecureTls: Boolean(t.insecureTls) });
    try { await c.connect(); await c.login(); return await fn(c); } finally { await c.close(); }
  };
  const dirs = cleanPath(t.path);
  return {
    list: () => session(async (c) => {
      try { await c.cmd("CWD /", 250); for (const d of dirs) await c.cmd(`CWD ${d}`, 250); } catch { return []; }
      const text = await c.data("MLSD", (s) => readAll(s)).catch(() => null);
      if (text != null) return text.split(/\r?\n/).filter(Boolean).map((l) => { const [facts, ...n] = l.split(" "), f = Object.fromEntries(facts.split(";").filter(Boolean).map((x) => x.split("="))); return { type: (f.type || f.Type || "").toLowerCase(), Name: n.join(" "), Size: Number(f.size || f.Size || 0) }; }).filter((x) => x.type === "file");
      const lines = await c.data("LIST", (s) => readAll(s));
      return lines.split(/\r?\n/).map((l) => l.match(/^-\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\w+\s+\d+\s+[\d:]+\s+(.+)$/)).filter(Boolean).map((m) => ({ Name: m[2], Size: Number(m[1]) }));
    }),
    put: (file, name) => session(async (c) => { await c.cmd("CWD /", 250); await c.cd(dirs); await c.data(`STOR ${name}`, async (s) => { await pipeline(createReadStream(file), s); }); }),
    get: (name, dest) => session(async (c) => { await c.cmd("CWD /", 250); await c.cd(dirs); mkdirSync(dirname(dest), { recursive: true }); await c.data(`RETR ${name}`, (s) => pipeline(s, createWriteStream(dest, { mode: 0o600 }))); }),
    del: (names) => session(async (c) => { await c.cmd("CWD /", 250); await c.cd(dirs); for (const n of names) await c.cmd(`DELE ${n}`, 250); }),
  };
}
const readAll = (s) => new Promise((resolve, reject) => { const p = []; s.on("data", (d) => p.push(d)); s.on("end", () => resolve(Buffer.concat(p).toString("utf8"))); s.on("error", reject); s.on("close", () => resolve(Buffer.concat(p).toString("utf8"))); });

export const NATIVE = { s3: s3Driver, webdav: davDriver, pcloud: pcloudDriver, ftp: ftpDriver };
export const nativeDriver = (t) => (NATIVE[t.type] ? NATIVE[t.type](t) : null);
