import { PerspectiveCamera, Vector3 } from 'three';
import {
  CAMERA,
  LOOP,
  QUALITY,
  type QualityPresetId,
} from '../physics/vehicleConfig';
import { VehiclePhysics } from '../physics/VehiclePhysics';
import { TrackCollider } from '../physics/TrackCollider';
import { CameraRig } from '../physics/CameraRig';
import { SceneManager } from '../world/SceneManager';
import { TrackBuilder } from '../world/TrackBuilder';
import { CarView } from '../world/CarView';
import { EffectsPool } from '../world/EffectsPool';
import { SoundEngine } from '../audio/SoundEngine';
import { HudController } from '../ui/HudController';
import { InputManager } from './InputManager';
import { EventBus } from './EventBus';
import type { LoadedTextures } from '../assets/AssetLoader';
import type { TextureKey } from '../assets/textureManifest';

export type TextureSources = Partial<Record<TextureKey, 'file' | 'procedural'>>;

function resolveInitialQuality(): QualityPresetId {
  if (typeof window === 'undefined') return QUALITY.defaultPreset;
  const param = new URLSearchParams(window.location.search).get('quality')?.toLowerCase();
  if (param === 'low' || param === 'high') return param;
  return QUALITY.defaultPreset;
}

export class GameEngine {
  readonly bus = new EventBus();
  readonly input: InputManager;
  readonly sceneManager: SceneManager;
  readonly camera: PerspectiveCamera;
  readonly cameraRig: CameraRig;
  readonly vehicle: VehiclePhysics;
  readonly trackBuilder: TrackBuilder;
  readonly trackCollider: TrackCollider;
  readonly carView: CarView;
  readonly effects: EffectsPool;
  readonly sound: SoundEngine;
  readonly hud: HudController;

  qualityId: QualityPresetId;

  private accumulator = 0;
  private lastTime = 0;
  private running = false;
  private paused = false;
  private raf = 0;
  private lastProgress = 0;
  private resetUntil = 0;
  private readonly sunTarget = new Vector3();

  /** Exposed for automated QA */
  frameCount = 0;
  lastFps = 0;
  private fpsFrames = 0;
  private fpsWindowStart = 0;

  constructor(canvas: HTMLCanvasElement, textures: LoadedTextures, sources?: TextureSources) {
    this.qualityId = resolveInitialQuality();
    const quality = QUALITY.presets[this.qualityId];

    this.input = new InputManager(window);
    this.sceneManager = new SceneManager(canvas, quality);

    // Prefer real public/textures/sky_horizon.jpg file when present; otherwise Preetham Sky + PMREM.
    if (sources?.sky === 'file') {
      this.sceneManager.applySkyTexture(textures.sky);
    } else {
      this.sceneManager.applyProceduralSky();
    }

    this.camera = new PerspectiveCamera(
      CAMERA.baseFov,
      window.innerWidth / Math.max(1, window.innerHeight),
      CAMERA.near,
      CAMERA.far,
    );
    this.cameraRig = new CameraRig(this.camera);
    this.sceneManager.initPostFX(this.camera);

    this.trackBuilder = new TrackBuilder(textures, quality);
    this.sceneManager.scene.add(this.trackBuilder.group);

    this.trackCollider = new TrackCollider(this.trackBuilder.curve, this.bus);
    this.vehicle = new VehiclePhysics(this.bus);
    const spawn = this.trackCollider.spawn;
    this.vehicle.setSpawn(spawn.x, spawn.z, spawn.yaw, spawn.y);
    this.trackCollider.syncVehicleSurface(this.vehicle);

    this.carView = new CarView();
    this.sceneManager.scene.add(this.carView.root);

    this.effects = new EffectsPool(this.bus, (x, z) => this.trackCollider.groundYAt(x, z));
    this.sceneManager.scene.add(this.effects.group);

    this.sound = new SoundEngine(this.bus);
    this.hud = new HudController();

    this.cameraRig.snapTo(this.vehicle.state);
    this.carView.sync(this.vehicle.state);
    this.sceneManager.updateSky(0, this.camera.position);
    this.lastProgress = this.trackCollider.progressAt(this.vehicle.state.x, this.vehicle.state.z);

    // Non-blocking async GLB car upgrade (keeps procedural coupe cleanly if absent or invalid).
    void this.carView.upgradeFromGlb();

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('pointerdown', () => {
      void this.sound.resume();
      canvas.focus();
    });
  }

  /** Switch visual quality preset at runtime ('low' | 'high'). */
  setQuality(nextId: QualityPresetId): void {
    if (this.qualityId === nextId) return;
    this.qualityId = nextId;
    const preset = QUALITY.presets[nextId];
    this.sceneManager.setQuality(preset);
    this.trackBuilder.setQuality(preset);
    console.info(`[Autospiel] quality preset: ${nextId}`);
  }

