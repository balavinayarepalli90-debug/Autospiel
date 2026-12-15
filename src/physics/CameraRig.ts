import { PerspectiveCamera, Vector3 } from 'three';
import { CAMERA, SURFACE } from './vehicleConfig';
import type { VehicleState } from './VehiclePhysics';
import type { TrackCollider } from './TrackCollider';

const _desired = new Vector3();
const _lookTarget = new Vector3();
const _ahead = new Vector3();
const _renderPos = new Vector3();
const _renderLook = new Vector3();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Forza-style spring chase camera:
 * - Critically/under-damped springs for position, look target, heading, and FOV
 * - Launch lag & braking push-forward from longitudinal acceleration
 * - Lateral swing + drift-angle heading reveal from body slip angle
 * - Dynamic speed-scaled FOV with narrow-aspect vertical FOV compensation
 * - Subtle multi-harmonic surface micro-shake scaled by speed & 4-wheel roughness
 * - Instant snap reset on R and clean resize handling
 */
export class CameraRig {
  private readonly pos = new Vector3(0, CAMERA.followHeight, -CAMERA.followDistance);
  private readonly posVel = new Vector3();
  private readonly lookPos = new Vector3(0, CAMERA.lookAtHeight, 0);
  private readonly lookVel = new Vector3();

  private camYaw = 0;
  private camYawVel = 0;
  private baseFov: number = CAMERA.baseFov;
  private baseFovVel = 0;
  private shakePhase = 0;

  constructor(readonly camera: PerspectiveCamera) {
    camera.near = CAMERA.near;
    camera.far = CAMERA.far;
    camera.fov = this.computeEffectiveFov(CAMERA.baseFov);
    camera.updateProjectionMatrix();
  }

