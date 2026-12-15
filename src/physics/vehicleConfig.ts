/**
 * Central tuning bible — all vehicle, tire, surface, camera, audio-mix and loop constants.
 * Do not scatter magic numbers in update loops: add a named constant here instead.
 *
 * Conventions used by the physics:
 *  - World is Y-up. Heading `yaw` = 0 faces +Z; forward = (sin yaw, cos yaw).
 *  - Body frame: x forward, y LEFT, yaw rate positive = turning left (counter-clockwise from above).
 *  - Steering angle positive = front wheels pointing left. Input steer +1 (D / →) = right.
 *  - Pitch positive = nose down (dive). Roll positive = left side up (body leaning right).
 */

export const LOOP = {
  FIXED_DT: 1 / 60,
  MAX_DT: 0.05,
  MAX_SUBSTEPS: 5,
  /** Internal tire-force substeps per fixed step (stiff tire curves stay stable at 60 Hz). */
  PHYSICS_SUBSTEPS: 2,
} as const;

export const PHYS = {
  gravity: 9.81,
  airDensity: 1.225,
} as const;

export const VEHICLE = {
  massKg: 1380,
  wheelBase: 2.55,
  /** CG → front axle distance (a). Rear distance b = wheelBase − a. ~52 % front static weight. */
  cgToFrontAxle: 1.22,
  trackWidth: 1.58,
  cgHeight: 0.48,
  yawInertia: 2350,
  wheelRadius: 0.33,
  dragCoeff: 0.36,
  frontalArea: 2.2,
  /** Aero downforce as ClA (m²) per axle — adds plant at speed. */
  downforceClAFront: 0.12,
  downforceClARear: 0.16,
  rollingResistance: 0.014,
  /** Collision footprint relative to CG (m). */
  collisionFront: 2.15,
  collisionRear: 1.4,
  collisionHalfWidth: 0.88,
  /** Low-speed velocity zero-crossing softening for rolling/brake forces (m/s). */
  stopVelocitySoft: 0.35,
} as const;

/** Speed-sensitive steering: road-wheel angle, rate limit, self-centring. */
export const STEERING = {
  maxLockRad: 0.6,
  /** Fraction of full lock available at a given speed (m/s), linearly interpolated. */
  speedCurve: [
    { speed: 0, scale: 1.0 },
    { speed: 10, scale: 1.0 },
    { speed: 18, scale: 0.7 },
    { speed: 28, scale: 0.45 },
    { speed: 42, scale: 0.3 },
    { speed: 60, scale: 0.22 },
    { speed: 85, scale: 0.17 },
  ],
  /** Max road-wheel angular rate (rad/s) at low / high speed while steering away from centre. */
  rateLowSpeed: 3.2,
  rateHighSpeed: 1.5,
  rateSpeedRef: 40,
  /** Return-to-centre rate (rad/s) when the input is released. */
  centreRate: 4.2,
  /** When counter-steering a slide, lock may extend to |bodySlip| × this + extra. */
  counterLockGain: 1.0,
  counterLockExtra: 0.08,
  /** With no input, wheels self-align toward the direction of travel in a slide (caster feel). */
  selfAlignGain: 0.6,
  selfAlignMinSlip: 0.07,
} as const;

/** Pedal ramps (units of pedal travel per second) — brake ramps in progressively. */
export const PEDALS = {
  throttleRise: 7.0,
  throttleFall: 10.0,
  brakeRise: 9.0,
  brakeFall: 9.0,
  /** Brake force = pedal^exponent × max → soft initial bite, strong at full travel. */
  brakeCurveExponent: 1.35,
  handbrakeRise: 14.0,
  handbrakeFall: 5.0,
} as const;

export const BRAKES = {
  /** Total foot-brake demand at full pedal, as a multiple of m·g (ABS caps actual decel). */
  maxForceG: 1.08,
  frontBias: 0.66,
  /** ABS: fraction of each wheel's longitudinal capacity the foot brake may use. */
  absFrontLimit: 0.92,
  /** Rear foot brake only uses grip left over after lateral demand (stability: understeer, not spin). */
  absRearLimit: 0.85,
  /** Handbrake: sliding longitudinal usage of rear capacity and remaining rear lateral grip. */
  handbrakeLongUsage: 0.75,
  handbrakeLatGrip: 0.4,
  /** Fraction of drive torque the handbrake clutch-kick cuts at full pull. */
  handbrakeClutchCut: 0.6,
} as const;

