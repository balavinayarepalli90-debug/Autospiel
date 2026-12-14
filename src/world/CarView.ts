import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
} from 'three';
import type { VehicleState } from '../physics/VehiclePhysics';
import { VEHICLE } from '../physics/vehicleConfig';

/**
 * Procedural placeholder hero car (Phase 0–3).
 * Phase 4 swaps body/wheels via GLTFLoader — not used yet.
 * Body pitch & roll from weight transfer are applied strictly to `this.body` (not the wheels).
 */
export class CarView {
  readonly root = new Group();
  readonly body = new Group();
  private readonly wheels: Object3D[] = [];
  private readonly brakeLights: Mesh[] = [];

  constructor() {
    // YXZ order: heading yaw first, then hill slope pitch cleanly around car lateral axis
    this.root.rotation.order = 'YXZ';

    const paint = new MeshPhysicalMaterial({
      color: 0xb85a32,
      metalness: 0.72,
      roughness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
    });
    const glass = new MeshPhysicalMaterial({
      color: 0x1a2228,
      metalness: 0.1,
      roughness: 0.05,
      transparent: true,
      opacity: 0.55,
    });
    const rubber = new MeshStandardMaterial({
      color: 0x1a1a1a,
      metalness: 0.05,
      roughness: 0.9,
    });
    const dark = new MeshStandardMaterial({
      color: 0x22262a,
      metalness: 0.4,
      roughness: 0.55,
    });
    const brakeMat = new MeshStandardMaterial({
      color: 0x330000,
      emissive: 0xff2200,
      emissiveIntensity: 0,
      roughness: 0.5,
      metalness: 0.2,
    });

    const cabin = new Mesh(new BoxGeometry(1.7, 0.55, 2.6), paint);
    cabin.position.set(0, 0.55, 0);
    cabin.castShadow = true;
    this.body.add(cabin);

    const nose = new Mesh(new BoxGeometry(1.65, 0.35, 0.9), paint);
    nose.position.set(0, 0.4, 1.55);
    nose.castShadow = true;
    this.body.add(nose);

    const roof = new Mesh(new BoxGeometry(1.45, 0.4, 1.2), glass);
    roof.position.set(0, 0.95, -0.15);
    this.body.add(roof);

    const splitter = new Mesh(new BoxGeometry(1.7, 0.08, 0.35), dark);
    splitter.position.set(0, 0.22, 1.95);
    this.body.add(splitter);

    for (const x of [-0.55, 0.55]) {
      const light = new Mesh(new BoxGeometry(0.35, 0.12, 0.06), brakeMat.clone());
      light.position.set(x, 0.55, -1.32);
      this.body.add(light);
      this.brakeLights.push(light);
    }

    this.root.add(this.body);

    const r = VEHICLE.wheelRadius;
    const a = VEHICLE.cgToFrontAxle;
    const b = VEHICLE.wheelBase - a;
    const halfTrack = VEHICLE.trackWidth * 0.5;

    const wheelGeo = new CylinderGeometry(r, r, 0.24, 16);
    wheelGeo.rotateZ(Math.PI / 2);

    // Wheel order matches physics [FL, FR, RL, RR] (local +X is left, +Z is forward)
    const positions: [number, number, number][] = [
      [halfTrack, r, a],
      [-halfTrack, r, a],
      [halfTrack, r, -b],
      [-halfTrack, r, -b],
    ];
    for (const [x, y, z] of positions) {
      const w = new Mesh(wheelGeo, rubber);
      // YXZ order: steer around vertical kingpin (Y), spin cleanly around wheel axle (X)
      w.rotation.order = 'YXZ';
      w.castShadow = true;
      w.position.set(x, y, z);
      this.root.add(w);
      this.wheels.push(w);
    }
  }

  sync(state: VehicleState): void {
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = state.yaw;
    this.root.rotation.x = state.roadPitch;

    // Suspension weight-transfer pitch (positive = nose dive) & roll (positive = lean right) on body only
    this.body.rotation.x = state.pitch;
    this.body.rotation.z = state.roll;

    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      w.rotation.x = state.wheelSpin;
      if (i < 2) {
        w.rotation.y = state.steerAngle;
      }
    }

    for (const light of this.brakeLights) {
      const mat = light.material as MeshStandardMaterial;
      mat.emissiveIntensity = state.brakeLight * 2.2;
    }
  }
}
