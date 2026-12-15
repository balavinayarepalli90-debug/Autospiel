import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
  Texture,
  Vector3,
} from 'three';
import type { VehicleState } from '../physics/VehiclePhysics';
import { CAR_LOOK, VEHICLE } from '../physics/vehicleConfig';
import { loadOptionalGlb } from '../assets/ModelLoader';

type CarMaterialName =
  | 'Paint'
  | 'Glass'
  | 'Rubber'
  | 'Chrome'
  | 'Rim'
  | 'Caliper'
  | 'Trim'
  | 'HeadLight'
  | 'TailLight';

type CarMaterials = Record<CarMaterialName, Material> & {
  TailLight: MeshStandardMaterial;
};

const WHEEL_SLOTS = ['FL', 'FR', 'RL', 'RR'] as const;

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

function createCarMaterials(): CarMaterials {
  const Paint = new MeshPhysicalMaterial({
    name: 'Paint',
    color: CAR_LOOK.paintColor,
    metalness: CAR_LOOK.paintMetalness,
    roughness: CAR_LOOK.paintRoughness,
    clearcoat: CAR_LOOK.clearcoat,
    clearcoatRoughness: CAR_LOOK.clearcoatRoughness,
    envMapIntensity: CAR_LOOK.paintEnvIntensity,
  });

  // Transmission-free tinted automotive glass: crisp dark reflective clearcoat without refraction cost.
  const Glass = new MeshPhysicalMaterial({
    name: 'Glass',
    color: CAR_LOOK.glassColor,
    metalness: CAR_LOOK.glassMetalness,
    roughness: CAR_LOOK.glassRoughness,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.5,
    reflectivity: 1.0,
    envMapIntensity: CAR_LOOK.glassEnvIntensity,
  });

  const Rubber = new MeshStandardMaterial({
    name: 'Rubber',
    color: CAR_LOOK.tyreColor,
    metalness: 0.0,
    roughness: CAR_LOOK.rubberRoughness,
  });

  const Chrome = new MeshStandardMaterial({
    name: 'Chrome',
    color: CAR_LOOK.chromeColor,
    metalness: CAR_LOOK.chromeMetalness,
    roughness: CAR_LOOK.chromeRoughness,
    envMapIntensity: CAR_LOOK.chromeEnvIntensity,
  });

  const Rim = new MeshStandardMaterial({
    name: 'Rim',
    color: CAR_LOOK.rimColor,
    metalness: CAR_LOOK.rimMetalness,
    roughness: CAR_LOOK.rimRoughness,
  });

  const Caliper = new MeshStandardMaterial({
    name: 'Caliper',
    color: CAR_LOOK.caliperColor,
    metalness: CAR_LOOK.caliperMetalness,
    roughness: CAR_LOOK.caliperRoughness,
  });

  const Trim = new MeshStandardMaterial({
    name: 'Trim',
    color: CAR_LOOK.trimColor,
    metalness: CAR_LOOK.trimMetalness,
    roughness: CAR_LOOK.trimRoughness,
  });

  const HeadLight = new MeshStandardMaterial({
    name: 'HeadLight',
    color: 0xeae6dc,
    emissive: CAR_LOOK.headlightColor,
    emissiveIntensity: CAR_LOOK.headlightEmissiveIntensity,
    roughness: 0.16,
    metalness: 0.1,
  });

  const TailLight = new MeshStandardMaterial({
    name: 'TailLight',
    color: 0x3a0806,
    emissive: CAR_LOOK.tailEmissive,
    emissiveIntensity: CAR_LOOK.tailIdleEmissive,
    roughness: 0.25,
    metalness: 0.1,
  });

  return { Paint, Glass, Rubber, Chrome, Rim, Caliper, Trim, HeadLight, TailLight };
}

