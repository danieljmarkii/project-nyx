// Bakes assets/splash-icon.png, the launch picture (CUL-3360): the opening film's first
// frame, a thin upright moon and the teal dot. iOS centres the picture on the screen and the
// moon does not stand at the centre, so where it stands is baked into the picture.
//
//   node scripts/opening/bake-splash.mjs
//
// `app.json` draws it WIDTH points wide. The numbers are `openingMotion.ts`'s, restated
// because this file cannot load React Native; `splashPicture.test.ts` decodes the picture and
// holds it to the film's own first frame, so the two cannot drift.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const WIDTH = 160;
const SCALE = 6;
const SIZE = WIDTH * SCALE;
const MOON = [0xf2, 0xee, 0xe4];
const TEAL = [0x00, 0xc2, 0xa8];

// Icon units: the moon is 330, and one is 57/330 of a point. The bite starts at 50, and its
// radius is the one that keeps the moon's two tips where the finished icon has them.
const U = 57 / 330;
const centre = WIDTH / 2;
const moon = { x: centre + 60 * U, y: centre, r: 57 };
const bite = { x: moon.x + 50 * U, y: centre, r: Math.hypot(189.7 - 50, 270) * U };
const dot = { x: moon.x + 140 * U, y: centre, r: 70 * U };
const inside = (c, x, y) => Math.hypot(x - c.x, y - c.y) <= c.r;

const FINE = 8;
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let j = 0; j < SIZE; j += 1) {
  for (let i = 0; i < SIZE; i += 1) {
    let hits = 0;
    for (let b = 0; b < FINE; b += 1) {
      for (let a = 0; a < FINE; a += 1) {
        const x = (i + (a + 0.5) / FINE) / SCALE;
        const y = (j + (b + 0.5) / FINE) / SCALE;
        if (inside(dot, x, y) || (inside(moon, x, y) && !inside(bite, x, y))) hits += 1;
      }
    }
    const o = j * (SIZE * 4 + 1) + 1 + i * 4;
    // Every pixel carries its shape's colour, clear ones too, so a resize never greys an edge.
    const near = Math.hypot((i + 0.5) / SCALE - dot.x, (j + 0.5) / SCALE - dot.y) < dot.r + 2;
    raw.set(near ? TEAL : MOON, o);
    raw[o + 3] = Math.round((255 * hits) / (FINE * FINE));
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
  new URL('../../assets/splash-icon.png', import.meta.url),
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