/** Simplified Pacejka magic formula F = D·sin(C·atan(Bα − E(Bα − atan Bα))). */
export const TIRE = {
  front: { B: 9.5, C: 1.55, E: -0.5, mu: 1.15, peakSlipRad: 0.148 },
  rear: { B: 9.0, C: 1.55, E: -0.4, mu: 1.17, peakSlipRad: 0.157 },
  /** Past the peak the force never falls below this fraction of peak (sliding plateau). */
  slidePlateau: 0.72,
  /** Load sensitivity: μ_eff = μ·(Fz / loadRef)^(−loadSensitivity) → grip grows sub-linearly. */
  loadRefN: 3400,
  loadSensitivity: 0.1,
  /** Longitudinal capacity relative to lateral (friction ellipse aspect). */
  longMuScale: 1.02,
  /** Slip-angle denominator floor (m/s) — acts as viscous lateral damping at walking speed. */
  slipVelocityFloor: 3.0,
  /** Friction ellipse never removes more than this share of lateral grip (no ice). */
  minLateralShare: 0.22,
  /** Fraction of longitudinal capacity transmitted while the driven wheels spin. */
  wheelspinUsage: 0.92,
  /** Slip intensity mapping: lateral slip from (peak × start) to (peak × full). */
  slipIntensityStart: 0.8,
  slipIntensityFull: 2.6,
  slipIntensitySmoothing: 10,
  /** Engine rpm flare per unit of excess wheelspin demand. */
  spinRpmGain: 2400,
} as const;

/** Load transfer modelled as a spring/damper on the transferred acceleration (never instant). */
export const WEIGHT_TRANSFER = {
  longFreqHz: 1.7,
  longDampingRatio: 0.65,
  latFreqHz: 1.45,
  latDampingRatio: 0.68,
  /** Clamp on the acceleration fed into the suspension springs (m/s²). */
  maxTransferAccel: 14,
  /** Share of lateral load transfer taken by the front axle (roll-stiffness distribution). */
  frontRollStiffnessShare: 0.56,
  /** Never fully unload a wheel (fraction of its static load). */
  minWheelLoadFrac: 0.06,
  /** Body motion per g of filtered acceleration. */
  pitchPerG: 0.028,
  rollPerG: 0.048,
  maxPitch: 0.042,
  maxRoll: 0.068,
} as const;

/** Torque (Nm) vs normalized rpm 0..1 (idle → redline) — ~265 kW peak sports coupe. */
export const TORQUE_CURVE = [
  { rpmNorm: 0.0, torque: 160 },
  { rpmNorm: 0.2, torque: 236 },
  { rpmNorm: 0.45, torque: 320 },
  { rpmNorm: 0.7, torque: 365 },
  { rpmNorm: 0.86, torque: 356 },
  { rpmNorm: 1.0, torque: 308 },
] as const;

export const DRIVETRAIN = {
  idleRpm: 900,
  redlineRpm: 7200,
  /** Rev limiter: torque cut duration and needle dip per bounce. */
  limiterCutTime: 0.07,
  limiterDropRpm: 320,
  finalDrive: 3.9,
  /** Index 0 unused (neutral); 1..6 forward gears (6th tops near redline at drag-limited vMax). */
  gearRatios: [0, 3.25, 2.18, 1.6, 1.25, 1.02, 0.86] as const,
  topGear: 6,
  reverseRatio: 3.4,
  driveEfficiency: 0.86,
  /** Auto box thresholds. */
  autoUpshiftRpm: 6850,
  autoDownshiftRpm: 2700,
  /** Extra downshift rpm headroom under braking (× brake pedal) for engine braking / blips. */
  brakeDownshiftBonusRpm: 1500,
  /** Full-throttle kickdown when the lower gear would sit below this rpm. */
  kickdownRpm: 4900,
  kickdownThrottle: 0.92,
  /** Never pick a gear whose rpm would land within this margin of the shift points. */
  shiftHysteresisRpm: 450,
  /** Short torque cut during a shift, and minimum time between auto shifts. */
  shiftCutTime: 0.11,
  shiftCooldown: 0.4,
  /** Engine speed response (1/s) toward the drivetrain target rpm. */
  rpmResponse: 16,
  /** Clutch slip at launch: rpm held at idle + throttle × (launchRpm − idle) below clutchFullSpeed. */
  clutchLaunchRpm: 3400,
  clutchFullSpeed: 7,
  /** Engine braking torque at redline with closed throttle (Nm, scales with rpm). */
  engineBrakeTorque: 70,
  /** Reverse engages after holding brake this long below this speed. */
  reverseEngageSpeed: 0.6,
  reverseEngageDelay: 0.3,
  /** Throttle lift event (exhaust crackle): pedal drop from ≥ from to ≤ to above rpm fraction. */
  throttleLiftFrom: 0.6,
  throttleLiftTo: 0.15,
  throttleLiftRpmFrac: 0.68,
  engineLoadSmoothing: 12,
} as const;

