import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  ClampToEdgeWrapping,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Water } from 'three/addons/objects/Water.js';
import {
  PERF,
  QUALITY,
  TERRAIN,
  TRACK,
  WATER,
  WORLD,
  type QualityPreset,
} from '../physics/vehicleConfig';
import type { LoadedTextures } from '../assets/AssetLoader';

export function buildCoastalSpline(): CatmullRomCurve3 {
  // Scenic loop: long coastal straight → sweepers → mountain climb → descent
  const pts: Vector3[] = [
    new Vector3(0, 0, -40),
    new Vector3(0, 0, 40),
    new Vector3(8, 0.5, 110),
    new Vector3(40, 1.5, 170),
    new Vector3(100, 3, 200),
    new Vector3(160, 5, 180),
    new Vector3(200, 7, 120),
    new Vector3(210, 9, 40),
    new Vector3(190, 10, -30),
    new Vector3(140, 8, -80),
    new Vector3(70, 5, -110),
    new Vector3(10, 2, -120),
    new Vector3(-50, 1, -100),
    new Vector3(-90, 0.5, -50),
    new Vector3(-70, 0, 0),
    new Vector3(-30, 0, -20),
  ];
  return new CatmullRomCurve3(pts, true, 'catmullrom', 0.25);
}

/** Arc-length frames along the spline: point, horizontal left-normal and distance. */
interface Frames {
  count: number;
  p: Vector3[];
  n: Vector3[];
  dist: number[];
  length: number;
}

interface TerrainGrid {
  size: number;
  segs: number;
  cx: number;
  cz: number;
  heights: Float32Array;
  normalsY: Float32Array;
  roadDists: Float32Array;
}

interface VegInstancedLayer {
  mesh: InstancedMesh;
  fullCount: number;
  kind: 'veg' | 'grass';
}

function buildFrames(curve: CatmullRomCurve3, spacing: number): Frames {
  const length = curve.getLength();
  const count = Math.ceil(length / spacing);
  const p: Vector3[] = [];
  const n: Vector3[] = [];
  const dist: number[] = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const pt = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    p.push(pt);
    n.push(new Vector3(-t.z, 0, t.x).normalize());
    dist.push(u * length);
  }
  return { count, p, n, dist, length };
}

/** Road surface height (relative to the spline) at lateral offset `lat` (matches physics camber). */
function roadY(lat: number): number {
  return TRACK.roadSurfaceOffset - TRACK.roadCamber * (lat / TRACK.roadHalfWidth);
}

/**
 * Generic swept strip between two lateral offsets. `yAt(lat)` gives height above the spline.
 * `keep(i)` can skip segments (dashed lines). UVs are world-scaled (m / tile).
 */
