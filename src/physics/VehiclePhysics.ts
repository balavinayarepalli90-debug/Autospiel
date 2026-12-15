import {
  BRAKES,
  DRIFT_ASSIST,
  DRIVETRAIN,
  LOOP,
  PEDALS,
  PHYS,
  SKILL,
  STEERING,
  SURFACE,
  SURFACE_DRAG_MAX_SPEED,
  TIRE,
  TORQUE_CURVE,
  TRACK,
  VEHICLE,
  WEIGHT_TRANSFER,
  type SurfaceId,
} from './vehicleConfig.ts';
import type { InputState } from '../core/InputManager';
import type { EventBus } from '../core/EventBus';

export interface VehicleState {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  roll: number;
  roadPitch: number;
  vx: number;
  vz: number;
  yawRate: number;
  speed: number;
  longAccel: number;
  latAccel: number;
  steerAngle: number;
  throttle: number;
  brake: number;
  handbrake: number;
  gear: number;
  rpm: number;
  engineLoad: number;
  revLimiterActive: boolean;
  slipAngle: number;
  frontSlipAngle: number;
  rearSlipAngle: number;
  tireSlipIntensity: number;
  surface: SurfaceId;
  wheelSurfaces: [SurfaceId, SurfaceId, SurfaceId, SurfaceId];
  wheelLoads: [number, number, number, number];
  wheelSlipIntensity: [number, number, number, number];
  drifting: boolean;
  skillMultiplier: number;
  wheelSpin: number;
  brakeLight: number;
  shifting: number;
}

