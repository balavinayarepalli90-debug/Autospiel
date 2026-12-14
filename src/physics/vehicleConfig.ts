/**
 * Central tuning bible — all vehicle, surface, camera, and loop constants.
 * Do not scatter magic numbers in update loops.
 */

export const LOOP = {
  FIXED_DT: 1 / 60,
  MAX_DT: 0.05,
  MAX_SUBSTEPS: 5,
} as const;

export const VEHICLE = {
  massKg: 1380,
  wheelBase: 2.55,
  trackWidth: 1.58,
  cgHeight: 0.48,
  yawInertia: 2200,
  dragCoeff: 0.32,
  frontalArea: 2.1,
  airDensity: 1.225,
  rollingResistance: 0.015,
  maxSteerAngle: 0.55,
  steerSpeedFactor: 0.012,
  steerResponse: 8.5,
  handbrakeLock: 0.82,
  brakeForce: 14500,
  throttleResponse: 4.2,
  brakeResponse: 6.0,
} as const;

/** Peak engine torque (Nm) vs normalized RPM 0..1 */
export const TORQUE_CURVE = [
  { rpmNorm: 0.0, torque: 180 },
  { rpmNorm: 0.2, torque: 280 },
  { rpmNorm: 0.45, torque: 380 },
  { rpmNorm: 0.7, torque: 420 },
  { rpmNorm: 0.85, torque: 400 },
  { rpmNorm: 1.0, torque: 320 },
] as const;

export const DRIVETRAIN = {
  idleRpm: 850,
  redlineRpm: 7200,
  stallRpm: 700,
  finalDrive: 3.7,
  gearRatios: [0, 3.82, 2.2, 1.52, 1.22, 1.02, 0.82] as const,
  autoUpshiftRpm: 6800,
  autoDownshiftRpm: 2200,
  shiftTime: 0.18,
  wheelRadius: 0.33,
  driveEfficiency: 0.9,
} as const;

export const TIRE = {
  peakSlipAngle: 0.14,
  peakLateralMu: 1.15,
  slipFalloff: 0.55,
  longGrip: 1.05,
  driftAssist: 0.35,
  counterSteerGain: 1.4,
  minDriftSpeed: 12,
} as const;

export const WEIGHT_TRANSFER = {
  pitchStiffness: 42,
  pitchDamping: 9.5,
  rollStiffness: 55,
  rollDamping: 11,
  brakeDiveGain: 0.09,
  accelSquatGain: 0.06,
  lateralRollGain: 0.08,
  maxPitch: 0.08,
  maxRoll: 0.1,
} as const;

/** Grip multipliers by surface id */
export const SURFACE = {
  asphalt: { grip: 1.0, rolling: 1.0, noise: 0.02 },
  curb: { grip: 0.95, rolling: 1.05, noise: 0.05 },
  shoulder: { grip: 0.78, rolling: 1.35, noise: 0.12 },
  gravel: { grip: 0.62, rolling: 1.8, noise: 0.22 },
} as const;

export type SurfaceId = keyof typeof SURFACE;

export const TRACK = {
  roadHalfWidth: 5.0,
  shoulderWidth: 2.8,
  guardrailOffset: 8.2,
  railRestitution: 0.12,
  railFriction: 0.28,
  railPush: 3.2,
  sampleSpacing: 2.0,
} as const;

export const CAMERA = {
  followDistance: 7.2,
  followHeight: 2.35,
  lookAtHeight: 0.85,
  springStiffness: 18,
  springDamping: 8.5,
  baseFov: 58,
  maxFov: 72,
  fovSpeedRef: 55,
  lookAheadTime: 0.45,
  lookAheadMax: 14,
  highSpeedVibeStart: 40,
  highSpeedVibeAmp: 0.035,
  gravelVibeAmp: 0.06,
} as const;

export const EFFECTS = {
  maxSkidMarks: 256,
  skidMinSpeed: 8,
  skidSlipThreshold: 0.08,
  smokePoolSize: 64,
} as const;

export const AUDIO = {
  masterGain: 0.35,
  engineGain: 0.28,
  tireGain: 0.22,
  windGain: 0.12,
} as const;

export const SKILL = {
  driftSlipThreshold: 0.12,
  chainDecay: 1.8,
  chainPerSecond: 0.45,
  maxMultiplier: 8,
} as const;
