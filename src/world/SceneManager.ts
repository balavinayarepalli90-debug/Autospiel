import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFSoftShadowMap,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
  type Texture,
} from 'three';

export class SceneManager {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  readonly sun: DirectionalLight;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;

    this.scene.background = new Color(0xb8a078);
    this.scene.fog = new FogExp2(0xc4b090, 0.0045);

    const hemi = new HemisphereLight(0xf0d8b0, 0x3a4a35, 0.55);
    this.scene.add(hemi);

    this.sun = new DirectionalLight(0xffd2a0, 2.1);
    this.sun.position.set(60, 80, -40);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 260;
    this.sun.shadow.camera.left = -90;
    this.sun.shadow.camera.right = 90;
    this.sun.shadow.camera.top = 90;
    this.sun.shadow.camera.bottom = -90;
    this.sun.shadow.bias = -0.00015;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  applySkyTexture(tex: Texture): void {
    this.scene.background = tex;
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
  }

  render(camera: Parameters<WebGLRenderer['render']>[1]): void {
    this.renderer.render(this.scene, camera);
  }
}
