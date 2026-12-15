// Archives ZIP sans dépendance (écriture et lecture prudente). Pas de ZIP64, pas de chiffrement.
import { deflateRawSync, inflateRawSync, crc32 } from "node:zlib";

const dos = (d) => ({ time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() });

// entries : [{ name, data: Buffer }] -> Buffer
export function writeZip(entries) {
  const { time, date } = dos(new Date()), locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8"), crc = crc32(data) >>> 0;
    const packed = /\.(webp|avif|png|jpe?g|gif|gz|zip)$/i.test(name) ? null : deflateRawSync(data, { level: 6 });
    const useDeflate = packed && packed.length < data.length, body = useDeflate ? packed : data, method = useDeflate ? 8 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, body); centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// Retourne [{ name, size, read() }] ; lève une erreur si l'archive est invalide ou dépasse les limites.
export function readZip(buf, { maxEntries = 3000, maxEntry = 25 * 1024 * 1024, maxTotal = 300 * 1024 * 1024 } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Ce fichier n'est pas une archive ZIP valide.");
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries) throw new Error(`Archive trop volumineuse (plus de ${maxEntries} fichiers).`);
  if (cdOff === 0xffffffff || cdOff + cdSize > buf.length) throw new Error("Archive ZIP corrompue ou non prise en charge.");
  const out = []; let p = cdOff, total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Archive ZIP corrompue.");
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), loff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    p += 46 + nlen + elen + clen;
    if (name.endsWith("/")) continue;
    if (flags & 1) throw new Error("Archive chiffrée non prise en charge.");
    if (![0, 8].includes(method) || csize === 0xffffffff || usize === 0xffffffff) throw new Error("Méthode de compression non prise en charge.");
    total += usize; if (total > maxTotal) throw new Error("Archive trop volumineuse une fois décompressée.");
    out.push({
      name, size: usize,
      read() {
        if (usize > maxEntry) throw new Error(`« ${name} » est trop volumineux.`);
        if (loff + 30 > buf.length || buf.readUInt32LE(loff) !== 0x04034b50) throw new Error("Archive ZIP corrompue.");
        const start = loff + 30 + buf.readUInt16LE(loff + 26) + buf.readUInt16LE(loff + 28);
        if (start + csize > buf.length) throw new Error("Archive ZIP tronquée.");
        const raw = buf.subarray(start, start + csize);
        const data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: usize + 1 });
        if (data.length !== usize || (crc32(data) >>> 0) !== crc) throw new Error(`« ${name} » est corrompu.`);
        return data;
      },
    });
  }
  return out;
}
