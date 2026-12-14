import { CatmullRomCurve3, Vector3 } from 'three';
import { TRACK, type SurfaceId } from './vehicleConfig';
import type { VehiclePhysics } from './VehiclePhysics';

const _p = new Vector3();
const _t = new Vector3();
const _n = new Vector3();
const _tmp = new Vector3();

export class TrackCollider {
  private readonly samples: { point: Vector3; tangent: Vector3; normal: Vector3; u: number }[] = [];
  private readonly nearestScratch = { index: 0, distSq: 0, lateral: 0 };

  constructor(private readonly curve: CatmullRomCurve3) {
    const count = Math.max(64, Math.floor(curve.getLength() / TRACK.sampleSpacing));
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const point = curve.getPointAt(u, new Vector3());
      const tangent = curve.getTangentAt(u, new Vector3()).normalize();
      const normal = new Vector3(-tangent.z, 0, tangent.x).normalize();
      this.samples.push({ point, tangent, normal, u });
    }
  }

  get length(): number {
    return this.curve.getLength();
  }

  getPointAt(u: number, target: Vector3): Vector3 {
    return this.curve.getPointAt(((u % 1) + 1) % 1, target);
  }

  getTangentAt(u: number, target: Vector3): Vector3 {
    return this.curve.getTangentAt(((u % 1) + 1) % 1, target);
  }

  /** Progress 0..1 along track from nearest sample */
  progressAt(x: number, z: number): number {
    this.findNearest(x, z);
    return this.samples[this.nearestScratch.index]!.u;
  }

  resolve(vehicle: VehiclePhysics): void {
    const s = vehicle.state;
    this.findNearest(s.x, s.z);
    const sample = this.samples[this.nearestScratch.index]!;
    const lateral = this.nearestScratch.lateral;

    // Surface zones
    let surface: SurfaceId = 'asphalt';
    const absLat = Math.abs(lateral);
    if (absLat > TRACK.roadHalfWidth + TRACK.shoulderWidth * 0.55) {
      surface = 'gravel';
    } else if (absLat > TRACK.roadHalfWidth) {
      surface = 'shoulder';
    } else if (absLat > TRACK.roadHalfWidth * 0.88) {
      surface = 'curb';
    }
    vehicle.setSurface(surface);

    // Height follow (road on Y=0 plane with mild camber already in mesh)
    s.y = 0.35;

    // Guardrail soft deflection — push along road normal, kill penetrating velocity
    const rail = TRACK.guardrailOffset;
    if (absLat > rail) {
      const over = absLat - rail;
      const sign = Math.sign(lateral);
      s.x -= sample.normal.x * sign * over;
      s.z -= sample.normal.z * sign * over;

      // Velocity relative to rail normal
      const vn = s.vx * sample.normal.x * sign + s.vz * sample.normal.z * sign;
      if (vn > 0) {
        // remove outward component, add glancing slide along tangent
        s.vx -= sample.normal.x * sign * vn * (1 + TRACK.railRestitution);
        s.vz -= sample.normal.z * sign * vn * (1 + TRACK.railRestitution);
        // friction along tangent
        const vt = s.vx * sample.tangent.x + s.vz * sample.tangent.z;
        s.vx -= sample.tangent.x * vt * TRACK.railFriction * 0.15;
        s.vz -= sample.tangent.z * vt * TRACK.railFriction * 0.15;
        // nudge inward
        s.vx -= sample.normal.x * sign * TRACK.railPush * 0.05;
        s.vz -= sample.normal.z * sign * TRACK.railPush * 0.05;
        vehicle.applyWorldVelocity(s.vx, s.vz);
      }
    }
  }

  private findNearest(x: number, z: number): void {
    let best = 0;
    let bestDist = Infinity;
    let bestLat = 0;
    for (let i = 0; i < this.samples.length; i++) {
      const sample = this.samples[i]!;
      const dx = x - sample.point.x;
      const dz = z - sample.point.z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        bestLat = dx * sample.normal.x + dz * sample.normal.z;
      }
    }
    this.nearestScratch.index = best;
    this.nearestScratch.distSq = bestDist;
    this.nearestScratch.lateral = bestLat;
  }

  /** Look-ahead point for camera */
  lookAhead(x: number, z: number, meters: number, target: Vector3): Vector3 {
    this.findNearest(x, z);
    const u0 = this.samples[this.nearestScratch.index]!.u;
    const du = meters / Math.max(1, this.length);
    return this.getPointAt(u0 + du, target);
  }

  /** Debug helpers keep vectors alive without alloc in callers that pass temps */
  sampleFrame(index: number): { point: Vector3; tangent: Vector3; normal: Vector3 } {
    const s = this.samples[index % this.samples.length]!;
    return { point: _p.copy(s.point), tangent: _t.copy(s.tangent), normal: _n.copy(s.normal) };
  }

  get spawn(): { x: number; z: number; yaw: number } {
    const p = this.curve.getPointAt(0.02, _tmp);
    const t = this.curve.getTangentAt(0.02, _t).normalize();
    return { x: p.x, z: p.z, yaw: Math.atan2(t.x, t.z) };
  }
}
