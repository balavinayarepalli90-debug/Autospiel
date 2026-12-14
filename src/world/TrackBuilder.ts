import {
  BufferGeometry,
  CatmullRomCurve3,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Vector3,
  type Texture,
} from 'three';
import { TRACK } from '../physics/vehicleConfig';

export function buildCoastalSpline(): CatmullRomCurve3 {
  // Scenic loop: long coastal straight → sweepers → mountain climb → descent
  const pts: Vector3[] = [
    new Vector3(0, 0, -40),
    new Vector3(0, 0, 40),
    new Vector3(8, 0.5, 110),
    new Vector3(40, 1.5, 170),
    new Vector3(100, 3, 200),
    new Vector3(160, 5, 180),
    new Vector3(200, 7, 120),
    new Vector3(210, 9, 40),
    new Vector3(190, 10, -30),
    new Vector3(140, 8, -80),
    new Vector3(70, 5, -110),
    new Vector3(10, 2, -120),
    new Vector3(-50, 1, -100),
    new Vector3(-90, 0.5, -50),
    new Vector3(-70, 0, 0),
    new Vector3(-30, 0, -20),
  ];
  return new CatmullRomCurve3(pts, true, 'catmullrom', 0.25);
}

function buildRibbon(
  curve: CatmullRomCurve3,
  halfWidth: number,
  segments: number,
  yOffset: number,
  camber = 0.02,
): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const length = curve.getLength();

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    const n = new Vector3(-t.z, 0, t.x).normalize();
    const up = new Vector3(0, 1, 0);
    // mild camber: outer edge lower
    const left = p.clone().addScaledVector(n, -halfWidth);
    const right = p.clone().addScaledVector(n, halfWidth);
    left.y += yOffset + camber;
    right.y += yOffset - camber;
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
    normals.push(up.x, up.y, up.z, up.x, up.y, up.z);
    const v = (u * length) * 0.1;
    uvs.push(0, v, 1, v);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildGuardrail(curve: CatmullRomCurve3, side: 1 | -1, segments: number): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const offset = TRACK.guardrailOffset;
  const h0 = 0.35;
  const h1 = 0.95;

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    const n = new Vector3(-t.z, 0, t.x).normalize();
    const base = p.clone().addScaledVector(n, side * offset);
    positions.push(base.x, base.y + h0, base.z);
    positions.push(base.x, base.y + h1, base.z);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class TrackBuilder {
  readonly group = new Group();
  readonly curve: CatmullRomCurve3;

  constructor(
    asphaltMap: Texture,
    asphaltRough: Texture,
    gravelMap: Texture,
  ) {
    this.curve = buildCoastalSpline();
    const segs = 280;

    asphaltMap.repeat.set(1, 40);
    asphaltRough.repeat.set(1, 40);
    gravelMap.repeat.set(1, 50);

    const roadMat = new MeshStandardMaterial({
      map: asphaltMap,
      roughnessMap: asphaltRough,
      roughness: 0.94,
      metalness: 0.04,
      color: 0xffffff,
    });
    const shoulderMat = new MeshStandardMaterial({
      map: gravelMap,
      roughness: 0.97,
      metalness: 0.0,
      color: 0xffffff,
    });
    const railMat = new MeshStandardMaterial({
      color: 0x9aa3a8,
      metalness: 0.82,
      roughness: 0.32,
      side: DoubleSide,
    });
    const terrainMat = new MeshStandardMaterial({
      color: 0x4e5d3f,
      roughness: 0.96,
      metalness: 0.0,
    });
    const waterMat = new MeshStandardMaterial({
      color: 0x4a6d78,
      roughness: 0.25,
      metalness: 0.35,
    });

    const road = new Mesh(
      buildRibbon(this.curve, TRACK.roadHalfWidth, segs, TRACK.roadSurfaceOffset, TRACK.roadCamber),
      roadMat,
    );
    road.receiveShadow = true;
    this.group.add(road);

    const shoulder = new Mesh(
      buildRibbon(
        this.curve,
        TRACK.roadHalfWidth + TRACK.shoulderWidth,
        segs,
        TRACK.shoulderSurfaceOffset,
        TRACK.shoulderCamber,
      ),
      shoulderMat,
    );
    shoulder.receiveShadow = true;
    this.group.add(shoulder);

    const leftRail = new Mesh(buildGuardrail(this.curve, -1, segs), railMat);
    const rightRail = new Mesh(buildGuardrail(this.curve, 1, segs), railMat);
    leftRail.castShadow = true;
    rightRail.castShadow = true;
    this.group.add(leftRail, rightRail);

    const terrain = new Mesh(buildRibbon(this.curve, 48, 96, -1.2, 0), terrainMat);
    terrain.receiveShadow = true;
    this.group.add(terrain);

    const water = new Mesh(new PlaneGeometry(520, 520), waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(40, -2.4, 40);
    this.group.add(water);

    const lineMat = new MeshStandardMaterial({
      color: 0xe8e0d0,
      roughness: 0.65,
      metalness: 0.0,
    });
    const center = new Mesh(buildRibbon(this.curve, 0.09, segs, 0.06, 0), lineMat);
    this.group.add(center);
  }
}
