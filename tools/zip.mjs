// Writes a plain zip file. files: [{ name, data, mode }]
import { crc32, deflateRawSync } from 'node:zlib';

export function zip(files, at = new Date(Date.UTC(2026, 0, 1))) {
  const day = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(), time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const parts = [], list = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data), data = deflateRawSync(raw, { level: 9 }), name = Buffer.from(f.name);
    const same = Buffer.alloc(26); // both headers of a file share this part
    same.writeUInt16LE(20, 0); same.writeUInt16LE(0x800, 2); same.writeUInt16LE(8, 4); same.writeUInt16LE(time, 6); same.writeUInt16LE(day, 8);
    same.writeUInt32LE(crc32(raw), 10); same.writeUInt32LE(data.length, 14); same.writeUInt32LE(raw.length, 18); same.writeUInt16LE(name.length, 22);
    const more = Buffer.alloc(14);
    more.writeUInt32LE(((f.mode || 0o100644) << 16) >>> 0, 6); more.writeUInt32LE(offset, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), same, name, data);
    list.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), same, more, name);
    offset += 4 + same.length + name.length + data.length;
  }
  const index = Buffer.concat(list), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, index, end]);
}
