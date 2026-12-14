import {
  DRIVETRAIN,
  SKILL,
  SURFACE,
  TIRE,
  TORQUE_CURVE,
  VEHICLE,
  WEIGHT_TRANSFER,
  type SurfaceId,
} from './vehicleConfig';
import type { InputState } from '../core/InputManager';
import type { EventBus } from '../core/EventBus';

export interface VehicleState {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  roll: number;
  vx: number;
  vz: number;
  yawRate: number;
  speed: number;
  steerAngle: number;
  throttle: number;
  brake: number;
  gear: number;
  rpm: number;
  slipAngle: number;
  surface: SurfaceId;
  drifting: boolean;
  skillMultiplier: number;
  wheelSpin: number;
  brakeLight: number;
  shifting: number;
}

function sampleTorque(rpm: number): number {
  const n = Math.min(
    1,
    Math.max(0, (rpm - DRIVETRAIN.idleRpm) / (DRIVETRAIN.redlineRpm - DRIVETRAIN.idleRpm)),
  );
  const curve = TORQUE_CURVE as ReadonlyArray<{ readonly rpmNorm: number; readonly torque: number }>;
  let prev = curve[0]!;
  for (let i = 1; i < curve.length; i++) {
    const cur = curve[i]!;
    if (n <= cur.rpmNorm) {
      const t = (n - prev.rpmNorm) / (cur.rpmNorm - prev.rpmNorm || 1);
      return prev.torque + (cur.torque - prev.torque) * t;
    }
    prev = cur;
  }
  return curve[curve.length - 1]!.torque;
}

function lateralMu(slip: number): number {
  const a = Math.abs(slip);
  const peak = TIRE.peakSlipAngle;
  if (a <= peak) {
    return TIRE.peakLateralMu * (a / peak);
  }
  const over = (a - peak) / (0.6 - peak);
  return TIRE.peakLateralMu * (1 - TIRE.slipFalloff * Math.min(1, over));
}

export class VehiclePhysics {
  readonly state: VehicleState = {
    x: 0,
    z: 0,
    y: 0.35,
    yaw: 0,
    pitch: 0,
    roll: 0,
    vx: 0,
    vz: 0,
    yawRate: 0,
    speed: 0,
    steerAngle: 0,
    throttle: 0,
    brake: 0,
    gear: 1,
    rpm: DRIVETRAIN.idleRpm,
    slipAngle: 0,
    surface: 'asphalt',
    drifting: false,
    skillMultiplier: 1,
    wheelSpin: 0,
    brakeLight: 0,
    shifting: 0,
  };

  private pitchVel = 0;
  private rollVel = 0;
  private skillTimer = 0;
  private spawn = { x: 0, z: 0, yaw: 0 };

  constructor(private readonly bus: EventBus) {}

  setSpawn(x: number, z: number, yaw: number): void {
    this.spawn = { x, z, yaw };
    this.reset();
  }

  reset(): void {
    const s = this.state;
    s.x = this.spawn.x;
    s.z = this.spawn.z;
    s.y = 0.35;
    s.yaw = this.spawn.yaw;
    s.pitch = 0;
    s.roll = 0;
    s.vx = 0;
    s.vz = 0;
    s.yawRate = 0;
    s.speed = 0;
    s.steerAngle = 0;
    s.throttle = 0;
    s.brake = 0;
    s.gear = 1;
    s.rpm = DRIVETRAIN.idleRpm;
    s.slipAngle = 0;
    s.surface = 'asphalt';
    s.drifting = false;
    s.skillMultiplier = 1;
    s.wheelSpin = 0;
    s.brakeLight = 0;
    s.shifting = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.skillTimer = 0;
    this.bus.emit('reset', {});
    this.bus.emit('driftChain', { multiplier: 1, active: false });
  }

  setSurface(surface: SurfaceId): void {
    if (this.state.surface !== surface) {
      this.state.surface = surface;
      this.bus.emit('surfaceChange', { surface });
    }
  }

  applyWorldVelocity(vx: number, vz: number): void {
    this.state.vx = vx;
    this.state.vz = vz;
  }

