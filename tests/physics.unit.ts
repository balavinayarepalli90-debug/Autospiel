import assert from 'node:assert/strict';
import { EventBus } from '../src/core/EventBus.ts';
import type { InputState } from '../src/core/InputManager.ts';
import { VehiclePhysics } from '../src/physics/VehiclePhysics.ts';
import { DRIVETRAIN, LOOP, PHYS } from '../src/physics/vehicleConfig.ts';

const RAD_TO_DEG = 180 / Math.PI;
const DT = LOOP.FIXED_DT;

function makeInput(overrides: Partial<InputState> = {}): InputState {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    shiftUp: false,
    shiftDown: false,
    reset: false,
    mute: false,
    qualityToggle: false,
    manualMode: false,
    ...overrides,
  };
}

function createVehicle(): VehiclePhysics {
  const bus = new EventBus();
  const vehicle = new VehiclePhysics(bus);
  vehicle.setSpawn(0, 0, 0, 0.05);
  vehicle.setSurface('asphalt');
  return vehicle;
}

// 1. 0 -> 100 km/h sprint and drag-limited top speed run
const sprintCar = createVehicle();
const fullThrottle = makeInput({ throttle: 1 });
const target100Ms = 100 / 3.6;

let time0To100 = -1;
let maxSquatPitchDeg = 0;
let topSpeedMs = 0;
let topSpeedRpm = 0;
let topSpeedGear = 1;
let speedAt35s = 0;
let speedAt45s = 0;

const totalSteps = Math.round(45 / DT);
for (let i = 1; i <= totalSteps; i++) {
  const prevSpeed = sprintCar.state.speed;
  sprintCar.step(DT, fullThrottle);
  const s = sprintCar.state;
  const t = i * DT;

  assert(Number.isFinite(s.speed) && Number.isFinite(s.x) && Number.isFinite(s.z), 'non-finite sprint state');

  if (time0To100 < 0 && s.speed >= target100Ms) {
    const frac = (target100Ms - prevSpeed) / Math.max(1e-6, s.speed - prevSpeed);
    time0To100 = (i - 1 + frac) * DT;
  }

  const pitchDeg = Math.abs(s.pitch) * RAD_TO_DEG;
  if (pitchDeg > maxSquatPitchDeg) maxSquatPitchDeg = pitchDeg;

  if (s.speed > topSpeedMs) {
    topSpeedMs = s.speed;
    topSpeedRpm = s.rpm;
    topSpeedGear = s.gear;
  }

  if (i === Math.round(35 / DT)) speedAt35s = s.speed;
  if (i === totalSteps) speedAt45s = s.speed;
}

const topSpeedKmh = topSpeedMs * 3.6;
const speedDeltaLast10sKmh = Math.abs(speedAt45s - speedAt35s) * 3.6;

// 2. 100 -> 0 km/h braking test on tarmac
const brakeCar = createVehicle();
// Accelerate smoothly up to 100 km/h so drivetrain & suspension are in realistic cruise state
while (brakeCar.state.speed < target100Ms) {
  brakeCar.step(DT, fullThrottle);
}
// Briefly settle at 100 km/h with coast/hold for 0.15s, then clamp speed to exact 100 km/h
brakeCar.applyWorldVelocity(0, target100Ms);
const brakeStartZ = brakeCar.state.z;
const fullBrake = makeInput({ brake: 1 });

let brakeDistance = 0;
let peakDecelG = 0;
let maxBrakePitchDeg = 0;

for (let i = 1; i <= Math.round(10 / DT); i++) {
  const vBefore = brakeCar.state.speed;
  brakeCar.step(DT, fullBrake);
  const s = brakeCar.state;

  const instDecelG = (vBefore - s.speed) / (DT * PHYS.gravity);
  if (instDecelG > peakDecelG) peakDecelG = instDecelG;

  const pitchDeg = Math.abs(s.pitch) * RAD_TO_DEG;
  if (pitchDeg > maxBrakePitchDeg) maxBrakePitchDeg = pitchDeg;

  if (s.speed <= 0.05) {
    brakeDistance = s.z - brakeStartZ;
    break;
  }
}