const PEAK_TORQUE = TORQUE_CURVE.reduce((m, p) => (p.torque > m ? p.torque : m), 1);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function moveToward(cur: number, target: number, maxDelta: number): number {
  if (target > cur) return Math.min(target, cur + maxDelta);
  return Math.max(target, cur - maxDelta);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleTorque(rpm: number): number {
  const n = clamp(
    (rpm - DRIVETRAIN.idleRpm) / (DRIVETRAIN.redlineRpm - DRIVETRAIN.idleRpm),
    0,
    1,
  );
  let prev: { readonly rpmNorm: number; readonly torque: number } = TORQUE_CURVE[0]!;
  for (let i = 1; i < TORQUE_CURVE.length; i++) {
    const cur = TORQUE_CURVE[i]!;
    if (n <= cur.rpmNorm) {
      const t = (n - prev.rpmNorm) / (cur.rpmNorm - prev.rpmNorm || 1);
      return prev.torque + (cur.torque - prev.torque) * t;
    }
    prev = cur;
  }
  return TORQUE_CURVE[TORQUE_CURVE.length - 1]!.torque;
}

function sampleSteerSpeedScale(speed: number): number {
  const curve = STEERING.speedCurve;
  if (speed <= curve[0]!.speed) return curve[0]!.scale;
  let prev: { readonly speed: number; readonly scale: number } = curve[0]!;
  for (let i = 1; i < curve.length; i++) {
    const cur = curve[i]!;
    if (speed <= cur.speed) {
      const t = (speed - prev.speed) / (cur.speed - prev.speed || 1);
      return prev.scale + (cur.scale - prev.scale) * t;
    }
    prev = cur;
  }
  return curve[curve.length - 1]!.scale;
}

function pacejkaNormalized(
  absSlip: number,
  tire: { readonly B: number; readonly C: number; readonly E: number; readonly peakSlipRad: number },
): number {
  const ba = tire.B * absSlip;
  const y = Math.sin(tire.C * Math.atan(ba - tire.E * (ba - Math.atan(ba))));
  if (absSlip > tire.peakSlipRad) {
    return Math.max(TIRE.slidePlateau, y);
  }
  return y;
}

function rpmForSpeedAndGear(forwardSpeed: number, gear: number): number {
  const ratio =
    gear < 0 ? DRIVETRAIN.reverseRatio : (DRIVETRAIN.gearRatios[gear] ?? DRIVETRAIN.gearRatios[1]);
  const wheelOmega = Math.abs(forwardSpeed) / VEHICLE.wheelRadius;
  return wheelOmega * ratio * DRIVETRAIN.finalDrive * (60 / (2 * Math.PI));
}

function dominantSurface(
  s0: SurfaceId,
  s1: SurfaceId,
  s2: SurfaceId,
  s3: SurfaceId,
): SurfaceId {
  let gravelCount = 0;
  let edgeCount = 0;
  if (s0 === 'gravel') gravelCount++;
  else if (s0 === 'edge') edgeCount++;
  if (s1 === 'gravel') gravelCount++;
  else if (s1 === 'edge') edgeCount++;
  if (s2 === 'gravel') gravelCount++;
  else if (s2 === 'edge') edgeCount++;
  if (s3 === 'gravel') gravelCount++;
  else if (s3 === 'edge') edgeCount++;

  if (gravelCount >= 2) return 'gravel';
  if (gravelCount + edgeCount >= 2) return 'edge';
  return 'asphalt';
}

/**
 * 4-wheel Forza-inspired sim-arcade vehicle dynamics:
 * - Smoothed spring-damper longitudinal & lateral load transfer with load sensitivity
 * - Per-wheel simplified Pacejka lateral model with sliding plateau & friction ellipse
 * - Speed-sensitive steering with counter-steer lock extension & caster self-alignment
 * - Progressive brake pedal with ABS slip limiting & handbrake drift initiation
 * - Gentle configurable drift assist (yaw damping + soft ~55° slip cap)
 * - Per-wheel surface grip, rolling resistance, and differential shoulder drag yaw tug
 * - 6-speed gearbox (+ reverse), torque curve, rev limiter bounce, auto/manual shifts
 */
export class VehiclePhysics {
  readonly bus: EventBus;
  readonly state: VehicleState;

  // Smoothed load-transfer oscillator state (in m/s² and m/s³)
  private axFilt = 0;
  private axFiltVel = 0;
  private ayFilt = 0;
  private ayFiltVel = 0;
  private lastAxRaw = 0;
  private lastAyRaw = 0;

  // Drivetrain / shift / crackle state
  private shiftCooldown = 0;
  private limiterCutTimer = 0;
  private reverseHoldTimer = 0;
  private wheelspinExcess = 0;
  private armedThrottleLift = false;

  // Skill chain timer
  private skillTimer = 0;

  // Spawn pose
  private spawn: { x: number; y: number; z: number; yaw: number } = {
    x: 0,
    y: TRACK.roadSurfaceOffset,
    z: 0,
    yaw: 0,
  };

  // Precomputed wheel geometry [FL, FR, RL, RR] (localX = left, localZ = forward)
  private readonly axleA = VEHICLE.cgToFrontAxle;
  private readonly axleB = VEHICLE.wheelBase - VEHICLE.cgToFrontAxle;
  private readonly halfTrack = VEHICLE.trackWidth * 0.5;
  private readonly wheelLocalX: readonly [number, number, number, number];
  private readonly wheelLocalZ: readonly [number, number, number, number];
  private readonly staticWheelLoads: readonly [number, number, number, number];

  // Preallocated event payloads (zero alloc in hot loops)
  private readonly driftChainPayload = { multiplier: 1, active: false };

  constructor(bus: EventBus) {
    this.bus = bus;
    const totalWeight = VEHICLE.massKg * PHYS.gravity;
    const frontAxleStatic = totalWeight * (this.axleB / VEHICLE.wheelBase);
    const rearAxleStatic = totalWeight * (this.axleA / VEHICLE.wheelBase);
    const flStatic = frontAxleStatic * 0.5;
    const rlStatic = rearAxleStatic * 0.5;

    this.wheelLocalX = [this.halfTrack, -this.halfTrack, this.halfTrack, -this.halfTrack];
    this.wheelLocalZ = [this.axleA, this.axleA, -this.axleB, -this.axleB];
    this.staticWheelLoads = [flStatic, flStatic, rlStatic, rlStatic];

    this.state = {
      x: 0,
      z: 0,
      y: TRACK.roadSurfaceOffset,
      yaw: 0,
      pitch: 0,
      roll: 0,
      roadPitch: 0,
      vx: 0,
      vz: 0,
      yawRate: 0,
      speed: 0,
      longAccel: 0,
      latAccel: 0,
      steerAngle: 0,
      throttle: 0,
      brake: 0,
      handbrake: 0,
      gear: 1,
      rpm: DRIVETRAIN.idleRpm,
      engineLoad: 0,
      revLimiterActive: false,
      slipAngle: 0,
      frontSlipAngle: 0,
      rearSlipAngle: 0,
      tireSlipIntensity: 0,
      surface: 'asphalt',
      wheelSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
      wheelLoads: [flStatic, flStatic, rlStatic, rlStatic],
      wheelSlipIntensity: [0, 0, 0, 0],
      drifting: false,
      skillMultiplier: 1,
      wheelSpin: 0,
      brakeLight: 0,
      shifting: 0,
    };
  }

  setSpawn(x: number, z: number, yaw: number, y: number = TRACK.roadSurfaceOffset): void {
    this.spawn = { x, y, z, yaw };
    this.reset();
  }

  /** Reset to initial track spawn pose. */
  reset(): void {
    this.resetTo(this.spawn.x, this.spawn.z, this.spawn.yaw, this.spawn.y);
  }

  /** Instant reset to a given road pose with zero velocities and cleared springs. */
  resetTo(x: number, z: number, yaw: number, y: number = TRACK.roadSurfaceOffset): void {
    const s = this.state;
    s.x = x;
    s.z = z;
    s.y = y;
    s.yaw = yaw;
    s.pitch = 0;
    s.roll = 0;
    s.roadPitch = 0;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.speed = 0;
    s.longAccel = 0;
    s.latAccel = 0;
    s.steerAngle = 0;
    s.throttle = 0;
    s.brake = 0;
    s.handbrake = 0;
    s.gear = 1;
    s.rpm = DRIVETRAIN.idleRpm;
    s.engineLoad = 0;
    s.revLimiterActive = false;
    s.slipAngle = 0;
    s.frontSlipAngle = 0;
    s.rearSlipAngle = 0;
    s.tireSlipIntensity = 0;
    s.surface = 'asphalt';
    s.wheelSurfaces[0] = 'asphalt';
    s.wheelSurfaces[1] = 'asphalt';
    s.wheelSurfaces[2] = 'asphalt';
    s.wheelSurfaces[3] = 'asphalt';
    s.wheelLoads[0] = this.staticWheelLoads[0];
    s.wheelLoads[1] = this.staticWheelLoads[1];
    s.wheelLoads[2] = this.staticWheelLoads[2];
    s.wheelLoads[3] = this.staticWheelLoads[3];
    s.wheelSlipIntensity[0] = 0;
    s.wheelSlipIntensity[1] = 0;
    s.wheelSlipIntensity[2] = 0;
    s.wheelSlipIntensity[3] = 0;
    s.drifting = false;
    s.skillMultiplier = 1;
    s.wheelSpin = 0;
    s.brakeLight = 0;
    s.shifting = 0;

    this.axFilt = 0;
    this.axFiltVel = 0;
    this.ayFilt = 0;
    this.ayFiltVel = 0;
    this.lastAxRaw = 0;
    this.lastAyRaw = 0;
    this.shiftCooldown = 0;
    this.limiterCutTimer = 0;
    this.reverseHoldTimer = 0;
    this.wheelspinExcess = 0;
    this.armedThrottleLift = false;
    this.skillTimer = 0;

    this.bus.emit('reset', {});
    this.driftChainPayload.multiplier = 1;
    this.driftChainPayload.active = false;
    this.bus.emit('driftChain', this.driftChainPayload);
  }

  /** Set all 4 wheels to one surface (compatibility helper). */
  setSurface(surface: SurfaceId): void {
    this.setWheelSurfaces(surface, surface, surface, surface);
  }

  /** Update per-wheel surfaces [FL, FR, RL, RR] and emit surfaceChange when dominant surface shifts. */
  setWheelSurfaces(fl: SurfaceId, fr: SurfaceId, rl: SurfaceId, rr: SurfaceId): void {
    const s = this.state;
    s.wheelSurfaces[0] = fl;
    s.wheelSurfaces[1] = fr;
    s.wheelSurfaces[2] = rl;
    s.wheelSurfaces[3] = rr;

    const next = dominantSurface(fl, fr, rl, rr);
    if (s.surface !== next) {
      s.surface = next;
      this.bus.emit('surfaceChange', { surface: next });
    }
  }

  applyWorldVelocity(vx: number, vz: number): void {
    this.state.vx = vx;
    this.state.vz = vz;
    this.state.speed = Math.hypot(vx, vz);
  }

  step(dt: number, input: InputState): void {
    const s = this.state;

    // 1. Progressive pedal ramps
    const throttleRate = input.throttle > s.throttle ? PEDALS.throttleRise : PEDALS.throttleFall;
    s.throttle = moveToward(s.throttle, input.throttle, throttleRate * dt);

    const brakeRate = input.brake > s.brake ? PEDALS.brakeRise : PEDALS.brakeFall;
    s.brake = moveToward(s.brake, input.brake, brakeRate * dt);

    const hbTarget = input.handbrake ? 1 : 0;
    const hbRate = hbTarget > s.handbrake ? PEDALS.handbrakeRise : PEDALS.handbrakeFall;
    s.handbrake = moveToward(s.handbrake, hbTarget, hbRate * dt);

    // Throttle-lift event at high RPM (for exhaust crackle)
    if (s.throttle >= DRIVETRAIN.throttleLiftFrom) {
      this.armedThrottleLift = true;
    } else if (this.armedThrottleLift && s.throttle <= DRIVETRAIN.throttleLiftTo) {
      this.armedThrottleLift = false;
      const rpmNorm = clamp(
        (s.rpm - DRIVETRAIN.idleRpm) / (DRIVETRAIN.redlineRpm - DRIVETRAIN.idleRpm),
        0,
        1,
      );
      if (rpmNorm >= DRIVETRAIN.throttleLiftRpmFrac && s.gear >= 1) {
        const intensity = clamp(
          (rpmNorm - DRIVETRAIN.throttleLiftRpmFrac) / (1 - DRIVETRAIN.throttleLiftRpmFrac),
          0,
          1,
        );
        this.bus.emit('throttleLift', { rpm: s.rpm, rpmNorm, intensity });
      }
    }

    // Current body-frame velocities
    const sin0 = Math.sin(s.yaw);
    const cos0 = Math.cos(s.yaw);
    const localFwd0 = s.vx * sin0 + s.vz * cos0;
    const localLat0 = s.vx * cos0 - s.vz * sin0;
    const speed0 = Math.hypot(s.vx, s.vz);
    const bodySlip0 = Math.atan2(localLat0, Math.max(TIRE.slipVelocityFloor, Math.abs(localFwd0)));

    // 2. Speed-sensitive steering with counter-steer lock extension & caster self-alignment
    // Input steer +1 (D / ->) = right; positive steerAngle = front wheels pointing left
    const steerCmd = -input.steer;
    const baseLock = STEERING.maxLockRad * sampleSteerSpeedScale(speed0);
    let steerTarget = 0;

    if (steerCmd !== 0) {
      let effectiveLock = baseLock;
      // Counter-steering: steerCmd and bodySlip share sign when pointing into the slide
      if (localFwd0 > TIRE.slipVelocityFloor && steerCmd * bodySlip0 > 0) {
        const counterLock = Math.min(
          STEERING.maxLockRad,
          Math.abs(bodySlip0) * STEERING.counterLockGain + STEERING.counterLockExtra,
        );
        effectiveLock = Math.max(baseLock, counterLock);
      }
      steerTarget = steerCmd * effectiveLock;
    } else if (
      localFwd0 > TIRE.slipVelocityFloor &&
      Math.abs(bodySlip0) > STEERING.selfAlignMinSlip
    ) {
      const excessSlip = Math.abs(bodySlip0) - STEERING.selfAlignMinSlip;
      steerTarget =
        Math.sign(bodySlip0) *
        Math.min(STEERING.maxLockRad, excessSlip * STEERING.selfAlignGain);
    }

    const speedRateT = clamp(speed0 / STEERING.rateSpeedRef, 0, 1);
    const activeSteerRate =
      STEERING.rateLowSpeed + (STEERING.rateHighSpeed - STEERING.rateLowSpeed) * speedRateT;
    const returningOrCountering =
      steerCmd === 0 ||
      Math.abs(steerTarget) < Math.abs(s.steerAngle) ||
      steerTarget * s.steerAngle < 0;
    const steerRate = returningOrCountering
      ? Math.max(activeSteerRate, STEERING.centreRate)
      : activeSteerRate;
    s.steerAngle = moveToward(s.steerAngle, steerTarget, steerRate * dt);

    // 3. Gearbox (6 forward gears + reverse), shift cut, rev limiter, torque & engine load
    this.updateDrivetrain(dt, input, localFwd0);

    const drivePedal = s.gear < 0 ? s.brake : s.throttle;
    const footBrakePedal = s.gear < 0 ? s.throttle : s.brake;
    s.brakeLight = Math.max(footBrakePedal, s.handbrake);

    const baseTorque = sampleTorque(s.rpm);
    const torqueCut = s.shifting > 0 || this.limiterCutTimer > 0;
    const clutchCut = 1 - s.handbrake * BRAKES.handbrakeClutchCut;
    const driveTorque = torqueCut
      ? 0
      : baseTorque * drivePedal * clutchCut * DRIVETRAIN.driveEfficiency;

    const rpmFrac = clamp(
      (s.rpm - DRIVETRAIN.idleRpm) / (DRIVETRAIN.redlineRpm - DRIVETRAIN.idleRpm),
      0,
      1,
    );
    const engineBrakeNm =
      s.shifting > 0 ? 0 : DRIVETRAIN.engineBrakeTorque * rpmFrac * (1 - drivePedal);

    const loadTarget = torqueCut
      ? 0
      : clamp(drivePedal * (baseTorque / PEAK_TORQUE), 0, 1);
    const loadAlpha = 1 - Math.exp(-DRIVETRAIN.engineLoadSmoothing * dt);
    s.engineLoad += (loadTarget - s.engineLoad) * loadAlpha;

    const gearRatio =
      s.gear < 0
        ? DRIVETRAIN.reverseRatio
        : (DRIVETRAIN.gearRatios[s.gear] ?? DRIVETRAIN.gearRatios[1]);
    const driveWheelForceTotal =
      s.gear < 0
        ? -(driveTorque * gearRatio * DRIVETRAIN.finalDrive) / VEHICLE.wheelRadius
        : (driveTorque * gearRatio * DRIVETRAIN.finalDrive) / VEHICLE.wheelRadius;
    const engineBrakeForceTotal =
      (engineBrakeNm * gearRatio * DRIVETRAIN.finalDrive) / VEHICLE.wheelRadius;

    const brakeCurve = Math.pow(footBrakePedal, PEDALS.brakeCurveExponent);
    const totalFootBrakeForce = brakeCurve * BRAKES.maxForceG * VEHICLE.massKg * PHYS.gravity;
    const frontFootBrakePerWheel = 0.5 * BRAKES.frontBias * totalFootBrakeForce;
    const rearFootBrakePerWheel = 0.5 * (1 - BRAKES.frontBias) * totalFootBrakeForce;

    // 4. Internal physics substeps for stiff Pacejka tire curves & load-transfer springs
    const substeps = LOOP.PHYSICS_SUBSTEPS;
    const h = dt / substeps;
    const wLong = 2 * Math.PI * WEIGHT_TRANSFER.longFreqHz;
    const wLat = 2 * Math.PI * WEIGHT_TRANSFER.latFreqHz;

    let frontSlipSum = 0;
    let rearSlipSum = 0;
    let peakSpinExcess = 0;

    for (let sub = 0; sub < substeps; sub++) {
      const sinY = Math.sin(s.yaw);
      const cosY = Math.cos(s.yaw);
      const localFwd = s.vx * sinY + s.vz * cosY;
      const localLat = s.vx * cosY - s.vz * sinY;
      const speed = Math.hypot(s.vx, s.vz);

      // Update spring-damper smoothed load-transfer accelerations
      const axIn = clamp(
        this.lastAxRaw,
        -WEIGHT_TRANSFER.maxTransferAccel,
        WEIGHT_TRANSFER.maxTransferAccel,
      );
      const ayIn = clamp(
        this.lastAyRaw,
        -WEIGHT_TRANSFER.maxTransferAccel,
        WEIGHT_TRANSFER.maxTransferAccel,
      );
      this.axFiltVel +=
        (wLong * wLong * (axIn - this.axFilt) -
          2 * WEIGHT_TRANSFER.longDampingRatio * wLong * this.axFiltVel) *
        h;
      this.axFilt += this.axFiltVel * h;

      this.ayFiltVel +=
        (wLat * wLat * (ayIn - this.ayFilt) -
          2 * WEIGHT_TRANSFER.latDampingRatio * wLat * this.ayFiltVel) *
        h;
      this.ayFilt += this.ayFiltVel * h;

      // Per-wheel normal loads (static + aero downforce + longitudinal & lateral load transfer)
      const q = 0.5 * PHYS.airDensity * localFwd * Math.max(0, localFwd);
      const downFront = q * VEHICLE.downforceClAFront;
      const downRear = q * VEHICLE.downforceClARear;

      const dFzLong = (VEHICLE.massKg * this.axFilt * VEHICLE.cgHeight) / VEHICLE.wheelBase;
      const frontAxleLoad =
        this.staticWheelLoads[0] * 2 + downFront - dFzLong;
      const rearAxleLoad =
        this.staticWheelLoads[2] * 2 + downRear + dFzLong;

      const dFzLat = (VEHICLE.massKg * this.ayFilt * VEHICLE.cgHeight) / VEHICLE.trackWidth;
      const dFzLatFront = dFzLat * WEIGHT_TRANSFER.frontRollStiffnessShare;
      const dFzLatRear = dFzLat * (1 - WEIGHT_TRANSFER.frontRollStiffnessShare);

      // Turning left (ayFilt > 0) shifts load onto outside (right) wheels FR, RR
      s.wheelLoads[0] = Math.max(
        this.staticWheelLoads[0] * WEIGHT_TRANSFER.minWheelLoadFrac,
        frontAxleLoad * 0.5 - dFzLatFront,
      );
      s.wheelLoads[1] = Math.max(
        this.staticWheelLoads[1] * WEIGHT_TRANSFER.minWheelLoadFrac,
        frontAxleLoad * 0.5 + dFzLatFront,
      );
      s.wheelLoads[2] = Math.max(
        this.staticWheelLoads[2] * WEIGHT_TRANSFER.minWheelLoadFrac,
        rearAxleLoad * 0.5 - dFzLatRear,
      );
      s.wheelLoads[3] = Math.max(
        this.staticWheelLoads[3] * WEIGHT_TRANSFER.minWheelLoadFrac,
        rearAxleLoad * 0.5 + dFzLatRear,
      );

      let sumFx = 0;
      let sumFy = 0;
      let sumTau = 0;
      frontSlipSum = 0;
      rearSlipSum = 0;
      peakSpinExcess = 0;

      const slipAlphaSmooth = 1 - Math.exp(-TIRE.slipIntensitySmoothing * h);

      // Per-wheel tire model [FL, FR, RL, RR]
      for (let i = 0; i < 4; i++) {
        const isFront = i < 2;
        const lx = this.wheelLocalX[i]!;
        const lz = this.wheelLocalZ[i]!;
        const fz = s.wheelLoads[i]!;
        const surf = SURFACE[s.wheelSurfaces[i]!];
        const axleTire = isFront ? TIRE.front : TIRE.rear;

        // Wheel hub velocity in body frame: v_hub = v_cg + omega x r
        const uHub = localFwd - s.yawRate * lx;
        const vHub = localLat + s.yawRate * lz;

        const delta = isFront ? s.steerAngle : 0;
        const cosD = Math.cos(delta);
        const sinD = Math.sin(delta);

        // Hub velocity rotated into wheel frame
        const vLongW = uHub * cosD + vHub * sinD;
        const vLatW = -uHub * sinD + vHub * cosD;

        const slipDenom = Math.max(TIRE.slipVelocityFloor, Math.abs(vLongW));
        const alpha = Math.atan2(vLatW, slipDenom);
        if (isFront) frontSlipSum += alpha;
        else rearSlipSum += alpha;

        // Load-sensitive grip: mu_eff = mu * (Fz / loadRef)^(-loadSensitivity) * surfaceGrip
        const loadScale = Math.pow(fz / TIRE.loadRefN, -TIRE.loadSensitivity);
        const muLat = axleTire.mu * loadScale * surf.grip;
        const muLong = muLat * TIRE.longMuScale;
        const fyCap = fz * muLat;
        const fxCap = fz * muLong;

        // Handbrake reduces rear lateral grip to initiate controllable drifts
        const hbLatScale = isFront ? 1 : 1 - s.handbrake * (1 - BRAKES.handbrakeLatGrip);
        const fyCapEff = fyCap * hbLatScale;

        // Progressive Pacejka lateral force with sliding plateau
        const absAlpha = Math.abs(alpha);
        const fyMagNorm = pacejkaNormalized(absAlpha, axleTire);
        const fyRaw = -Math.sign(alpha) * fyCapEff * fyMagNorm;

        // Longitudinal tire force: drive (RWD) + engine brake + ABS foot brake + handbrake
        const velSign = Math.tanh(vLongW / VEHICLE.stopVelocitySoft);
        let fxTire = 0;
        let wheelSpinRatio = 0;

        if (isFront) {
          const brakeMax = fxCap * BRAKES.absFrontLimit;
          fxTire = -Math.min(frontFootBrakePerWheel, brakeMax) * velSign;
        } else {
          // Rear foot brake + engine braking use only grip remaining after lateral demand (ABS stability)
          const latDemandFrac = clamp(Math.abs(fyRaw) / Math.max(1, fyCapEff), 0, 0.99);
          const availLongFrac = Math.sqrt(Math.max(0, 1 - latDemandFrac * latDemandFrac));
          const rearBrakeMax = fxCap * BRAKES.absRearLimit * availLongFrac;
          const totalRearBrakeDemand =
            rearFootBrakePerWheel + engineBrakeForceTotal * 0.5;
          const fxRearBrake = -Math.min(totalRearBrakeDemand, rearBrakeMax) * velSign;

          // Handbrake locks/slides rear wheels regardless of ABS
          const fxHandbrake = -s.handbrake * fxCap * BRAKES.handbrakeLongUsage * velSign;

          const fxDriveDemand = driveWheelForceTotal * 0.5;
          const fxDemand = fxDriveDemand + fxRearBrake + fxHandbrake;
          const absDemand = Math.abs(fxDemand);

          if (absDemand > fxCap && Math.abs(fxDriveDemand) > 0) {
            const excess = (absDemand - fxCap) / Math.max(1, fxCap);
            if (excess > peakSpinExcess) peakSpinExcess = excess;
            wheelSpinRatio = clamp(excess, 0, 1);
            fxTire = Math.sign(fxDemand) * fxCap * TIRE.wheelspinUsage;
          } else {
            fxTire = clamp(fxDemand, -fxCap, fxCap);
          }
        }

        // Combined slip via friction ellipse (heavy throttle/braking reduces available lateral grip)
        const longRatio = clamp(Math.abs(fxTire) / Math.max(1, fxCap), 0, 1);
        const latShare = Math.max(
          TIRE.minLateralShare,
          Math.sqrt(Math.max(0, 1 - longRatio * longRatio)),
        );
        const fyWheel = fyRaw * latShare;

        // Rolling resistance + surface drag (per-wheel: asymmetric gravel drag creates yaw tug!)
        const fRoll = fz * VEHICLE.rollingResistance * surf.rolling;
        const fSurfDrag =
          fz * surf.dragPerSpeed * Math.min(Math.abs(vLongW), SURFACE_DRAG_MAX_SPEED);
        const fxTotalW = fxTire - (fRoll + fSurfDrag) * velSign;

        // Rotate wheel forces back into body frame
        const fxBody = fxTotalW * cosD - fyWheel * sinD;
        const fyBody = fxTotalW * sinD + fyWheel * cosD;

        sumFx += fxBody;
        sumFy += fyBody;
        sumTau += lz * fyBody - lx * fxBody;

        // Per-wheel tire slip intensity (0..1)
        const slipStart = axleTire.peakSlipRad * TIRE.slipIntensityStart;
        const slipFull = axleTire.peakSlipRad * TIRE.slipIntensityFull;
        const latSlipI = clamp((absAlpha - slipStart) / (slipFull - slipStart || 1), 0, 1);
        const hbSlipI =
          !isFront ? s.handbrake * clamp(speed / TIRE.slipVelocityFloor, 0, 1) : 0;
        const rawSlipI = Math.max(latSlipI, wheelSpinRatio, hbSlipI);
        s.wheelSlipIntensity[i] =
          s.wheelSlipIntensity[i]! + (rawSlipI - s.wheelSlipIntensity[i]!) * slipAlphaSmooth;
      }

      // Aerodynamic drag + lateral scrub drag
      const aeroDrag =
        0.5 *
        PHYS.airDensity *
        VEHICLE.dragCoeff *
        VEHICLE.frontalArea *
        localFwd *
        Math.abs(localFwd);
      sumFx -= aeroDrag;

      const tireSlipNow = Math.max(
        s.wheelSlipIntensity[0],
        s.wheelSlipIntensity[1],
        s.wheelSlipIntensity[2],
        s.wheelSlipIntensity[3],
      );
      const scrubDrag =
        VEHICLE.massKg *
        PHYS.gravity *
        DRIFT_ASSIST.scrubDragG *
        tireSlipNow *
        Math.tanh(localFwd / VEHICLE.stopVelocitySoft);
      sumFx -= scrubDrag;

      // Inertial body accelerations (fed into weight transfer next substep)
      const axBody = sumFx / VEHICLE.massKg;
      const ayBody = sumFy / VEHICLE.massKg;
      this.lastAxRaw = axBody;
      this.lastAyRaw = ayBody;

      // Drift assist & straight-line yaw composure
      const bodySlip = Math.atan2(localLat, Math.max(TIRE.slipVelocityFloor, Math.abs(localFwd)));
      const absBodySlip = Math.abs(bodySlip);

      const slipBlend = smoothstep(
        DRIFT_ASSIST.slipOnRad,
        DRIFT_ASSIST.slipFullRad,
        absBodySlip,
      );
      const driftSpeedBlend = smoothstep(
        TIRE.slipVelocityFloor,
        DRIFT_ASSIST.minSpeed,
        localFwd,
      );
      const driftBlend = DRIFT_ASSIST.strength * slipBlend * driftSpeedBlend;

      let yawAccel = sumTau / VEHICLE.yawInertia;

      // Composed straight-line yaw damping at speed when not steering or sliding
      const straightSpeedScale = clamp(speed / DRIFT_ASSIST.straightSpeedRef, 0, 1);
      const straightWeight = Math.max(0, 1 - Math.abs(input.steer)) * (1 - driftBlend);
      yawAccel += -s.yawRate * DRIFT_ASSIST.straightYawDamping * straightSpeedScale * straightWeight;

      // Gentle drift assist: yaw damping toward counter-steer target + soft slip-angle cap
      let alignAngle = 0;
      if (driftBlend > 0) {
        const targetYawRate = steerCmd * DRIFT_ASSIST.steerYawGain;
        let capYawAccel = 0;
        if (absBodySlip > DRIFT_ASSIST.softCapRad) {
          const capFrac = clamp(
            (absBodySlip - DRIFT_ASSIST.softCapRad) /
              (DRIFT_ASSIST.capRad - DRIFT_ASSIST.softCapRad || 1),
            0,
            1.5,
          );
          // Sign of bodySlip rotates nose back toward velocity vector to prevent spin-out
          capYawAccel = Math.sign(bodySlip) * capFrac * DRIFT_ASSIST.capYawGain;
          // Soft recovery rotates velocity gently toward heading beyond soft cap
          alignAngle =
            -Math.sign(bodySlip) *
            Math.min(absBodySlip, capFrac * DRIFT_ASSIST.capVelocityAlignRate * h);
        }

        const assistYaw = clamp(
          driftBlend * (DRIFT_ASSIST.yawDamping * (targetYawRate - s.yawRate) + capYawAccel),
          -DRIFT_ASSIST.maxYawAccel,
          DRIFT_ASSIST.maxYawAccel,
        );
        yawAccel += assistYaw;
      }

      // Integrate velocity in world frame (exact Coriolis coupling)
      const axWorld = axBody * sinY + ayBody * cosY;
      const azWorld = axBody * cosY - ayBody * sinY;
      s.vx += axWorld * h;
      s.vz += azWorld * h;

      // Apply energy-preserving velocity alignment if beyond soft slip cap
      if (alignAngle !== 0) {
        const ca = Math.cos(alignAngle);
        const sa = Math.sin(alignAngle);
        const vxNext = s.vx * ca + s.vz * sa;
        const vzNext = -s.vx * sa + s.vz * ca;
        s.vx = vxNext;
        s.vz = vzNext;
      }

      s.yawRate += yawAccel * h;
      s.yaw += s.yawRate * h;

      // Clean stop at rest (eliminates tiny creep when stopped)
      const newSpeed = Math.hypot(s.vx, s.vz);
      if (
        newSpeed < VEHICLE.stopVelocitySoft * 0.12 &&
        drivePedal < 0.02 &&
        (footBrakePedal > 0.05 || s.handbrake > 0.05 || newSpeed < 0.015)
      ) {
        s.vx = 0;
        s.vz = 0;
        s.yawRate = 0;
      }

      s.x += s.vx * h;
      s.z += s.vz * h;
    }

    // Store wheelspin excess for next tick's RPM flare
    this.wheelspinExcess = peakSpinExcess;

    // 5. Expose telemetry, body pitch/roll, wheel spin, and drift skill chain
    const sinF = Math.sin(s.yaw);
    const cosF = Math.cos(s.yaw);
    const finalFwd = s.vx * sinF + s.vz * cosF;
    const finalLat = s.vx * cosF - s.vz * sinF;

    s.speed = Math.hypot(s.vx, s.vz);
    s.longAccel = this.axFilt;
    s.latAccel = this.ayFilt;

    // Positive pitch = nose down (dive under braking); positive roll = left side up (leaning right)
    s.pitch = clamp(
      (-this.axFilt / PHYS.gravity) * WEIGHT_TRANSFER.pitchPerG,
      -WEIGHT_TRANSFER.maxPitch,
      WEIGHT_TRANSFER.maxPitch,
    );
    s.roll = clamp(
      (this.ayFilt / PHYS.gravity) * WEIGHT_TRANSFER.rollPerG,
      -WEIGHT_TRANSFER.maxRoll,
      WEIGHT_TRANSFER.maxRoll,
    );

    s.slipAngle = Math.atan2(finalLat, Math.max(TIRE.slipVelocityFloor, Math.abs(finalFwd)));
    s.frontSlipAngle = frontSlipSum * 0.5;
    s.rearSlipAngle = rearSlipSum * 0.5;
    s.tireSlipIntensity = Math.max(
      s.wheelSlipIntensity[0],
      s.wheelSlipIntensity[1],
      s.wheelSlipIntensity[2],
      s.wheelSlipIntensity[3],
    );

    s.wheelSpin += (finalFwd / VEHICLE.wheelRadius) * dt;

    // Drifting flag & skill chain
    const drifting =
      Math.abs(s.slipAngle) > SKILL.driftSlipThreshold &&
      s.speed > SKILL.minDriftSpeed &&
      finalFwd > 0;
    s.drifting = drifting;

    if (drifting) {
      this.skillTimer += dt;
      s.skillMultiplier = Math.min(
        SKILL.maxMultiplier,
        1 + this.skillTimer * SKILL.chainPerSecond,
      );
      this.driftChainPayload.multiplier = s.skillMultiplier;
      this.driftChainPayload.active = true;
      this.bus.emit('driftChain', this.driftChainPayload);
    } else if (s.skillMultiplier > 1) {
      s.skillMultiplier = Math.max(1, s.skillMultiplier - SKILL.chainDecay * dt);
      this.skillTimer = Math.max(0, (s.skillMultiplier - 1) / SKILL.chainPerSecond);
      this.driftChainPayload.multiplier = s.skillMultiplier;
      this.driftChainPayload.active = s.skillMultiplier > 1.05;
      this.bus.emit('driftChain', this.driftChainPayload);
    }
  }

  private updateDrivetrain(dt: number, input: InputState, localFwd: number): void {
    const s = this.state;

    if (s.shifting > 0) s.shifting = Math.max(0, s.shifting - dt);
    if (this.shiftCooldown > 0) this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    if (this.limiterCutTimer > 0) this.limiterCutTimer = Math.max(0, this.limiterCutTimer - dt);

    // Reverse engagement (auto & convenience)
    if (!input.manualMode) {
      if (
        s.gear >= 1 &&
        localFwd <= DRIVETRAIN.reverseEngageSpeed &&
        input.brake > 0.5 &&
        input.throttle < 0.1
      ) {
        this.reverseHoldTimer += dt;
        if (this.reverseHoldTimer >= DRIVETRAIN.reverseEngageDelay) {
          this.performShift(-1);
          this.reverseHoldTimer = 0;
        }
      } else {
        this.reverseHoldTimer = 0;
      }

      if (s.gear < 0 && input.throttle > 0.1 && localFwd >= -DRIVETRAIN.reverseEngageSpeed) {
        this.performShift(1);
      }
    }

    // Manual or automatic gear selection
    if (input.manualMode) {
      if (input.shiftUp) {
        if (s.gear < 0) {
          this.performShift(1);
        } else if (s.gear < DRIVETRAIN.topGear) {
          this.performShift(s.gear + 1);
        }
      } else if (input.shiftDown) {
        if (s.gear > 1) {
          this.performShift(s.gear - 1);
        } else if (s.gear === 1 && localFwd <= DRIVETRAIN.reverseEngageSpeed) {
          this.performShift(-1);
        }
      }
    } else if (s.gear >= 1 && s.shifting === 0 && this.shiftCooldown === 0) {
      // Crisp auto upshift
      if (
        s.gear < DRIVETRAIN.topGear &&
        s.rpm >= DRIVETRAIN.autoUpshiftRpm &&
        s.throttle > 0.2
      ) {
        const nextRpm = rpmForSpeedAndGear(localFwd, s.gear + 1);
        if (nextRpm > DRIVETRAIN.autoDownshiftRpm + DRIVETRAIN.shiftHysteresisRpm) {
          this.performShift(s.gear + 1);
        }
      } else if (s.gear > 1) {
        const lowerRpm = rpmForSpeedAndGear(localFwd, s.gear - 1);
        const safeCeiling = DRIVETRAIN.autoUpshiftRpm - DRIVETRAIN.shiftHysteresisRpm;

        // Kickdown under full throttle
        const kickdown =
          s.throttle >= DRIVETRAIN.kickdownThrottle &&
          lowerRpm < DRIVETRAIN.kickdownRpm &&
          lowerRpm < safeCeiling;

        // Braking / coasting downshift
        const downThreshold =
          DRIVETRAIN.autoDownshiftRpm + s.brake * DRIVETRAIN.brakeDownshiftBonusRpm;
        const normalDown = s.rpm < downThreshold && lowerRpm < safeCeiling;

        if (kickdown || normalDown) {
          this.performShift(s.gear - 1);
        }
      }
    }

    // Engine RPM coupling with launch clutch slip & wheelspin flare
    const drivePedal = s.gear < 0 ? s.brake : s.throttle;
    const wheelRpm = rpmForSpeedAndGear(localFwd, s.gear);
    const clutchBlend = clamp(Math.abs(localFwd) / DRIVETRAIN.clutchFullSpeed, 0, 1);
    const launchRpm =
      DRIVETRAIN.idleRpm + drivePedal * (DRIVETRAIN.clutchLaunchRpm - DRIVETRAIN.idleRpm);

    let targetRpm =
      launchRpm * (1 - clutchBlend) + Math.max(DRIVETRAIN.idleRpm, wheelRpm) * clutchBlend;
    targetRpm += this.wheelspinExcess * TIRE.spinRpmGain;

    // Rev limiter bounce
    if (s.rpm >= DRIVETRAIN.redlineRpm && this.limiterCutTimer === 0 && drivePedal > 0.1) {
      this.limiterCutTimer = DRIVETRAIN.limiterCutTime;
      s.rpm = Math.max(DRIVETRAIN.idleRpm, DRIVETRAIN.redlineRpm - DRIVETRAIN.limiterDropRpm);
    }
    s.revLimiterActive = this.limiterCutTimer > 0;
    if (s.revLimiterActive) {
      targetRpm = Math.min(targetRpm, DRIVETRAIN.redlineRpm - DRIVETRAIN.limiterDropRpm);
    }

    const clampedTarget = clamp(targetRpm, DRIVETRAIN.idleRpm, DRIVETRAIN.redlineRpm * 1.01);
    const rpmAlpha = 1 - Math.exp(-DRIVETRAIN.rpmResponse * dt);
    s.rpm += (clampedTarget - s.rpm) * rpmAlpha;
  }

  private performShift(nextGear: number): void {
    const s = this.state;
    const fromGear = s.gear;
    if (nextGear === fromGear) return;
    s.gear = nextGear;
    s.shifting = DRIVETRAIN.shiftCutTime;
    this.shiftCooldown = DRIVETRAIN.shiftCooldown;
    const direction: 1 | -1 = nextGear > fromGear ? 1 : -1;
    this.bus.emit('gearShift', {
      gear: nextGear,
      fromGear,
      direction,
      rpm: s.rpm,
    });
  }
}