function sweptStrip(
  f: Frames,
  latA: number,
  latB: number,
  yAt: (lat: number) => number,
  tileM: number,
  keep: (dist: number) => boolean = () => true,
): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let v = 0;
  for (let i = 0; i < f.count; i++) {
    const d0 = f.dist[i]!;
    if (!keep(d0)) continue;
    for (const j of [i, i + 1]) {
      const p = f.p[j]!;
      const n = f.n[j]!;
      for (const lat of [latA, latB]) {
        pos.push(p.x + n.x * lat, p.y + yAt(lat), p.z + n.z * lat);
        uv.push(lat / tileM, f.dist[j]! / tileM);
      }
    }
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    v += 4;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal');
  let sumY = 0;
  for (let k = 0; k < nrm.count; k++) sumY += nrm.getY(k);
  if (sumY < 0) {
    for (let k = 0; k < idx.length; k += 3) {
      const t = idx[k + 1]!;
      idx[k + 1] = idx[k + 2]!;
      idx[k + 2] = t;
    }
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  return geo;
}

/** W-beam guardrail: profile bulges toward the road. side = +1 (right) or -1 (left). */
function buildWBeam(f: Frames, side: 1 | -1): BufferGeometry {
  const lo = WORLD.railHeightLow;
  const hi = WORLD.railHeightHigh;
  const b = WORLD.railBulge;
  const q = (hi - lo) / 4;
  const profile: [number, number][] = [
    [lo, 0],
    [lo + q, b],
    [lo + 2 * q, 0.02],
    [lo + 3 * q, b],
    [hi, 0],
  ];
  const cols = profile.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= f.count; i++) {
    const p = f.p[i]!;
    const n = f.n[i]!;
    for (const [h, inward] of profile) {
      const lat = side * (TRACK.guardrailOffset - inward);
      pos.push(p.x + n.x * lat, p.y + h, p.z + n.z * lat);
    }
  }
  for (let i = 0; i < f.count; i++) {
    for (let k = 0; k < cols - 1; k++) {
      const a = i * cols + k;
      const c = (i + 1) * cols + k;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function hash2d(ix: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function valueNoise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const h = (a: number, b: number): number => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = h(xi, zi);
  const bb = h(xi + 1, zi);
  const c = h(xi, zi + 1);
  const d = h(xi + 1, zi + 1);
  return a + (bb - a) * sx + (c - a) * sz + (a - bb - c + d) * sx * sz;
}

function fbm2(x: number, z: number, oct: number): number {
  let s = 0;
  let a = 0.5;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < oct; o++) {
    s += valueNoise2(x * f, z * f) * a;
    norm += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

/** Signed distance inland from the coastline (negative = sea). */
function coastDistance(x: number, z: number): number {
  const wobble = (fbm2(x * 0.012, z * 0.012, 3) - 0.5) * 30;
  return Math.min(x - WORLD.coastX, z - WORLD.coastZ) + wobble;
}

/** Bilinear lookup into the built terrain heightfield grid. */
function sampleTerrainGrid(
  grid: TerrainGrid,
  x: number,
  z: number,
): { y: number; slope: number; approxRoadDist: number } | null {
  const half = grid.size * 0.5;
  const u = ((x - (grid.cx - half)) / grid.size) * grid.segs;
  const v = ((z - (grid.cz - half)) / grid.size) * grid.segs;
  if (u < 1 || v < 1 || u >= grid.segs - 1 || v >= grid.segs - 1) return null;

  const ix = Math.floor(u);
  const iz = Math.floor(v);
  const fx = u - ix;
  const fz = v - iz;
  const stride = grid.segs + 1;
  const i00 = iz * stride + ix;
  const i10 = i00 + 1;
  const i01 = i00 + stride;
  const i11 = i01 + 1;

  const w00 = (1 - fx) * (1 - fz);
  const w10 = fx * (1 - fz);
  const w01 = (1 - fx) * fz;
  const w11 = fx * fz;

  const y =
    grid.heights[i00]! * w00 +
    grid.heights[i10]! * w10 +
    grid.heights[i01]! * w01 +
    grid.heights[i11]! * w11;

  const ny =
    grid.normalsY[i00]! * w00 +
    grid.normalsY[i10]! * w10 +
    grid.normalsY[i01]! * w01 +
    grid.normalsY[i11]! * w11;

  const approxRoadDist =
    grid.roadDists[i00]! * w00 +
    grid.roadDists[i10]! * w10 +
    grid.roadDists[i01]! * w01 +
    grid.roadDists[i11]! * w11;

  return { y, slope: Math.max(0, 1 - ny), approxRoadDist };
}

/** Exact nearest horizontal distance to the track spline frames. */
function minDistToRoad(f: Frames, x: number, z: number): number {
  let bestSq = Infinity;
  for (let i = 0; i < f.count; i++) {
    const p = f.p[i]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestSq) bestSq = d2;
  }
  return Math.sqrt(bestSq);
}

/** Build a merged 3-tier coastal pine / cypress crown geometry (1 draw call via InstancedMesh). */
function buildPineCrownGeometry(): BufferGeometry {
  const tier1 = new ConeGeometry(1.45, 2.5, 7, 1);
  tier1.translate(0, 2.45, 0);
  const tier2 = new ConeGeometry(1.12, 2.3, 7, 1);
  tier2.translate(0, 3.65, 0);
  const tier3 = new ConeGeometry(0.72, 1.9, 6, 1);
  tier3.translate(0, 4.85, 0);

  const merged = mergeGeometries([tier1, tier2, tier3], false);
  tier1.dispose();
  tier2.dispose();
  tier3.dispose();
  if (!merged) throw new Error('Failed to merge pine crown geometry');
  merged.computeVertexNormals();
  return merged;
}

/** Jittered low-poly organic rock or bush geometry (deterministic vertex displacement). */
function buildJitteredBlobGeometry(
  radius: number,
  detail: number,
  scaleY: number,
  jitter: number,
  seed: number,
): BufferGeometry {
  const geo = new IcosahedronGeometry(radius, detail);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    // Hash quantised vertex direction so shared vertices displace identically.
    const qx = Math.round(vx * 100);
    const qy = Math.round(vy * 100);
    const qz = Math.round(vz * 100);
    const n = hash2d(qx * 31 + qy, qz * 17 + qy, seed);
    const k = 1 - jitter * 0.5 + n * jitter;
    pos.setXYZ(i, vx * k, vy * k * scaleY, vz * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Crossed-quad grass tuft geometry (2 intersecting quads, upward normals for even foliage lighting). */
function buildGrassTuftGeometry(): BufferGeometry {
  const positions = new Float32Array([
    // Quad 1 along X
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
    // Quad 2 along Z
     0, 0, -0.5,
     0, 0,  0.5,
     0, 1,  0.5,
     0, 1, -0.5,
  ]);
  const normals = new Float32Array([
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geo;
}

/**
 * Alpha-tested procedural Mediterranean grass clump texture (neutral warm-greyscale with
 * root-to-tip shading so per-instance grassColor/dryGrassColor tinting integrates seamlessly).
 */
function createGrassTuftTexture(): Texture {
  const configure = (tex: Texture): Texture => {
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = ClampToEdgeWrapping;
    tex.wrapT = ClampToEdgeWrapping;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = PERF.anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  if (typeof document !== 'undefined') {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);

      const bladeCount = 19;
      for (let i = 0; i < bladeCount; i++) {
        const t = i / (bladeCount - 1); // 0..1 left-to-right fan
        const fan = t * 2 - 1; // -1..+1
        const baseX = size * (0.5 + fan * 0.32 + (hash2d(i, 1, 701) - 0.5) * 0.08);
        const halfBaseW = size * (0.024 + hash2d(i, 2, 701) * 0.02);
        const arch = 1 - Math.abs(fan) * 0.28;
        const height = size * (0.44 + arch * 0.38 + hash2d(i, 3, 701) * 0.14);
        const tipY = Math.max(5, size - height);
        const lean = fan * size * (0.18 + hash2d(i, 4, 701) * 0.16) + (hash2d(i, 5, 701) - 0.5) * 14;
        const tipX = Math.min(size - 3, Math.max(3, baseX + lean));
        const ctrlX = baseX + lean * 0.45;
        const ctrlY = size - height * 0.56;

        const shade = 0.9 + hash2d(i, 6, 701) * 0.16;
        const r0 = Math.min(255, Math.round(180 * shade));
        const g0 = Math.min(255, Math.round(180 * shade));
        const b0 = Math.min(255, Math.round(168 * shade));
        const r1 = Math.min(255, Math.round(238 * shade));
        const g1 = Math.min(255, Math.round(236 * shade));
        const b1 = Math.min(255, Math.round(222 * shade));
        const r2 = Math.min(255, Math.round(255 * shade));
        const g2 = Math.min(255, Math.round(253 * shade));
        const b2 = Math.min(255, Math.round(240 * shade));

        const grad = ctx.createLinearGradient(baseX, size, tipX, tipY);
        grad.addColorStop(0, `rgb(${r0},${g0},${b0})`);
        grad.addColorStop(0.45, `rgb(${r1},${g1},${b1})`);
        grad.addColorStop(1, `rgb(${r2},${g2},${b2})`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(baseX - halfBaseW, size);
        ctx.quadraticCurveTo(ctrlX - halfBaseW * 0.42, ctrlY, tipX, tipY);
        ctx.quadraticCurveTo(ctrlX + halfBaseW * 0.42, ctrlY, baseX + halfBaseW, size);
        ctx.closePath();
        ctx.fill();
      }

      // Fill RGB of transparent background with sunlit mid-blade luminance to prevent dark mip fringes.
      const img = ctx.getImageData(0, 0, size, size);
      const data = img.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3]! < 12) {
          data[i] = 228;
          data[i + 1] = 226;
          data[i + 2] = 214;
          data[i + 3] = 0;
        }
      }
      ctx.putImageData(img, 0, 0);
      return configure(new CanvasTexture(canvas));
    }
  }

  // Fallback procedural DataTexture when no 2D canvas is available.
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1); // 0 = root, 1 = tip (DataTexture flipY = false)
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      let inside = false;
      for (let b = 0; b < 9; b++) {
        const fan = (b / 8) * 2 - 1;
        const bx = 0.5 + fan * 0.24;
        const bh = 0.62 + (1 - Math.abs(fan) * 0.3) * 0.3;
        if (v > bh) continue;
        const prog = v / bh;
        const cx = bx + fan * 0.2 * prog * prog;
        const halfW = 0.045 * (1 - prog * 0.9);
        if (Math.abs(u - cx) <= halfW) {
          inside = true;
          break;
        }
      }
      const lum = Math.round(145 + v * 105);
      const idx = (y * size + x) * 4;
      data[idx] = inside ? lum : 192;
      data[idx + 1] = inside ? lum : 191;
      data[idx + 2] = inside ? Math.round(lum * 0.94) : 180;
      data[idx + 3] = inside ? 255 : 0;
    }
  }
  const dt = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  return configure(dt);
}

/** Create weathered asphalt material with tyre-polish lanes, bitumen repair patches and dusty edges. */
function buildRoadMaterial(tex: LoadedTextures): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    map: tex.asphaltAlbedo,
    roughnessMap: tex.asphaltRoughness,
    normalMap: tex.asphaltNormal,
    normalScale: new Vector2(0.75, 0.75),
    roughness: 1.0,
    metalness: 0.0,
  });
  const edgeDustColor = new Color(TERRAIN.edgeDustColor);
  mat.customProgramCacheKey = () => 'autospiel-road-wear-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uEdgeDustColor = { value: edgeDustColor };
    shader.defines = {
      ...shader.defines,
      ASPHALT_TILE_M: WORLD.asphaltTileM.toFixed(3),
      ROAD_HALF_W: TRACK.roadHalfWidth.toFixed(3),
      LANE_CENTER: TERRAIN.laneCenterOffset.toFixed(3),
      WHEEL_HALF_SPAN: TERRAIN.wheelTrackHalfSpan.toFixed(3),
      WHEEL_TRACK_W: TERRAIN.wheelTrackWidth.toFixed(3),
      WHEEL_DARKEN: TERRAIN.wheelTrackDarken.toFixed(3),
      WHEEL_ROUGH_SCALE: TERRAIN.wheelTrackRoughnessScale.toFixed(3),
      PATCH_BLOCK_M: TERRAIN.patchBlockLengthM.toFixed(3),
      PATCH_PROB: TERRAIN.patchProbability.toFixed(3),
      PATCH_DARKEN: TERRAIN.patchDarken.toFixed(3),
      EDGE_DUST_W: TERRAIN.edgeDustWidth.toFixed(3),
      EDGE_DUST_STR: TERRAIN.edgeDustStrength.toFixed(3),
    };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadCoords;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRoadCoords = uv * ASPHALT_TILE_M;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uEdgeDustColor;