// 3. Steady cornering roll test (~1 g lateral acceleration on tarmac)
const cornerCar = createVehicle();
// Accelerate to ~115 km/h then steer cleanly while holding light throttle
while (cornerCar.state.speed < 115 / 3.6) {
  cornerCar.step(DT, fullThrottle);
}
const cornerInput = makeInput({ throttle: 0.35, steer: 1 });
let maxLatG = 0;
let maxRollDeg = 0;
let rollAt1GDeg = 0;

for (let i = 0; i < Math.round(4 / DT); i++) {
  cornerCar.step(DT, cornerInput);
  const s = cornerCar.state;
  const latG = Math.abs(s.latAccel) / PHYS.gravity;
  const rollDeg = Math.abs(s.roll) * RAD_TO_DEG;
  if (latG > maxLatG) maxLatG = latG;
  if (rollDeg > maxRollDeg) maxRollDeg = rollDeg;
  if (latG >= 0.95 && latG <= 1.05 && rollDeg > rollAt1GDeg) {
    rollAt1GDeg = rollDeg;
  }
}

const maxPitchDeg = Math.max(maxSquatPitchDeg, maxBrakePitchDeg);
const redlineFraction = topSpeedRpm / DRIVETRAIN.redlineRpm;

console.log('=== Autospiel Physics Unit Report ===');
console.log(`0-100 km/h time:       ${time0To100.toFixed(2)} s   (target: 5.0-6.0 s)`);
console.log(`100-0 km/h distance:   ${brakeDistance.toFixed(2)} m  (target: 35-40 m)`);
console.log(`Peak braking decel:    ${peakDecelG.toFixed(2)} g   (target: ~1.0-1.1 g)`);
console.log(
  `Top speed (drag cap):  ${topSpeedKmh.toFixed(1)} km/h (target: 250-270 km/h; gear ${topSpeedGear} @ ${Math.round(topSpeedRpm)} rpm = ${(redlineFraction * 100).toFixed(1)}% redline, Δlast10s=${speedDeltaLast10sKmh.toFixed(2)} km/h)`,
);
console.log(`Max pitch (braking):   ${maxBrakePitchDeg.toFixed(2)} deg (target: < 2.5 deg; overall max ${maxPitchDeg.toFixed(2)} deg)`);
console.log(
  `Max roll (cornering):  ${maxRollDeg.toFixed(2)} deg at peak ${maxLatG.toFixed(2)} g (at ~1 g: ${rollAt1GDeg.toFixed(2)} deg, target: < 4.0 deg)`,
);

assert(time0To100 >= 5.0 && time0To100 <= 6.0, `0-100 km/h ${time0To100.toFixed(2)}s out of [5.0, 6.0]s`);
assert(brakeDistance >= 35.0 && brakeDistance <= 40.0, `100-0 distance ${brakeDistance.toFixed(2)}m out of [35, 40]m`);
assert(peakDecelG >= 0.98 && peakDecelG <= 1.15, `peak braking decel ${peakDecelG.toFixed(2)}g out of [0.98, 1.15]g`);
assert(topSpeedKmh >= 250 && topSpeedKmh <= 270, `top speed ${topSpeedKmh.toFixed(1)} km/h out of [250, 270] km/h`);
assert(topSpeedGear === DRIVETRAIN.topGear, `top speed reached in gear ${topSpeedGear}, expected ${DRIVETRAIN.topGear}`);
assert(redlineFraction >= 0.9 && redlineFraction <= 1.01, `6th gear top speed RPM ${Math.round(topSpeedRpm)} not near redline ${DRIVETRAIN.redlineRpm}`);
assert(maxBrakePitchDeg < 2.5, `max braking pitch ${maxBrakePitchDeg.toFixed(2)} deg >= 2.5 deg`);
assert(maxRollDeg < 4.0, `max cornering roll ${maxRollDeg.toFixed(2)} deg >= 4.0 deg`);

console.log('PASS: all physics realism targets satisfied.');
