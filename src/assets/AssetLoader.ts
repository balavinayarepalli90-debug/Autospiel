import {
  CanvasTexture,
  ClampToEdgeWrapping,
  EquirectangularReflectionMapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  TextureLoader,
} from 'three';
import { PERF, WORLD } from '../physics/vehicleConfig';
import {
  TEXTURE_MANIFEST,
  type ProceduralKind,
  type TextureKey,
  type TextureManifestEntry,
} from './textureManifest';

export type LoadedTextures = Record<TextureKey, Texture>;

/* ---------- deterministic tileable value noise ---------- */

function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Tileable value noise: period p cells, sampled at (x, y) in cell units. */
function vnoise(x: number, y: number, p: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const m = (v: number): number => ((v % p) + p) % p;
  const a = hash2(m(x0), m(y0), seed);
  const b = hash2(m(x0 + 1), m(y0), seed);
  const c = hash2(m(x0), m(y0 + 1), seed);
  const d = hash2(m(x0 + 1), m(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Tileable fBm over [0,1)^2 uv; base period in cells, octaves double the period. */
function fbm(u: number, v: number, period: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = period;
  for (let o = 0; o < octaves; o++) {
    sum += vnoise(u * p, v * p, p, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

type HeightFn = (u: number, v: number) => number;

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for procedural textures');
  return { canvas, ctx };
}

function paintPixels(
  size: number,
  fn: (u: number, v: number) => [number, number, number],
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x / size, y / size);
      const i = (y * size + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function normalFromHeight(size: number, height: HeightFn, strength: number): HTMLCanvasElement {
  const hts = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) hts[y * size + x] = height(x / size, y / size);
  }
  const at = (x: number, y: number): number => hts[((y + size) % size) * size + ((x + size) % size)]!;
  return paintPixels(size, (u, v) => {
    const x = Math.round(u * size);
    const y = Math.round(v * size);
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const len = Math.hypot(dx, dy, 1);
    return [(-dx / len) * 127.5 + 127.5, (dy / len) * 127.5 + 127.5, (1 / len) * 127.5 + 127.5];
  });
}

/* Asphalt: dark binder + bright aggregate chips + faint wheel-track polish. */
const asphaltHeight: HeightFn = (u, v) => {
  const chips = vnoise(u * 96, v * 96, 96, 3);
  return Math.pow(chips, 3) * 0.9 + fbm(u, v, 8, 3, 9) * 0.25;
};
const gravelHeight: HeightFn = (u, v) => {
  const stones = vnoise(u * 40, v * 40, 40, 5);
  return Math.pow(stones, 2) * 0.8 + vnoise(u * 120, v * 120, 120, 6) * 0.3;
};
const seaHeight: HeightFn = (u, v) => fbm(u, v, 6, 4, 21) * 0.8 + vnoise(u * 48, v * 12, 48, 23) * 0.25;

function createSky(): HTMLCanvasElement {
  // Equirectangular: v=0 zenith, v=0.5 horizon, v=1 nadir.
  const w = 2048;
  const h = 1024;
  const { canvas, ctx } = makeCanvas(w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, WORLD.skyZenith);
  g.addColorStop(0.3, WORLD.skyMid);
  g.addColorStop(0.46, WORLD.skyHaze);
  g.addColorStop(0.5, WORLD.skyHorizon);
  g.addColorStop(0.53, WORLD.skyGround);
  g.addColorStop(1, WORLD.skyGround);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Warm forward-scatter glow around the sun azimuth (wraps horizontally).
  const sd = WORLD.sunDirection;
  const az = Math.atan2(sd.x, sd.z);
  const su = 0.5 + az / (2 * Math.PI);
  const sv = 0.5 - Math.asin(sd.y / Math.hypot(sd.x, sd.y, sd.z)) / Math.PI;
  for (const off of [-1, 0, 1]) {
    const cx = (su + off) * w;
    const glow = ctx.createRadialGradient(cx, sv * h, 2, cx, sv * h, h * 0.35);
    glow.addColorStop(0, 'rgba(255, 238, 205, 0.85)');
    glow.addColorStop(0.15, 'rgba(255, 225, 180, 0.35)');
    glow.addColorStop(1, 'rgba(255, 215, 170, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }
  // Soft high cirrus streaks.
  ctx.globalAlpha = 0.12;
  for (let i = 0; i < 26; i++) {
    const x = hash2(i, 1, 41) * w;
    const y = (0.36 + hash2(i, 2, 41) * 0.08) * h;
    const len = 120 + hash2(i, 3, 41) * 380;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(x, y, len, 2 + hash2(i, 4, 41) * 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

function createProcedural(kind: ProceduralKind, size: number): HTMLCanvasElement {
  switch (kind) {
    case 'sky':
      return createSky();
    case 'asphalt':
      return paintPixels(size, (u, v) => {
        const chips = vnoise(u * 96, v * 96, 96, 3);
        const blotch = fbm(u, v, 4, 4, 11);
        const fine = vnoise(u * 256, v * 256, 256, 4);
        let base = 38 + blotch * 22 + fine * 10;
        if (chips > 0.82) base += (chips - 0.82) * 260; // pale aggregate stones
        const tar = fbm(u, v, 3, 3, 77) > 0.72 ? -8 : 0; // patched sealant
        const c = Math.max(18, Math.min(150, base + tar));
        return [c * 1.03, c, c * 0.95];
      });
    case 'roughness':
      return paintPixels(size, (u, v) => {
        const n = fbm(u, v, 6, 3, 13);
        const c = 175 + n * 60;
        return [c, c, c];
      });
    case 'asphaltNormal':
      return normalFromHeight(size, asphaltHeight, 3.0);
    case 'gravel':
      return paintPixels(size, (u, v) => {
        const stones = vnoise(u * 40, v * 40, 40, 5);
        const dirt = fbm(u, v, 5, 4, 31);
        const pebble = vnoise(u * 120, v * 120, 120, 6);
        const t = stones * 0.55 + pebble * 0.2 + dirt * 0.25;
        return [96 + t * 92, 84 + t * 76, 64 + t * 56];
      });
    case 'gravelNormal':
      return normalFromHeight(size, gravelHeight, 4.0);
    case 'rock':
      return paintPixels(size, (u, v) => {
        const strata = Math.sin((v + fbm(u, v, 4, 3, 51) * 0.35) * Math.PI * 18) * 0.5 + 0.5;
        const n = fbm(u, v, 6, 5, 53);
        const t = n * 0.7 + strata * 0.3;
        return [92 + t * 70, 84 + t * 62, 74 + t * 52];
      });
    case 'ground':
      return paintPixels(size, (u, v) => {
        const n = fbm(u, v, 6, 5, 61);
        const tuft = vnoise(u * 160, v * 160, 160, 62);
        const t = n * 0.75 + tuft * 0.25;
        return [150 + t * 80, 140 + t * 72, 110 + t * 60];
      });
    case 'seaNormal':
      return normalFromHeight(size, seaHeight, 2.0);
  }
}

function configureTexture(tex: Texture, entry: TextureManifestEntry): Texture {
  tex.colorSpace = entry.colorSpace === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
  tex.wrapS = entry.wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.wrapT = entry.wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = PERF.anisotropy;
  if (entry.key === 'sky') tex.mapping = EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Optional generated texture files are probed with a HEAD request first so absent files
 * never trigger a failed image load. The dev/preview servers answer unknown paths with the
 * SPA index (text/html), which counts as "absent".
 */
async function fileExists(path: string): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(path, { method: 'HEAD' });
  } catch (err: unknown) {
    // Offline / network failure: report it, then the procedural fallback keeps boot working.
    console.warn(`[Autospiel] texture probe failed for ${path}, using procedural fallback`, err);
    return false;
  }
  const type = res.headers.get('content-type') ?? '';
  return res.ok && type.startsWith('image/');
}

async function loadFile(loader: TextureLoader, entry: TextureManifestEntry): Promise<Texture | null> {
  if (!(await fileExists(entry.path))) return null;
  try {
    return configureTexture(await loader.loadAsync(entry.path), entry);
  } catch (err: unknown) {
    // The file exists but failed to decode: say so, then use the procedural fallback.
    console.warn(`[Autospiel] texture ${entry.path} failed to decode, using procedural fallback`, err);
    return null;
  }
}

export async function loadGameTextures(): Promise<{
  textures: LoadedTextures;
  sources: Record<TextureKey, 'file' | 'procedural'>;
}> {
  const loader = new TextureLoader();
  const textures = {} as LoadedTextures;
  const sources = {} as Record<TextureKey, 'file' | 'procedural'>;

  await Promise.all(
    TEXTURE_MANIFEST.map(async (entry) => {
      const fileTex = await loadFile(loader, entry);
      if (fileTex) {
        textures[entry.key] = fileTex;
        sources[entry.key] = 'file';
      } else {
        const tex = new CanvasTexture(createProcedural(entry.fallback, entry.size));
        textures[entry.key] = configureTexture(tex, entry);
        sources[entry.key] = 'procedural';
      }
    }),
  );

  return { textures, sources };
}
