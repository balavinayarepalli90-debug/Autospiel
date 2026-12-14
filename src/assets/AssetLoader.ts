import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  ClampToEdgeWrapping,
} from 'three';
import { TEXTURE_MANIFEST, type TextureKey, type TextureManifestEntry } from './textureManifest';

export type LoadedTextures = Record<TextureKey, Texture>;

function hashNoise(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function createProcedural(
  kind: TextureManifestEntry['fallback'],
  size = 512,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for procedural textures');
  }

  if (kind === 'sky') {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#6a8fb5');
    g.addColorStop(0.45, '#c9a87a');
    g.addColorStop(0.62, '#e8c49a');
    g.addColorStop(0.72, '#8a9a7a');
    g.addColorStop(1, '#3d4a3a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // soft sun disc
    const sun = ctx.createRadialGradient(size * 0.72, size * 0.48, 4, size * 0.72, size * 0.48, size * 0.18);
    sun.addColorStop(0, 'rgba(255, 220, 160, 0.9)');
    sun.addColorStop(0.35, 'rgba(255, 180, 100, 0.35)');
    sun.addColorStop(1, 'rgba(255, 160, 80, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, size, size);
  } else if (kind === 'asphalt') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n =
          hashNoise(x * 0.37, y * 0.41) * 0.45 +
          hashNoise(x * 0.11, y * 0.13) * 0.25 +
          hashNoise(x * 1.7, y * 1.9) * 0.2 +
          hashNoise(x * 4.1, y * 3.7) * 0.1;
        const polish = 1 - Math.min(1, Math.abs(x / size - 0.5) * 2.2) * 0.12;
        const base = (48 + n * 55) * polish;
        const i = (y * size + x) * 4;
        img.data[i] = base * 1.08;
        img.data[i + 1] = base * 1.0;
        img.data[i + 2] = base * 0.88;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else if (kind === 'roughness') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n = hashNoise(x * 0.5, y * 0.5);
        const polish = Math.min(1, Math.abs(x / size - 0.5) * 2.4);
        const v = 150 + n * 40 - (1 - polish) * 25;
        const i = (y * size + x) * 4;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else if (kind === 'gravel') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n =
          hashNoise(x * 0.9, y * 0.85) * 0.5 +
          hashNoise(x * 0.2, y * 0.22) * 0.35 +
          hashNoise(x * 2.4, y * 2.1) * 0.15;
        const i = (y * size + x) * 4;
        img.data[i] = 110 + n * 70;
        img.data[i + 1] = 95 + n * 55;
        img.data[i + 2] = 70 + n * 40;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#c9843a';
    ctx.beginPath();
    ctx.moveTo(size * 0.2, size * 0.7);
    ctx.lineTo(size * 0.5, size * 0.25);
    ctx.lineTo(size * 0.8, size * 0.7);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function configureTexture(tex: Texture, entry: TextureManifestEntry): Texture {
  tex.colorSpace = entry.colorSpace === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
  tex.wrapS = entry.wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.wrapT = entry.wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

async function tryLoadFile(
  loader: TextureLoader,
  entry: TextureManifestEntry,
): Promise<Texture | null> {
  try {
    const tex = await loader.loadAsync(entry.path);
    return configureTexture(tex, entry);
  } catch {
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
      const fileTex = await tryLoadFile(loader, entry);
      if (fileTex) {
        textures[entry.key] = fileTex;
        sources[entry.key] = 'file';
      } else {
        const proc = createProcedural(entry.fallback, entry.key === 'sky' ? 1024 : 512);
        textures[entry.key] = configureTexture(proc, entry);
        sources[entry.key] = 'procedural';
      }
    }),
  );

  return { textures, sources };
}
