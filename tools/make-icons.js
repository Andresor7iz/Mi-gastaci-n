// Genera los íconos PNG sin dependencias: node tools/make-icons.js
const fs = require('fs'), zlib = require('zlib'), path = require('path');
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
function png(size, px) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; for (let x = 0; x < size; x++) { const [r, g, b] = px(x + .5, y + .5); const o = y * (size * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const cl = v => Math.max(0, Math.min(1, v));
// Distancia firmada a un rectángulo redondeado
function sdRR(x, y, cx, cy, hw, hh, r) { const dx = Math.abs(x - cx) - hw + r, dy = Math.abs(y - cy) - hh + r; return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r; }
function icon(size) {
  const s = size / 100;
  const TOP = [124, 58, 237], BOT = [219, 39, 119], WHITE = [255, 255, 255], CARD2 = [237, 228, 255], COIN = [244, 177, 32], COIN_IN = [255, 210, 90];
  return png(size, (x, y) => {
    const u = x / s, v = y / s;
    let c = mix(TOP, BOT, (u + v) / 200);
    const aa = d => cl(0.5 - d * s);              // antialias 1px
    // Calendario/libreta: dos mitades (quincenas)
    c = mix(c, WHITE, aa(sdRR(u, v, 46, 52, 24, 26, 5)));
    c = mix(c, [124, 58, 237], aa(sdRR(u, v, 46, 31, 24, 5, 3)) * 0.95 * aa(sdRR(u, v, 46, 52, 24, 26, 5)));
    c = mix(c, CARD2, aa(sdRR(u, v, 46, 48, 18, 4, 2)));
    c = mix(c, CARD2, aa(sdRR(u, v, 46, 62, 18, 4, 2)));
    // anillas
    c = mix(c, WHITE, aa(sdRR(u, v, 36, 25, 2, 6, 2)));
    c = mix(c, WHITE, aa(sdRR(u, v, 56, 25, 2, 6, 2)));
    // moneda
    const dc = Math.hypot(u - 70, v - 72);
    c = mix(c, [150, 30, 120], aa(dc - 17));
    c = mix(c, COIN, aa(dc - 14.5));
    c = mix(c, COIN_IN, aa(dc - 10));
    c = mix(c, COIN, aa(sdRR(u, v, 70, 72, 2, 6.5, 1.5)));
    return c;
  });
}
const out = path.join(__dirname, '..', 'icons');
for (const n of [180, 192, 512]) fs.writeFileSync(path.join(out, `icon-${n}.png`), icon(n));
console.log('Íconos generados en', out);
