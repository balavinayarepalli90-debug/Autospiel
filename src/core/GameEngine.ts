import { PerspectiveCamera, Vector3 } from 'three';
import { CAMERA, LOOP } from '../physics/vehicleConfig';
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

  constructor(canvas: HTMLCanvasElement, textures: LoadedTextures) {
    this.input = new InputManager(window);
    this.sceneManager = new SceneManager(canvas);
    this.sceneManager.applySkyTexture(textures.sky);

    this.camera = new PerspectiveCamera(
      CAMERA.baseFov,
      window.innerWidth / Math.max(1, window.innerHeight),
      CAMERA.near,
      CAMERA.far,
    );
    this.cameraRig = new CameraRig(this.camera);

    this.trackBuilder = new TrackBuilder(
      textures.asphaltAlbedo,
      textures.asphaltRoughness,
      textures.gravelAlbedo,
    );
    this.sceneManager.scene.add(this.trackBuilder.group);

    this.trackCollider = new TrackCollider(this.trackBuilder.curve, this.bus);
    this.vehicle = new VehiclePhysics(this.bus);
    const spawn = this.trackCollider.spawn;
    this.vehicle.setSpawn(spawn.x, spawn.z, spawn.yaw, spawn.y);
    this.trackCollider.syncVehicleSurface(this.vehicle);

    this.carView = new CarView();
    this.sceneManager.scene.add(this.carView.root);

    this.effects = new EffectsPool(this.bus);
    this.sceneManager.scene.add(this.effects.group);

    this.sound = new SoundEngine(this.bus);
    this.hud = new HudController();

    this.cameraRig.snapTo(this.vehicle.state);
    this.carView.sync(this.vehicle.state);
    this.lastProgress = this.trackCollider.progressAt(this.vehicle.state.x, this.vehicle.state.z);

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('pointerdown', () => {
      void this.sound.resume();
      canvas.focus();
    });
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

    // Keep sun aimed near car for shadow quality
    this.sunTarget.set(this.vehicle.state.x, this.vehicle.state.y, this.vehicle.state.z);
    this.sceneManager.sun.target.position.copy(this.sunTarget);
    this.sceneManager.sun.position.set(
      this.vehicle.state.x + 60,
      this.vehicle.state.y + 80,
      this.vehicle.state.z - 40,
    );

    this.sceneManager.render(this.camera);

    this.frameCount++;
    this.fpsFrames++;
    if (now - this.fpsWindowStart >= 1000) {
      this.lastFps = (this.fpsFrames * 1000) / (now - this.fpsWindowStart);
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
    if (!document.hidden) {
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
  };
}
