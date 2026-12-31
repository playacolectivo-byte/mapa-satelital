/**
 * Prepare the local Tizimín review from the private Wayback 11019 working set.
 * Run from root with node scripts/tizimin-preview.mjs (Node 24, sharp).
 * Inputs: work/tizimin/11019-{z}-{y}-{x}.jpg, with any gaps reported
 * in missing.json. Restart Vite after regenerating the private index.
 * Never copy the source photos or this cache to public/ or the deployment.
 */
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { tintPan } from '../lib/tizimin-color.ts';

const require = createRequire(import.meta.url);
const store = existsSync('node_modules/.pnpm')
  ? readdirSync('node_modules/.pnpm')
  : [];
const sharp = require(
  require.resolve('sharp', {
    paths: [
      process.cwd(),
      ...store
        .filter((s) => s.startsWith('sharp@'))
        .map((s) => resolve('node_modules/.pnpm', s)),
    ],
  }),
);
const root = 'work/tizimin',
  out = root + '/preview';
const data = 'public/data/municipalities/tizimin/';
const grid = readFileSync(data + 'landsat-color-2011.bin');
const { profiles } = JSON.parse(readFileSync(data + 'reference-2011.json'));
const source = (z, x, y) => root + '/11019-' + z + '-' + y + '-' + x + '.jpg';
const id = (x, y) => x + ',' + y;
const coords = (key) => key.split(',').map(Number);
const raw = { width: 256, height: 256, channels: 4 };
const stations = [];
const levels = new Map([[17, new Set()]]);
for (const {
  fixed: [lon, lat],
} of profiles) {
  const u = ((180 + lon) / 360) * 131072,
    v = (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * 65536;
  stations.push([u * 256, v * 256]);
  const cx = Math.floor(u),
    cy = Math.floor(v);
  for (let x = cx - 3; x <= cx + 3; x++)
    for (let y = cy - 3; y <= cy + 3; y++) levels.get(17).add(id(x, y));
}
for (let z = 16; z >= 10; z--)
  levels.set(
    z,
    new Set(
      [...levels.get(z + 1)].map((key) => {
        const [x, y] = coords(key);
        return id(x >> 1, y >> 1);
      }),
    ),
  );
const missing = [];
for (const [z, cells] of levels)
  for (const key of cells) {
    const [x, y] = coords(key);
    if (!existsSync(source(z, x, y))) missing.push([11019, z, y, x]);
  }
mkdirSync(out, { recursive: true });
if (missing.length) {
  writeFileSync(root + '/missing.json', JSON.stringify(missing));
  throw Error(
    missing.length + ' source tiles missing, see work/tizimin/missing.json',
  );
}
async function readTile(z, x, y) {
  const rgba = await sharp(source(z, x, y))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const pixels = new Uint8ClampedArray(
    rgba.buffer,
    rgba.byteOffset,
    rgba.length,
  );
  if (z === 17) tintPan(pixels, x, y, grid);
  return pixels;
}

// Wayback metadata footprints projected into z17 tile space. Restrict the
// correction to the three acquisition boundaries, never to ordinary tile edges.
const joins = [
  [33563.335, 57491.079, 0.01035],
  [33585.454, 57498.293, 0.00168],
  [33644.008, 57511.784, 0.00242],
];
async function balance(z) {
  const strips = new Map(),
    scale = 2 ** (17 - z);
  if (z < 14) return strips;
  for (const [lon, lat, slope] of joins) {
    const left = lon / scale,
      top = lat / scale;
    const base = Math.floor(left);
    const ys = [...levels.get(z)]
      .map(coords)
      .filter(([x]) => x === base)
      .map(([, y]) => y);
    const first = Math.min(...ys),
      height = (Math.max(...ys) + 1 - first) * 256;
    const lines = new Int32Array(height),
      prefix = new Float64Array(3 * (height + 1));
    const pixels = new Map();
    for (const y of ys)
      for (const x of [base - 1, base, base + 1]) {
        if (levels.get(z).has(id(x, y)))
          pixels.set(id(x, y), await readTile(z, x, y));
      }
    for (let r = 0; r < height; r++) {
      const row = first + r / 256,
        y = Math.floor(row);
      const at = (c, k) =>
        pixels.get(id(base + (c >> 8), y))?.[
          4 * ((r % 256) * 256 + (c & 255)) + k
        ];
      const predicted = Math.round(256 * (left - base + slope * (row - top)));
      let cut = predicted,
        best = -Infinity;
      // The JPG discontinuity is quantized a pixel either side of the footprint.
      for (let c = predicted - 2; c <= predicted + 2; c++) {
        let score = -6 * Math.abs(c - predicted);
        for (let k = 0; k < 3; k++) score += Math.abs(at(c, k) - at(c - 1, k));
        if (score > best) {
          best = score;
          cut = c;
        }
      }
      lines[r] = cut + base * 256;
      for (let k = 0; k < 3; k++) {
        let jump = 0;
        for (let d = 0; d < 6; d++)
          jump += ((at(cut + d, k) - at(cut - 1 - d, k)) * (6 - d)) / 21;
        prefix[3 * (r + 1) + k] =
          prefix[3 * r + k] + (row >= top && Number.isFinite(jump) ? jump : 0);
      }
    }
    // Equalize low frequencies only. Widen the along-seam averaging window
    // with distance, so beach texture stays in place and no rows are cloned.
    for (const [key, rgba] of pixels) {
      const [x, y] = coords(key);
      for (let j = 0; j < 256; j++) {
        const r = (y - first) * 256 + j,
          cut = lines[r] - x * 256;
        if (y + j / 256 < top) continue;
        for (
          let c = Math.max(0, cut - 140);
          c < Math.min(256, cut + 140);
          c++
        ) {
          const dist = Math.abs(c - cut + 0.5),
            t = 1 - dist / 140;
          const radius = 2 + Math.floor(dist * 0.55);
          const a = Math.max(0, r - radius),
            b = Math.min(height, r + radius + 1);
          const edge = Math.min(
            1,
            pixels.has(id(x, y - 1)) ? 1 : j / 30,
            pixels.has(id(x, y + 1)) ? 1 : (255 - j) / 30,
            pixels.has(id(x - 1, y)) ? 1 : c / 30,
            pixels.has(id(x + 1, y)) ? 1 : (255 - c) / 30,
          );
          const weight = (c < cut ? 0.49 : -0.49) * t * t * (3 - 2 * t) * edge;
          for (let k = 0; k < 3; k++) {
            const jump = (prefix[3 * b + k] - prefix[3 * a + k]) / (b - a);
            rgba[(j * 256 + c) * 4 + k] +=
              weight * Math.max(-125, Math.min(125, jump));
          }
        }
      }
      // Taper the high-frequency contrast mismatch of WV01 and WV02.
      // Preserve the DC component, all coordinates and the shoreline gradient.
      if (z === 17 && base === 33644) {
        const blurred = await sharp(rgba, { raw }).blur(1.2).raw().toBuffer();
        for (let j = 0; j < 256; j++)
          for (let i = 0; i < 256; i++) {
            const delta = x * 256 + i + 0.5 - lines[(y - first) * 256 + j];
            const water = Math.min(
              1,
              Math.max(0, ((57517.83 - y) * 256 - j) / 60),
            );
            const gain =
              (delta < 0 ? -0.37 + 0.37 * water : -0.55 * water) *
              Math.max(0, 1 - Math.abs(delta) / 118);
            const p = (j * 256 + i) * 4;
            for (let k = 0; k < 3; k++)
              rgba[p + k] += gain * (rgba[p + k] - blurred[p + k]);
          }
      }
      strips.set(key, rgba);
    }
  }
  return strips;
}

// Fade along the coast, rather than along the stair-stepped edges of the
// tile set. Only the outer context (over 350 m away) uses regional pixels.
// Carry the alpha mask independently through every reduction.
function feather(tile, x, y) {
  const near = stations.filter(
    ([u, v]) =>
      Math.abs(u - x * 256 - 128) < 900 && Math.abs(v - y * 256 - 128) < 900,
  );
  const mask = new Uint8ClampedArray(33 * 33);
  for (let j = 0; j <= 32; j++)
    for (let i = 0; i <= 32; i++) {
      let d2 = 768 * 768;
      for (const [u, v] of near) {
        const dx = x * 256 + i * 8 - u,
          dy = y * 256 + j * 8 - v;
        d2 = Math.min(d2, dx * dx + dy * dy);
      }
      const t = Math.min(1, (768 - Math.sqrt(d2)) / 448);
      mask[j * 33 + i] = 255 * t * t * (3 - 2 * t);
    }
  for (let j = 0; j < 256; j++)
    for (let i = 0; i < 256; i++) {
      const p = (j >> 3) * 33 + (i >> 3),
        fx = ((i % 8) + 0.5) / 8,
        fy = ((j % 8) + 0.5) / 8;
      tile[(j * 256 + i) * 4 + 3] = Math.round(
        (1 - fy) * ((1 - fx) * mask[p] + fx * mask[p + 1]) +
          fy * ((1 - fx) * mask[p + 33] + fx * mask[p + 34]),
      );
    }
}
let children = new Map();
const manifest = {};
for (const [z, cells] of levels) {
  const strips = await balance(z);
  const next = new Map(),
    queue = [...cells];
  async function worker() {
    while (queue.length) {
      const key = queue.pop(),
        [x, y] = coords(key);
      let tile;
      if (z === 17) {
        tile = strips.get(key) ?? (await readTile(z, x, y));
      } else {
        const parts = [];
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            const input = children.get(id(2 * x + i, 2 * y + j));
            if (input)
              parts.push({
                input,
                left: 128 * i,
                top: 128 * j,
                raw: { width: 128, height: 128, channels: 4 },
              });
          }
        tile = await sharp({ create: { ...raw, background: '#00000000' } })
          .composite(parts)
          .raw()
          .toBuffer();
      }
      const name = z + '-' + x + '-' + y;
      const base = strips.get(key);
      const backdrop = base ? sharp(base, { raw }) : sharp(source(z, x, y));
      const display =
        z === 17
          ? sharp(tile, { raw })
          : backdrop.composite([{ input: tile, raw }]);
      await display
        .webp({ quality: 95, effort: 2 })
        .toFile(out + '/' + name + '.webp');
      manifest[name] = true;
      if (z === 17) feather(tile, x, y);
      next.set(
        key,
        await sharp(tile, { raw })
          .resize(128, 128, { kernel: 'linear' })
          .raw()
          .toBuffer(),
      );
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  children = next;
  console.log(z, cells.size);
}
writeFileSync(
  out + '/index.json',
  JSON.stringify(Object.keys(manifest).sort()),
);