/** Gentle drift assist so powerslides are catchable and holdable on a keyboard. */
export const DRIFT_ASSIST = {
  /** Global strength 0..1 (0 disables the assist entirely). */
  strength: 1.0,
  /** Body slip-angle blend window where the assist fades in (rad). */
  slipOnRad: 0.1,
  slipFullRad: 0.24,
  minSpeed: 7,
  /** Yaw-rate damping (1/s) toward the counter-steer target yaw rate. */
  yawDamping: 3.0,
  /** Target yaw-rate offset (rad/s) per unit of steering input during a slide. */
  steerYawGain: 1.5,
  /** Soft slip-angle cap: correction starts at softCap and is strong at cap (~55°). */
  softCapRad: 0.72,
  capRad: 0.96,
  capYawGain: 4.0,
  /** Soft recovery: velocity vector rotates toward the heading beyond the soft cap (rad/s). */
  capVelocityAlignRate: 0.9,
  /** Max yaw acceleration the assist may add (rad/s²). */
  maxYawAccel: 9,
  /** Extra lateral scrub drag (fraction of g per unit tire-slip intensity). */
  scrubDragG: 0.08,
  /** Small straight-line yaw damping at speed (1/s) when not steering or sliding. */
  straightYawDamping: 0.8,
  straightSpeedRef: 30,
} as const;

export type ParticleId = 'smoke' | 'dust' | 'gravel';
export type SurfaceSoundId = 'tarmac' | 'dust' | 'gravel';

export interface SurfaceSpec {
  readonly label: string;
  /** Grip multiplier on tire capacity. */
  readonly grip: number;
  /** Rolling-resistance multiplier. */
  readonly rolling: number;
  /** Extra per-wheel drag: Fz × dragPerSpeed × wheel speed (N). */
  readonly dragPerSpeed: number;
  /** 0..1 roughness for camera micro-shake and rumble. */
  readonly roughness: number;
  readonly particle: ParticleId;
  readonly sound: SurfaceSoundId;
}

/** Per-wheel surfaces, detected from lateral offset to the track spline. */
export const SURFACE = {
  asphalt: {
    label: 'tarmac',
    grip: 1.0,
    rolling: 1.0,
    dragPerSpeed: 0,
    roughness: 0.12,
    particle: 'smoke',
    sound: 'tarmac',
  },
  edge: {
    label: 'dusty edge',
    grip: 0.86,
    rolling: 1.5,
    dragPerSpeed: 0.004,
    roughness: 0.4,
    particle: 'dust',
    sound: 'dust',
  },
  gravel: {
    label: 'gravel shoulder',
    grip: 0.64,
    rolling: 3.2,
    dragPerSpeed: 0.014,
    roughness: 1.0,
    particle: 'gravel',
    sound: 'gravel',
  },
} as const satisfies Record<string, SurfaceSpec>;

export type SurfaceId = keyof typeof SURFACE;

/** Surface drag uses wheel speed clamped to this (m/s) so it never becomes a wall. */
export const SURFACE_DRAG_MAX_SPEED = 40;

