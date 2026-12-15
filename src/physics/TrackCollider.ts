import { CatmullRomCurve3, Vector3 } from 'three';
import { LOOP, TRACK, VEHICLE, type SurfaceId } from './vehicleConfig';
import type { VehiclePhysics } from './VehiclePhysics';
import type { EventBus } from '../core/EventBus';

interface SplineSample {
  readonly point: Vector3;
  readonly tangent: Vector3;
  readonly normal: Vector3;
  readonly u: number;
  readonly segDx: number;
  readonly segDz: number;
  readonly segLenSq: number;
}

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  nz: number;
  u: number;
  lateral: number;
  surface: SurfaceId;
  groundY: number;
  index: number;
}

export interface TrackPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const _p = new Vector3();
const _t = new Vector3();
const _n = new Vector3();
const _tmp = new Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

function makeEmptySample(): TrackSample {
  return {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: 1,
    nx: -1,
    nz: 0,
    u: 0,
    lateral: 0,
    surface: 'asphalt',
    groundY: TRACK.roadSurfaceOffset,
    index: 0,
  };
}

/**
 * Closed-loop spline road collider:
 * - Continuous segment projection (windowed search with full-track fallback)
 * - Per-wheel surface detection (asphalt, dusty outer edge, gravel shoulder)
 * - Road elevation + camber height following
 * - 4-corner OBB guardrail deflection with smooth tangential bleed, yaw damping,
 *   and zero-alloc scrape/impact events.
 */
export class TrackCollider {
  private readonly samples: SplineSample[] = [];
  private readonly count: number;
  private readonly trackLength: number;
  private lastCarIndex = -1;

  // Preallocated scratch structures (zero allocations in hot resolve loop)
  private readonly cgSample: TrackSample = makeEmptySample();
  private readonly probeSample: TrackSample = makeEmptySample();
  private readonly wheelSurfaceScratch: [SurfaceId, SurfaceId, SurfaceId, SurfaceId] = [
    'asphalt',
    'asphalt',
    'asphalt',
    'asphalt',
  ];
  private readonly scrapePoint = { x: 0, y: 0, z: 0 };
  private readonly scrapeTangent = { x: 0, y: 0, z: 1 };
  private readonly scrapePayload = {
    point: this.scrapePoint,
    tangent: this.scrapeTangent,
    intensity: 0,
  };
  private readonly impactPayload = { speed: 0, x: 0, y: 0, z: 0 };

  // Corner offsets in car local frame (localX = left, localZ = forward)
  private readonly cornerLocalX: readonly [number, number, number, number] = [
    VEHICLE.collisionHalfWidth,
    -VEHICLE.collisionHalfWidth,
    VEHICLE.collisionHalfWidth,
    -VEHICLE.collisionHalfWidth,
  ];
  private readonly cornerLocalZ: readonly [number, number, number, number] = [
    VEHICLE.collisionFront,
    VEHICLE.collisionFront,
    -VEHICLE.collisionRear,
    -VEHICLE.collisionRear,
  ];

  // Wheel offsets in car local frame [FL, FR, RL, RR] (localX = left, localZ = forward)
  private readonly wheelLocalX: readonly [number, number, number, number] = [
    VEHICLE.trackWidth * 0.5,
    -VEHICLE.trackWidth * 0.5,
    VEHICLE.trackWidth * 0.5,
    -VEHICLE.trackWidth * 0.5,
  ];
  private readonly wheelLocalZ: readonly [number, number, number, number] = [
    VEHICLE.cgToFrontAxle,
    VEHICLE.cgToFrontAxle,
    -(VEHICLE.wheelBase - VEHICLE.cgToFrontAxle),
    -(VEHICLE.wheelBase - VEHICLE.cgToFrontAxle),
  ];