varying vec2 vRoadCoords;
void computeRoadWear(vec2 rc, out float trackWear, out float patchMask, out float seamMask, out float edgeDust) {
  float absLat = abs(rc.x);
  float dIn = (absLat - (LANE_CENTER - WHEEL_HALF_SPAN)) / WHEEL_TRACK_W;
  float dOut = (absLat - (LANE_CENTER + WHEEL_HALF_SPAN)) / WHEEL_TRACK_W;
  float tWear = clamp(exp(-dIn * dIn) + exp(-dOut * dOut), 0.0, 1.0);
  float wearMod = 0.78 + 0.22 * sin(rc.y * 0.055) * cos(rc.y * 0.021);
  trackWear = tWear * wearMod;

  float blockIdx = floor(rc.y / PATCH_BLOCK_M);
  float h1 = fract(sin(blockIdx * 127.1 + 31.7) * 43758.5453);
  float h2 = fract(sin(blockIdx * 269.5 + 183.3) * 43758.5453);
  float h3 = fract(sin(blockIdx * 419.2 + 71.1) * 43758.5453);
  patchMask = 0.0;
  seamMask = 0.0;
  if (h1 < PATCH_PROB) {
    float pLat = (h2 * 2.0 - 1.0) * (ROAD_HALF_W - 1.65);
    float pHalfW = 0.85 + h3 * 0.75;
    float pStart = (0.12 + h2 * 0.35) * PATCH_BLOCK_M;
    float pLen = 3.2 + h3 * 4.5;
    float localY = mod(rc.y, PATCH_BLOCK_M);
    float dx = abs(rc.x - pLat) - pHalfW;
    float dy = max(pStart - localY, localY - (pStart + pLen));
    float sd = max(dx, dy);
    patchMask = 1.0 - smoothstep(-0.08, 0.04, sd);
    seamMask = (1.0 - smoothstep(0.0, 0.09, abs(sd))) * 0.45;
  }
  edgeDust = smoothstep(ROAD_HALF_W - EDGE_DUST_W, ROAD_HALF_W, absLat) * EDGE_DUST_STR;
}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float rwTrack, rwPatch, rwSeam, rwDust;
computeRoadWear(vRoadCoords, rwTrack, rwPatch, rwSeam, rwDust);
diffuseColor.rgb *= (1.0 - rwTrack * WHEEL_DARKEN);
diffuseColor.rgb *= (1.0 - rwPatch * PATCH_DARKEN - rwSeam * 0.35);
diffuseColor.rgb = mix(diffuseColor.rgb, uEdgeDustColor, rwDust);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor *= mix(1.0, WHEEL_ROUGH_SCALE, rwTrack);
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.86, rwPatch);
roughnessFactor = mix(roughnessFactor, 0.98, rwDust);`,
      );
  };
  return mat;
}

export class TrackBuilder {
  readonly group = new Group();
  readonly curve: CatmullRomCurve3;

  private readonly tex: LoadedTextures;
  private readonly fresnelNormalMap: Texture;
  private readonly fresnelWater: Mesh;
  private reflectiveWater: Water | null = null;
  private reflectiveWaterTexSize = 0;
  private readonly vegLayers: VegInstancedLayer[] = [];
  private readonly grassTimeUniform = { value: 0 };
  private readonly disposables: { dispose(): void }[] = [];

  constructor(tex: LoadedTextures, quality: QualityPreset = QUALITY.presets[QUALITY.defaultPreset]) {
    this.tex = tex;
    this.curve = buildCoastalSpline();
    const f = buildFrames(this.curve, 1.5);
    const hw = TRACK.roadHalfWidth;

    /* ---------- road with wear shader ---------- */
    const roadMat = buildRoadMaterial(tex);
    const road = new Mesh(sweptStrip(f, -hw, hw, roadY, WORLD.asphaltTileM), roadMat);
    road.receiveShadow = true;
    this.group.add(road);

    /* ---------- gravel shoulders (outside the road, sloping away, no overlap) ---------- */
    const shoulderMat = new MeshStandardMaterial({
      map: tex.gravelAlbedo,
      color: TERRAIN.shoulderTint,
      normalMap: tex.gravelNormal,
      normalScale: new Vector2(0.9, 0.9),
      roughness: 0.98,
      metalness: 0.0,
    });
    const sw = TRACK.shoulderWidth;
    const shoulderY = (sideSign: 1 | -1) => (lat: number): number => {
      const edge = roadY(sideSign * hw) - 0.012;
      const t = (Math.abs(lat) - hw) / sw;
      return edge - t * 0.09;
    };
    for (const s of [1, -1] as const) {
      const a = s * hw;
      const b = s * (hw + sw);
      const geo = sweptStrip(f, s > 0 ? a : b, s > 0 ? b : a, shoulderY(s), WORLD.gravelTileM);
      const m = new Mesh(geo, shoulderMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    /* ---------- markings: solid edge lines + dashed centre ---------- */
    const lineMat = new MeshStandardMaterial({
      color: 0xe9e4d8,
      roughness: 0.62,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const lift = (lat: number): number => roadY(lat) + WORLD.markingLift;
    const edgeLat = hw - WORLD.edgeLineInset;
    const ew = WORLD.edgeLineWidth * 0.5;
    const cw = WORLD.centreLineWidth * 0.5;
    const period = WORLD.dashLength + WORLD.dashGap;
    const markings = [
      sweptStrip(f, -edgeLat - ew, -edgeLat + ew, lift, 1),
      sweptStrip(f, edgeLat - ew, edgeLat + ew, lift, 1),
      sweptStrip(f, -cw, cw, lift, 1, (d) => d % period < WORLD.dashLength),
    ];
    for (const g of markings) {
      const m = new Mesh(g, lineMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    /* ---------- galvanised W-beam guardrails + posts ---------- */
    const railMat = new MeshStandardMaterial({
      color: WORLD.railColor,
      metalness: WORLD.railMetalness,
      roughness: WORLD.railRoughness,
      side: DoubleSide,
    });
    for (const s of [1, -1] as const) {
      const rail = new Mesh(buildWBeam(f, s), railMat);
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.group.add(rail);
    }
    const postGeo = new BoxGeometry(WORLD.postSize, WORLD.postHeight + 0.4, WORLD.postSize * 1.4);
    const postMat = new MeshStandardMaterial({ color: 0x9da2a3, metalness: 0.6, roughness: 0.55 });
    const step = Math.max(1, Math.round(WORLD.postSpacing / 1.5));
    const postCount = Math.ceil(f.count / step) * 2;
    const posts = new InstancedMesh(postGeo, postMat, postCount);
    const mtx = new Matrix4();
    const quat = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const scale = new Vector3(1, 1, 1);
    const pos = new Vector3();
    let pi = 0;
    for (let i = 0; i < f.count; i += step) {
      const p = f.p[i]!;
      const n = f.n[i]!;
      quat.setFromAxisAngle(up, Math.atan2(n.x, n.z));
      for (const s of [1, -1]) {
        const lat = s * (TRACK.guardrailOffset + 0.1);
        pos.set(p.x + n.x * lat, p.y + (WORLD.postHeight - 0.4) * 0.5, p.z + n.z * lat);
        mtx.compose(pos, quat, scale);
        posts.setMatrixAt(pi++, mtx);
      }
    }
    posts.count = pi;
    posts.castShadow = true;
    posts.receiveShadow = true;
    this.group.add(posts);

    /* ---------- terrain, instanced vegetation/rocks, water, distant mountains ---------- */
    const { mesh: terrainMesh, grid } = this.buildTerrain(f, tex);
    this.group.add(terrainMesh);

    this.buildVegetationAndRocks(f, grid, tex);
    this.buildGrassTufts(f, grid);

    // Ensure seaNormal uses RepeatWrapping for both Water and Fresnel modes.
    tex.seaNormal.wrapS = RepeatWrapping;
    tex.seaNormal.wrapT = RepeatWrapping;

    // Cloned texture handle for Fresnel water repeat/offset without mutating shared seaNormal.
    this.fresnelNormalMap = tex.seaNormal.clone();
    this.fresnelNormalMap.wrapS = RepeatWrapping;
    this.fresnelNormalMap.wrapT = RepeatWrapping;
    const seaRepeat = WATER.planeSize / WORLD.waterTileM;
    this.fresnelNormalMap.repeat.set(seaRepeat, seaRepeat);
    this.fresnelNormalMap.needsUpdate = true;

    this.fresnelWater = new Mesh(
      new PlaneGeometry(WATER.planeSize, WATER.planeSize),
      new MeshPhysicalMaterial({
        color: WATER.fresnelColor,
        roughness: WATER.fresnelRoughness,
        metalness: WATER.fresnelMetalness,
        clearcoat: WATER.fresnelClearcoat,
        clearcoatRoughness: WATER.fresnelClearcoatRoughness,
        ior: 1.333,
        reflectivity: 0.9,
        envMapIntensity: WATER.fresnelEnvIntensity,
        normalMap: this.fresnelNormalMap,
        normalScale: new Vector2(WATER.fresnelNormalScale, WATER.fresnelNormalScale),
      }),
    );
    this.fresnelWater.rotation.x = -Math.PI / 2;
    this.fresnelWater.position.set(WORLD.terrainCentre.x, WORLD.seaLevel, WORLD.terrainCentre.z);
    this.fresnelWater.userData.skipAO = true;
    this.group.add(this.fresnelWater);

    this.group.add(this.buildMountains());

    this.setQuality(quality);

    const seen = new Set<{ dispose(): void }>();
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof InstancedMesh) {
        if (o === this.reflectiveWater) return; // managed explicitly in disposeReflectiveWater
        seen.add(o.geometry);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) seen.add(m);
      }
    });
    this.disposables.push(...seen);
  }

  private ensureReflectiveWater(texSize: number): Water {
    if (this.reflectiveWater && this.reflectiveWaterTexSize === texSize) {
      return this.reflectiveWater;
    }
    this.disposeReflectiveWater();

    const sunDir = new Vector3(
      WORLD.sunDirection.x,
      WORLD.sunDirection.y,
      WORLD.sunDirection.z,
    ).normalize();

    const waterGeo = new PlaneGeometry(WATER.planeSize, WATER.planeSize);
    const water = new Water(waterGeo, {
      textureWidth: texSize,
      textureHeight: texSize,
      waterNormals: this.tex.seaNormal,
      sunDirection: sunDir,
      sunColor: WORLD.sunColor,
      waterColor: WATER.deepColor,
      distortionScale: WATER.distortionScale,
      fog: true,
    });
    const sizeUniform = water.material.uniforms['size'];
    if (sizeUniform) sizeUniform.value = WATER.reflectiveSize;
    water.rotation.x = -Math.PI / 2;
    water.position.set(WORLD.terrainCentre.x, WORLD.seaLevel, WORLD.terrainCentre.z);
    water.userData.skipAO = true;

    // Skip planar mirror reflection during scene.overrideMaterial passes (e.g. GTAO depth/normal).
    const origBeforeRender = water.onBeforeRender;
    water.onBeforeRender = (renderer, scene, camera, geometry, material, group) => {
      if (scene.overrideMaterial !== null) return;
      origBeforeRender.call(water, renderer, scene, camera, geometry, material, group);
    };

    this.group.add(water);
    this.reflectiveWater = water;
    this.reflectiveWaterTexSize = texSize;
    return water;
  }

  private disposeReflectiveWater(): void {
    if (!this.reflectiveWater) return;
    this.group.remove(this.reflectiveWater);
    const mirrorTex = this.reflectiveWater.material.uniforms['mirrorSampler']?.value as
      | Texture
      | undefined;
    mirrorTex?.dispose();
    this.reflectiveWater.geometry.dispose();
    this.reflectiveWater.material.dispose();
    this.reflectiveWater = null;
    this.reflectiveWaterTexSize = 0;
  }

  /** Apply quality preset cheaply at boot or runtime (vegetation/grass density + water type). */
  setQuality(preset: QualityPreset): void {
    for (const layer of this.vegLayers) {
      if (layer.kind === 'grass') {
        const density = preset.grass ? preset.vegetationDensity * preset.grassDensity : 0;
        const count = Math.max(0, Math.round(layer.fullCount * density));
        layer.mesh.count = count;
        layer.mesh.visible = count > 0;
      } else {
        const count = Math.max(0, Math.round(layer.fullCount * preset.vegetationDensity));
        layer.mesh.count = count;
        layer.mesh.visible = count > 0;
      }
    }

    if (preset.waterType === 'reflective') {
      const rw = this.ensureReflectiveWater(preset.waterTextureSize);
      rw.visible = true;
      this.fresnelWater.visible = false;
    } else {
      if (this.reflectiveWater) this.reflectiveWater.visible = false;
      this.fresnelWater.visible = true;
    }
  }

  /** Animate ocean ripples and gentle coastal grass wind sway. */
  update(dt: number): void {
    this.grassTimeUniform.value += dt;

    if (this.reflectiveWater && this.reflectiveWater.visible) {
      const timeUniform = this.reflectiveWater.material.uniforms['time'];
      if (timeUniform) {
        timeUniform.value = (timeUniform.value as number) + dt * WATER.timeScale;
      }
    } else if (this.fresnelWater.visible) {
      this.fresnelNormalMap.offset.x += dt * WATER.fresnelDriftX;
      this.fresnelNormalMap.offset.y += dt * WATER.fresnelDriftY;
    }
  }

  dispose(): void {
    this.disposeReflectiveWater();
    this.fresnelNormalMap.dispose();
    for (const d of this.disposables) d.dispose();
  }

  private buildTerrain(f: Frames, tex: LoadedTextures): { mesh: Mesh; grid: TerrainGrid } {
    const size = WORLD.terrainSize;
    const segs = WORLD.terrainSegments;
    const geo = new PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD.terrainCentre.x, 0, WORLD.terrainCentre.z);

    // Coarse spline samples (every ~4.5 m) for fast heightfield road-flatten blending.
    const sx: number[] = [];
    const sy: number[] = [];
    const sz: number[] = [];
    for (let i = 0; i < f.count; i += 3) {
      sx.push(f.p[i]!.x);
      sy.push(f.p[i]!.y);
      sz.push(f.p[i]!.z);
    }

    const posAttr = geo.getAttribute('position');
    const heights = new Float32Array(posAttr.count);
    const coastCliff = new Float32Array(posAttr.count);
    const roadDists = new Float32Array(posAttr.count);

    for (let v = 0; v < posAttr.count; v++) {
      const x = posAttr.getX(v);
      const z = posAttr.getZ(v);
      let best = Infinity;
      let by = 0;
      for (let k = 0; k < sx.length; k++) {
        const dx = x - sx[k]!;
        const dz = z - sz[k]!;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) {
          best = d2;
          by = sy[k]!;
        }
      }
      const d = Math.sqrt(best);
      roadDists[v] = d;
      const base = by - WORLD.terrainBelowRoad;
      const blend = smoothstep(WORLD.terrainFlatBand, WORLD.terrainFlatBand + WORLD.terrainBlendBand, d);
      const hills = fbm2(x * WORLD.hillScale, z * WORLD.hillScale, 5);
      const ridge = 1 - Math.abs(fbm2(x * 0.011 + 7, z * 0.011 + 3, 3) * 2 - 1);
      const c = coastDistance(x, z);
      const inland = 0.15 + 0.85 * smoothstep(WORLD.cliffWidth, WORLD.coastHillFade, c);
      const land = base + blend * inland * (WORLD.hillAmplitude * hills * hills * 1.6 + ridge * 6);
      const landF = d < WORLD.terrainFlatBand + 2 ? 1 : smoothstep(0, WORLD.cliffWidth, c);
      const h = WORLD.seabed + (land - WORLD.seabed) * landF;
      posAttr.setY(v, h);
      heights[v] = h;
      // Stronger coastal cliff band within cliffBandWidth of the shoreline.
      coastCliff[v] = 1 - smoothstep(0, WORLD.cliffBandWidth, Math.max(0, c));
    }
    geo.computeVertexNormals();

    const nrm = geo.getAttribute('normal');
    const normalsY = new Float32Array(posAttr.count);
    for (let v = 0; v < posAttr.count; v++) {
      normalsY[v] = nrm.getY(v);
    }

    geo.setAttribute('coastCliff', new Float32BufferAttribute(coastCliff, 1));

    // World-scaled UVs for primary ground texture.
    const uvAttr = geo.getAttribute('uv');
    for (let v = 0; v < uvAttr.count; v++) {
      uvAttr.setXY(v, posAttr.getX(v) / WORLD.groundTileM, posAttr.getZ(v) / WORLD.groundTileM);
    }

    // Lambert matte terrain with multi-layer anti-tiled splat shading + distance-faded detail normal.
    const mat = new MeshLambertMaterial({
      map: tex.groundAlbedo,
      normalMap: tex.gravelNormal,
      normalScale: new Vector2(TERRAIN.detailNormalStrength, TERRAIN.detailNormalStrength),
    });
    const grassCol = new Color(WORLD.grassColor);
    const dryGrassCol = new Color(WORLD.dryGrassColor);
    const dirtCol = new Color(WORLD.dirtColor);
    const rockCol = new Color(WORLD.rockColor);
    const cliffRockCol = new Color(WORLD.cliffRockColor);
    const sandCol = new Color(WORLD.sandColor);

    mat.customProgramCacheKey = () => 'autospiel-terrain-splat-v3';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.rockMap = { value: tex.rockCliffAlbedo };
      shader.uniforms.dirtMap = { value: tex.gravelAlbedo };
      shader.uniforms.uGrassColor = { value: grassCol };
      shader.uniforms.uDryGrassColor = { value: dryGrassCol };
      shader.uniforms.uDirtColor = { value: dirtCol };
      shader.uniforms.uRockColor = { value: rockCol };
      shader.uniforms.uCliffRockColor = { value: cliffRockCol };
      shader.uniforms.uSandColor = { value: sandCol };

      shader.defines = {
        ...shader.defines,
        DIRT_TILE_M: WORLD.dirtTileM.toFixed(3),
        ROCK_TILE_M: WORLD.rockTileM.toFixed(3),
        SEA_LEVEL_M: WORLD.seaLevel.toFixed(3),
        ROCK_SLOPE_START: WORLD.rockSlopeStart.toFixed(3),
        ROCK_SLOPE_FULL: WORLD.rockSlopeFull.toFixed(3),
        CLIFF_ROCK_START: WORLD.cliffRockSlopeStart.toFixed(3),
        CLIFF_ROCK_FULL: WORLD.cliffRockSlopeFull.toFixed(3),
        DIRT_SLOPE_MIN: TERRAIN.dirtSlopeMin.toFixed(3),
        DIRT_SLOPE_MAX: TERRAIN.dirtSlopeMax.toFixed(3),
        MACRO_SCALE: TERRAIN.macroColorScale.toFixed(5),
        DETAIL_SCALE: TERRAIN.detailNoiseScale.toFixed(5),
        MACRO_STRENGTH: TERRAIN.macroColorStrength.toFixed(3),
        ANTI_TILE_SCALE: TERRAIN.antiTileScale.toFixed(4),
        GROUND_LUM_MEAN: TERRAIN.groundLumMean.toFixed(4),
        DETAIL_NORMAL_TILE_M: TERRAIN.detailNormalTileM.toFixed(3),
        DETAIL_NORMAL_FADE_START: TERRAIN.detailNormalFadeStart.toFixed(3),
        DETAIL_NORMAL_FADE_END: TERRAIN.detailNormalFadeEnd.toFixed(3),
      };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float coastCliff;
varying vec2 vWorldXZ;
varying float vWorldY;
varying float vSlope;
varying float vCoastCliff;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vWorldXZ = position.xz;
vWorldY = position.y;
vSlope = clamp(1.0 - normal.y, 0.0, 1.0);
vCoastCliff = coastCliff;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D rockMap;
uniform sampler2D dirtMap;
uniform vec3 uGrassColor;
uniform vec3 uDryGrassColor;
uniform vec3 uDirtColor;
uniform vec3 uRockColor;
uniform vec3 uCliffRockColor;
uniform vec3 uSandColor;
varying vec2 vWorldXZ;
varying float vWorldY;
varying float vSlope;
varying float vCoastCliff;

float tHash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float tNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(tHash2(i), tHash2(i + vec2(1.0, 0.0)), u.x),
    mix(tHash2(i + vec2(0.0, 1.0)), tHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 sampleAntiTile(sampler2D tex, vec2 uv, float phase) {
  vec3 s1 = texture2D(tex, uv).rgb;
  mat2 rot = mat2(0.7986355, -0.6018150, 0.6018150, 0.7986355);
  vec2 uv2 = rot * (uv * ANTI_TILE_SCALE) + vec2(0.37, 0.71);
  vec3 s2 = texture2D(tex, uv2).rgb;
  return mix(s1, s2, 0.3 + 0.4 * phase);
}`,
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
float nMacro = tNoise2(vWorldXZ * MACRO_SCALE) * 0.65 + tNoise2(vWorldXZ * (MACRO_SCALE * 2.13) + 11.7) * 0.35;
float nDetail = tNoise2(vWorldXZ * DETAIL_SCALE) * 0.65 + tNoise2(vWorldXZ * (DETAIL_SCALE * 2.31) + 5.3) * 0.35;