export const TRACK = {
  roadHalfWidth: 5.0,
  /** Outer band of each lane that is dusty/loose (m). */
  edgeWidth: 0.6,
  shoulderWidth: 2.8,
  guardrailOffset: 8.2,
  /** Rail contact plane sits this far inside the rail centre line (rail thickness). */
  railContactInset: 0.12,
  railRestitution: 0.15,
  railFriction: 0.3,
  /** Continuous tangential bleed while in rail contact (1/s). */
  railContactDrag: 0.35,
  railYawDamping: 3.0,
  railMaxYawRate: 2.2,
  railIterations: 2,
  impactEventSpeed: 3,
  scrapeMinSpeed: 1.5,
  scrapeIntensitySpeedRef: 28,
  scrapeImpactWeight: 2.5,
  sampleSpacing: 2.0,
  /** Windowed nearest-sample search half-width (samples) around the last hit. */
  searchWindow: 8,
  /** Road ribbon height above the spline (matches TrackBuilder). */
  roadSurfaceOffset: 0.05,
  roadCamber: 0.04,
  shoulderSurfaceOffset: 0.02,
  shoulderCamber: 0.015,
} as const;

export const CAMERA = {
  near: 0.1,
  far: 2600,
  followDistance: 6.3,
  followHeight: 2.05,
  lookAtHeight: 1.05,
  /** Slight pull-back with speed (m per m/s, capped). */
  distanceSpeedGain: 0.02,
  maxSpeedDistance: 1.3,
  /** Launch lag / brake push from longitudinal accel (m per m/s², capped). */
  accelDistanceGain: 0.11,
  maxAccelDistance: 1.1,
  /** Lateral swing from lateral accel (m per m/s², capped). */
  lateralAccelGain: 0.045,
  maxLateralOffset: 0.7,
  heightPitchGain: 2.0,
  /** Camera heading follows heading + slip × reveal to show the drift angle. */
  driftRevealYaw: 0.55,
  maxRevealRad: 0.5,
  revealSpeedMin: 4,
  revealSpeedFull: 12,
  /** Spring tuning: frequency (Hz) and damping ratio (<1 = slightly under-damped). */
  posFreqHz: 1.9,
  posDamping: 0.82,
  yawFreqHz: 1.5,
  yawDamping: 0.9,
  lookFreqHz: 2.6,
  lookDamping: 0.78,
  fovFreqHz: 1.0,
  fovDamping: 1.0,
  springMaxStep: 1 / 120,
  /** Look-ahead into corners. */
  lookAheadTime: 0.35,
  lookAheadMax: 12,
  trackLookBlend: 0.45,
  /** Dynamic FOV (vertical, degrees) widening with speed. */
  baseFov: 62,
  maxFov: 78,
  fovSpeedMin: 8,
  fovSpeedMax: 70,
  /** Below this aspect ratio the vertical FOV widens to keep horizontal coverage. */
  minAspectForFov: 1.25,
  /** Micro-shake scaled by speed × surface roughness. */
  shakeAmplitude: 0.035,
  shakeSpeedRef: 45,
  shakeMaxSpeedScale: 1.3,
  shakeFreq: 17,
  shakeLookScale: 0.5,
} as const;

