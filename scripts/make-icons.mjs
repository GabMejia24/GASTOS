// Writes the PWA icons to public/: the app logo, three white bars on seal red.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const SEAL = [0xd6, 0x33, 0x1f];
const SAMPLES = 4; // supersampling per axis, for smooth edges

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** Whether a point falls in a rectangle with corners of `radius`, centred on (cx, cy). */
function inRounded(x, y, cx, cy, width, height, radius) {
  const dx = Math.max(Math.abs(x - cx) - (width / 2 - radius), 0);
  const dy = Math.max(Math.abs(y - cy) - (height / 2 - radius), 0);
  return Math.abs(x - cx) <= width / 2 && Math.abs(y - cy) <= height / 2 && Math.hypot(dx, dy) <= radius;
}

/**
 * The app logo. `grid` is the width of the longest bar as a fraction of the icon,
 * and `corner` the background radius (0 for full bleed).
 */
function png(size, grid, corner) {
  const center = size / 2;
  // Proportions of the 92px logo in the sign-in screen: 16px bars, 5px gaps, 5px corners.
  const unit = (size * grid) / 58;
  const left = center - 29 * unit;
  // Left aligned, at 100%, 70% and 40% of the width.
  const bars = [1, 0.7, 0.4].map((share, row) => ({
    x: left + 29 * unit * share,
    y: center + (row - 1) * 21 * unit,
    width: 58 * unit * share,
  }));
  const sample = (x, y) => {
    if (!inRounded(x, y, center, center, size, size, size * corner)) return null;
    const white = bars.some((bar) => inRounded(x, y, bar.x, bar.y, bar.width, 16 * unit, 5 * unit));
    return white ? [255, 255, 255] : SEAL;
  };

  const stride = 1 + size * 4; // each row starts with a filter byte (0 = none)
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let inside = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const color = sample(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES);
          if (!color) continue;
          inside++;
          color.forEach((value, c) => (sum[c] += value));
        }
      }
      const at = y * stride + 1 + x * 4;
      sum.forEach((value, c) => (raw[at + c] = inside ? Math.round(value / inside) : 0));
      raw[at + 3] = Math.round((inside / (SAMPLES * SAMPLES)) * 255);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // truecolour with alpha

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = new URL('../public/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('icon-192.png', out), png(192, 58 / 92, 24 / 92));
writeFileSync(new URL('icon-512.png', out), png(512, 58 / 92, 24 / 92));
// Maskable: full bleed, with the bars inside the central safe zone (a circle of radius 0.4).
writeFileSync(new URL('icon-maskable-512.png', out), png(512, 0.54, 0));
// iOS rounds the corners itself.
writeFileSync(new URL('apple-touch-icon.png', out), png(180, 58 / 92, 0));