vec3 groundTex = sampleAntiTile(map, vMapUv, nMacro);
vec3 dirtTex = sampleAntiTile(dirtMap, vWorldXZ / DIRT_TILE_M, nDetail);
vec3 rockTex = sampleAntiTile(rockMap, vWorldXZ / ROCK_TILE_M, nMacro);

// Grass -> dry Mediterranean grass by macro noise, detail noise and hillside elevation
float dryMix = smoothstep(0.28, 0.74, nMacro * 0.6 + nDetail * 0.35 + clamp((vWorldY - 3.0) * 0.012, 0.0, 0.32));
// Ground photo contributes luminance detail only (its own hue is dirt-brown); colour comes from the grass palette.
float groundDetail = clamp(dot(groundTex, vec3(0.2126, 0.7152, 0.0722)) / GROUND_LUM_MEAN, 0.55, 1.6);
vec3 grassCol = mix(uGrassColor, uDryGrassColor, dryMix) * groundDetail;

// Earthy dirt on intermediate slopes and dry scrub patches
float dirtSlope = smoothstep(DIRT_SLOPE_MIN, DIRT_SLOPE_MAX, vSlope + (nDetail - 0.5) * 0.14);
float dirtPatch = smoothstep(0.58, 0.84, nMacro * 0.48 + nDetail * 0.52);
float dirtW = clamp(max(dirtSlope * 0.85, dirtPatch * 0.52), 0.0, 1.0);
vec3 dirtCol = uDirtColor * (dirtTex * 1.5);
vec3 splat = mix(grassCol, dirtCol, dirtW);