export const EFFECTS = {
  maxSkidMarks: 512,
  skidMinSpeed: 6,
  /** Tire slip intensity (0..1) above which a wheel lays rubber. */
  skidSlipThreshold: 0.25,
  skidMinSegment: 0.35,
  skidHeight: 0.075,
  smokePoolSize: 96,
  smokeSpawnChance: 0.35,
  smokeStartOpacity: 0.3,
  smokeDecay: 1.4,
  smokeRise: 1.0,
  smokeGrowth: 1.1,
  /** Puff quad size (m) and start opacity per particle kind. */
  puffSize: { smoke: 0.9, dust: 1.3, gravel: 1.6 },
  puffOpacity: { smoke: 0.3, dust: 0.34, gravel: 0.46 },
  dustSpeedMin: 3,
  dustSpawnChance: 0.45,
  sparkPoolSize: 256,
  sparkLifeMin: 0.18,
  sparkLifeMax: 0.35,
  sparkSpeed: 12,
  sparkSpeedSpread: 0.65,
  sparkJitterXZ: 3.0,
  sparkUpSpeedMin: 1.6,
  sparkUpSpeedMax: 4.2,
  sparkSpawnScatter: 0.12,
  sparksPerScrapeMin: 2,
  sparksPerScrapeMax: 12,
  sparkGravity: 14.5,
  /** Velocity-stretch exposure time (s): streak length = clamp(|v| * sparkStreakTime, min, max). */
  sparkStreakTime: 0.034,
  sparkLengthMin: 0.12,
  sparkLengthMax: 0.95,
  sparkWidth: 0.034,
  sparkBounceOffset: 0.025,
  sparkBounceRestitution: 0.34,
  sparkBounceFriction: 0.82,
  /** HDR multiplier at birth so hot cores gleam naturally without neon glow. */
  sparkBrightness: 2.2,
  /** Physically cooling steel ember ramp: white-yellow -> orange -> dull red -> fade out. */
  sparkColorHot: 0xfff4d6,
  sparkColorMid: 0xffa040,
  sparkColorCool: 0xa8321a,
  sparkCoolMidAge: 0.28,
  sparkCoolEndAge: 0.68,
  sparkFadeStartAge: 0.52,
  particleColors: {
    smoke: 0xd8d0c4,
    dust: 0xc9b48e,
    gravel: 0x8f7a5a,
  },
} as const;

export const AUDIO = {
  masterGain: 0.35,
  engineGain: 0.28,
  engineIdleLevel: 0.25,
  engineThrottleLevel: 0.6,
  engineRpmLevel: 0.35,
  engineBaseHz: 42,
  engineRangeHz: 150,
  engineHarmonics: 3,
  engineHarmonicSpread: 0.85,
  engineHarmonicGain: 0.22,
  engineFreqSmoothing: 0.03,
  tireGain: 0.22,
  tireBaseHz: 900,
  tireSlipHz: 700,
  tireSpeedHz: 4,
  tireSpeedRef: 25,
  tireFilterHz: 1200,
  tireFilterQ: 4,
  windGain: 0.12,
  windSpeedRef: 55,
  windBaseHz: 400,
  windSpeedHz: 12,
  rumbleGain: 0.18,
  rumbleBaseHz: 160,
  rumbleSpeedHz: 6,
  rumbleSpeedRef: 25,
  crackleGain: 0.16,
  crackleCount: 4,
  crackleSpacing: 0.055,
  crackleDuration: 0.035,
  crackleFilterHz: 1400,
  shiftBlipGain: 0.12,
  scrapeGain: 0.2,
  scrapeMinInterval: 0.06,
  scrapeDuration: 0.12,
  scrapeFilterHz: 2600,
  impactGain: 0.35,
  impactSpeedRef: 20,
  impactDuration: 0.18,
  impactFilterHz: 220,
  levelSmoothing: 0.06,
  /** Engine low-pass brightness: opens with load so the RPM climb sounds loaded. */
  engineFilterBaseHz: 420,
  engineFilterLoadHz: 2600,
  engineFilterRpmHz: 900,
  engineFilterQ: 0.9,
  /** Gain multiplier while the rev limiter is cutting (audible stutter). */
  revLimiterDuck: 0.5,
  /** Gravel crunch: band-passed noise driven by off-tarmac wheels × speed. */
  gravelGain: 0.2,
  gravelFilterHz: 1800,
  gravelFilterQ: 0.7,
  /** Master bus compressor (prevents clipping when every layer peaks). */
  compThresholdDb: -14,
  compKnee: 12,
  compRatio: 4,
  compAttack: 0.004,
  compRelease: 0.18,
  noiseSeconds: 2,
} as const;

export const SKILL = {
  driftSlipThreshold: 0.17,
  minDriftSpeed: 10,
  chainDecay: 1.8,
  chainPerSecond: 0.45,
  maxMultiplier: 8,
} as const;

