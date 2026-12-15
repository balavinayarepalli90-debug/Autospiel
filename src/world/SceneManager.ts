import {
  ACESFilmicToneMapping,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  FogExp2,
  FrontSide,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PCFSoftShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Camera,
  type Texture,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import {
  PERF,
  QUALITY,
  SKY,
  WORLD,
  type QualityPreset,
} from '../physics/vehicleConfig';
import { PostFX } from './PostFX';

function hashCloud(i: number, j: number, seed: number): number {
  let h = (i * 374761393 + j * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/**
 * Generates a soft volumetric-looking cumulus cloud billboard texture:
 * sunlit warm-white top puffs over soft neutral-grey undersides, zero streaks or hard edges.
 */
function createCloudTexture(seed: number): CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for procedural cloud texture');

  ctx.clearRect(0, 0, w, h);

  // Soft shaded base puffs (cool-warm neutral underside)
  const basePuffs = 12;
  for (let i = 0; i < basePuffs; i++) {
    const t = i / (basePuffs - 1);
    const px = w * (0.2 + t * 0.6 + (hashCloud(i, 1, seed) - 0.5) * 0.1);
    const py = h * (0.58 + (hashCloud(i, 2, seed) - 0.5) * 0.08);
    const rx = w * (0.11 + hashCloud(i, 3, seed) * 0.09);
    const ry = h * (0.14 + hashCloud(i, 4, seed) * 0.1);

    ctx.save();
    ctx.translate(px, py);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0, 'rgba(176, 182, 192, 0.52)');
    g.addColorStop(0.55, 'rgba(184, 188, 196, 0.24)');
    g.addColorStop(1, 'rgba(184, 188, 196, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Mid body puffs (soft natural off-white)
  const midPuffs = 16;
  for (let i = 0; i < midPuffs; i++) {
    const t = i / (midPuffs - 1);
    const arch = Math.sin(t * Math.PI);
    const px = w * (0.18 + t * 0.64 + (hashCloud(i, 5, seed) - 0.5) * 0.09);
    const py = h * (0.52 - arch * 0.14 + (hashCloud(i, 6, seed) - 0.5) * 0.08);
    const r = h * (0.17 + arch * 0.11 + hashCloud(i, 7, seed) * 0.07);

    const g = ctx.createRadialGradient(px, py - r * 0.18, r * 0.08, px, py, r);
    g.addColorStop(0, 'rgba(246, 241, 232, 0.62)');
    g.addColorStop(0.5, 'rgba(235, 231, 224, 0.3)');
    g.addColorStop(1, 'rgba(235, 231, 224, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sunlit crown highlights (warm golden-white upper lobes)
  const topPuffs = 11;
  for (let i = 0; i < topPuffs; i++) {
    const t = (i + 0.5) / topPuffs;
    const arch = Math.sin(t * Math.PI);
    const px = w * (0.24 + t * 0.52 + (hashCloud(i, 8, seed) - 0.5) * 0.08);
    const py = h * (0.44 - arch * 0.16 + (hashCloud(i, 9, seed) - 0.5) * 0.06);
    const r = h * (0.14 + arch * 0.09 + hashCloud(i, 10, seed) * 0.05);

    const g = ctx.createRadialGradient(px, py - r * 0.25, r * 0.05, px, py, r);
    g.addColorStop(0, 'rgba(255, 250, 240, 0.72)');
    g.addColorStop(0.55, 'rgba(250, 244, 234, 0.28)');
    g.addColorStop(1, 'rgba(250, 244, 234, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft radial edge feather to guarantee zero rectangular billboard borders.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(1, h / w);
  const mask = ctx.createRadialGradient(0, 0, w * 0.18, 0, 0, w * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.7, 'rgba(255,255,255,0.85)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.globalCompositeOperation = 'source-over';

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface CloudBillboard {
  mesh: Mesh;
  angle: number;
  radius: number;
  altitude: number;
  angularSpeed: number;
}

export class SceneManager {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  readonly sun: DirectionalLight;

  private readonly sunDir: Vector3;
  private readonly lightSpaceRight = new Vector3();
  private readonly lightSpaceUp = new Vector3();
  private readonly tmp = new Vector3();
  private envDispose: (() => void) | null = null;
  private proceduralSky: Sky | null = null;
  private readonly cloudGroup = new Group();
  private readonly clouds: CloudBillboard[] = [];
  private readonly cloudTextures: CanvasTexture[] = [];
  private readonly cloudDisposables: { dispose(): void }[] = [];

  private postFX: PostFX | null = null;
  private quality: QualityPreset;
  private shadowMapSize: number;
  pixelRatio: number;
  private lowCount = 0;
  private highCount = 0;

  constructor(
    canvas: HTMLCanvasElement,
    quality: QualityPreset = QUALITY.presets[QUALITY.defaultPreset],
  ) {
    this.quality = quality;
    this.shadowMapSize = quality.shadowMapSize;

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false, // PostFX handles edge AA (FXAA) on offscreen composer targets
      powerPreference: 'high-performance',
    });
    this.pixelRatio = Math.min(window.devicePixelRatio, quality.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = WORLD.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;

    this.scene.background = new Color(WORLD.fogColor);
    this.scene.fog = new FogExp2(WORLD.fogColor, WORLD.fogDensity);

    const hemi = new HemisphereLight(WORLD.hemiSky, WORLD.hemiGround, WORLD.hemiIntensity);
    this.scene.add(hemi);

    const phi = MathUtils.degToRad(90 - SKY.sunElevationDeg);
    const theta = MathUtils.degToRad(SKY.sunAzimuthDeg);
    this.sunDir = new Vector3().setFromSphericalCoords(1, phi, theta).normalize();

    this.sun = new DirectionalLight(WORLD.sunColor, WORLD.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    const cam = this.sun.shadow.camera;
    cam.near = 1;
    cam.far = WORLD.shadowDistance * 2;
    cam.left = -WORLD.shadowHalfExtent;
    cam.right = WORLD.shadowHalfExtent;
    cam.top = WORLD.shadowHalfExtent;
    cam.bottom = -WORLD.shadowHalfExtent;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = WORLD.shadowBias;
    this.sun.shadow.normalBias = WORLD.shadowNormalBias;
    this.sun.shadow.radius = WORLD.shadowRadius;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // Light-space basis for texel snapping.
    this.lightSpaceRight.crossVectors(new Vector3(0, 1, 0), this.sunDir).normalize();
    this.lightSpaceUp.crossVectors(this.sunDir, this.lightSpaceRight).normalize();

    this.buildClouds();
  }

  /** Attach EffectComposer post-processing pipeline once the camera is constructed. */
  initPostFX(camera: Camera): void {
    this.postFX?.dispose();
    this.postFX = new PostFX(
      this.renderer,
      this.scene,
      camera,
      window.innerWidth,
      window.innerHeight,
      this.pixelRatio,
      this.quality,
    );
  }

  private configureSkyMesh(sky: Sky, scale: number): void {
    sky.scale.setScalar(scale);
    const u = sky.material.uniforms;
    if (u['turbidity']) u['turbidity'].value = SKY.turbidity;
    if (u['rayleigh']) u['rayleigh'].value = SKY.rayleigh;
    if (u['mieCoefficient']) u['mieCoefficient'].value = SKY.mieCoefficient;
    if (u['mieDirectionalG']) u['mieDirectionalG'].value = SKY.mieDirectionalG;
    if (u['sunPosition']) (u['sunPosition'].value as Vector3).copy(this.sunDir);
  }

  /**
   * Analytical Preetham Sky dome + PMREM environment baked directly from the Sky scene
   * (with matte ground bounce below the horizon for realistic vehicle flank reflections).
   */
  applyProceduralSky(): void {
    this.envDispose?.();
    this.disposeProceduralSky();

    const sky = new Sky();
    this.configureSkyMesh(sky, SKY.skyScale);
    sky.frustumCulled = false;
    sky.userData.skipAO = true;
    this.scene.add(sky);
    this.scene.background = null;
    this.proceduralSky = sky;

    // Temporary scene containing matching Sky + ground bounce disc for PMREM IBL generation.
    const envScene = new Scene();
    const envSky = new Sky();
    this.configureSkyMesh(envSky, SKY.envSkyScale);
    envScene.add(envSky);

    const groundGeo = new CircleGeometry(SKY.envSkyScale * 0.45, 32);
    const groundMat = new MeshBasicMaterial({ color: WORLD.skyGround });
    const groundDisc = new Mesh(groundGeo, groundMat);
    groundDisc.rotation.x = -Math.PI / 2;
    groundDisc.position.y = -2;
    envScene.add(groundDisc);

    const pmrem = new PMREMGenerator(this.renderer);
    const rt = pmrem.fromScene(envScene, SKY.envBlur);
    pmrem.dispose();
    envSky.geometry.dispose();
    envSky.material.dispose();
    groundGeo.dispose();
    groundMat.dispose();

    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = WORLD.envIntensity;
    this.envDispose = () => rt.dispose();
  }

  /**
   * Equirect sky file (when public/textures/sky_horizon.jpg is present on disk):
   * preferred as scene background + PMREM image-based lighting.
   */
  applySkyTexture(tex: Texture): void {
    this.envDispose?.();
    this.disposeProceduralSky();
    this.scene.background = tex;
    const pmrem = new PMREMGenerator(this.renderer);
    const rt = pmrem.fromEquirectangular(tex);
    pmrem.dispose();
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = WORLD.envIntensity;
    this.envDispose = () => rt.dispose();
  }

  private disposeProceduralSky(): void {
    if (!this.proceduralSky) return;
    this.scene.remove(this.proceduralSky);
    this.proceduralSky.geometry.dispose();
    this.proceduralSky.material.dispose();
    this.proceduralSky = null;
  }

  /** Build soft volumetric-looking cumulus cloud billboards around the coastal sky dome. */
  private buildClouds(): void {
    this.cloudGroup.userData.skipAO = true;
    const texA = createCloudTexture(17);
    const texB = createCloudTexture(43);
    this.cloudTextures.push(texA, texB);

    const geo = new PlaneGeometry(1, 1);
    const matA = new MeshBasicMaterial({
      map: texA,
      transparent: true,
      opacity: SKY.cloudOpacity,
      depthWrite: false,
      fog: true,
      side: FrontSide,
    });
    const matB = new MeshBasicMaterial({
      map: texB,
      transparent: true,
      opacity: SKY.cloudOpacity * 0.92,
      depthWrite: false,
      fog: true,
      side: FrontSide,
    });
    this.cloudDisposables.push(geo, matA, matB);

    for (let i = 0; i < SKY.cloudCount; i++) {
      const baseAngle = (i / SKY.cloudCount) * Math.PI * 2;
      const jitterAngle = (hashCloud(i, 1, 71) - 0.5) * (Math.PI * 2 / SKY.cloudCount) * 0.65;
      const angle = baseAngle + jitterAngle;
      const radius =
        SKY.cloudRadiusMin + hashCloud(i, 2, 71) * (SKY.cloudRadiusMax - SKY.cloudRadiusMin);
      const altitude =
        SKY.cloudAltMin + hashCloud(i, 3, 71) * (SKY.cloudAltMax - SKY.cloudAltMin);
      const width =
        SKY.cloudWidthMin + hashCloud(i, 4, 71) * (SKY.cloudWidthMax - SKY.cloudWidthMin);
      const height = width * (SKY.cloudHeightRatio + hashCloud(i, 5, 71) * 0.12);

      const mesh = new Mesh(geo, i % 2 === 0 ? matA : matB);
      mesh.scale.set(width, height, 1);
      mesh.userData.skipAO = true;
      mesh.frustumCulled = false;
      this.cloudGroup.add(mesh);

      this.clouds.push({
        mesh,
        angle,
        radius,
        altitude,
        angularSpeed: (SKY.cloudDriftSpeed * (0.7 + hashCloud(i, 6, 71) * 0.6)) / radius,
      });
    }

    this.scene.add(this.cloudGroup);
    this.updateSky(0, this.tmp.set(0, 0, 0));
  }

  /** Keep sky dome centred on camera and drift/orient cumulus billboards cleanly (zero alloc). */
  updateSky(dt: number, cameraPos: Vector3): void {
    if (this.proceduralSky) {
      this.proceduralSky.position.set(cameraPos.x, 0, cameraPos.z);
    }

    const cx = cameraPos.x;
    const cz = cameraPos.z;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i]!;
      c.angle += c.angularSpeed * dt;
      const px = cx + Math.cos(c.angle) * c.radius;
      const pz = cz + Math.sin(c.angle) * c.radius;
      c.mesh.position.set(px, c.altitude, pz);
      // Cylindrical Y-axis billboarding faces the camera cleanly without horizon tilt.
      c.mesh.rotation.set(0, Math.atan2(cx - px, cz - pz), 0);
    }
  }

  /** Switch quality preset cleanly at runtime (shadow map size, PostFX passes, pixel ratio cap). */
  setQuality(preset: QualityPreset): void {
    this.quality = preset;

    if (this.shadowMapSize !== preset.shadowMapSize) {
      this.shadowMapSize = preset.shadowMapSize;
      this.sun.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }

    const ceiling = Math.min(window.devicePixelRatio, preset.maxPixelRatio);
    if (this.pixelRatio > ceiling) {
      this.applyPixelRatio(ceiling);
    }

    this.postFX?.setQuality(preset);
  }

  /**
   * Shadow frustum follows the focus point, snapped to whole shadow texels in light space
   * so shadow edges do not crawl or saw-tooth as the car moves.
   */
  followShadows(focus: Vector3): void {
    const texel = (WORLD.shadowHalfExtent * 2) / this.shadowMapSize;
    const r = focus.dot(this.lightSpaceRight);
    const u = focus.dot(this.lightSpaceUp);
    const sr = Math.round(r / texel) * texel - r;
    const su = Math.round(u / texel) * texel - u;
    this.tmp.copy(focus).addScaledVector(this.lightSpaceRight, sr).addScaledVector(this.lightSpaceUp, su);
    this.sun.target.position.copy(this.tmp);
    this.sun.position.copy(this.tmp).addScaledVector(this.sunDir, WORLD.shadowDistance);
    this.sun.target.updateMatrixWorld();
  }

  private applyPixelRatio(next: number): void {
    this.pixelRatio = next;
    this.renderer.setPixelRatio(next);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.postFX?.setPixelRatio(next);
  }

  /** Called once per 1 s FPS window: step the render resolution down/up to hold frame pacing. */
  adaptResolution(fps: number): void {
    const ceiling = Math.min(window.devicePixelRatio, this.quality.maxPixelRatio);
    if (fps < PERF.lowFps) {
      this.lowCount++;
      this.highCount = 0;
    } else if (fps > PERF.highFps) {
      this.highCount++;
      this.lowCount = 0;
    } else {
      this.lowCount = 0;
      this.highCount = 0;
    }
    let next = this.pixelRatio;
    if (this.lowCount >= PERF.lowWindows) {
      next = Math.max(PERF.minPixelRatio, this.pixelRatio - PERF.pixelRatioStep);
      this.lowCount = 0;
    } else if (this.highCount >= PERF.highWindows) {
      next = Math.min(ceiling, this.pixelRatio + PERF.pixelRatioStep);
      this.highCount = 0;
    }
    if (next !== this.pixelRatio) {
      this.applyPixelRatio(next);
    }
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.postFX?.setSize(width, height);
  }

  render(camera: Camera, dt?: number): void {
    if (this.postFX) {
      this.postFX.render(dt);
    } else {
      this.renderer.render(this.scene, camera);
    }
  }

  dispose(): void {
    this.postFX?.dispose();
    this.postFX = null;
    this.envDispose?.();
    this.envDispose = null;
    this.disposeProceduralSky();
    for (const d of this.cloudDisposables) d.dispose();
    for (const t of this.cloudTextures) t.dispose();
    this.scene.remove(this.cloudGroup);
    this.scene.environment = null;
    this.scene.background = null;
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    this.renderer.dispose();
  }
}
