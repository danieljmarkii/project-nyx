import { readFileSync } from 'fs';
import { join } from 'path';
import { openingSeatsFor } from './OpeningFilm';
import { BITE_R, DOT_R, MOON_R, openingFilm } from './openingMotion';
import { colorRoles, theme } from '../../constants/theme';

jest.mock('../../lib/storage', () => ({}));

// The launch picture is the film's first frame (CUL-3360). The picture is decoded and every
// pixel asked what the film draws at that point, so neither can move without the other.
const { PNG } = require('pngjs') as { PNG: { sync: { read: (b: Buffer) => { width: number; height: number; data: Buffer } } } };
const root = join(__dirname, '..', '..');
const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as { expo: { plugins: (string | [string, Record<string, unknown>])[] } };
const options = (name: string) => app.expo.plugins.find((p): p is [string, Record<string, unknown>] => p[0] === name)?.[1] ?? {};
const splash = options('expo-splash-screen');

it('stands on the film\'s own night, with the clock already light', () => {
  expect(splash.backgroundColor).toBe(theme.colorBrandNight);
  expect(options('expo-status-bar').style).toBe('light');
});

it.each([[375, 667], [393, 852], [440, 956]])('is the first frame, point for point, at %i by %i', (width, height) => {
  const picture = PNG.sync.read(readFileSync(join(root, String(splash.image))));
  const points = splash.imageWidth as number;
  const scale = picture.width / points;
  expect([picture.width, picture.height, scale % 3]).toEqual([points * 6, points * 6, 0]);
  const seats = openingSeatsFor({ frame: { width, height }, rail: null, column: { width, gutters: { left: 0, right: 0 } }, safeBottom: 0 });
  const p = openingFilm('long', seats).pose(0);
  const inside = (c: { x: number; y: number; sx: number }, r: number, x: number, y: number) => Math.hypot(x - c.x, y - c.y) - r * c.sx;
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const EDGE = 0.2;
  let drawn = 0;
  for (let j = 0; j < picture.height; j += 3) {
    for (let i = 0; i < picture.width; i += 3) {
      // Centred on the window, as iOS stands it.
      const x = width / 2 + (i + 0.5) / scale - points / 2;
      const y = height / 2 + (j + 0.5) / scale - points / 2;
      const [dot, moon, bite] = [inside(p.teal, DOT_R, x, y), inside(p.full, MOON_R, x, y), inside(p.bite, BITE_R, x, y)];
      if ([dot, moon, bite].some((d) => Math.abs(d) < EDGE)) continue;
      const want = dot < 0 ? colorRoles.brand.markDot : moon < 0 && bite > 0 ? theme.colorMoonlight : null;
      const o = (j * picture.width + i) * 4;
      if (want === null) {
        if (picture.data[o + 3] !== 0) throw new Error(`drawn at ${x}, ${y}`);
      } else {
        drawn += 1;
        const got = [...picture.data.subarray(o, o + 4)];
        if (String(got) !== String([...rgb(want), 255])) throw new Error(`${got} at ${x}, ${y}, not ${want}`);
      }
    }
  }
  expect(drawn).toBeGreaterThan(5000);
});
