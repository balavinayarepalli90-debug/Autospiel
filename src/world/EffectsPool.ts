import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
} from 'three';
import { EFFECTS, LOOP, SURFACE, VEHICLE, type ParticleId } from '../physics/vehicleConfig';
import type { VehicleState } from '../physics/VehiclePhysics';
import type { EventBus, GameEvents } from '../core/EventBus';

function createSoftPuffTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ring-buffer per-wheel skid marks, surface-colored tire smoke / dust / gravel puffs,
 * and pooled guardrail scrape sparks — zero per-frame allocations in steady state.
 */
export class EffectsPool {
  readonly group = new Group();
  private readonly skidPositions: Float32Array;
  private readonly skidGeo: BufferGeometry;
  private skidIndex = 0;

  // Per-wheel skid trail cursors [FL, FR, RL, RR]
  private readonly lastSkidX = new Float32Array(4);
  private readonly lastSkidY = new Float32Array(4);
  private readonly lastSkidZ = new Float32Array(4);
  private readonly hasSkid: [boolean, boolean, boolean, boolean] = [false, false, false, false];

  // Wheel offsets in car local frame [FL, FR, RL, RR]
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

  private readonly smokes: Mesh[] = [];
  private smokeCursor = 0;

  // Guardrail scrape sparks pool
  private readonly sparks: Mesh[] = [];
  private readonly sparkVx = new Float32Array(EFFECTS.sparkPoolSize);
  private readonly sparkVy = new Float32Array(EFFECTS.sparkPoolSize);
  private readonly sparkVz = new Float32Array(EFFECTS.sparkPoolSize);
  private readonly sparkLife = new Float32Array(EFFECTS.sparkPoolSize);
  private sparkCursor = 0;