  /** Handle viewport resize cleanly, keeping horizontal coverage on narrow viewports. */
  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.fov = this.computeEffectiveFov(this.baseFov);
    this.camera.updateProjectionMatrix();
  }

  /** Instantaneously snap camera and clear all spring velocities (used on spawn & R reset). */
  snapTo(vehicle: VehicleState): void {
    const sinY = Math.sin(vehicle.yaw);
    const cosY = Math.cos(vehicle.yaw);

    this.camYaw = vehicle.yaw;
    this.camYawVel = 0;

    this.pos.set(
      vehicle.x - sinY * CAMERA.followDistance,
      vehicle.y + CAMERA.followHeight,
      vehicle.z - cosY * CAMERA.followDistance,
    );
    this.posVel.set(vehicle.vx, 0, vehicle.vz);

    this.lookPos.set(vehicle.x, vehicle.y + CAMERA.lookAtHeight, vehicle.z);
    this.lookVel.set(vehicle.vx, 0, vehicle.vz);

    this.baseFov = CAMERA.baseFov;
    this.baseFovVel = 0;
    this.shakePhase = 0;

    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.lookPos);
    this.camera.fov = this.computeEffectiveFov(this.baseFov);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, vehicle: VehicleState, track: TrackCollider): void {
    if (dt <= 0) return;

    // 1. Target chase heading: aligns partly toward velocity direction to reveal drift angle
    const revealWeight = smoothstep(
      CAMERA.revealSpeedMin,
      CAMERA.revealSpeedFull,
      vehicle.speed,
    );
    const slipReveal =
      clamp(vehicle.slipAngle * CAMERA.driftRevealYaw, -CAMERA.maxRevealRad, CAMERA.maxRevealRad) *
      revealWeight;
    const targetYaw = vehicle.yaw + slipReveal;

    // 2. Target follow distance (speed pull-back + launch lag / braking push-forward)
    const speedDist = Math.min(CAMERA.maxSpeedDistance, vehicle.speed * CAMERA.distanceSpeedGain);
    const accelDist = clamp(
      vehicle.longAccel * CAMERA.accelDistanceGain,
      -CAMERA.maxAccelDistance,
      CAMERA.maxAccelDistance,
    );
    const followDist = CAMERA.followDistance + speedDist + accelDist;

    // Lateral swing from cornering acceleration
    const latOffset = clamp(
      vehicle.latAccel * CAMERA.lateralAccelGain,
      -CAMERA.maxLateralOffset,
      CAMERA.maxLateralOffset,
    );

    // 3. Target look point (car + spline apex look-ahead)
    const lookMeters = Math.min(CAMERA.lookAheadMax, vehicle.speed * CAMERA.lookAheadTime);
    track.lookAhead(vehicle.x, vehicle.z, lookMeters, _ahead);
    const lookTrackWeight =
      CAMERA.trackLookBlend * smoothstep(0, CAMERA.revealSpeedMin, vehicle.speed);
    const carWeight = 1 - lookTrackWeight;
    _lookTarget.set(
      vehicle.x * carWeight + _ahead.x * lookTrackWeight,
      (vehicle.y + CAMERA.lookAtHeight) * carWeight +
        (_ahead.y + CAMERA.lookAtHeight) * lookTrackWeight,
      vehicle.z * carWeight + _ahead.z * lookTrackWeight,
    );

    // 4. Target dynamic vertical FOV widening with speed
    const fovT = clamp(
      (vehicle.speed - CAMERA.fovSpeedMin) / (CAMERA.fovSpeedMax - CAMERA.fovSpeedMin || 1),
      0,
      1,
    );
    const targetFov = CAMERA.baseFov + (CAMERA.maxFov - CAMERA.baseFov) * fovT;

    // 5. Substepped 2nd-order spring integration for rock-solid damping at any frame rate
    const substeps = Math.max(1, Math.ceil(dt / CAMERA.springMaxStep));
    const h = dt / substeps;
    const wYaw = 2 * Math.PI * CAMERA.yawFreqHz;
    const wPos = 2 * Math.PI * CAMERA.posFreqHz;
    const wLook = 2 * Math.PI * CAMERA.lookFreqHz;
    const wFov = 2 * Math.PI * CAMERA.fovFreqHz;

    for (let i = 0; i < substeps; i++) {
      // Heading spring
      const yawErr = wrapAngle(targetYaw - this.camYaw);
      this.camYawVel += (wYaw * wYaw * yawErr - 2 * CAMERA.yawDamping * wYaw * this.camYawVel) * h;
      this.camYaw = wrapAngle(this.camYaw + this.camYawVel * h);

      // Desired position behind spring-smoothed heading
      const sinC = Math.sin(this.camYaw);
      const cosC = Math.cos(this.camYaw);
      _desired.set(
        vehicle.x - sinC * followDist - cosC * latOffset,
        vehicle.y + CAMERA.followHeight - vehicle.pitch * CAMERA.heightPitchGain,
        vehicle.z - cosC * followDist + sinC * latOffset,
      );

      // Position spring with car-velocity feed-forward (zero runaway ramp lag at high speed)
      this.posVel.x +=
        (wPos * wPos * (_desired.x - this.pos.x) -
          2 * CAMERA.posDamping * wPos * (this.posVel.x - vehicle.vx)) *
        h;
      this.posVel.y +=
        (wPos * wPos * (_desired.y - this.pos.y) - 2 * CAMERA.posDamping * wPos * this.posVel.y) *
        h;
      this.posVel.z +=
        (wPos * wPos * (_desired.z - this.pos.z) -
          2 * CAMERA.posDamping * wPos * (this.posVel.z - vehicle.vz)) *
        h;
      this.pos.x += this.posVel.x * h;
      this.pos.y += this.posVel.y * h;
      this.pos.z += this.posVel.z * h;

      // Look-target spring with car-velocity feed-forward
      this.lookVel.x +=
        (wLook * wLook * (_lookTarget.x - this.lookPos.x) -
          2 * CAMERA.lookDamping * wLook * (this.lookVel.x - vehicle.vx)) *
        h;
      this.lookVel.y +=
        (wLook * wLook * (_lookTarget.y - this.lookPos.y) -
          2 * CAMERA.lookDamping * wLook * this.lookVel.y) *
        h;
      this.lookVel.z +=
        (wLook * wLook * (_lookTarget.z - this.lookPos.z) -
          2 * CAMERA.lookDamping * wLook * (this.lookVel.z - vehicle.vz)) *
        h;
      this.lookPos.x += this.lookVel.x * h;
      this.lookPos.y += this.lookVel.y * h;
      this.lookPos.z += this.lookVel.z * h;

      // FOV spring
      this.baseFovVel +=
        (wFov * wFov * (targetFov - this.baseFov) -
          2 * CAMERA.fovDamping * wFov * this.baseFovVel) *
        h;
      this.baseFov += this.baseFovVel * h;
    }

    // 6. Subtle surface micro-shake scaled by speed & average 4-wheel surface roughness
    const ws = vehicle.wheelSurfaces;
    const roughness =
      0.25 *
      (SURFACE[ws[0]].roughness +
        SURFACE[ws[1]].roughness +
        SURFACE[ws[2]].roughness +
        SURFACE[ws[3]].roughness);
    const speedScale = Math.min(CAMERA.shakeMaxSpeedScale, vehicle.speed / CAMERA.shakeSpeedRef);
    const shakeAmp = CAMERA.shakeAmplitude * speedScale * roughness;
    this.shakePhase += dt * CAMERA.shakeFreq * (0.6 + speedScale);

    const shakeY =
      shakeAmp *
      (Math.sin(this.shakePhase * 2.1) * 0.65 + Math.sin(this.shakePhase * 3.7) * 0.35);
    const shakeLat = shakeAmp * 0.5 * Math.sin(this.shakePhase * 2.9);

    const cosC = Math.cos(this.camYaw);
    const sinC = Math.sin(this.camYaw);

    _renderPos.set(
      this.pos.x + cosC * shakeLat,
      this.pos.y + shakeY,
      this.pos.z - sinC * shakeLat,
    );
    _renderLook.set(
      this.lookPos.x + cosC * shakeLat * CAMERA.shakeLookScale,
      this.lookPos.y + shakeY * CAMERA.shakeLookScale,
      this.lookPos.z - sinC * shakeLat * CAMERA.shakeLookScale,
    );

    this.camera.position.copy(_renderPos);
    this.camera.lookAt(_renderLook);

    const effectiveFov = this.computeEffectiveFov(this.baseFov);
    if (Math.abs(this.camera.fov - effectiveFov) > 0.02) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private computeEffectiveFov(verticalFov: number): number {
    const aspect = Math.max(0.25, this.camera.aspect);
    if (aspect >= CAMERA.minAspectForFov) return verticalFov;
    const halfRad = (verticalFov * Math.PI) / 360;
    const widenedRad = Math.atan((Math.tan(halfRad) * CAMERA.minAspectForFov) / aspect);
    return Math.min(110, (widenedRad * 360) / Math.PI);
  }
}
