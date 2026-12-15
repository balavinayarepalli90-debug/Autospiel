import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector2,
  Vector3,
  type Texture,
} from 'three';
import { TRACK, WORLD } from '../physics/vehicleConfig';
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
    // a=j0 latA, b=j0 latB, c=j1 latA, d=j1 latB
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    v += 4;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Winding must face up (front side visible from above) whichever side the strip is on.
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
  // [height, inward offset toward the road]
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

export class TrackBuilder {
  readonly group = new Group();
  readonly curve: CatmullRomCurve3;
  private readonly seaNormal: Texture;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(tex: LoadedTextures) {
    this.curve = buildCoastalSpline();
    const f = buildFrames(this.curve, 1.5);
    const hw = TRACK.roadHalfWidth;

    /* ---------- road ---------- */
    const roadMat = new MeshStandardMaterial({
      map: tex.asphaltAlbedo,
      roughnessMap: tex.asphaltRoughness,
      normalMap: tex.asphaltNormal,
      normalScale: new Vector2(0.6, 0.6),
      roughness: 1.0,
      metalness: 0.0,
    });
    const road = new Mesh(sweptStrip(f, -hw, hw, roadY, WORLD.asphaltTileM), roadMat);
    road.receiveShadow = true;
    this.group.add(road);

    /* ---------- gravel shoulders (outside the road, sloping away, no overlap) ---------- */
    const shoulderMat = new MeshStandardMaterial({
      map: tex.gravelAlbedo,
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
      roughness: 0.6,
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

    /* ---------- terrain, sea, distant mountains ---------- */
    this.group.add(this.buildTerrain(f, tex));

    this.seaNormal = tex.seaNormal;
    const seaRepeat = 6000 / WORLD.waterTileM;
    this.seaNormal.repeat.set(seaRepeat, seaRepeat);
    const water = new Mesh(
      new PlaneGeometry(6000, 6000),
      new MeshStandardMaterial({
        color: WORLD.waterColor,
        roughness: WORLD.waterRoughness,
        metalness: 0.0,
        normalMap: this.seaNormal,
        normalScale: new Vector2(0.35, 0.35),
      }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(WORLD.terrainCentre.x, WORLD.seaLevel, WORLD.terrainCentre.z);
    this.group.add(water);

    this.group.add(this.buildMountains());

    const seen = new Set<{ dispose(): void }>();
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof InstancedMesh) {
        seen.add(o.geometry);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) seen.add(m);
      }
    });
    this.disposables.push(...seen);
  }

  /** Slow swell drift on the sea normal map. */
  update(dt: number): void {
    this.seaNormal.offset.x += dt * 0.004;
    this.seaNormal.offset.y += dt * 0.0025;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  private buildTerrain(f: Frames, tex: LoadedTextures): Mesh {
    const size = WORLD.terrainSize;
    const segs = WORLD.terrainSegments;
    const geo = new PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD.terrainCentre.x, 0, WORLD.terrainCentre.z);

    // Coarse spline samples (every ~4.5 m) for nearest-road distance.
    const sx: number[] = [];
    const sy: number[] = [];
    const sz: number[] = [];
    for (let i = 0; i < f.count; i += 3) {
      sx.push(f.p[i]!.x);
      sy.push(f.p[i]!.y);
      sz.push(f.p[i]!.z);
    }
    const posAttr = geo.getAttribute('position');
    const rockW = new Float32Array(posAttr.count);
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
    }
    geo.computeVertexNormals();

    const nrm = geo.getAttribute('normal');
    const colors = new Float32Array(posAttr.count * 3);
    const grass = new Color(WORLD.grassColor);
    const dry = new Color(WORLD.dryGrassColor);
    const rock = new Color(WORLD.rockColor);
    const sand = new Color(WORLD.sandColor);
    const col = new Color();
    for (let v = 0; v < posAttr.count; v++) {
      const x = posAttr.getX(v);
      const y = posAttr.getY(v);
      const z = posAttr.getZ(v);
      const slope = 1 - nrm.getY(v);
      col.copy(grass).lerp(dry, fbm2(x * 0.02, z * 0.02, 3));
      const shore = 1 - smoothstep(WORLD.seaLevel + 0.5, WORLD.seaLevel + 3, y);
      col.lerp(sand, shore);
      const r = smoothstep(WORLD.rockSlopeStart * 0.5, WORLD.rockSlopeFull * 0.5, slope);
      rockW[v] = r;
      col.lerp(rock, r * 0.4);
      colors[v * 3] = col.r;
      colors[v * 3 + 1] = col.g;
      colors[v * 3 + 2] = col.b;
    }
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geo.setAttribute('rockW', new Float32BufferAttribute(rockW, 1));

    // World-scaled UVs for the ground detail texture.
    const uvAttr = geo.getAttribute('uv');
    for (let v = 0; v < uvAttr.count; v++) {
      uvAttr.setXY(v, posAttr.getX(v) / WORLD.groundTileM, posAttr.getZ(v) / WORLD.groundTileM);
    }

    // Lambert: matte ground needs no specular; this halves fill cost on the largest surface.
    const mat = new MeshLambertMaterial({
      map: tex.groundAlbedo,
      vertexColors: true,
    });
    const rockMap = tex.rockCliffAlbedo;
    // Slope-weighted rock layer for cliffs (rock texture blended over the ground layer).
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.rockMap = { value: rockMap };
      shader.defines = { ...shader.defines, ROCK_UV_SCALE: WORLD.rockUvScale.toFixed(3) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float rockW;\nvarying float vRockW;')
        .replace('#include <common>', '#include <common>\nvarying vec2 vRockUv;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvRockW = rockW;\nvRockUv = uv * ROCK_UV_SCALE;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D rockMap;\nvarying float vRockW;\nvarying vec2 vRockUv;',
        )
        .replace(
          '#include <map_fragment>',
          '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, texture2D(rockMap, vRockUv).rgb, vRockW);',
        );
    };
    const terrain = new Mesh(geo, mat);
    // Off-road ground skips shadow receiving: the car/rail shadows land on road and shoulders,
    // and per-pixel PCF on the largest surface was the dominant fill cost.
    terrain.receiveShadow = false;
    return terrain;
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
    return m;
  }
}