/** Coastal world look: sky, fog, light, shadows, terrain, rails, markings. */
export const WORLD = {
  skyZenith: '#4d7aa8',
  skyMid: '#8eaac2',
  skyHaze: '#dccfb4',
  skyHorizon: '#e7d6b6',
  skyGround: '#7d816c',
  sunDirection: { x: 0.55, y: 0.42, z: -0.72 },
  sunColor: 0xffe4be,
  sunIntensity: 3.4,
  hemiSky: 0xc2d8ee,
  hemiGround: 0x5d5440,
  hemiIntensity: 0.55,
  envIntensity: 0.65,
  fogColor: 0xd6cdb8,
  fogDensity: 0.0022,
  exposure: 0.96,
  /** Shadow frustum follows the car, snapped to texels to stop edge crawl. */
  shadowMapSize: 2048,
  shadowHalfExtent: 38,
  shadowDistance: 120,
  shadowBias: -0.0004,
  shadowNormalBias: 0.035,
  shadowRadius: 2.5,
  /** Texture tiling in metres per repeat. */
  asphaltTileM: 3.5,
  gravelTileM: 3,
  groundTileM: 10,
  dirtTileM: 7.5,
  rockTileM: 15,
  /** Road markings (m). */
  edgeLineWidth: 0.14,
  edgeLineInset: 0.35,
  centreLineWidth: 0.12,
  dashLength: 4.5,
  dashGap: 7.5,
  markingLift: 0.012,
  /** Guardrail W-beam + posts. */
  railHeightLow: 0.52,
  railHeightHigh: 0.82,
  railBulge: 0.09,
  postSpacing: 4,
  postHeight: 0.78,
  postSize: 0.11,
  railColor: 0xb4b9bb,
  railMetalness: 0.75,
  railRoughness: 0.42,
  /** Terrain heightfield. */
  terrainSize: 1400,
  terrainSegments: 220,
  terrainCentre: { x: 60, z: 40 },
  terrainFlatBand: 16,
  terrainBlendBand: 30,
  terrainBelowRoad: 0.35,
  hillAmplitude: 46,
  hillScale: 0.006,
  /** Coast: sea lies beyond the line where min(x - coastX, z - coastZ) < 0. */
  coastX: -112,
  coastZ: -150,
  cliffWidth: 14,
  /** Hills fade in this far inland so the coast keeps low cliff tops and an open sea view. */
  coastHillFade: 110,
  seaLevel: -9,
  seabed: -22,
  grassColor: 0x6c7a40,
  dryGrassColor: 0xa8955c,
  dirtColor: 0x7d6b52,
  rockColor: 0x6f685f,
  cliffRockColor: 0x5b544c,
  sandColor: 0xbba986,
  rockSlopeStart: 0.24,
  rockSlopeFull: 0.48,
  cliffRockSlopeStart: 0.12,
  cliffRockSlopeFull: 0.34,
  cliffBandWidth: 34,
  /** Rock texture repeats relative to ground UVs (ground tiles every groundTileM). */
  rockUvScale: 0.55,
  /** Distant mountains (pre-hazed, unfogged silhouettes). */
  mountainRadius: 1150,
  mountainHeight: 260,
  mountainColor: 0x8d97a0,
  waterColor: 0x0f3b4c,
  waterRoughness: 0.12,
  waterTileM: 14,
} as const;

/** Analytical Preetham Sky dome + soft coastal cumulus cloud billboards. */
export const SKY = {
  /** Sun elevation (deg above horizon) & azimuth (deg, +Z=0, +X=90, matches WORLD.sunDirection). */
  sunElevationDeg: 24.8,
  sunAzimuthDeg: 142.6,
  turbidity: 4.5,
  rayleigh: 1.55,
  mieCoefficient: 0.0045,
  mieDirectionalG: 0.82,
  skyScale: 45000,
  envSkyScale: 100,
  envBlur: 0.02,
  /** Soft cumulus cloud billboards placed around upper dome (fogged naturally). */
  cloudCount: 18,
  cloudRadiusMin: 340,
  cloudRadiusMax: 560,
  cloudAltMin: 120,
  cloudAltMax: 235,
  cloudWidthMin: 115,
  cloudWidthMax: 240,
  cloudHeightRatio: 0.36,
  cloudOpacity: 0.78,
  cloudDriftSpeed: 1.6,
  cloudTopColor: '#fff9ef',
  cloudMidColor: '#eae6de',
  cloudBaseColor: '#aeb5bf',
} as const;

