import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
} from 'three';
import type { VehicleState } from '../physics/VehiclePhysics';
import { CAR_LOOK, VEHICLE } from '../physics/vehicleConfig';

/** Side profile (x = forward m, y = up m) extruded across the car's width. */
function profileGeometry(points: [number, number][], width: number, bevel: number): ExtrudeGeometry {
  const shape = new Shape();
  shape.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i]![0], points[i]![1]);
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 4,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  // Shape +X (forward) → car +Z (forward).
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function contactShadowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for contact shadow');
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.6)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

/**
 * Procedural hero coupe (Phase 0–3): extruded body + glasshouse, clearcoat metallic paint,
 * matte tyres with dark rims, head/tail lights and a soft contact shadow.
 * Phase 4 swaps body/wheels for a Blender .glb. Body pitch & roll apply to `this.body` only.
 */
export class CarView {
  readonly root = new Group();
  readonly body = new Group();
  private readonly wheels: Object3D[] = [];
  private readonly tailMat: MeshStandardMaterial;

  constructor() {
    this.root.rotation.order = 'YXZ';

    const paint = new MeshPhysicalMaterial({
      color: CAR_LOOK.paintColor,
      metalness: CAR_LOOK.paintMetalness,
      roughness: CAR_LOOK.paintRoughness,
      clearcoat: CAR_LOOK.clearcoat,
      clearcoatRoughness: CAR_LOOK.clearcoatRoughness,
    });
    const glass = new MeshPhysicalMaterial({
      color: CAR_LOOK.glassColor,
      metalness: 0.0,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    });
    const rubber = new MeshStandardMaterial({ color: CAR_LOOK.tyreColor, metalness: 0.0, roughness: 0.92 });
    const rimMat = new MeshStandardMaterial({ color: CAR_LOOK.rimColor, metalness: 0.7, roughness: 0.35 });
    const trim = new MeshStandardMaterial({ color: 0x15171a, metalness: 0.2, roughness: 0.6 });
    const headMat = new MeshStandardMaterial({
      color: 0xdedbd2,
      emissive: CAR_LOOK.headlightColor,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    });
    this.tailMat = new MeshStandardMaterial({
      color: 0x3a0806,
      emissive: CAR_LOOK.tailEmissive,
      emissiveIntensity: 0.25,
      roughness: 0.35,
    });

    // Lower body: low nose, long hood, fastback tail.
    const bodyGeo = profileGeometry(
      [
        [-2.12, 0.3],
        [2.02, 0.3],
        [2.2, 0.42],
        [2.18, 0.6],
        [1.7, 0.74],
        [0.7, 0.86],
        [-1.2, 0.9],
        [-2.0, 0.88],
        [-2.2, 0.72],
        [-2.2, 0.42],
      ],
      CAR_LOOK.bodyWidth,
      CAR_LOOK.bevel,
    );
    const bodyMesh = new Mesh(bodyGeo, paint);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.body.add(bodyMesh);

    // Glasshouse with painted roof strip.
    const cabinPts: [number, number][] = [
      [0.72, 0.84],
      [0.02, 1.24],
      [-0.82, 1.26],
      [-1.62, 0.9],
    ];
    const cabin = new Mesh(profileGeometry(cabinPts, CAR_LOOK.cabinWidth, 0.06), glass);
    cabin.castShadow = true;
    this.body.add(cabin);
    const roof = new Mesh(new BoxGeometry(CAR_LOOK.cabinWidth - 0.16, 0.05, 0.78), paint);
    roof.position.set(0, 1.28, -0.4);
    roof.castShadow = true;
    this.body.add(roof);

    // Splitter, side skirts, rear diffuser in matte trim.
    const splitter = new Mesh(new BoxGeometry(CAR_LOOK.bodyWidth - 0.1, 0.05, 0.3), trim);
    splitter.position.set(0, 0.28, 2.0);
    this.body.add(splitter);
    const diffuser = new Mesh(new BoxGeometry(CAR_LOOK.bodyWidth - 0.3, 0.12, 0.25), trim);
    diffuser.position.set(0, 0.34, -2.12);
    this.body.add(diffuser);

    // Head and tail lights.
    for (const x of [-0.6, 0.6]) {
      const head = new Mesh(new BoxGeometry(0.42, 0.08, 0.1), headMat);
      head.position.set(x, 0.62, 2.12);
      head.rotation.x = -0.35;
      this.body.add(head);
      const tail = new Mesh(new BoxGeometry(0.5, 0.07, 0.06), this.tailMat);
      tail.position.set(x, 0.76, -2.2);
      this.body.add(tail);
    }

    this.root.add(this.body);

    // Soft contact shadow under the car (grounds it even outside the sun shadow).
    const shadow = new Mesh(
      new PlaneGeometry(CAR_LOOK.shadowSize.x, CAR_LOOK.shadowSize.z),
      new MeshBasicMaterial({
        map: contactShadowTexture(),
        color: 0x000000,
        transparent: true,
        opacity: CAR_LOOK.shadowOpacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    shadow.renderOrder = 1;
    this.root.add(shadow);

    const r = VEHICLE.wheelRadius;
    const a = VEHICLE.cgToFrontAxle;
    const b = VEHICLE.wheelBase - a;
    const halfTrack = VEHICLE.trackWidth * 0.5;

    const tyreGeo = new CylinderGeometry(r, r, 0.25, 24);
    tyreGeo.rotateZ(Math.PI / 2);
    const rimGeo = new CylinderGeometry(r * 0.66, r * 0.66, 0.255, 20);
    rimGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new BoxGeometry(0.03, r * 1.25, 0.05);

    // Wheel order matches physics [FL, FR, RL, RR] (local +X is left, +Z is forward)
    const positions: [number, number, number][] = [
      [halfTrack, r, a],
      [-halfTrack, r, a],
      [halfTrack, r, -b],
      [-halfTrack, r, -b],
    ];
    for (const [x, y, z] of positions) {
      const w = new Group();
      w.rotation.order = 'YXZ';
      const tyre = new Mesh(tyreGeo, rubber);
      tyre.castShadow = true;
      w.add(tyre);
      w.add(new Mesh(rimGeo, rimMat));
      const outer = x > 0 ? 0.13 : -0.13;
      for (let k = 0; k < 5; k++) {
        const spoke = new Mesh(spokeGeo, rimMat);
        spoke.position.x = outer;
        spoke.rotation.x = (k / 5) * Math.PI;
        w.add(spoke);
      }
      w.position.set(x, y, z);
      this.root.add(w);
      this.wheels.push(w);
    }
  }

  sync(state: VehicleState): void {
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = state.yaw;
    this.root.rotation.x = state.roadPitch;

    // Suspension weight-transfer pitch (positive = nose dive) & roll on the body only
    this.body.rotation.x = state.pitch;
    this.body.rotation.z = state.roll;

    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      w.rotation.x = state.wheelSpin;
      if (i < 2) w.rotation.y = state.steerAngle;
    }

    this.tailMat.emissiveIntensity = 0.25 + state.brakeLight * 2.2;
  }
}
