import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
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

/** Unit streak quad: local X in [-0.5, +0.5] across width, local Y in [0, 1] from tail to head. */
function createSparkQuadGeometry(): BufferGeometry {
  const geo = new BufferGeometry();
  const positions = new Float32Array([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

const SPARK_VERT = `
attribute vec3 aSparkPos;
attribute vec3 aSparkVel;
attribute vec3 aSparkColor;

uniform float uStreakTime;
uniform float uMinLength;
uniform float uMaxLength;
uniform float uSparkWidth;

varying vec2 vUv;
varying vec3 vColor;

void main() {
  vUv = uv;
  vColor = aSparkColor;

  float speed = length(aSparkVel);
  vec3 dir = speed > 0.001 ? (aSparkVel / speed) : vec3(0.0, 1.0, 0.0);
  float streakLen = clamp(speed * uStreakTime, uMinLength, uMaxLength);

  vec3 head = aSparkPos;
  vec3 tail = head - dir * streakLen;
  vec3 center = 0.5 * (tail + head);

  // Camera-facing axis perpendicular to both velocity direction and view ray.
  vec3 toCam = cameraPosition - center;
  vec3 side = cross(dir, toCam);
  float sideLen = length(side);
  if (sideLen < 1e-4) {
    vec3 fallback = abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    side = normalize(cross(dir, fallback));
  } else {
    side /= sideLen;
  }

  // Slight taper toward the trailing tail for a crisp molten-ember streak.
  float width = uSparkWidth * mix(0.55, 1.0, position.y);
  vec3 worldPos = mix(tail, head, position.y) + side * (position.x * width);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SPARK_FRAG = `
varying vec2 vUv;
varying vec3 vColor;

void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float core = smoothstep(0.0, 1.0, across);
  core *= core;

  float tailFade = smoothstep(0.0, 0.72, vUv.y);
  float headCap = smoothstep(1.0, 0.86, vUv.y);
  float alpha = core * tailFade * headCap;
  if (alpha <= 0.001) discard;

  float headBoost = mix(0.55, 1.2, vUv.y);
  gl_FragColor = vec4(vColor * headBoost, alpha);
  #include <colorspace_fragment>
}
`;

/**
 * Ring-buffer per-wheel skid marks, surface-colored tire smoke / dust / gravel puffs,
 * and a single pooled additive InstancedMesh of velocity-stretched guardrail sparks —
 * zero per-frame allocations in steady state.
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

  // Single pooled InstancedMesh for velocity-stretched additive guardrail sparks
  private readonly sparkMesh: InstancedMesh;
  private readonly sparkPosAttr: InstancedBufferAttribute;
  private readonly sparkVelAttr: InstancedBufferAttribute;
  private readonly sparkColorAttr: InstancedBufferAttribute;
  private readonly sparkPosArr: Float32Array;
  private readonly sparkVelArr: Float32Array;
  private readonly sparkColorArr: Float32Array;
  private readonly sparkLife = new Float32Array(EFFECTS.sparkPoolSize);
  private readonly sparkMaxLife = new Float32Array(EFFECTS.sparkPoolSize);
  private readonly sparkFloorY = new Float32Array(EFFECTS.sparkPoolSize);
  private activeSparkCount = 0;
  private sparkOverwriteCursor = 0;

  // Pre-converted linear RGB endpoints for zero-alloc hot -> cool ember color ramp
  private readonly hotR: number;
  private readonly hotG: number;
  private readonly hotB: number;
  private readonly midR: number;
  private readonly midG: number;
  private readonly midB: number;
  private readonly coolR: number;
  private readonly coolG: number;
  private readonly coolB: number;

  private readonly getRoadY: ((x: number, z: number) => number) | undefined;

  constructor(bus?: EventBus, getRoadY?: (x: number, z: number) => number) {
    this.getRoadY = getRoadY;

    // Transparent puffs, skid lines and sparks must not pollute AO depth/normal override passes.
    this.group.userData.skipAO = true;

    const cHot = new Color(EFFECTS.sparkColorHot);
    const cMid = new Color(EFFECTS.sparkColorMid);
    const cCool = new Color(EFFECTS.sparkColorCool);
    this.hotR = cHot.r;
    this.hotG = cHot.g;
    this.hotB = cHot.b;
    this.midR = cMid.r;
    this.midG = cMid.g;
    this.midB = cMid.b;
    this.coolR = cCool.r;
    this.coolG = cCool.g;
    this.coolB = cCool.b;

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

    const poolSize = EFFECTS.sparkPoolSize;
    this.sparkPosArr = new Float32Array(poolSize * 3);
    this.sparkVelArr = new Float32Array(poolSize * 3);
    this.sparkColorArr = new Float32Array(poolSize * 3);

    this.sparkPosAttr = new InstancedBufferAttribute(this.sparkPosArr, 3);
    this.sparkPosAttr.setUsage(DynamicDrawUsage);
    this.sparkVelAttr = new InstancedBufferAttribute(this.sparkVelArr, 3);
    this.sparkVelAttr.setUsage(DynamicDrawUsage);
    this.sparkColorAttr = new InstancedBufferAttribute(this.sparkColorArr, 3);
    this.sparkColorAttr.setUsage(DynamicDrawUsage);

    const sparkGeo = createSparkQuadGeometry();
    sparkGeo.setAttribute('aSparkPos', this.sparkPosAttr);
    sparkGeo.setAttribute('aSparkVel', this.sparkVelAttr);
    sparkGeo.setAttribute('aSparkColor', this.sparkColorAttr);

    const sparkMat = new ShaderMaterial({
      uniforms: {
        uStreakTime: { value: EFFECTS.sparkStreakTime },
        uMinLength: { value: EFFECTS.sparkLengthMin },
        uMaxLength: { value: EFFECTS.sparkLengthMax },
        uSparkWidth: { value: EFFECTS.sparkWidth },
      },
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      side: DoubleSide,
    });

    this.sparkMesh = new InstancedMesh(sparkGeo, sparkMat, poolSize);
    this.sparkMesh.count = 0;
    this.sparkMesh.visible = false;
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.userData.skipAO = true;
    this.group.add(this.sparkMesh);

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

    this.activeSparkCount = 0;
    this.sparkOverwriteCursor = 0;
    this.sparkMesh.count = 0;
    this.sparkMesh.visible = false;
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

    // Update pooled velocity-stretched guardrail sparks (swap-remove active slots, zero alloc)
    if (this.activeSparkCount > 0) {
      const posArr = this.sparkPosArr;
      const velArr = this.sparkVelArr;
      const gravityDt = EFFECTS.sparkGravity * dt;
      const bounceOffset = EFFECTS.sparkBounceOffset;
      const bounceRest = EFFECTS.sparkBounceRestitution;
      const bounceFric = EFFECTS.sparkBounceFriction;
      const getRoadY = this.getRoadY;

      for (let i = this.activeSparkCount - 1; i >= 0; i--) {
        const nextLife = this.sparkLife[i]! - dt;
        if (nextLife <= 0) {
          this.swapRemoveSpark(i);
          continue;
        }
        this.sparkLife[i] = nextLife;

        const o = i * 3;
        let vx = velArr[o]!;
        let vy = velArr[o + 1]! - gravityDt;
        let vz = velArr[o + 2]!;

        let px = posArr[o]! + vx * dt;
        let py = posArr[o + 1]! + vy * dt;
        let pz = posArr[o + 2]! + vz * dt;

        // Small bounce off road/shoulder surface when descending near the deck
        let floorY = this.sparkFloorY[i]!;
        if (vy < 0 && py <= floorY + 0.6) {
          if (getRoadY) {
            floorY = getRoadY(px, pz);
            this.sparkFloorY[i] = floorY;
          }
          if (py <= floorY + bounceOffset) {
            py = floorY + bounceOffset;
            vy = -vy * bounceRest;
            vx *= bounceFric;
            vz *= bounceFric;
          }
        }

        posArr[o] = px;
        posArr[o + 1] = py;
        posArr[o + 2] = pz;
        velArr[o] = vx;
        velArr[o + 1] = vy;
        velArr[o + 2] = vz;

        const maxLife = this.sparkMaxLife[i]!;
        const age = 1 - nextLife / maxLife;
        this.writeSparkColor(o, age < 0 ? 0 : age > 1 ? 1 : age);
      }

      this.sparkMesh.count = this.activeSparkCount;
      this.sparkMesh.visible = this.activeSparkCount > 0;
      if (this.activeSparkCount > 0) {
        this.sparkPosAttr.needsUpdate = true;
        this.sparkVelAttr.needsUpdate = true;
        this.sparkColorAttr.needsUpdate = true;
      }
    }
  }

  private swapRemoveSpark(index: number): void {
    const last = --this.activeSparkCount;
    if (index === last) return;

    const dst = index * 3;
    const src = last * 3;
    this.sparkPosArr[dst] = this.sparkPosArr[src]!;
    this.sparkPosArr[dst + 1] = this.sparkPosArr[src + 1]!;
    this.sparkPosArr[dst + 2] = this.sparkPosArr[src + 2]!;
    this.sparkVelArr[dst] = this.sparkVelArr[src]!;
    this.sparkVelArr[dst + 1] = this.sparkVelArr[src + 1]!;
    this.sparkVelArr[dst + 2] = this.sparkVelArr[src + 2]!;
    this.sparkColorArr[dst] = this.sparkColorArr[src]!;
    this.sparkColorArr[dst + 1] = this.sparkColorArr[src + 1]!;
    this.sparkColorArr[dst + 2] = this.sparkColorArr[src + 2]!;
    this.sparkLife[index] = this.sparkLife[last]!;
    this.sparkMaxLife[index] = this.sparkMaxLife[last]!;
    this.sparkFloorY[index] = this.sparkFloorY[last]!;
  }

  /** Write hot -> cool ember linear RGB into sparkColorArr[offset..offset+2] for normalised age 0..1. */
  private writeSparkColor(offset: number, age: number): void {
    let r: number;
    let g: number;
    let b: number;

    if (age < EFFECTS.sparkCoolMidAge) {
      const k = age / EFFECTS.sparkCoolMidAge;
      r = this.hotR + (this.midR - this.hotR) * k;
      g = this.hotG + (this.midG - this.hotG) * k;
      b = this.hotB + (this.midB - this.hotB) * k;
    } else if (age < EFFECTS.sparkCoolEndAge) {
      const k =
        (age - EFFECTS.sparkCoolMidAge) / (EFFECTS.sparkCoolEndAge - EFFECTS.sparkCoolMidAge);
      r = this.midR + (this.coolR - this.midR) * k;
      g = this.midG + (this.coolG - this.midG) * k;
      b = this.midB + (this.coolB - this.midB) * k;
    } else {
      r = this.coolR;
      g = this.coolG;
      b = this.coolB;
    }

    let fade = 1;
    if (age > EFFECTS.sparkFadeStartAge) {
      const f = (age - EFFECTS.sparkFadeStartAge) / (1 - EFFECTS.sparkFadeStartAge);
      fade = 1 - f * f * (3 - 2 * f);
    }

    const invAge = 1 - age;
    const heat = 1 + (EFFECTS.sparkBrightness - 1) * invAge * invAge;
    const scale = heat * fade;

    this.sparkColorArr[offset] = r * scale;
    this.sparkColorArr[offset + 1] = g * scale;
    this.sparkColorArr[offset + 2] = b * scale;
  }

  private readonly onScrape = (ev: GameEvents['scrape']): void => {
    const intensity = ev.intensity < 0 ? 0 : ev.intensity > 1 ? 1 : ev.intensity;
    const count = Math.max(
      1,
      Math.round(
        EFFECTS.sparksPerScrapeMin +
          intensity * (EFFECTS.sparksPerScrapeMax - EFFECTS.sparksPerScrapeMin),
      ),
    );
    const poolSize = EFFECTS.sparkPoolSize;
    const baseFloorY = this.getRoadY
      ? this.getRoadY(ev.point.x, ev.point.z)
      : ev.point.y - VEHICLE.cgHeight;
    const lifeSpan = EFFECTS.sparkLifeMax - EFFECTS.sparkLifeMin;
    const upSpan = EFFECTS.sparkUpSpeedMax - EFFECTS.sparkUpSpeedMin;
    const scatter = EFFECTS.sparkSpawnScatter;

    for (let i = 0; i < count; i++) {
      let idx: number;
      if (this.activeSparkCount < poolSize) {
        idx = this.activeSparkCount++;
      } else {
        idx = this.sparkOverwriteCursor % poolSize;
        this.sparkOverwriteCursor++;
      }

      const o = idx * 3;
      this.sparkPosArr[o] = ev.point.x + (Math.random() - 0.5) * scatter;
      this.sparkPosArr[o + 1] = ev.point.y + (Math.random() - 0.5) * scatter;
      this.sparkPosArr[o + 2] = ev.point.z + (Math.random() - 0.5) * scatter;

      const speed =
        EFFECTS.sparkSpeed *
        (0.45 + intensity * 0.95) *
        (1 - EFFECTS.sparkSpeedSpread * 0.5 + Math.random() * EFFECTS.sparkSpeedSpread);
      const jitterX = (Math.random() - 0.5) * EFFECTS.sparkJitterXZ;
      const jitterZ = (Math.random() - 0.5) * EFFECTS.sparkJitterXZ;

      // Sparks trail behind the scraping contact tangent with upward pop and radial spray
      this.sparkVelArr[o] = -ev.tangent.x * speed + jitterX;
      this.sparkVelArr[o + 1] = -ev.tangent.y * speed * 0.35 + EFFECTS.sparkUpSpeedMin + Math.random() * upSpan;
      this.sparkVelArr[o + 2] = -ev.tangent.z * speed + jitterZ;

      const maxLife = EFFECTS.sparkLifeMin + Math.random() * lifeSpan;
      this.sparkLife[idx] = maxLife;
      this.sparkMaxLife[idx] = maxLife;
      this.sparkFloorY[idx] = baseFloorY;

      this.writeSparkColor(o, 0);
    }

    this.sparkMesh.count = this.activeSparkCount;
    this.sparkMesh.visible = this.activeSparkCount > 0;
    this.sparkPosAttr.needsUpdate = true;
    this.sparkVelAttr.needsUpdate = true;
    this.sparkColorAttr.needsUpdate = true;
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