  cycleQuality(): QualityPresetId {
    const next: QualityPresetId = this.qualityId === 'high' ? 'low' : 'high';
    this.setQuality(next);
    return next;
  }

  start(): void {
    this.running = true;
    this.lastTime = performance.now();
    this.fpsWindowStart = this.lastTime;
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.input.dispose(window);
    this.carView.dispose();
    this.trackBuilder.dispose();
    this.sceneManager.dispose();
  }

  /**
   * Immediate R reset — places the car on the road centre at the nearest track point
   * facing along the spline with zero velocities, well under 0.5 s.
   */
  requestReset(): void {
    const t0 = performance.now();
    const pose = this.trackCollider.nearestCenterPose(
      this.vehicle.state.x,
      this.vehicle.state.z,
    );
    this.vehicle.resetTo(pose.x, pose.z, pose.yaw, pose.y);
    this.trackCollider.syncVehicleSurface(this.vehicle);
    this.effects.reset();
    this.hud.resetTimer();
    this.cameraRig.snapTo(this.vehicle.state);
    this.carView.sync(this.vehicle.state);
    this.sceneManager.updateSky(0, this.camera.position);
    this.lastProgress = this.trackCollider.progressAt(this.vehicle.state.x, this.vehicle.state.z);
    this.accumulator = 0;
    this.resetUntil = performance.now();
    const elapsed = this.resetUntil - t0;
    if (elapsed >= 500) {
      console.error(`Reset exceeded 0.5s budget: ${elapsed.toFixed(1)}ms`);
    }
  }

  /** Reset car back to the initial stage start spawn (helper for debug / QA). */
  resetToSpawn(): void {
    this.vehicle.reset();
    this.trackCollider.syncVehicleSurface(this.vehicle);
    this.effects.reset();
    this.hud.resetTimer();
    this.cameraRig.snapTo(this.vehicle.state);
    this.carView.sync(this.vehicle.state);
    this.sceneManager.updateSky(0, this.camera.position);
    this.lastProgress = this.trackCollider.progressAt(this.vehicle.state.x, this.vehicle.state.z);
    this.accumulator = 0;
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);

    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (this.paused) return;

    dt = Math.min(dt, LOOP.MAX_DT);
    this.accumulator += dt;

    const input = this.input.update();
    if (input.reset) this.requestReset();
    if (input.mute) {
      const muted = this.sound.toggleMute();
      this.bus.emit('mute', { muted });
    }
    if (input.qualityToggle) {
      this.cycleQuality();
    }

    let steps = 0;
    while (this.accumulator >= LOOP.FIXED_DT && steps < LOOP.MAX_SUBSTEPS) {
      this.vehicle.step(LOOP.FIXED_DT, input);
      this.trackCollider.resolve(this.vehicle, LOOP.FIXED_DT);
      // Edge-triggered shift inputs must fire at most once per keypress even across multiple substeps
      input.shiftUp = false;
      input.shiftDown = false;
      this.accumulator -= LOOP.FIXED_DT;
      steps++;
    }

    // Lap detection: crossing start progress downward wrap
    const progress = this.trackCollider.progressAt(this.vehicle.state.x, this.vehicle.state.z);
    if (this.lastProgress > 0.85 && progress < 0.15) {
      this.hud.noteLap();
    }
    this.lastProgress = progress;

    this.cameraRig.update(dt, this.vehicle.state, this.trackCollider);
    this.carView.sync(this.vehicle.state);
    this.effects.update(this.vehicle.state, dt);
    this.sound.update(this.vehicle.state);
    this.hud.update(dt, this.vehicle.state);

    // Texel-snapped shadow frustum centred slightly ahead of the car
    const s = this.vehicle.state;
    this.sunTarget.set(s.x + Math.sin(s.yaw) * 10, s.y, s.z + Math.cos(s.yaw) * 10);
    this.sceneManager.followShadows(this.sunTarget);
    this.sceneManager.updateSky(dt, this.camera.position);
    this.trackBuilder.update(dt);

    this.sceneManager.render(this.camera, dt);

    this.frameCount++;
    this.fpsFrames++;
    if (now - this.fpsWindowStart >= 1000) {
      this.lastFps = (this.fpsFrames * 1000) / (now - this.fpsWindowStart);
      this.sceneManager.adaptResolution(this.lastFps);
      this.fpsFrames = 0;
      this.fpsWindowStart = now;
    }

    void this.resetUntil;
  };

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.cameraRig.resize(w, h);
    this.sceneManager.resize(w, h);
  };

  private onVisibility = (): void => {
    this.paused = document.hidden;
    this.sound.setHidden(document.hidden);
    if (!document.hidden) {
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
  };
}
