// WebAuthn (passkeys) sans dépendance : décodage CBOR minimal, vérification d'inscription et de connexion.
// Choix de sécurité : vérification utilisateur (UV) obligatoire, attestation « none », origine et RP ID vérifiés,
// compteur de signatures contrôlé quand l'authentificateur en fournit un.
import { createHash, createPublicKey, verify as cverify } from "node:crypto";

const sha256 = (b) => createHash("sha256").update(b).digest();
export const b64u = (buf) => Buffer.from(buf).toString("base64url");
export const fromB64u = (s) => Buffer.from(String(s), "base64url");

// ---------- CBOR (sous-ensemble : entiers, octets, texte, tableaux, tables, booléens, null) ----------
function cbor(buf, off = 0, depth = 0) {
  if (depth > 8 || off >= buf.length) throw new Error("CBOR invalide");
  const b = buf[off++], major = b >> 5, info = b & 31;
  let n;
  if (info < 24) n = info;
  else if (info === 24) { n = buf[off]; off += 1; }
  else if (info === 25) { n = buf.readUInt16BE(off); off += 2; }
  else if (info === 26) { n = buf.readUInt32BE(off); off += 4; }
  else if (major === 7) n = 0;
  else throw new Error("CBOR non pris en charge");
  if (major === 0) return [n, off];
  if (major === 1) return [-1 - n, off];
  if (major === 2 || major === 3) {
    if (off + n > buf.length) throw new Error("CBOR tronqué");
    const raw = buf.subarray(off, off + n);
    return [major === 2 ? Buffer.from(raw) : raw.toString("utf8"), off + n];
  }
  if (major === 4) { const a = []; for (let i = 0; i < n; i++) { const [v, o] = cbor(buf, off, depth + 1); a.push(v); off = o; } return [a, off]; }
  if (major === 5) {
    if (n > 64) throw new Error("CBOR trop grand");
    const m = new Map();
    for (let i = 0; i < n; i++) { const [k, o1] = cbor(buf, off, depth + 1); const [v, o2] = cbor(buf, o1, depth + 1); m.set(k, v); off = o2; }
    return [m, off];
  }
  if (major === 7) return [info === 20 ? false : info === 21 ? true : null, off];
  throw new Error("CBOR non pris en charge");
}
export const decodeCbor = (buf) => cbor(buf, 0)[0];

function parseAuthData(ad) {
  if (ad.length < 37) throw new Error("authenticatorData trop court");
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], counter: ad.readUInt32BE(33) };
  if (out.flags & 0x40) {
    if (ad.length < 55) throw new Error("données d'identifiant tronquées");
    const len = ad.readUInt16BE(53);
    if (len < 1 || len > 1023 || 55 + len > ad.length) throw new Error("identifiant invalide");
    out.credId = ad.subarray(55, 55 + len);
    out.cose = cbor(ad, 55 + len)[0];
  }
  return out;
}

function checkClientData(clientDataJSON, type, challenge, origin) {
  let cd;
  try { cd = JSON.parse(Buffer.from(clientDataJSON).toString("utf8")); } catch { throw new Error("clientData illisible"); }
  if (cd.type !== type) throw new Error("type d'opération inattendu");
  if (cd.challenge !== challenge) throw new Error("défi incorrect");
  if (cd.origin !== origin) throw new Error("origine inattendue");
  if (cd.crossOrigin === true) throw new Error("contexte inter-origine refusé");
}
function checkAuthData(ad, rpId) {
  const p = parseAuthData(ad);
  if (!p.rpIdHash.equals(sha256(rpId))) throw new Error("RP ID incorrect");
  if (!(p.flags & 0x01)) throw new Error("présence utilisateur absente");
  if (!(p.flags & 0x04)) throw new Error("vérification utilisateur (biométrie ou code) requise");
  return p;
}

// Clé COSE -> clé publique SPKI (ES256, EdDSA, RS256)
function coseToSpki(cose) {
  if (!(cose instanceof Map)) throw new Error("clé COSE invalide");
  const kty = cose.get(1), alg = cose.get(3);
  let jwk;
  if (alg === -7 && kty === 2 && cose.get(-1) === 1) jwk = { kty: "EC", crv: "P-256", x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) };
  else if (alg === -8 && kty === 1 && cose.get(-1) === 6) jwk = { kty: "OKP", crv: "Ed25519", x: b64u(cose.get(-2)) };
  else if (alg === -257 && kty === 3) jwk = { kty: "RSA", n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) };
  else throw new Error("algorithme non pris en charge");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  if (alg === -257 && (key.asymmetricKeyDetails?.modulusLength || 0) < 2048) throw new Error("clé RSA trop courte");
  return { alg, spki: key.export({ type: "spki", format: "der" }) };
}

// Inscription : renvoie l'identifiant, la clé publique, l'algorithme et le compteur à enregistrer
export function verifyRegistration({ clientDataJSON, attestationObject }, { challenge, origin, rpId }) {
  checkClientData(clientDataJSON, "webauthn.create", challenge, origin);
  const att = decodeCbor(Buffer.from(attestationObject));
  if (!(att instanceof Map) || !(att.get("authData") instanceof Buffer)) throw new Error("attestation invalide");
  const p = checkAuthData(att.get("authData"), rpId);
  if (!p.credId || !p.cose) throw new Error("aucune clé dans la réponse");
  const { alg, spki } = coseToSpki(p.cose);
  return { credId: b64u(p.credId), publicKey: spki, alg, counter: p.counter };
}

// Connexion : lève une erreur si la signature, l'origine, le RP ID ou le compteur sont incorrects
export function verifyAssertion({ clientDataJSON, authenticatorData, signature }, { challenge, origin, rpId, publicKey, alg, counter }) {
  checkClientData(clientDataJSON, "webauthn.get", challenge, origin);
  const ad = Buffer.from(authenticatorData), p = checkAuthData(ad, rpId);
  if ((p.counter !== 0 || counter !== 0) && p.counter <= counter) throw new Error("compteur de signatures incohérent (clé clonée ?)");
  const data = Buffer.concat([ad, sha256(Buffer.from(clientDataJSON))]);
  const key = createPublicKey({ key: publicKey, format: "der", type: "spki" });
  if (!cverify(alg === -8 ? null : "sha256", data, key, Buffer.from(signature))) throw new Error("signature invalide");
  return { counter: p.counter };
}
