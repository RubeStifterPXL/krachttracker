// Maakt de PWA-iconen (192 en 512 px) zonder externe tools: een gestileerde halter op de
// donkere achtergrond van de app. Uitvoeren: node web/scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0x0b, 0x0d, 0x10];
const FG = [0x7c, 0xc4, 0xff];

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function icon(size) {
  const s = size / 100; // tekenen in een raster van 100×100
  const inside = (x, y) => {
    const u = x / s;
    const v = y / s;
    const bar = u >= 22 && u <= 78 && v >= 46 && v <= 54;
    const plateL = u >= 18 && u <= 30 && v >= 30 && v <= 70;
    const plateR = u >= 70 && u <= 82 && v >= 30 && v <= 70;
    const outerL = u >= 12 && u <= 18 && v >= 38 && v <= 62;
    const outerR = u >= 82 && u <= 88 && v >= 38 && v <= 62;
    return bar || plateL || plateR || outerL || outerR;
  };
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = inside(x, y) ? FG : BG;
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bit, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) {
  writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), icon(size));
}
console.warn('iconen geschreven');