/** Coastal ocean water tuning (reflective Water on high, Fresnel physical material on low). */
export const WATER = {
  planeSize: 6000,
  deepColor: 0x0e3748,
  fresnelColor: 0x1e4c5c,
  fresnelRoughness: 0.11,
  fresnelMetalness: 0.06,
  fresnelClearcoat: 0.85,
  fresnelClearcoatRoughness: 0.08,
  fresnelEnvIntensity: 1.25,
  fresnelNormalScale: 0.42,
  fresnelDriftX: 0.004,
  fresnelDriftY: 0.0025,
  reflectiveSize: 2.8,
  distortionScale: 2.1,
  timeScale: 0.55,
} as const;

/** Terrain detail, anti-tiling splats, road wear, and instanced coastal vegetation/rocks. */
export const TERRAIN = {
  macroColorScale: 0.0085,
  detailNoiseScale: 0.042,
  macroColorStrength: 0.14,
  antiTileScale: 0.618,
  /** Small-scale anti-tiled terrain detail normal, faded out with camera distance. */
  detailNormalTileM: 2.8,
  detailNormalStrength: 1.05,
  detailNormalFadeStart: 45,
  detailNormalFadeEnd: 175,
  /** Mean linear luminance of the ground albedo (normalises its detail to ~1). */
  groundLumMean: 0.24,
  /** Multiplier on the gravel shoulder albedo (photo is brighter than in-situ gravel). */
  shoulderTint: 0xa8a39a,
  dirtSlopeMin: 0.1,
  dirtSlopeMax: 0.36,
  /** Road wear shader: tyre-polish wheel tracks + sparse bitumen repair patches. */
  laneCenterOffset: 2.35,
  wheelTrackHalfSpan: 0.78,
  wheelTrackWidth: 0.44,
  wheelTrackDarken: 0.17,
  wheelTrackRoughnessScale: 0.78,
  patchBlockLengthM: 24,
  patchProbability: 0.16,
  patchDarken: 0.15,
  edgeDustWidth: 0.75,
  edgeDustStrength: 0.24,
  edgeDustColor: 0x9b8c72,
  /** Instanced vegetation & scattered rocks (strictly >= 12 m from road, > seaLevel + 1 m). */
  vegMinRoadDist: 13.5,
  vegMinSeaClearance: 2.2,
  rockMinSeaClearance: 1.2,
  treeMaxSlope: 0.24,
  bushMaxSlope: 0.32,
  rockMaxSlope: 0.48,
  nearTreeRangeM: 175,
  farTreeRangeM: 460,
  nearTreeCount: 360,
  farTreeCount: 380,
  bushCount: 440,
  rockCount: 240,
  /** Fraction of a boulder's scale sunk below the terrain sample. */
  rockBuryFrac: 0.15,
  treeGridStepM: 14,
  bushGridStepM: 13,
  rockGridStepM: 16,
  trunkColor: 0x524031,
  pineColorA: 0x3b4d2c,
  pineColorB: 0x4c5d36,
  cypressColor: 0x2f4328,
  bushColorA: 0x57633b,
  bushColorB: 0x747748,
  boulderColorA: 0x766e64,
  boulderColorB: 0x8f8578,
  /** Instanced roadside grass tufts (~20-40k on high, shader distance-faded + gentle wind sway). */
  grassCount: 34000,
  grassGridStepM: 1.44,
  grassMinRoadEdgeDist: 4.0,
  grassMaxRoadEdgeDist: 70.0,
  grassMinSeaClearance: 2.4,
  grassMaxSlope: 0.25,
  grassCliffMaxSlope: 0.14,
  grassSinkM: 0.07,
  grassWidthMin: 0.72,
  grassWidthMax: 1.28,
  grassHeightMin: 0.34,
  grassHeightMax: 0.68,
  grassAlphaTest: 0.42,
  grassFadeStart: 44,
  grassFadeEnd: 88,
  grassWindSpeed: 2.1,
  grassWindSpatialFreq: 0.14,
  grassWindAmplitude: 0.08,
  grassTintJitter: 0.22,
  grassLightnessMin: 1.02,
  grassLightnessMax: 1.38,
} as const;