function matchCarMaterial(name: string, mats: CarMaterials): Material | null {
  const base = name.trim().replace(/\.\d+$/, '');
  const exact = mats[base as CarMaterialName];
  if (exact) return exact;

  const lower = base.toLowerCase();
  if (lower === 'paint' || lower.includes('bodypaint')) return mats.Paint;
  if (lower === 'glass' || lower.includes('window') || lower.includes('windshield')) return mats.Glass;
  if (lower === 'rubber' || lower.includes('tire') || lower.includes('tyre')) return mats.Rubber;
  if (lower === 'chrome') return mats.Chrome;
  if (lower === 'rim' || lower.includes('wheel')) return mats.Rim;
  if (lower === 'caliper' || lower.includes('brake')) return mats.Caliper;
  if (lower === 'trim') return mats.Trim;
  if (lower === 'headlight' || lower === 'headlights') return mats.HeadLight;
  if (lower === 'taillight' || lower === 'taillights') return mats.TailLight;
  return null;
}

function disposeImportedMaterial(mat: Material): void {
  const record = mat as unknown as Record<string, unknown>;
  for (const val of Object.values(record)) {
    if (val instanceof Texture) {
      val.dispose();
    }
  }
  mat.dispose();
}

function disposeSubtreeGeometries(root: Object3D, ownedMaterials: Set<Material>): void {
  const geometries = new Set<{ dispose(): void }>();
  const materials = new Set<Material>();
  root.traverse((obj) => {
    if (obj instanceof Mesh) {
      geometries.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m && !ownedMaterials.has(m)) materials.add(m);
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) disposeImportedMaterial(m);
}

/**
 * Hero coupe view: boots immediately with the procedural coupe and supports async
 * non-blocking upgrade to /models/coupe.glb matching the Phase 4 GLB node/material contract.
 * Body pitch & roll apply to `this.body` only; front hubs steer around Y (wheels + calipers)
 * while wheel spin groups rotate around X (wheels only).
 */
export class CarView {
  readonly root = new Group();
  readonly body = new Group();
  modelSource: 'procedural' | 'glb' = 'procedural';

  private readonly materials: CarMaterials;
  private readonly ownedMaterialSet: Set<Material>;
  private readonly contactShadow: Mesh;
  private readonly contactShadowTex: CanvasTexture;
  private readonly wheelHubs: Group[] = [];
  private readonly wheelSpins: Group[] = [];
  private disposed = false;
  private lastState: VehicleState | null = null;

  constructor() {
    this.root.rotation.order = 'YXZ';
    this.materials = createCarMaterials();
    this.ownedMaterialSet = new Set(Object.values(this.materials));

    this.root.add(this.body);

    // Soft contact shadow under the car (preserved across procedural and GLB modes).
    this.contactShadowTex = contactShadowTexture();
    this.contactShadow = new Mesh(
      new PlaneGeometry(CAR_LOOK.shadowSize.x, CAR_LOOK.shadowSize.z),
      new MeshBasicMaterial({
        map: this.contactShadowTex,
        color: 0x000000,
        transparent: true,
        opacity: CAR_LOOK.shadowOpacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.03;
    this.contactShadow.renderOrder = 1;
    this.contactShadow.userData.skipAO = true;
    this.root.add(this.contactShadow);

    this.buildProceduralCar();
  }

  private buildProceduralCar(): void {
    const { Paint, Glass, Rubber, Rim, Caliper, Trim, HeadLight, TailLight } = this.materials;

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
    const bodyMesh = new Mesh(bodyGeo, Paint);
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
    const cabin = new Mesh(profileGeometry(cabinPts, CAR_LOOK.cabinWidth, 0.06), Glass);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    this.body.add(cabin);

    const roof = new Mesh(new BoxGeometry(CAR_LOOK.cabinWidth - 0.16, 0.05, 0.78), Paint);
    roof.position.set(0, 1.28, -0.4);
    roof.castShadow = true;
    roof.receiveShadow = true;
    this.body.add(roof);

    // Splitter, side skirts, rear diffuser in matte trim.
    const splitter = new Mesh(new BoxGeometry(CAR_LOOK.bodyWidth - 0.1, 0.05, 0.3), Trim);
    splitter.position.set(0, 0.28, 2.0);
    splitter.castShadow = true;
    this.body.add(splitter);

    const diffuser = new Mesh(new BoxGeometry(CAR_LOOK.bodyWidth - 0.3, 0.12, 0.25), Trim);
    diffuser.position.set(0, 0.34, -2.12);
    diffuser.castShadow = true;
    this.body.add(diffuser);

    // Head and tail lights.
    for (const x of [-0.6, 0.6]) {
      const head = new Mesh(new BoxGeometry(0.42, 0.08, 0.1), HeadLight);
      head.position.set(x, 0.62, 2.12);
      head.rotation.x = -0.35;
      this.body.add(head);

      const tail = new Mesh(new BoxGeometry(0.5, 0.07, 0.06), TailLight);
      tail.position.set(x, 0.76, -2.2);
      this.body.add(tail);
    }

    const r = VEHICLE.wheelRadius;
    const a = VEHICLE.cgToFrontAxle;
    const b = VEHICLE.wheelBase - a;
    const halfTrack = VEHICLE.trackWidth * 0.5;

    const tyreGeo = new CylinderGeometry(r, r, 0.25, 24);
    tyreGeo.rotateZ(Math.PI / 2);
    const rimGeo = new CylinderGeometry(r * 0.66, r * 0.66, 0.255, 20);
    rimGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new BoxGeometry(0.03, r * 1.25, 0.05);
    const caliperGeo = new BoxGeometry(0.08, 0.13, 0.1);

    // Wheel order matches physics [FL, FR, RL, RR] (local +X is left, +Z is forward)
    const positions: [number, number, number][] = [
      [halfTrack, r, a],
      [-halfTrack, r, a],
      [halfTrack, r, -b],
      [-halfTrack, r, -b],
    ];
    for (let i = 0; i < positions.length; i++) {
      const [x, y, z] = positions[i]!;
      const hub = new Group();
      hub.rotation.order = 'YXZ';
      hub.position.set(x, y, z);

      const spin = new Group();
      const tyre = new Mesh(tyreGeo, Rubber);
      tyre.castShadow = true;
      tyre.receiveShadow = true;
      spin.add(tyre);

      const rim = new Mesh(rimGeo, Rim);
      rim.castShadow = true;
      spin.add(rim);

      const outer = x > 0 ? 0.13 : -0.13;
      for (let k = 0; k < 5; k++) {
        const spoke = new Mesh(spokeGeo, Rim);
        spoke.position.x = outer;
        spoke.rotation.x = (k / 5) * Math.PI;
        spin.add(spoke);
      }
      hub.add(spin);

      // Non-spinning brake caliper attached to hub (steers on front wheels, stationary on rear).
      const caliper = new Mesh(caliperGeo, Caliper);
      caliper.position.set(x > 0 ? 0.05 : -0.05, 0.04, i < 2 ? -0.11 : 0.11);
      hub.add(caliper);

      this.root.add(hub);
      this.wheelHubs.push(hub);
      this.wheelSpins.push(spin);
    }
  }

  /**
   * Non-blocking async upgrade to a Blender .glb coupe matching the node/material contract.
   * Keeps the procedural coupe cleanly if the file is absent or fails to load.
   */
  async upgradeFromGlb(path: string = CAR_LOOK.glbPath): Promise<boolean> {
    const gltf = await loadOptionalGlb(path);
    if (!gltf || this.disposed) {
      if (gltf) disposeSubtreeGeometries(gltf.scene, this.ownedMaterialSet);
      return false;
    }

    const scene = gltf.scene;
    scene.updateMatrixWorld(true);

    // Apply physical materials by contract material name and enable shadows across all meshes.
    const replacedMaterials = new Set<Material>();
    let meshCount = 0;
    scene.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      meshCount++;
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => {
          const mapped = m ? matchCarMaterial(m.name, this.materials) : null;
          if (mapped && mapped !== m) {
            replacedMaterials.add(m);
            return mapped;
          }
          return m;
        });
      } else if (obj.material) {
        const mapped = matchCarMaterial(obj.material.name, this.materials);
        if (mapped && mapped !== obj.material) {
          replacedMaterials.add(obj.material);
          obj.material = mapped;
        }
      }
    });

    if (meshCount === 0) {
      console.warn(`[Autospiel] GLB ${path} contained no meshes, keeping procedural car`);
      disposeSubtreeGeometries(scene, this.ownedMaterialSet);
      return false;
    }

    for (const m of replacedMaterials) {
      if (!this.ownedMaterialSet.has(m)) disposeImportedMaterial(m);
    }

    // Build new wheel hubs [FL, FR, RL, RR] and attach GLB wheels + calipers preserving transforms.
    const r = VEHICLE.wheelRadius;
    const a = VEHICLE.cgToFrontAxle;
    const b = VEHICLE.wheelBase - a;
    const halfTrack = VEHICLE.trackWidth * 0.5;
    const defaultPos: [number, number, number][] = [
      [halfTrack, r, a],
      [-halfTrack, r, a],
      [halfTrack, r, -b],
      [-halfTrack, r, -b],
    ];

    const newHubs: Group[] = [];
    const newSpins: Group[] = [];
    const worldPos = new Vector3();

    for (let i = 0; i < WHEEL_SLOTS.length; i++) {
      const slot = WHEEL_SLOTS[i]!;
      const wheelNode = scene.getObjectByName(`Wheel_${slot}`);
      const caliperNode = scene.getObjectByName(`Caliper_${slot}`);

      const hub = new Group();
      hub.name = `Hub_${slot}`;
      hub.rotation.order = 'YXZ';
      if (wheelNode) {
        wheelNode.getWorldPosition(worldPos);
        hub.position.copy(worldPos);
      } else {
        const [dx, dy, dz] = defaultPos[i]!;
        hub.position.set(dx, dy, dz);
      }
      hub.updateMatrixWorld(true);

      const spin = new Group();
      spin.name = `Spin_${slot}`;
      hub.add(spin);
      spin.updateMatrixWorld(true);

      if (wheelNode) {
        spin.attach(wheelNode);
      }
      if (caliperNode) {
        hub.attach(caliperNode);
      }

      newHubs.push(hub);
      newSpins.push(spin);
    }

    // Collect static body node ("Body") plus any remaining static children from the GLB scene.
    const newBodyRoot = new Group();
    newBodyRoot.name = 'GlbBody';
    newBodyRoot.updateMatrixWorld(true);
    const namedBody = scene.getObjectByName('Body');
    if (namedBody) {
      newBodyRoot.attach(namedBody);
    }
    while (scene.children.length > 0) {
      const child = scene.children[0]!;
      newBodyRoot.attach(child);
    }

    // Clear and dispose procedural meshes now that the GLB hierarchy is ready.
    this.clearCurrentCarMeshes();

    this.body.add(newBodyRoot);
    for (let i = 0; i < newHubs.length; i++) {
      const hub = newHubs[i]!;
      this.root.add(hub);
      this.wheelHubs.push(hub);
      this.wheelSpins.push(newSpins[i]!);
    }

    this.modelSource = 'glb';
    console.info(`[Autospiel] upgraded hero car to GLB (${path}, ${meshCount} meshes)`);

    if (this.lastState) {
      this.sync(this.lastState);
    }
    return true;
  }

  private clearCurrentCarMeshes(): void {
    disposeSubtreeGeometries(this.body, this.ownedMaterialSet);
    this.body.clear();
    for (const hub of this.wheelHubs) {
      disposeSubtreeGeometries(hub, this.ownedMaterialSet);
      this.root.remove(hub);
    }
    this.wheelHubs.length = 0;
    this.wheelSpins.length = 0;
  }

  sync(state: VehicleState): void {
    this.lastState = state;
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = state.yaw;
    this.root.rotation.x = state.roadPitch;

    // Suspension weight-transfer pitch (positive = nose dive) & roll on the body only.
    this.body.rotation.x = state.pitch;
    this.body.rotation.z = state.roll;

    for (let i = 0; i < this.wheelHubs.length; i++) {
      const hub = this.wheelHubs[i]!;
      const spin = this.wheelSpins[i]!;
      if (i < 2) hub.rotation.y = state.steerAngle;
      spin.rotation.x = state.wheelSpin;
    }

    this.materials.TailLight.emissiveIntensity =
      CAR_LOOK.tailIdleEmissive + state.brakeLight * CAR_LOOK.tailBrakeEmissive;
  }

  dispose(): void {
    this.disposed = true;
    this.clearCurrentCarMeshes();
    this.contactShadow.geometry.dispose();
    (this.contactShadow.material as Material).dispose();
    this.contactShadowTex.dispose();
    for (const m of this.ownedMaterialSet) {
      m.dispose();
    }
  }
}
