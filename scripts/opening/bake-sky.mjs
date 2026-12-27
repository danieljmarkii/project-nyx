// Bakes assets/opening-sky.png, the opening's sky (CUL-3345): two soft glows on the brand
// night, in a round image the size of the night's disc. Baked because the night is a
// shrinking circle and React Native can only clip a child to it with a mask, which would
// cost the native driver its smoothness. Small and scaled up: it is all soft gradient.
//
//   node scripts/opening/bake-sky.mjs
//
// The two gradients are the mock's (docs/culprit-opening-mockups.html, `p.sky`), composited
// over the night and dithered by a fixed pattern so the dark steps do not band.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const SIZE = 384;
const NIGHT = [0x13, 0x11, 0x2e];
// CSS sizes a radial gradient to its farthest corner; `stop` is where the glow reaches zero.
const GLOWS = [
  { at: [0.5, 0.3], colour: [42, 35, 104], stop: 0.42 },
  { at: [0.5, 0.94], colour: [29, 23, 82], stop: 0.4 },
];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let j = 0; j < SIZE; j += 1) {
  for (let i = 0; i < SIZE; i += 1) {
    const u = (i + 0.5) / SIZE;
    const v = (j + 0.5) / SIZE;
    let c = NIGHT;
    // CSS paints its first layer on top, so the list is composited from its end.
    for (const { at, colour, stop } of [...GLOWS].reverse()) {
      const reach = Math.hypot(Math.max(at[0], 1 - at[0]), Math.max(at[1], 1 - at[1])) * stop;
      const a = Math.max(0, 1 - Math.hypot(u - at[0], v - at[1]) / reach);
      c = c.map((x, k) => x + (colour[k] - x) * a);
    }
    const o = j * (SIZE * 4 + 1) + 1 + i * 4;
    const dither = (BAYER[(j % 4) * 4 + (i % 4)] + 0.5) / 16;
    c.forEach((x, k) => {
      raw[o + k] = Math.floor(x + dither);
    });
    // One pixel inside the disc's edge, so the scaled edge never shows past the night.
    const edge = SIZE / 2 - 1 - Math.hypot(i + 0.5 - SIZE / 2, j + 0.5 - SIZE / 2);
    raw[o + 3] = Math.round(255 * Math.min(1, Math.max(0, edge)));
  }
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const head = Buffer.alloc(13);
head.writeUInt32BE(SIZE, 0);
head.writeUInt32BE(SIZE, 4);
head.set([8, 6, 0, 0, 0], 8);
writeFileSync(
  new URL('../../assets/opening-sky.png', import.meta.url),
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