  step(dt: number, input: InputState): void {
    const s = this.state;
    const surf = SURFACE[s.surface];

    // Inputs with smoothing
    const throttleTarget = input.handbrake ? input.throttle * 0.55 : input.throttle;
    s.throttle += (throttleTarget - s.throttle) * Math.min(1, VEHICLE.throttleResponse * dt);
    s.brake += (input.brake - s.brake) * Math.min(1, VEHICLE.brakeResponse * dt);
    s.brakeLight = Math.max(s.brake, input.handbrake ? 0.7 : 0);

    // Speed-sensitive steering
    const speed = Math.hypot(s.vx, s.vz);
    s.speed = speed;
    const steerLimit =
      VEHICLE.maxSteerAngle / (1 + speed * VEHICLE.steerSpeedFactor);
    const steerTarget = input.steer * steerLimit;
    s.steerAngle += (steerTarget - s.steerAngle) * Math.min(1, VEHICLE.steerResponse * dt);

    // Local velocity
    const cos = Math.cos(s.yaw);
    const sin = Math.sin(s.yaw);
    let localFwd = s.vx * sin + s.vz * cos;
    let localLat = s.vx * cos - s.vz * sin;

    // Gearbox
    if (s.shifting > 0) {
      s.shifting = Math.max(0, s.shifting - dt);
    }

    if (input.manualMode) {
      if (input.shiftUp && s.gear < 6 && s.shifting === 0) {
        s.gear += 1;
        s.shifting = DRIVETRAIN.shiftTime;
        this.bus.emit('gearShift', { gear: s.gear, rpm: s.rpm });
      }
      if (input.shiftDown && s.gear > 1 && s.shifting === 0) {
        s.gear -= 1;
        s.shifting = DRIVETRAIN.shiftTime;
        this.bus.emit('gearShift', { gear: s.gear, rpm: s.rpm });
      }
    } else {
      if (s.rpm > DRIVETRAIN.autoUpshiftRpm && s.gear < 6 && s.shifting === 0 && s.throttle > 0.2) {
        s.gear += 1;
        s.shifting = DRIVETRAIN.shiftTime;
        this.bus.emit('gearShift', { gear: s.gear, rpm: s.rpm });
      } else if (
        s.rpm < DRIVETRAIN.autoDownshiftRpm &&
        s.gear > 1 &&
        s.shifting === 0 &&
        (s.brake > 0.2 || s.throttle < 0.1)
      ) {
        s.gear -= 1;
        s.shifting = DRIVETRAIN.shiftTime;
        this.bus.emit('gearShift', { gear: s.gear, rpm: s.rpm });
      }
    }

    const gearRatio = DRIVETRAIN.gearRatios[s.gear] ?? 1;
    const wheelOmega = Math.abs(localFwd) / DRIVETRAIN.wheelRadius;
    const engineOmega = wheelOmega * gearRatio * DRIVETRAIN.finalDrive;
    let rpm = engineOmega * (60 / (2 * Math.PI));
    if (s.shifting > 0) rpm *= 0.92;
    rpm = Math.max(DRIVETRAIN.idleRpm, Math.min(DRIVETRAIN.redlineRpm * 1.02, rpm));
    // Blip toward throttle when clutching / low speed
    if (speed < 2 && s.throttle > 0.1) {
      rpm = Math.max(rpm, DRIVETRAIN.idleRpm + s.throttle * 2500);
    }
    s.rpm = rpm;

    const torque =
      s.shifting > 0 ? 0 : sampleTorque(rpm) * s.throttle * DRIVETRAIN.driveEfficiency;
    const driveForce = (torque * gearRatio * DRIVETRAIN.finalDrive) / DRIVETRAIN.wheelRadius;
    const cappedDrive = Math.min(driveForce, VEHICLE.massKg * 9.5 * TIRE.longGrip * surf.grip);

    // Longitudinal forces
    const drag = 0.5 * VEHICLE.airDensity * VEHICLE.dragCoeff * VEHICLE.frontalArea * localFwd * Math.abs(localFwd);
    const rolling =
      VEHICLE.massKg * 9.81 * VEHICLE.rollingResistance * surf.rolling * Math.sign(localFwd || 1);
    const brakeForce =
      s.brake * VEHICLE.brakeForce * surf.grip * Math.sign(localFwd || 1) +
      (input.handbrake ? localFwd * VEHICLE.massKg * VEHICLE.handbrakeLock * 2.2 : 0);

    let longForce = cappedDrive - drag - rolling - brakeForce;
    if (input.handbrake) {
      longForce -= localFwd * VEHICLE.massKg * 1.5;
    }

    // Lateral tire / slip — damp aggressively at walking speeds to avoid gravel snags
    const slipDenom = Math.max(3.5, Math.abs(localFwd));
    const slipAngle = Math.atan2(localLat, slipDenom);
    s.slipAngle = slipAngle;

    let steerEff = s.steerAngle;
    if (Math.abs(slipAngle) > TIRE.peakSlipAngle && speed > TIRE.minDriftSpeed) {
      steerEff +=
        -Math.sign(slipAngle) *
        Math.min(0.25, Math.abs(slipAngle)) *
        TIRE.counterSteerGain *
        0.15;
    }

    const lowSpeedBlend = Math.min(1, speed / 6);
    const mu = lateralMu(slipAngle) * surf.grip;
    let latForce = -mu * VEHICLE.massKg * 9.81 * Math.tanh(slipAngle * 6) * lowSpeedBlend;
    latForce -= localLat * VEHICLE.massKg * (3.2 + (input.handbrake ? 0.4 : 2.0));

    if (Math.abs(slipAngle) > TIRE.peakSlipAngle && s.throttle > 0.3) {
      latForce *= 1 - TIRE.driftAssist * 0.35;
    }

    // Extra rolling drag off-tarmac, but never a hard stop
    if (s.surface === 'shoulder' || s.surface === 'gravel') {
      longForce -= localFwd * VEHICLE.massKg * (s.surface === 'gravel' ? 1.1 : 0.55);
    }

    const axLocal = longForce / VEHICLE.massKg;
    const ayLocal = latForce / VEHICLE.massKg;

    localFwd += axLocal * dt;
    localLat += ayLocal * dt;

    // Bicycle yaw model
    const corneringStiffness = 38000 * surf.grip * lowSpeedBlend;
    const frontSlip =
      steerEff -
      Math.atan2(localLat + VEHICLE.wheelBase * 0.5 * s.yawRate, Math.max(4, Math.abs(localFwd)));
    const rearSlip = -Math.atan2(
      localLat - VEHICLE.wheelBase * 0.5 * s.yawRate,
      Math.max(4, Math.abs(localFwd)),
    );
    let yawTorque =
      VEHICLE.wheelBase * 0.5 * corneringStiffness * frontSlip -
      VEHICLE.wheelBase * 0.5 * corneringStiffness * rearSlip * (input.handbrake ? 0.55 : 1);
    if (input.handbrake && speed > 5) {
      yawTorque += -Math.sign(localLat || steerEff || 1) * 1200 * s.throttle;
    }
    s.yawRate += (yawTorque / VEHICLE.yawInertia) * dt;
    s.yawRate *= Math.exp(-2.2 * dt);
    s.yaw += s.yawRate * dt;

    // World velocity
    s.vx = localFwd * sin + localLat * cos;
    s.vz = localFwd * cos - localLat * sin;
    s.x += s.vx * dt;
    s.z += s.vz * dt;

    // Weight transfer visual pitch/roll (spring-damper)
    const pitchTarget = Math.max(
      -WEIGHT_TRANSFER.maxPitch,
      Math.min(
        WEIGHT_TRANSFER.maxPitch,
        -axLocal * WEIGHT_TRANSFER.accelSquatGain + s.brake * WEIGHT_TRANSFER.brakeDiveGain * 9,
      ),
    );
    const rollTarget = Math.max(
      -WEIGHT_TRANSFER.maxRoll,
      Math.min(WEIGHT_TRANSFER.maxRoll, -ayLocal * WEIGHT_TRANSFER.lateralRollGain),
    );
    const pitchAcc =
      (pitchTarget - s.pitch) * WEIGHT_TRANSFER.pitchStiffness - this.pitchVel * WEIGHT_TRANSFER.pitchDamping;
    const rollAcc =
      (rollTarget - s.roll) * WEIGHT_TRANSFER.rollStiffness - this.rollVel * WEIGHT_TRANSFER.rollDamping;
    this.pitchVel += pitchAcc * dt;
    this.rollVel += rollAcc * dt;
    s.pitch += this.pitchVel * dt;
    s.roll += this.rollVel * dt;

    s.wheelSpin += (localFwd / DRIVETRAIN.wheelRadius) * dt;

    // Skill / drift chain
    const drifting =
      Math.abs(slipAngle) > SKILL.driftSlipThreshold && speed > TIRE.minDriftSpeed;
    s.drifting = drifting;
    if (drifting) {
      this.skillTimer += dt;
      s.skillMultiplier = Math.min(
        SKILL.maxMultiplier,
        1 + this.skillTimer * SKILL.chainPerSecond,
      );
      this.bus.emit('driftChain', { multiplier: s.skillMultiplier, active: true });
    } else if (s.skillMultiplier > 1) {
      s.skillMultiplier = Math.max(1, s.skillMultiplier - SKILL.chainDecay * dt);
      this.skillTimer = Math.max(0, (s.skillMultiplier - 1) / SKILL.chainPerSecond);
      this.bus.emit('driftChain', {
        multiplier: s.skillMultiplier,
        active: s.skillMultiplier > 1.05,
      });
    }
  }
}