// Coastal sand / shingle band near sea level on gentler slopes
float shoreW = (1.0 - smoothstep(SEA_LEVEL_M + 0.3, SEA_LEVEL_M + 3.4, vWorldY)) * clamp(1.0 - vSlope * 1.5, 0.0, 1.0);
splat = mix(splat, uSandColor * (dirtTex * 1.4), clamp(shoreW, 0.0, 1.0));

// Cliff & hillside rock (coastal cliffs expose stratified dark rock at steeper breaks)
float rStart = mix(ROCK_SLOPE_START, CLIFF_ROCK_START, vCoastCliff);
float rFull = mix(ROCK_SLOPE_FULL, CLIFF_ROCK_FULL, vCoastCliff);
float rockW = smoothstep(rStart, rFull, vSlope + (nDetail - 0.5) * 0.12 + vCoastCliff * 0.08);
float strata = 0.85 + 0.15 * sin(vWorldY * 1.35 + nDetail * 4.8);
vec3 rockTint = mix(uRockColor, uCliffRockColor, vCoastCliff) * strata;
vec3 rockLayer = rockTint * (rockTex * 1.6);
splat = mix(splat, rockLayer, rockW);

// Broad macro albedo variation across hills so terrain never looks uniform
float macroTone = 1.0 + (nMacro - 0.5) * 2.0 * MACRO_STRENGTH;
diffuseColor.rgb *= splat * macroTone;
#endif`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#ifdef USE_NORMALMAP_TANGENTSPACE
float dnDist = length(vViewPosition);
float dnFade = 1.0 - smoothstep(DETAIL_NORMAL_FADE_START, DETAIL_NORMAL_FADE_END, dnDist);
float dnFineFade = 1.0 - smoothstep(DETAIL_NORMAL_FADE_START * 0.65, DETAIL_NORMAL_FADE_END * 0.65, dnDist);
vec2 dnUv1 = vWorldXZ / DETAIL_NORMAL_TILE_M;
vec3 dn1 = texture2D(normalMap, dnUv1).xyz * 2.0 - 1.0;
mat2 dnRot = mat2(0.7986355, 0.6018150, -0.6018150, 0.7986355);
mat2 dnRotT = mat2(0.7986355, -0.6018150, 0.6018150, 0.7986355);
vec2 dnUv2 = dnRot * (vWorldXZ / (DETAIL_NORMAL_TILE_M * 4.5)) + vec2(0.41, 0.73);
vec3 dn2 = texture2D(normalMap, dnUv2).xyz * 2.0 - 1.0;
dn2.xy = dnRotT * dn2.xy;
// Analytical mid-scale hill micro-undulation so close/mid hills keep sunlit relief without mip washout.
vec2 hillP = vWorldXZ * 0.16;
float h0 = tNoise2(hillP);
vec2 hillGrad = vec2(tNoise2(hillP + vec2(0.18, 0.0)) - h0, tNoise2(hillP + vec2(0.0, 0.18)) - h0) * 1.4;
vec2 combinedXY = dn1.xy * (0.58 * dnFineFade) + dn2.xy * (0.48 * dnFade) + hillGrad * dnFade;
vec3 detailN = normalize(vec3(combinedXY * normalScale, 1.0));
normal = normalize(tbn * detailN);
#endif`,
        );
    };

    const terrain = new Mesh(geo, mat);
    terrain.receiveShadow = false;

    const grid: TerrainGrid = {
      size,
      segs,
      cx: WORLD.terrainCentre.x,
      cz: WORLD.terrainCentre.z,
      heights,
      normalsY,
      roadDists,
    };
    return { mesh: terrain, grid };
  }

  /**
   * Instanced coastal pines/cypresses (2 LOD tiers), Mediterranean bushes, and scattered rocks.
   * Uses 5 InstancedMeshes total (< 15 draw calls), strictly >= 12 m from road and > seaLevel + 1 m.
   */
  private buildVegetationAndRocks(f: Frames, grid: TerrainGrid, tex: LoadedTextures): void {
    const cx = WORLD.terrainCentre.x;
    const cz = WORLD.terrainCentre.z;
    const halfSpan = WORLD.terrainSize * 0.42;

    interface Placement {
      x: number;
      y: number;
      z: number;
      rotY: number;
      sx: number;
      sy: number;
      sz: number;
      orderKey: number;
      tintT: number;
      isCypress: boolean;
    }

    const nearTrees: Placement[] = [];
    const farTrees: Placement[] = [];
    const bushes: Placement[] = [];
    const rocks: Placement[] = [];

    // 1. Collect deterministic tree candidates (near LOD + far LOD)
    const treeStep = TERRAIN.treeGridStepM;
    for (let gx = -halfSpan; gx <= halfSpan; gx += treeStep) {
      for (let gz = -halfSpan; gz <= halfSpan; gz += treeStep) {
        const ix = Math.round(gx / treeStep);
        const iz = Math.round(gz / treeStep);
        const jx = (hash2d(ix, iz, 101) - 0.5) * treeStep * 0.85;
        const jz = (hash2d(ix, iz, 102) - 0.5) * treeStep * 0.85;
        const x = cx + gx + jx;
        const z = cz + gz + jz;

        const grove = fbm2(x * 0.015 + 4.1, z * 0.015 - 2.3, 3);
        if (grove < 0.46) continue;
        if (hash2d(ix, iz, 103) > (grove - 0.42) * 1.45) continue;

        const sample = sampleTerrainGrid(grid, x, z);
        if (!sample) continue;
        if (sample.y < WORLD.seaLevel + TERRAIN.vegMinSeaClearance) continue;
        if (sample.slope > TERRAIN.treeMaxSlope) continue;

        const roadDist = minDistToRoad(f, x, z);
        if (roadDist < TERRAIN.vegMinRoadDist) continue;
        if (roadDist > TERRAIN.farTreeRangeM) continue;

        const isCypress = hash2d(ix, iz, 104) > 0.62;
        const baseScale = 0.78 + hash2d(ix, iz, 105) * 0.62;
        const sx = isCypress ? baseScale * 0.52 : baseScale * 1.05;
        const sy = isCypress ? baseScale * 1.45 : baseScale * 0.95;
        const p: Placement = {
          x,
          y: sample.y - 0.25,
          z,
          rotY: hash2d(ix, iz, 106) * Math.PI * 2,
          sx,
          sy,
          sz: sx,
          orderKey: hash2d(ix, iz, 107),
          tintT: hash2d(ix, iz, 108),
          isCypress,
        };
        if (roadDist <= TERRAIN.nearTreeRangeM) {
          nearTrees.push(p);
        } else {
          farTrees.push(p);
        }
      }
    }

    // 2. Collect deterministic Mediterranean scrub bushes
    const bushStep = TERRAIN.bushGridStepM;
    for (let gx = -halfSpan * 0.82; gx <= halfSpan * 0.82; gx += bushStep) {
      for (let gz = -halfSpan * 0.82; gz <= halfSpan * 0.82; gz += bushStep) {
        const ix = Math.round(gx / bushStep);
        const iz = Math.round(gz / bushStep);
        const x = cx + gx + (hash2d(ix, iz, 201) - 0.5) * bushStep * 0.85;
        const z = cz + gz + (hash2d(ix, iz, 202) - 0.5) * bushStep * 0.85;

        const patch = fbm2(x * 0.022 - 7.3, z * 0.022 + 3.9, 3);
        if (patch < 0.44 || hash2d(ix, iz, 203) > 0.52) continue;

        const sample = sampleTerrainGrid(grid, x, z);
        if (!sample) continue;
        if (sample.y < WORLD.seaLevel + TERRAIN.vegMinSeaClearance) continue;
        if (sample.slope > TERRAIN.bushMaxSlope) continue;

        const roadDist = minDistToRoad(f, x, z);
        if (roadDist < TERRAIN.vegMinRoadDist || roadDist > 260) continue;

        const s = 0.75 + hash2d(ix, iz, 204) * 1.15;
        bushes.push({
          x,
          y: sample.y - 0.1 * s, // sit the canopy base into the ground on slopes
          z,
          rotY: hash2d(ix, iz, 205) * Math.PI * 2,
          sx: s * (0.9 + hash2d(ix, iz, 206) * 0.4),
          sy: s * (0.65 + hash2d(ix, iz, 207) * 0.35),
          sz: s * (0.9 + hash2d(ix, iz, 208) * 0.4),
          orderKey: hash2d(ix, iz, 209),
          tintT: hash2d(ix, iz, 210),
          isCypress: false,
        });
      }
    }

    // 3. Collect deterministic scattered boulders & coastal rocks
    const rockStep = TERRAIN.rockGridStepM;
    for (let gx = -halfSpan * 0.86; gx <= halfSpan * 0.86; gx += rockStep) {
      for (let gz = -halfSpan * 0.86; gz <= halfSpan * 0.86; gz += rockStep) {
        const ix = Math.round(gx / rockStep);
        const iz = Math.round(gz / rockStep);
        const x = cx + gx + (hash2d(ix, iz, 301) - 0.5) * rockStep * 0.85;
        const z = cz + gz + (hash2d(ix, iz, 302) - 0.5) * rockStep * 0.85;

        const sample = sampleTerrainGrid(grid, x, z);
        if (!sample) continue;
        if (sample.y < WORLD.seaLevel + TERRAIN.rockMinSeaClearance) continue;
        if (sample.slope > TERRAIN.rockMaxSlope) continue;

        const cDist = coastDistance(x, z);
        const rockyBias = sample.slope > 0.15 || cDist < WORLD.cliffBandWidth * 1.4 ? 0.55 : 0.22;
        if (hash2d(ix, iz, 303) > rockyBias) continue;

        const roadDist = minDistToRoad(f, x, z);
        if (roadDist < TERRAIN.vegMinRoadDist || roadDist > 340) continue;

        const s = 0.65 + Math.pow(hash2d(ix, iz, 304), 1.6) * 2.1;
        rocks.push({
          x,
          // half-buried so boulders sit in the slope instead of perching on it
          y: sample.y - s * TERRAIN.rockBuryFrac,
          z,
          rotY: hash2d(ix, iz, 305) * Math.PI * 2,
          sx: s * (0.85 + hash2d(ix, iz, 306) * 0.5),
          sy: s * (0.55 + hash2d(ix, iz, 307) * 0.45),
          sz: s * (0.85 + hash2d(ix, iz, 308) * 0.5),
          orderKey: hash2d(ix, iz, 309),
          tintT: hash2d(ix, iz, 310),
          isCypress: false,
        });
      }
    }

    // Sort by deterministic hash order so quality density thinning stays spatially uniform.
    nearTrees.sort((a, b) => a.orderKey - b.orderKey);
    farTrees.sort((a, b) => a.orderKey - b.orderKey);
    bushes.sort((a, b) => a.orderKey - b.orderKey);
    rocks.sort((a, b) => a.orderKey - b.orderKey);

    const nearSel = nearTrees.slice(0, TERRAIN.nearTreeCount);
    const farSel = farTrees.slice(0, TERRAIN.farTreeCount);
    const bushSel = bushes.slice(0, TERRAIN.bushCount);
    const rockSel = rocks.slice(0, TERRAIN.rockCount);

    const mtx = new Matrix4();
    const quat = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const pos = new Vector3();
    const scl = new Vector3();
    const colA = new Color();
    const colB = new Color();
    const colC = new Color();
    const tmpCol = new Color();

    // Near LOD trees: trunks + 3-tier crowns (2 draw calls)
    if (nearSel.length > 0) {
      const trunkGeo = new CylinderGeometry(0.14, 0.24, 2.0, 6);
      trunkGeo.translate(0, 0.85, 0);
      const trunkMat = new MeshLambertMaterial({ color: TERRAIN.trunkColor });
      const trunkMesh = new InstancedMesh(trunkGeo, trunkMat, nearSel.length);

      const crownGeo = buildPineCrownGeometry();
      const crownMat = new MeshLambertMaterial({ color: 0xffffff });
      const crownMesh = new InstancedMesh(crownGeo, crownMat, nearSel.length);

      colA.setHex(TERRAIN.pineColorA);
      colB.setHex(TERRAIN.pineColorB);
      colC.setHex(TERRAIN.cypressColor);

      for (let i = 0; i < nearSel.length; i++) {
        const p = nearSel[i]!;
        quat.setFromAxisAngle(up, p.rotY);
        pos.set(p.x, p.y, p.z);
        scl.set(p.sx, p.sy, p.sz);
        mtx.compose(pos, quat, scl);
        trunkMesh.setMatrixAt(i, mtx);
        crownMesh.setMatrixAt(i, mtx);

        if (p.isCypress) {
          tmpCol.copy(colC).lerp(colA, p.tintT * 0.35);
        } else {
          tmpCol.copy(colA).lerp(colB, p.tintT);
        }
        crownMesh.setColorAt(i, tmpCol);
      }
      trunkMesh.instanceMatrix.needsUpdate = true;
      crownMesh.instanceMatrix.needsUpdate = true;
      if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
      trunkMesh.castShadow = true;
      crownMesh.castShadow = true;
      this.group.add(trunkMesh, crownMesh);
      this.vegLayers.push(
        { mesh: trunkMesh, fullCount: nearSel.length, kind: 'veg' },
        { mesh: crownMesh, fullCount: nearSel.length, kind: 'veg' },
      );
    }

    // Far LOD trees: single low-poly cone silhouettes (1 draw call)
    if (farSel.length > 0) {
      const lodGeo = new ConeGeometry(1.35, 5.8, 5, 1);
      lodGeo.translate(0, 2.8, 0);
      const lodMat = new MeshLambertMaterial({ color: 0xffffff });
      const lodMesh = new InstancedMesh(lodGeo, lodMat, farSel.length);

      colA.setHex(TERRAIN.pineColorA);
      colB.setHex(TERRAIN.pineColorB);
      colC.setHex(TERRAIN.cypressColor);

      for (let i = 0; i < farSel.length; i++) {
        const p = farSel[i]!;
        quat.setFromAxisAngle(up, p.rotY);
        pos.set(p.x, p.y, p.z);
        scl.set(p.sx, p.sy, p.sz);
        mtx.compose(pos, quat, scl);
        lodMesh.setMatrixAt(i, mtx);
        tmpCol.copy(p.isCypress ? colC : colA).lerp(colB, p.tintT * 0.55);
        lodMesh.setColorAt(i, tmpCol);
      }
      lodMesh.instanceMatrix.needsUpdate = true;
      if (lodMesh.instanceColor) lodMesh.instanceColor.needsUpdate = true;
      this.group.add(lodMesh);
      this.vegLayers.push({ mesh: lodMesh, fullCount: farSel.length, kind: 'veg' });
    }

    // Scrub bushes (1 draw call)
    if (bushSel.length > 0) {
      const bushGeo = buildJitteredBlobGeometry(0.95, 1, 0.72, 0.36, 401);
      const bushMat = new MeshLambertMaterial({ color: 0xffffff });
      const bushMesh = new InstancedMesh(bushGeo, bushMat, bushSel.length);

      colA.setHex(TERRAIN.bushColorA);
      colB.setHex(TERRAIN.bushColorB);

      for (let i = 0; i < bushSel.length; i++) {
        const p = bushSel[i]!;
        quat.setFromAxisAngle(up, p.rotY);
        pos.set(p.x, p.y, p.z);
        scl.set(p.sx, p.sy, p.sz);
        mtx.compose(pos, quat, scl);
        bushMesh.setMatrixAt(i, mtx);
        tmpCol.copy(colA).lerp(colB, p.tintT);
        bushMesh.setColorAt(i, tmpCol);
      }
      bushMesh.instanceMatrix.needsUpdate = true;
      if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
      this.group.add(bushMesh);
      this.vegLayers.push({ mesh: bushMesh, fullCount: bushSel.length, kind: 'veg' });
    }

    // Scattered rocks / coastal boulders (1 draw call)
    if (rockSel.length > 0) {
      const rockGeo = buildJitteredBlobGeometry(1.0, 1, 0.76, 0.42, 501);
      const rockMat = new MeshStandardMaterial({
        map: tex.rockCliffAlbedo,
        roughness: 0.92,
        metalness: 0.0,
      });
      const rockMesh = new InstancedMesh(rockGeo, rockMat, rockSel.length);

      colA.setHex(TERRAIN.boulderColorA);
      colB.setHex(TERRAIN.boulderColorB);

      for (let i = 0; i < rockSel.length; i++) {
        const p = rockSel[i]!;
        quat.setFromAxisAngle(up, p.rotY);
        pos.set(p.x, p.y, p.z);
        scl.set(p.sx, p.sy, p.sz);
        mtx.compose(pos, quat, scl);
        rockMesh.setMatrixAt(i, mtx);
        tmpCol.copy(colA).lerp(colB, p.tintT);
        rockMesh.setColorAt(i, tmpCol);
      }
      rockMesh.instanceMatrix.needsUpdate = true;
      if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
      this.group.add(rockMesh);
      this.vegLayers.push({ mesh: rockMesh, fullCount: rockSel.length, kind: 'veg' });
    }
  }

  /**
   * Instanced roadside grass tufts (~20-40k on high across 4 frustum-culled quadrants = 4 draw calls):
   * crossed-quad geometry, alpha-tested procedural blades, vertex-shader distance fade & wind sway.
   */
  private buildGrassTufts(f: Frames, grid: TerrainGrid): void {
    const minCenterDist = TRACK.roadHalfWidth + TERRAIN.grassMinRoadEdgeDist;
    const maxCenterDist = TRACK.roadHalfWidth + TERRAIN.grassMaxRoadEdgeDist;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < f.count; i++) {
      const pt = f.p[i]!;
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }
    const midX = (minX + maxX) * 0.5;
    const midZ = (minZ + maxZ) * 0.5;
    const pad = maxCenterDist + 2;
    const xStart = minX - pad;
    const xEnd = maxX + pad;
    const zStart = minZ - pad;
    const zEnd = maxZ + pad;

    interface GrassPlacement {
      x: number;
      y: number;
      z: number;
      rotY: number;
      width: number;
      height: number;
      orderKey: number;
      tintT: number;
      lumT: number;
    }

    const quads: [GrassPlacement[], GrassPlacement[], GrassPlacement[], GrassPlacement[]] = [
      [],
      [],
      [],
      [],
    ];

    const step = TERRAIN.grassGridStepM;
    const seaMinY = WORLD.seaLevel + TERRAIN.grassMinSeaClearance;
    const widthSpan = TERRAIN.grassWidthMax - TERRAIN.grassWidthMin;
    const heightSpan = TERRAIN.grassHeightMax - TERRAIN.grassHeightMin;

    for (let gx = xStart; gx <= xEnd; gx += step) {
      const ix = Math.round(gx / step);
      for (let gz = zStart; gz <= zEnd; gz += step) {
        const iz = Math.round(gz / step);
        const x = gx + (hash2d(ix, iz, 601) - 0.5) * step * 0.92;
        const z = gz + (hash2d(ix, iz, 602) - 0.5) * step * 0.92;

        const sample = sampleTerrainGrid(grid, x, z);
        if (!sample) continue;
        if (sample.y < seaMinY) continue;
        if (sample.slope > TERRAIN.grassMaxSlope) continue;
        if (sample.approxRoadDist > maxCenterDist + 10) continue;

        let roadDist = sample.approxRoadDist;
        if (roadDist < minCenterDist + 10 || roadDist > maxCenterDist - 10) {
          roadDist = minDistToRoad(f, x, z);
          if (roadDist < minCenterDist || roadDist > maxCenterDist) continue;
        }

        const cDist = coastDistance(x, z);
        if (cDist < WORLD.cliffBandWidth && sample.slope > TERRAIN.grassCliffMaxSlope) continue;

        const patch = fbm2(x * 0.032 + 2.7, z * 0.032 - 5.1, 2);
        const nearBias = 1 - smoothstep(28, maxCenterDist, roadDist) * 0.35;
        const keepProb = (0.58 + patch * 0.42) * nearBias;
        if (hash2d(ix, iz, 603) > keepProb) continue;

        const qIdx = (x >= midX ? 1 : 0) + (z >= midZ ? 2 : 0);
        quads[qIdx]!.push({
          x,
          y: sample.y,
          z,
          rotY: hash2d(ix, iz, 604) * Math.PI * 2,
          width: TERRAIN.grassWidthMin + hash2d(ix, iz, 605) * widthSpan,
          height: TERRAIN.grassHeightMin + hash2d(ix, iz, 606) * heightSpan,
          orderKey: hash2d(ix, iz, 607),
          tintT: hash2d(ix, iz, 608),
          lumT: hash2d(ix, iz, 609),
        });
      }
    }

    const totalRaw = quads[0].length + quads[1].length + quads[2].length + quads[3].length;
    if (totalRaw === 0) return;

    const grassTex = createGrassTuftTexture();
    this.disposables.push(grassTex);

    const grassGeo = buildGrassTuftGeometry();
    const grassMat = new MeshLambertMaterial({
      map: grassTex,
      color: 0xffffff,
      alphaTest: TERRAIN.grassAlphaTest,
      side: DoubleSide,
    });
    grassMat.customProgramCacheKey = () => 'autospiel-grass-tuft-v1';
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uGrassTime = this.grassTimeUniform;
      shader.uniforms.uGrassFadeStart = { value: TERRAIN.grassFadeStart };
      shader.uniforms.uGrassFadeEnd = { value: TERRAIN.grassFadeEnd };
      shader.uniforms.uGrassWindSpeed = { value: TERRAIN.grassWindSpeed };
      shader.uniforms.uGrassWindSpatial = { value: TERRAIN.grassWindSpatialFreq };
      shader.uniforms.uGrassWindAmp = { value: TERRAIN.grassWindAmplitude };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uGrassTime;
