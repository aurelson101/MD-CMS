// Primitives de sécurité : mots de passe (scrypt), TOTP (RFC 6238), chiffrement AES-GCM, jetons.
import { scrypt, randomBytes, createHash, createHmac, createCipheriv, createDecipheriv, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptP = promisify(scrypt);
const N = 32768, R = 8, P = 1, KEYLEN = 64, MAXMEM = 128 * 1024 * 1024;

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = await scryptP(pw, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${h.toString("base64")}`;
}

const DUMMY = hashPassword("dummy-password-for-timing");
export async function verifyPassword(pw, stored) {
  const [, n, r, p, salt, hash] = (stored || (await DUMMY)).split("$");
  const expected = Buffer.from(hash, "base64");
  const got = await scryptP(pw, Buffer.from(salt, "base64"), expected.length, { N: +n, r: +r, p: +p, maxmem: MAXMEM });
  return timingSafeEqual(got, expected) && Boolean(stored);
}

export const passwordProblem = (pw, email) =>
  typeof pw !== "string" || pw.length < 14 ? "Le mot de passe doit contenir au moins 14 caractères."
  : pw.length > 200 ? "Mot de passe trop long."
  : pw.toLowerCase().includes(String(email).split("@")[0].toLowerCase()) ? "Le mot de passe ne doit pas contenir votre identifiant."
  : null;

export const randomToken = () => randomBytes(32).toString("base64url");
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

// Chiffrement des secrets au repos (clé APP_KEY = 64 hex dans .env)
const key = () => {
  const k = process.env.APP_KEY || "";
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error("APP_KEY manquante ou invalide (64 caractères hex).");
  return Buffer.from(k, "hex");
};
export function encrypt(text) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join(".");
}
export function decrypt(blob) {
  const [iv, tag, ct] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
export const hmacId = (value) => createHmac("sha256", key()).update(String(value)).digest("hex");

// TOTP
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const b32encode = (buf) => {
  let bits = 0, v = 0, o = "";
  for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  return bits > 0 ? o + B32[(v << (5 - bits)) & 31] : o;
};
export const b32decode = (s) => {
  let bits = 0, v = 0;
  const out = [];
  for (const c of s.toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
};
export const newTotpSecret = () => b32encode(randomBytes(20));
const hotp = (k, counter) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", k).update(b).digest();
  const o = h[19] & 15;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
};
// Retourne le pas TOTP accepté (anti-rejeu : doit être > lastStep) ou null
export function verifyTotp(secretB32, code, lastStep = 0) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const k = b32decode(secretB32), step = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) {
    const s = step + d;
    if (s > lastStep && safeEqual(hotp(k, s), code)) return s;
  }
  return null;
}
export const totpUri = (secret, email) =>
  `otpauth://totp/${encodeURIComponent("MD-CMS")}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent("MD-CMS")}&algorithm=SHA1&digits=6&period=30`;

export function newRecoveryCodes(n = 10) {
  const codes = Array.from({ length: n }, () => randomBytes(5).toString("hex").replace(/^(.{5})(.{5})$/, "$1-$2"));
  return { codes, hashes: codes.map((c) => sha256(c)) };
}