  constructor(bus?: EventBus) {
    // Transparent puffs, skid lines and sparks must not pollute AO depth/normal override passes.
    this.group.userData.skipAO = true;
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

    const puffTex = createSoftPuffTexture();
    const smokeGeo = new PlaneGeometry(1, 1);
    for (let i = 0; i < EFFECTS.smokePoolSize; i++) {
      const mat = new MeshBasicMaterial({
        color: EFFECTS.particleColors.smoke,
        map: puffTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: DoubleSide,
      });
      const m = new Mesh(smokeGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.smokes.push(m);
    }

    const sparkGeo = new BoxGeometry(EFFECTS.sparkWidth, EFFECTS.sparkWidth, EFFECTS.sparkLength);
    for (let i = 0; i < EFFECTS.sparkPoolSize; i++) {
      const mat = new MeshBasicMaterial({
        color: EFFECTS.sparkColor,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const s = new Mesh(sparkGeo, mat);
      s.visible = false;
      this.group.add(s);
      this.sparks.push(s);
    }

    if (bus) {
      bus.on('scrape', this.onScrape);
    }
  }

  reset(): void {
    this.skidIndex = 0;
    this.hasSkid[0] = false;
    this.hasSkid[1] = false;
    this.hasSkid[2] = false;
    this.hasSkid[3] = false;
    this.skidGeo.setDrawRange(0, 0);

    for (const m of this.smokes) {
      m.visible = false;
      (m.material as MeshBasicMaterial).opacity = 0;
    }
    for (let i = 0; i < this.sparks.length; i++) {
      this.sparkLife[i] = 0;
      const s = this.sparks[i]!;
      s.visible = false;
      (s.material as MeshBasicMaterial).opacity = 0;
    }
  }

  update(state: VehicleState, dt = LOOP.FIXED_DT): void {
    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    const minSegSq = EFFECTS.skidMinSegment * EFFECTS.skidMinSegment;
    let skidDirty = false;

    for (let w = 0; w < 4; w++) {
      const lx = this.wheelLocalX[w]!;
      const lz = this.wheelLocalZ[w]!;
      const wx = state.x + lz * sinY + lx * cosY;
      const wz = state.z + lz * cosY - lx * sinY;
      const wy = state.y + EFFECTS.skidHeight;

      const slipI = state.wheelSlipIntensity[w]!;
      const surfId = state.wheelSurfaces[w]!;
      const surf = SURFACE[surfId];
      const slipping = slipI > EFFECTS.skidSlipThreshold && state.speed > EFFECTS.skidMinSpeed;

      if (slipping) {
        if (this.hasSkid[w]) {
          const dx = wx - this.lastSkidX[w]!;
          const dz = wz - this.lastSkidZ[w]!;
          if (dx * dx + dz * dz >= minSegSq) {
            const idx = (this.skidIndex % EFFECTS.maxSkidMarks) * 6;
            this.skidPositions[idx] = this.lastSkidX[w]!;
            this.skidPositions[idx + 1] = this.lastSkidY[w]!;
            this.skidPositions[idx + 2] = this.lastSkidZ[w]!;
            this.skidPositions[idx + 3] = wx;
            this.skidPositions[idx + 4] = wy;
            this.skidPositions[idx + 5] = wz;
            this.skidIndex++;
            skidDirty = true;

            this.lastSkidX[w] = wx;
            this.lastSkidY[w] = wy;
            this.lastSkidZ[w] = wz;
          }
        } else {
          this.lastSkidX[w] = wx;
          this.lastSkidY[w] = wy;
          this.lastSkidZ[w] = wz;
          this.hasSkid[w] = true;
        }

        if (Math.random() < EFFECTS.smokeSpawnChance * slipI) {
          this.spawnPuff(wx, state.y + 0.25, wz, surf.particle, state.yaw);
        }
      } else {
        this.hasSkid[w] = false;
      }

      // Off-tarmac dust/gravel kickup even without heavy lateral slip
      if (
        surfId !== 'asphalt' &&
        state.speed > EFFECTS.dustSpeedMin &&
        Math.random() < EFFECTS.dustSpawnChance
      ) {
        this.spawnPuff(wx, state.y + 0.3, wz, surf.particle, state.yaw);
      }
    }

    if (skidDirty) {
      const draw = Math.min(this.skidIndex, EFFECTS.maxSkidMarks) * 2;
      this.skidGeo.setDrawRange(0, draw);
      this.skidGeo.getAttribute('position').needsUpdate = true;
    }

    // Update smoke / dust puffs
    const fadeFactor = Math.exp(-EFFECTS.smokeDecay * dt);
    const scaleStep = 1 + EFFECTS.smokeGrowth * dt;
    for (const m of this.smokes) {
      if (!m.visible) continue;
      const mat = m.material as MeshBasicMaterial;
      mat.opacity *= fadeFactor;
      m.position.y += EFFECTS.smokeRise * dt;
      m.scale.multiplyScalar(scaleStep);
      if (mat.opacity < 0.015) {
        m.visible = false;
      }
    }

    // Update guardrail scrape sparks
    for (let i = 0; i < this.sparks.length; i++) {
      const life = this.sparkLife[i]!;
      if (life <= 0) continue;
      const nextLife = life - dt;
      this.sparkLife[i] = nextLife;
      const s = this.sparks[i]!;
      if (nextLife <= 0) {
        s.visible = false;
        continue;
      }
      this.sparkVy[i] = this.sparkVy[i]! - EFFECTS.sparkGravity * dt;
      s.position.x += this.sparkVx[i]! * dt;
      s.position.y += this.sparkVy[i]! * dt;
      s.position.z += this.sparkVz[i]! * dt;
      const mat = s.material as MeshBasicMaterial;
      mat.opacity = Math.min(1, nextLife / EFFECTS.sparkLife);
    }
  }

  private readonly onScrape = (ev: GameEvents['scrape']): void => {
    const count = Math.max(1, Math.round(EFFECTS.sparksPerScrape * (0.5 + ev.intensity)));
    for (let i = 0; i < count; i++) {
      const idx = this.sparkCursor % this.sparks.length;
      this.sparkCursor++;
      const s = this.sparks[idx]!;
      s.visible = true;
      s.position.set(ev.point.x, ev.point.y, ev.point.z);

      const speed = EFFECTS.sparkSpeed * (0.5 + ev.intensity * 0.8) * (0.7 + Math.random() * 0.6);
      const jitterX = (Math.random() - 0.5) * 2.5;
      const jitterZ = (Math.random() - 0.5) * 2.5;
      // Sparks trail behind the scraping contact tangent with upward pop
      this.sparkVx[idx] = -ev.tangent.x * speed + jitterX;
      this.sparkVy[idx] = 1.5 + Math.random() * 2.8;
      this.sparkVz[idx] = -ev.tangent.z * speed + jitterZ;
      this.sparkLife[idx] = EFFECTS.sparkLife * (0.6 + Math.random() * 0.4);
      s.rotation.set(0, Math.atan2(this.sparkVx[idx]!, this.sparkVz[idx]!), 0);
      (s.material as MeshBasicMaterial).opacity = 1;
    }
  };

  private spawnPuff(x: number, y: number, z: number, kind: ParticleId, yaw: number): void {
    const m = this.smokes[this.smokeCursor % this.smokes.length]!;
    this.smokeCursor++;
    m.visible = true;
    m.position.set(x, y, z);
    m.rotation.set(0, yaw + (Math.random() - 0.5) * 0.8, 0);
    const size = EFFECTS.puffSize[kind] * (0.8 + Math.random() * 0.4);
    m.scale.set(size, size, size);
    const mat = m.material as MeshBasicMaterial;
    mat.color.setHex(EFFECTS.particleColors[kind]);
    mat.opacity = EFFECTS.puffOpacity[kind];
  }
}
