import { PerspectiveCamera, Vector3 } from 'three';
import { CAMERA, SURFACE } from './vehicleConfig';
import type { VehicleState } from './VehiclePhysics';
import type { TrackCollider } from './TrackCollider';

const _desired = new Vector3();
const _look = new Vector3();
const _ahead = new Vector3();
const _vel = new Vector3();

export class CameraRig {
  private readonly pos = new Vector3(0, CAMERA.followHeight, CAMERA.followDistance);
  private readonly vel = new Vector3();
  private vibePhase = 0;

  constructor(readonly camera: PerspectiveCamera) {
    camera.fov = CAMERA.baseFov;
    camera.near = 0.1;
    camera.far = 1200;
    camera.updateProjectionMatrix();
  }

  snapTo(vehicle: VehicleState): void {
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);
    this.pos.set(
      vehicle.x - sin * CAMERA.followDistance,
      vehicle.y + CAMERA.followHeight,
      vehicle.z - cos * CAMERA.followDistance,
    );
    this.vel.set(0, 0, 0);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(vehicle.x, vehicle.y + CAMERA.lookAtHeight, vehicle.z);
  }

  update(dt: number, vehicle: VehicleState, track: TrackCollider): void {
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);

    _desired.set(
      vehicle.x - sin * CAMERA.followDistance,
      vehicle.y + CAMERA.followHeight + Math.abs(vehicle.pitch) * 0.4,
      vehicle.z - cos * CAMERA.followDistance,
    );

    // Critically-ish damped spring
    _vel.copy(_desired).sub(this.pos);
    this.vel.x += (_vel.x * CAMERA.springStiffness - this.vel.x * CAMERA.springDamping) * dt;
    this.vel.y += (_vel.y * CAMERA.springStiffness - this.vel.y * CAMERA.springDamping) * dt;
    this.vel.z += (_vel.z * CAMERA.springStiffness - this.vel.z * CAMERA.springDamping) * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;

    // Look-ahead into corners
    const lookMeters = Math.min(CAMERA.lookAheadMax, vehicle.speed * CAMERA.lookAheadTime);
    track.lookAhead(vehicle.x, vehicle.z, lookMeters, _ahead);
    _look.set(
      vehicle.x * 0.35 + _ahead.x * 0.65,
      vehicle.y + CAMERA.lookAtHeight,
      vehicle.z * 0.35 + _ahead.z * 0.65,
    );

    // High-speed / surface vibration
    this.vibePhase += dt * (8 + vehicle.speed * 0.15);
    let vibe = 0;
    if (vehicle.speed > CAMERA.highSpeedVibeStart) {
      vibe +=
        CAMERA.highSpeedVibeAmp *
        ((vehicle.speed - CAMERA.highSpeedVibeStart) / 40) *
        Math.sin(this.vibePhase * 2.3);
    }
    const surfNoise = SURFACE[vehicle.surface].noise;
    vibe += surfNoise * CAMERA.gravelVibeAmp * Math.sin(this.vibePhase * 5.1);

    this.camera.position.set(this.pos.x, this.pos.y + vibe, this.pos.z);
    this.camera.lookAt(_look);

    const fovT = Math.min(1, vehicle.speed / CAMERA.fovSpeedRef);
    const fov = CAMERA.baseFov + (CAMERA.maxFov - CAMERA.baseFov) * fovT * fovT;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