  constructor(
    private readonly curve: CatmullRomCurve3,
    private readonly bus?: EventBus,
  ) {
    this.trackLength = Math.max(1, curve.getLength());
    const count = Math.max(64, Math.floor(this.trackLength / TRACK.sampleSpacing));
    this.count = count;

    const rawPoints: Vector3[] = [];
    const rawTangents: Vector3[] = [];
    const rawNormals: Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const point = curve.getPointAt(u, new Vector3());
      const tangent = curve.getTangentAt(u, new Vector3()).normalize();
      const normal = new Vector3(-tangent.z, 0, tangent.x).normalize();
      rawPoints.push(point);
      rawTangents.push(tangent);
      rawNormals.push(normal);
    }

    for (let i = 0; i < count; i++) {
      const p0 = rawPoints[i]!;
      const p1 = rawPoints[(i + 1) % count]!;
      const segDx = p1.x - p0.x;
      const segDz = p1.z - p0.z;
      this.samples.push({
        point: p0,
        tangent: rawTangents[i]!,
        normal: rawNormals[i]!,
        u: i / count,
        segDx,
        segDz,
        segLenSq: segDx * segDx + segDz * segDz,
      });
    }
  }

  get length(): number {
    return this.trackLength;
  }

  getPointAt(u: number, target: Vector3): Vector3 {
    return this.curve.getPointAt(((u % 1) + 1) % 1, target);
  }

  getTangentAt(u: number, target: Vector3): Vector3 {
    return this.curve.getTangentAt(((u % 1) + 1) % 1, target);
  }

  /** Classify road surface from lateral offset to the track centreline. */
  surfaceFromLateral(lateral: number): SurfaceId {
    const absLat = Math.abs(lateral);
    if (absLat > TRACK.roadHalfWidth) return 'gravel';
    if (absLat > TRACK.roadHalfWidth - TRACK.edgeWidth) return 'edge';
    return 'asphalt';
  }

  /** Surface height matching TrackBuilder road/shoulder ribbons and camber. */
  groundYFromLateral(baseY: number, lateral: number): number {
    const absLat = Math.abs(lateral);
    const roadNorm = clamp(lateral / TRACK.roadHalfWidth, -1, 1);
    const roadY = baseY + TRACK.roadSurfaceOffset - TRACK.roadCamber * roadNorm;

    const shoulderHalf = TRACK.roadHalfWidth + TRACK.shoulderWidth;
    const shoulderNorm = clamp(lateral / shoulderHalf, -1, 1);
    const shoulderY = baseY + TRACK.shoulderSurfaceOffset - TRACK.shoulderCamber * shoulderNorm;

    if (absLat <= TRACK.roadHalfWidth) return roadY;
    // Short smooth blend across the road/shoulder edge so elevation never pops
    const blend = smoothstep(TRACK.roadHalfWidth, TRACK.roadHalfWidth + TRACK.edgeWidth * 0.5, absLat);
    return roadY + (shoulderY - roadY) * blend;
  }

  /** Continuous spline projection at world XZ into `out` (zero alloc). */
  sampleAt(x: number, z: number, out: TrackSample, hintIndex = -1): TrackSample {
    const bestIndex = this.findNearestSampleIndex(x, z, hintIndex);
    const prevIndex = (bestIndex - 1 + this.count) % this.count;

    // Evaluate projection onto the two segments sharing bestIndex
    const sPrev = this.samples[prevIndex]!;
    const sCur = this.samples[bestIndex]!;

    const tPrev =
      sPrev.segLenSq > 1e-8
        ? clamp(((x - sPrev.point.x) * sPrev.segDx + (z - sPrev.point.z) * sPrev.segDz) / sPrev.segLenSq, 0, 1)
        : 0;
    const pxPrev = sPrev.point.x + sPrev.segDx * tPrev;
    const pzPrev = sPrev.point.z + sPrev.segDz * tPrev;
    const dPrevSq = (x - pxPrev) * (x - pxPrev) + (z - pzPrev) * (z - pzPrev);

    const tCur =
      sCur.segLenSq > 1e-8
        ? clamp(((x - sCur.point.x) * sCur.segDx + (z - sCur.point.z) * sCur.segDz) / sCur.segLenSq, 0, 1)
        : 0;
    const pxCur = sCur.point.x + sCur.segDx * tCur;
    const pzCur = sCur.point.z + sCur.segDz * tCur;
    const dCurSq = (x - pxCur) * (x - pxCur) + (z - pzCur) * (z - pzCur);

    const usePrev = dPrevSq < dCurSq;
    const i0 = usePrev ? prevIndex : bestIndex;
    const i1 = (i0 + 1) % this.count;
    const t = usePrev ? tPrev : tCur;
    const a = this.samples[i0]!;
    const b = this.samples[i1]!;

    const sx = a.point.x + (b.point.x - a.point.x) * t;
    const sy = a.point.y + (b.point.y - a.point.y) * t;
    const sz = a.point.z + (b.point.z - a.point.z) * t;

    let tx = a.tangent.x + (b.tangent.x - a.tangent.x) * t;
    let ty = a.tangent.y + (b.tangent.y - a.tangent.y) * t;
    let tz = a.tangent.z + (b.tangent.z - a.tangent.z) * t;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    // Horizontal right-hand normal matching TrackBuilder: normalize(-tz, 0, tx)
    const flatLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / flatLen;
    const nz = tx / flatLen;

    const lateral = (x - sx) * nx + (z - sz) * nz;
    const du = 1 / this.count;
    const u = (a.u + du * t) % 1;

    out.x = sx;
    out.y = sy;
    out.z = sz;
    out.tx = tx;
    out.ty = ty;
    out.tz = tz;
    out.nx = nx;
    out.nz = nz;
    out.u = u;
    out.lateral = lateral;
    out.surface = this.surfaceFromLateral(lateral);
    out.groundY = this.groundYFromLateral(sy, lateral);
    out.index = t > 0.5 ? i1 : i0;
    return out;
  }

  /** Progress 0..1 along track from nearest projection. */
  progressAt(x: number, z: number): number {
    this.sampleAt(x, z, this.probeSample, this.lastCarIndex);
    return this.probeSample.u;
  }

  /** Road/shoulder surface height near the track at world XZ (zero alloc). */
  groundYAt(x: number, z: number): number {
    return this.sampleAt(x, z, this.probeSample, this.lastCarIndex).groundY;
  }

  /** Nearest centreline reset pose facing forward along the spline. */
  nearestCenterPose(x: number, z: number): TrackPose {
    const sample = this.sampleAt(x, z, this.probeSample, -1);
    this.lastCarIndex = sample.index;
    return {
      x: sample.x,
      y: this.groundYFromLateral(sample.y, 0),
      z: sample.z,
      yaw: Math.atan2(sample.tx, sample.tz),
    };
  }

  /** Sync road height, slope, and per-wheel surfaces without applying rail impulses (for spawn/reset). */
  syncVehicleSurface(vehicle: VehiclePhysics): void {
    const s = vehicle.state;
    const cg = this.sampleAt(s.x, s.z, this.cgSample, -1);
    this.lastCarIndex = cg.index;
    this.applySurfaceAndElevation(vehicle, cg);
  }

  /**
   * Resolve guardrail collisions, track elevation/slope, and per-wheel surfaces.
   * Guarantees the vehicle footprint stays inside the rails.
   */
  resolve(vehicle: VehiclePhysics, dt = LOOP.FIXED_DT): void {
    const s = vehicle.state;
    const railLimit = TRACK.guardrailOffset - TRACK.railContactInset;
    const bus = this.bus ?? vehicle.bus;

    let hitAny = false;
    let maxImpactVn = 0;
    let scrapeVt = 0;
    let bestContactX = s.x;
    let bestContactY = s.y;
    let bestContactZ = s.z;
    let bestTx = 0;
    let bestTy = 0;
    let bestTz = 1;

    // Iterative 4-corner OBB rail containment
    for (let iter = 0; iter < TRACK.railIterations; iter++) {
      const cg = this.sampleAt(s.x, s.z, this.cgSample, this.lastCarIndex);
      this.lastCarIndex = cg.index;

      const sinY = Math.sin(s.yaw);
      const cosY = Math.cos(s.yaw);

      let worstPen = 0;
      let worstSide = 0;
      let penWeightSum = 0;
      let avgCx = 0;
      let avgCz = 0;
      let worstNx = cg.nx;
      let worstNz = cg.nz;
      let worstTx = cg.tx;
      let worstTy = cg.ty;
      let worstTz = cg.tz;
      let worstGroundY = cg.groundY;

      for (let c = 0; c < 4; c++) {
        const lx = this.cornerLocalX[c]!;
        const lz = this.cornerLocalZ[c]!;
        const cx = s.x + lz * sinY + lx * cosY;
        const cz = s.z + lz * cosY - lx * sinY;
        const cs = this.sampleAt(cx, cz, this.probeSample, cg.index);
        const pen = Math.abs(cs.lateral) - railLimit;
        if (pen > 0) {
          avgCx += cx * pen;
          avgCz += cz * pen;
          penWeightSum += pen;
          if (pen > worstPen) {
            worstPen = pen;
            worstSide = cs.lateral >= 0 ? 1 : -1;
            worstNx = cs.nx;
            worstNz = cs.nz;
            worstTx = cs.tx;
            worstTy = cs.ty;
            worstTz = cs.tz;
            worstGroundY = cs.groundY;
          }
        }
      }

      // Also check CG directly in case of extreme penetration
      const cgPen = Math.abs(cg.lateral) - railLimit;
      if (cgPen > worstPen) {
        worstPen = cgPen;
        worstSide = cg.lateral >= 0 ? 1 : -1;
        avgCx = s.x;
        avgCz = s.z;
        penWeightSum = 1;
        worstNx = cg.nx;
        worstNz = cg.nz;
        worstTx = cg.tx;
        worstTy = cg.ty;
        worstTz = cg.tz;
        worstGroundY = cg.groundY;
      }

      if (worstPen <= 0) break;

      const worstCx = penWeightSum > 0 ? avgCx / penWeightSum : s.x;
      const worstCz = penWeightSum > 0 ? avgCz / penWeightSum : s.z;

      hitAny = true;

      // Outward normal points INTO the rail; inward normal points back onto the track
      const outNx = worstNx * worstSide;
      const outNz = worstNz * worstSide;
      const inNx = -outNx;
      const inNz = -outNz;

      // Project car back along inward collision normal
      s.x += inNx * worstPen;
      s.z += inNz * worstPen;

      // Contact point shifted back onto the rail plane
      const contactX = worstCx + inNx * worstPen;
      const contactZ = worstCz + inNz * worstPen;
      const rx = contactX - s.x;
      const rz = contactZ - s.z;

      // Contact point velocity including rotational velocity (omega x r)
      const vcx = s.vx + s.yawRate * rz;
      const vcz = s.vz - s.yawRate * rx;
      const cornerVn = vcx * outNx + vcz * outNz;
      const cgVn = s.vx * outNx + s.vz * outNz;

      // Horizontal unit tangent along rail
      const flatTLen = Math.hypot(worstTx, worstTz) || 1;
      const railTx = worstTx / flatTLen;
      const railTz = worstTz / flatTLen;

      if (cgVn > 0) {
        if (cgVn > maxImpactVn) maxImpactVn = cgVn;

        // Remove only the outward normal velocity component with small restitution
        const normalDelta = cgVn * (1 + TRACK.railRestitution);
        s.vx -= outNx * normalDelta;
        s.vz -= outNz * normalDelta;

        // Impulse tangential friction (bleeds speed smoothly, never reverses)
        const vt = s.vx * railTx + s.vz * railTz;
        const fricDelta = Math.min(Math.abs(vt), cgVn * TRACK.railFriction);
        if (fricDelta > 0) {
          const vtSign = vt >= 0 ? 1 : -1;
          s.vx -= railTx * vtSign * fricDelta;
          s.vz -= railTz * vtSign * fricDelta;
        }
      }

      if (cornerVn > 0) {
        if (cornerVn > maxImpactVn) maxImpactVn = cornerVn;

        // Gentle rigid-body yaw alignment away from the rail so nose hits glance cleanly
        const rCrossInN = rz * inNx - rx * inNz;
        const invEffMass =
          1 / VEHICLE.massKg + (rCrossInN * rCrossInN) / VEHICLE.yawInertia;
        const rotImpulse = cornerVn / invEffMass;
        s.yawRate += (rotImpulse * rCrossInN) / VEHICLE.yawInertia;
      }

      const vtNow = s.vx * railTx + s.vz * railTz;
      if (Math.abs(vtNow) >= Math.abs(scrapeVt)) {
        scrapeVt = vtNow;
        bestContactX = contactX;
        bestContactY = worstGroundY + VEHICLE.cgHeight;
        bestContactZ = contactZ;
        const dirSign = vtNow >= 0 ? 1 : -1;
        bestTx = worstTx * dirSign;
        bestTy = worstTy * dirSign;
        bestTz = worstTz * dirSign;
      }
    }

    // Final safety guarantee: car CG and corners can never remain outside the rails
    const cgAfter = this.sampleAt(s.x, s.z, this.cgSample, this.lastCarIndex);
    this.lastCarIndex = cgAfter.index;
    const cgExcess = Math.abs(cgAfter.lateral) - railLimit;
    if (cgExcess > 0) {
      const side = cgAfter.lateral >= 0 ? 1 : -1;
      s.x -= cgAfter.nx * side * cgExcess;
      s.z -= cgAfter.nz * side * cgExcess;
      const vn = s.vx * cgAfter.nx * side + s.vz * cgAfter.nz * side;
      if (vn > 0) {
        s.vx -= cgAfter.nx * side * vn;
        s.vz -= cgAfter.nz * side * vn;
      }
      hitAny = true;
    }

    if (hitAny) {
      if (dt > 0) {
        // Continuous tangential bleed while grinding along rail
        const flatTLen = Math.hypot(cgAfter.tx, cgAfter.tz) || 1;
        const railTx = cgAfter.tx / flatTLen;
        const railTz = cgAfter.tz / flatTLen;
        const vt = s.vx * railTx + s.vz * railTz;
        const bleed = vt * (1 - Math.exp(-TRACK.railContactDrag * dt));
        s.vx -= railTx * bleed;
        s.vz -= railTz * bleed;

        // Damp and bound yaw rate on rail contact
        s.yawRate *= Math.exp(-TRACK.railYawDamping * dt);
      }
      s.yawRate = clamp(s.yawRate, -TRACK.railMaxYawRate, TRACK.railMaxYawRate);
      vehicle.applyWorldVelocity(s.vx, s.vz);

      // Emit impact and scrape events for sparks and sound
      if (dt > 0) {
        if (maxImpactVn >= TRACK.impactEventSpeed) {
          this.impactPayload.speed = maxImpactVn;
          this.impactPayload.x = bestContactX;
          this.impactPayload.y = bestContactY;
          this.impactPayload.z = bestContactZ;
          bus.emit('impact', this.impactPayload);
        }

        const absVt = Math.abs(scrapeVt);
        if (absVt >= TRACK.scrapeMinSpeed || maxImpactVn >= TRACK.scrapeMinSpeed) {
          const intensity = clamp(
            (absVt + maxImpactVn * TRACK.scrapeImpactWeight) / TRACK.scrapeIntensitySpeedRef,
            0,
            1,
          );
          this.scrapePoint.x = bestContactX;
          this.scrapePoint.y = bestContactY;
          this.scrapePoint.z = bestContactZ;
          this.scrapeTangent.x = bestTx;
          this.scrapeTangent.y = bestTy;
          this.scrapeTangent.z = bestTz;
          this.scrapePayload.intensity = intensity;
          bus.emit('scrape', this.scrapePayload);
        }
      }
    }

    // Re-sample final CG position and update elevation + 4-wheel surfaces
    const finalCg = hitAny
      ? this.sampleAt(s.x, s.z, this.cgSample, this.lastCarIndex)
      : cgAfter;
    this.lastCarIndex = finalCg.index;
    this.applySurfaceAndElevation(vehicle, finalCg);
  }

  private applySurfaceAndElevation(vehicle: VehiclePhysics, cg: TrackSample): void {
    const s = vehicle.state;
    const sinY = Math.sin(s.yaw);
    const cosY = Math.cos(s.yaw);

    // Road height directly under CG
    s.y = cg.groundY;

    // Road slope along car heading so all 4 wheels sit flush on climbs and descents
    const flatTLen = Math.hypot(cg.tx, cg.tz) || 1;
    const headingAlongTrack = (sinY * cg.tx + cosY * cg.tz) / flatTLen;
    const slopeSin = clamp(cg.ty * headingAlongTrack, -0.45, 0.45);
    s.roadPitch = -Math.asin(slopeSin);

    // Per-wheel surface detection [FL, FR, RL, RR]
    for (let i = 0; i < 4; i++) {
      const lx = this.wheelLocalX[i]!;
      const lz = this.wheelLocalZ[i]!;
      const wx = s.x + lz * sinY + lx * cosY;
      const wz = s.z + lz * cosY - lx * sinY;
      const ws = this.sampleAt(wx, wz, this.probeSample, cg.index);
      this.wheelSurfaceScratch[i] = ws.surface;
    }

    vehicle.setWheelSurfaces(
      this.wheelSurfaceScratch[0],
      this.wheelSurfaceScratch[1],
      this.wheelSurfaceScratch[2],
      this.wheelSurfaceScratch[3],
    );
  }

  private findNearestSampleIndex(x: number, z: number, hintIndex: number): number {
    const n = this.count;
    const windowCutoffSq = (TRACK.guardrailOffset * 2.5) * (TRACK.guardrailOffset * 2.5);

    if (hintIndex >= 0 && hintIndex < n) {
      let best = hintIndex;
      let bestDistSq = Infinity;
      for (let offset = -TRACK.searchWindow; offset <= TRACK.searchWindow; offset++) {
        const idx = (hintIndex + offset + n) % n;
        const p = this.samples[idx]!.point;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = idx;
        }
      }
      if (bestDistSq <= windowCutoffSq) {
        return best;
      }
    }

    let best = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < n; i++) {
      const p = this.samples[i]!.point;
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = i;
      }
    }
    return best;
  }

  /** Look-ahead point for chase camera along spline. */
  lookAhead(x: number, z: number, meters: number, target: Vector3): Vector3 {
    const sample = this.sampleAt(x, z, this.probeSample, this.lastCarIndex);
    const du = meters / this.trackLength;
    return this.getPointAt(sample.u + du, target);
  }

  /** Debug helper keeps vectors alive without alloc in callers that pass temps. */
  sampleFrame(index: number): { point: Vector3; tangent: Vector3; normal: Vector3 } {
    const s = this.samples[((index % this.count) + this.count) % this.count]!;
    return { point: _p.copy(s.point), tangent: _t.copy(s.tangent), normal: _n.copy(s.normal) };
  }

  get spawn(): TrackPose {
    const p = this.curve.getPointAt(0.02, _tmp);
    const t = this.curve.getTangentAt(0.02, _t).normalize();
    return {
      x: p.x,
      y: this.groundYFromLateral(p.y, 0),
      z: p.z,
      yaw: Math.atan2(t.x, t.z),
    };
  }
}
