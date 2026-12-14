import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
} from 'three';
import { EFFECTS } from '../physics/vehicleConfig';
import type { VehicleState } from '../physics/VehiclePhysics';

/** Ring-buffer skid ribbons + simple smoke quads — zero per-frame alloc in steady state */
export class EffectsPool {
  readonly group = new Group();
  private readonly skidPositions: Float32Array;
  private readonly skidGeo: BufferGeometry;
  private skidIndex = 0;
  private lastSkidX = 0;
  private lastSkidZ = 0;
  private hasSkid = false;

  private readonly smokes: Mesh[] = [];
  private smokeCursor = 0;

  constructor() {
    const maxVerts = EFFECTS.maxSkidMarks * 2;
    this.skidPositions = new Float32Array(maxVerts * 3);
    this.skidGeo = new BufferGeometry();
    this.skidGeo.setAttribute('position', new Float32BufferAttribute(this.skidPositions, 3));
    this.skidGeo.setDrawRange(0, 0);
    const skidMat = new LineBasicMaterial({
      color: 0x1a1814,
      transparent: true,
      opacity: 0.55,
    });
    const skidLines = new LineSegments(this.skidGeo, skidMat);
    skidLines.frustumCulled = false;
    this.group.add(skidLines);

    const smokeMat = new MeshBasicMaterial({
      color: 0xd8d0c4,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const smokeGeo = new PlaneGeometry(0.8, 0.8);
    for (let i = 0; i < EFFECTS.smokePoolSize; i++) {
      const m = new Mesh(smokeGeo, smokeMat.clone());
      m.visible = false;
      this.group.add(m);
      this.smokes.push(m);
    }
  }

  reset(): void {
    this.skidIndex = 0;
    this.hasSkid = false;
    this.skidGeo.setDrawRange(0, 0);
    for (const m of this.smokes) {
      m.visible = false;
      (m.material as MeshBasicMaterial).opacity = 0;
    }
  }

  update(state: VehicleState): void {
    const slipping =
      Math.abs(state.slipAngle) > EFFECTS.skidSlipThreshold &&
      state.speed > EFFECTS.skidMinSpeed;

    if (slipping) {
      if (this.hasSkid) {
        const i = (this.skidIndex % EFFECTS.maxSkidMarks) * 6;
        this.skidPositions[i] = this.lastSkidX;
        this.skidPositions[i + 1] = 0.04;
        this.skidPositions[i + 2] = this.lastSkidZ;
        this.skidPositions[i + 3] = state.x;
        this.skidPositions[i + 4] = 0.04;
        this.skidPositions[i + 5] = state.z;
        this.skidIndex++;
        const draw = Math.min(this.skidIndex, EFFECTS.maxSkidMarks) * 2;
        this.skidGeo.setDrawRange(0, draw);
        const attr = this.skidGeo.getAttribute('position');
        attr.needsUpdate = true;
      }
      this.lastSkidX = state.x;
      this.lastSkidZ = state.z;
      this.hasSkid = true;

      if (state.drifting && Math.random() < 0.25) {
        this.spawnSmoke(state.x, state.z);
      }
    } else {
      this.hasSkid = false;
    }

    for (const m of this.smokes) {
      if (!m.visible) continue;
      const mat = m.material as MeshBasicMaterial;
      mat.opacity *= 0.94;
      m.position.y += 0.02;
      m.scale.multiplyScalar(1.02);
      if (mat.opacity < 0.02) {
        m.visible = false;
      }
    }
  }

  private spawnSmoke(x: number, z: number): void {
    const m = this.smokes[this.smokeCursor % this.smokes.length]!;
    this.smokeCursor++;
    m.visible = true;
    m.position.set(x, 0.3, z);
    m.scale.set(1, 1, 1);
    const mat = m.material as MeshBasicMaterial;
    mat.opacity = 0.28;
  }
}