/** Post-processing chain tuning (EffectComposer: Render -> GTAO -> Bloom -> Output -> FXAA). */
export const POSTFX = {
  aoResolutionScale: 0.5,
  aoBlendIntensity: 0.42,
  aoRadius: 0.55,
  aoDistanceExponent: 1.6,
  aoThickness: 1.2,
  aoDistanceFallOff: 0.85,
  aoScale: 1.0,
  aoSamples: 6,
  aoDenoiseRings: 1,
  aoDenoiseSamples: 8,
  aoDenoiseRadius: 5,
  bloomThreshold: 1.08,
  bloomStrength: 0.22,
  bloomRadius: 0.35,
} as const;

/** Procedural & GLB hero car look (shared PBR material palette applied by material name). */
export const CAR_LOOK = {
  glbPath: '/models/coupe.glb',
  paintColor: 0x6e1216,
  paintMetalness: 0.58,
  paintRoughness: 0.28,
  paintEnvIntensity: 1.15,
  clearcoat: 1.0,
  clearcoatRoughness: 0.05,
  bodyWidth: 1.8,
  cabinWidth: 1.42,
  bevel: 0.09,
  rimColor: 0x73787e,
  rimMetalness: 0.82,
  rimRoughness: 0.26,
  chromeColor: 0xdce0e4,
  chromeMetalness: 0.96,
  chromeRoughness: 0.11,
  chromeEnvIntensity: 1.3,
  caliperColor: 0x9e1b14,
  caliperMetalness: 0.4,
  caliperRoughness: 0.34,
  trimColor: 0x17191c,
  trimMetalness: 0.15,
  trimRoughness: 0.64,
  tyreColor: 0x161616,
  rubberRoughness: 0.9,
  glassColor: 0x11171c,
  glassMetalness: 0.1,
  glassRoughness: 0.05,
  glassEnvIntensity: 1.35,
  headlightColor: 0xfff1d6,
  headlightEmissiveIntensity: 1.1,
  tailEmissive: 0xc21208,
  tailIdleEmissive: 0.35,
  tailBrakeEmissive: 2.6,
  shadowSize: { x: 2.4, z: 5.0 },
  shadowOpacity: 0.55,
} as const;

/** Quality presets (selectable via ?quality=low|high and cycled at runtime with 'O'). */
export type QualityPresetId = 'low' | 'high';

export interface QualityPreset {
  readonly id: QualityPresetId;
  readonly shadowMapSize: number;
  readonly ssao: boolean;
  readonly bloom: boolean;
  readonly aa: boolean;
  readonly vegetationDensity: number;
  readonly grass: boolean;
  readonly grassDensity: number;
  readonly waterType: 'fresnel' | 'reflective';
  readonly waterTextureSize: number;
  readonly maxPixelRatio: number;
}

export const QUALITY = {
  defaultPreset: 'high' as QualityPresetId,
  presets: {
    low: {
      id: 'low',
      shadowMapSize: 1024,
      ssao: false,
      bloom: false,
      aa: true,
      vegetationDensity: 0.45,
      grass: false,
      grassDensity: 0,
      waterType: 'fresnel',
      waterTextureSize: 256,
      maxPixelRatio: 1.25,
    },
    high: {
      id: 'high',
      shadowMapSize: 2048,
      ssao: true,
      bloom: true,
      aa: true,
      vegetationDensity: 1.0,
      grass: true,
      grassDensity: 1.0,
      waterType: 'reflective',
      waterTextureSize: 384,
      maxPixelRatio: 1.75,
    },
  },
} as const satisfies {
  readonly defaultPreset: QualityPresetId;
  readonly presets: Record<QualityPresetId, QualityPreset>;
};

/** Frame pacing: dynamic resolution keeps the sim near 60 FPS on weak GPUs. */
export const PERF = {
  anisotropy: 4,
  maxPixelRatio: 1.75,
  minPixelRatio: 0.6,
  pixelRatioStep: 0.15,
  /** Drop resolution after this many consecutive 1 s windows below lowFps. */
  lowFps: 48,
  lowWindows: 2,
  /** Raise resolution after this many consecutive windows above highFps. */
  highFps: 58,
  highWindows: 4,
} as const;
