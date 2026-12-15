import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFSoftShadowMap,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { PERF, WORLD } from '../physics/vehicleConfig';

export class SceneManager {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  readonly sun: DirectionalLight;
  private readonly sunDir: Vector3;
  private readonly lightSpaceRight = new Vector3();
  private readonly lightSpaceUp = new Vector3();
  private readonly tmp = new Vector3();
  private envDispose: (() => void) | null = null;
  pixelRatio: number;
  private lowCount = 0;
  private highCount = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.pixelRatio = Math.min(window.devicePixelRatio, PERF.maxPixelRatio);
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

    const d = WORLD.sunDirection;
    this.sunDir = new Vector3(d.x, d.y, d.z).normalize();
    this.sun = new DirectionalLight(WORLD.sunColor, WORLD.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(WORLD.shadowMapSize, WORLD.shadowMapSize);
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
  }

  /** Equirect sky as background + PMREM image-based lighting for paint, rails and water. */
  applySkyTexture(tex: Texture): void {
    this.envDispose?.();
    this.scene.background = tex;
    const pmrem = new PMREMGenerator(this.renderer);
    const rt = pmrem.fromEquirectangular(tex);
    pmrem.dispose();
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = WORLD.envIntensity;
    this.envDispose = () => rt.dispose();
  }

  /**
   * Shadow frustum follows the focus point, snapped to whole shadow texels in light space
   * so shadow edges do not crawl or saw-tooth as the car moves.
   */
  followShadows(focus: Vector3): void {
    const texel = (WORLD.shadowHalfExtent * 2) / WORLD.shadowMapSize;
    const r = focus.dot(this.lightSpaceRight);
    const u = focus.dot(this.lightSpaceUp);
    const sr = Math.round(r / texel) * texel - r;
    const su = Math.round(u / texel) * texel - u;
    this.tmp.copy(focus).addScaledVector(this.lightSpaceRight, sr).addScaledVector(this.lightSpaceUp, su);
    this.sun.target.position.copy(this.tmp);
    this.sun.position.copy(this.tmp).addScaledVector(this.sunDir, WORLD.shadowDistance);
    this.sun.target.updateMatrixWorld();
  }

  /** Called once per 1 s FPS window: step the render resolution down/up to hold frame pacing. */
  adaptResolution(fps: number): void {
    const ceiling = Math.min(window.devicePixelRatio, PERF.maxPixelRatio);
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
      this.pixelRatio = next;
      this.renderer.setPixelRatio(next);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
  }

  render(camera: Parameters<WebGLRenderer['render']>[1]): void {
    this.renderer.render(this.scene, camera);
  }

  dispose(): void {
    this.envDispose?.();
    this.envDispose = null;
    this.scene.environment = null;
    this.scene.background = null;
    this.renderer.dispose();
  }
}