uniform float uGrassFadeStart;
uniform float uGrassFadeEnd;
uniform float uGrassWindSpeed;
uniform float uGrassWindSpatial;
uniform float uGrassWindAmp;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec3 gOrigin = vec3( 0.0 );
#ifdef USE_INSTANCING
  gOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#else
  gOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
float gCamDist = distance( cameraPosition, gOrigin );
float gFade = 1.0 - smoothstep( uGrassFadeStart, uGrassFadeEnd, gCamDist );
float gTip = clamp( position.y, 0.0, 1.0 );
transformed *= gFade;`,
        )
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
float gPhase = uGrassTime * uGrassWindSpeed + gOrigin.x * uGrassWindSpatial + gOrigin.z * ( uGrassWindSpatial * 0.73 );
float gGust = sin( gPhase ) * 0.65 + sin( gPhase * 2.13 + 1.37 ) * 0.35;
float gSway = gTip * gTip * uGrassWindAmp * gFade;
mvPosition.x += gGust * gSway;
mvPosition.z += gGust * gSway * 0.55;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,
        );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
vec3 normal = normalize( vNormal );
vec3 nonPerturbedNormal = normal;`,
      );
    };

    const mtx = new Matrix4();
    const quat = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const pos = new Vector3();
    const scl = new Vector3();
    const grassCol = new Color(WORLD.grassColor);
    const dryGrassCol = new Color(WORLD.dryGrassColor);
    const tmpCol = new Color();
    const lumSpan = TERRAIN.grassLightnessMax - TERRAIN.grassLightnessMin;
    const capRatio = totalRaw > TERRAIN.grassCount ? TERRAIN.grassCount / totalRaw : 1;

    for (let q = 0; q < 4; q++) {
      const list = quads[q]!;
      if (list.length === 0) continue;
      list.sort((a, b) => a.orderKey - b.orderKey);
      const count = Math.min(list.length, Math.max(1, Math.round(list.length * capRatio)));

      const mesh = new InstancedMesh(grassGeo, grassMat, count);
      for (let i = 0; i < count; i++) {
        const p = list[i]!;
        quat.setFromAxisAngle(up, p.rotY);
        pos.set(p.x, p.y - TERRAIN.grassSinkM, p.z);
        scl.set(p.width, p.height, p.width);
        mtx.compose(pos, quat, scl);
        mesh.setMatrixAt(i, mtx);

        const nMacro = fbm2(p.x * TERRAIN.macroColorScale, p.z * TERRAIN.macroColorScale, 2);
        const elevDry = Math.min(0.32, Math.max(0, (p.y - 3) * 0.012));
        const baseDry = smoothstep(0.28, 0.74, nMacro * 0.85 + elevDry);
        const dryT = Math.min(1, Math.max(0, baseDry + (p.tintT - 0.5) * TERRAIN.grassTintJitter));
        const macroTone = 1 + (nMacro - 0.5) * 2 * TERRAIN.macroColorStrength;
        tmpCol.copy(grassCol).lerp(dryGrassCol, dryT);
        tmpCol.multiplyScalar((TERRAIN.grassLightnessMin + p.lumT * lumSpan) * macroTone);
        mesh.setColorAt(i, tmpCol);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.skipAO = true;
      this.group.add(mesh);
      this.vegLayers.push({ mesh, fullCount: count, kind: 'grass' });
    }
  }

  /** Pre-hazed mountain silhouettes on the inland horizon; open toward the sea. */
  private buildMountains(): Mesh {
    const segs = 256;
    const pos: number[] = [];
    const colors: number[] = [];
    const idx: number[] = [];
    const cx = WORLD.terrainCentre.x;
    const cz = WORLD.terrainCentre.z;
    const r0 = WORLD.mountainRadius;
    const base = new Color(WORLD.mountainColor);
    const haze = new Color(WORLD.fogColor);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      // Sea lies to the south-west (-x, -z): keep that horizon open.
      const seaward = dx * -0.7071 + dz * -0.7071;
      const open = 1 - smoothstep(-0.1, 0.55, seaward);
      const peak = WORLD.mountainHeight * open * (0.35 + 0.65 * fbm2(i * 0.09, 3.1, 4));
      pos.push(cx + dx * r0, WORLD.seaLevel - 5, cz + dz * r0);
      pos.push(cx + dx * (r0 + 220), WORLD.seaLevel + peak, cz + dz * (r0 + 220));
      const cb = haze.clone().lerp(base, 0.25);
      const ct = haze.clone().lerp(base, 0.75);
      colors.push(cb.r, cb.g, cb.b, ct.r, ct.g, ct.b);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geo.setIndex(idx);
    const m = new Mesh(geo, new MeshBasicMaterial({ vertexColors: true, fog: false, side: DoubleSide }));
    m.renderOrder = -1;
    m.userData.skipAO = true;
    return m;
  }
}
