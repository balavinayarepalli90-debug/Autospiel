import {
  Camera,
  Object3D,
  Scene,
  Vector2,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { POSTFX, type QualityPreset } from '../physics/vehicleConfig';

/**
 * Half-resolution GTAOPass that skips non-occluding objects (sky, clouds, water,
 * transparent particles, contact shadow) during its internal depth/normal pass.
 */
class HalfResGTAOPass extends GTAOPass {
  private readonly resolutionScale: number;
  private readonly hiddenCache: Object3D[] = [];

  constructor(scene: Scene, camera: Camera, width: number, height: number, resolutionScale: number) {
    const scaledW = Math.max(1, Math.floor(width * resolutionScale));
    const scaledH = Math.max(1, Math.floor(height * resolutionScale));
    super(scene, camera, scaledW, scaledH);
    this.resolutionScale = resolutionScale;
  }

  override setSize(width: number, height: number): void {
    const scaledW = Math.max(1, Math.floor(width * this.resolutionScale));
    const scaledH = Math.max(1, Math.floor(height * this.resolutionScale));
    super.setSize(scaledW, scaledH);
  }

  private readonly hideSkipAo = (obj: Object3D): void => {
    if (obj.visible && obj.userData.skipAO === true) {
      obj.visible = false;
      this.hiddenCache.push(obj);
    }
  };

  override render(
    renderer: WebGLRenderer,
    writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget,
    deltaTime?: number,
    maskActive?: boolean,
  ): void {
    this.hiddenCache.length = 0;
    this.scene.traverse(this.hideSkipAo);
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime ?? 0, maskActive ?? false);
    } finally {
      for (let i = 0; i < this.hiddenCache.length; i++) {
        this.hiddenCache[i]!.visible = true;
      }
      this.hiddenCache.length = 0;
    }
  }
}

/**
 * Physically grounded post-processing pipeline:
 * RenderPass (linear HDR) -> Half-res GTAO (high only) -> High-threshold Bloom (high only)
 * -> OutputPass (ACES Filmic + sRGB) -> FXAA.
 */
export class PostFX {
  readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly aoPass: HalfResGTAOPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly fxaaPass: FXAAPass;
  private width: number;
  private height: number;
  private pixelRatio: number;

  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
    pixelRatio: number,
    quality: QualityPreset,
  ) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;

    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.width, this.height);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    const effW = Math.max(1, Math.floor(this.width * pixelRatio));
    const effH = Math.max(1, Math.floor(this.height * pixelRatio));

    this.aoPass = new HalfResGTAOPass(scene, camera, effW, effH, POSTFX.aoResolutionScale);
    this.aoPass.output = GTAOPass.OUTPUT.Default;
    this.aoPass.blendIntensity = POSTFX.aoBlendIntensity;
    this.aoPass.updateGtaoMaterial({
      radius: POSTFX.aoRadius,
      distanceExponent: POSTFX.aoDistanceExponent,
      thickness: POSTFX.aoThickness,
      distanceFallOff: POSTFX.aoDistanceFallOff,
      scale: POSTFX.aoScale,
      samples: POSTFX.aoSamples,
      screenSpaceRadius: false,
    });
    this.aoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: POSTFX.aoDenoiseRadius,
      radiusExponent: 2,
      rings: POSTFX.aoDenoiseRings,
      samples: POSTFX.aoDenoiseSamples,
    });
    this.composer.addPass(this.aoPass);

    this.bloomPass = new UnrealBloomPass(
      new Vector2(effW, effH),
      POSTFX.bloomStrength,
      POSTFX.bloomRadius,
      POSTFX.bloomThreshold,
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.fxaaPass = new FXAAPass();
    this.composer.addPass(this.fxaaPass);

    // Ensure every pass matches current dimensions & half-res AO scaling.
    this.composer.setSize(this.width, this.height);
    this.setQuality(quality);
  }

  setQuality(preset: QualityPreset): void {
    this.aoPass.enabled = preset.ssao;
    this.bloomPass.enabled = preset.bloom;
    this.fxaaPass.enabled = preset.aa;
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.composer.setSize(this.width, this.height);
  }

  setPixelRatio(pixelRatio: number): void {
    this.pixelRatio = pixelRatio;
    this.composer.setPixelRatio(this.pixelRatio);
  }

  render(dt?: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.renderPass.dispose();
    this.aoPass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.fxaaPass.dispose();
    this.composer.dispose();
  }
}
