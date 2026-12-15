import { AUDIO, DRIVETRAIN, SURFACE } from '../physics/vehicleConfig';
import type { VehicleState } from '../physics/VehiclePhysics';
import type { EventBus, GameEvents } from '../core/EventBus';

/**
 * Procedural Web Audio synthesizer:
 * - Multi-harmonic engine RPM + load mix
 * - Slip-intensity tire screech
 * - Speed-scaled wind rush + per-wheel surface rumble
 * - Event-driven gear-shift blips, high-RPM throttle-lift exhaust crackles,
 *   guardrail scrapes, and impacts
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private tireGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private rumbleGain: GainNode | null = null;
  private gravelGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private engineOsc: OscillatorNode[] = [];
  private tireOsc: OscillatorNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private lastScrapeTime = -10;
  muted = false;
  private started = false;

  constructor(bus?: EventBus) {
    if (bus) {
      bus.on('gearShift', this.onGearShift);
      bus.on('throttleLift', this.onThrottleLift);
      bus.on('scrape', this.onScrape);
      bus.on('impact', this.onImpact);
    }
  }

  async resume(): Promise<void> {
    if (!this.ctx) this.buildGraph();
    if (this.ctx!.state === 'suspended') {
      await this.ctx!.resume();
    }
    if (!this.started) {
      this.startSources();
      this.started = true;
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master) {
      this.master.gain.value = this.muted ? 0 : AUDIO.masterGain;
    }
    return this.muted;
  }

  update(state: VehicleState): void {
    if (
      !this.ctx ||
      !this.engineGain ||
      !this.tireGain ||
      !this.windGain ||
      !this.rumbleGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;

    const rpmNorm = Math.max(
      0,
      Math.min(
        1,
        (state.rpm - DRIVETRAIN.idleRpm) / (DRIVETRAIN.redlineRpm - DRIVETRAIN.idleRpm),
      ),
    );

    // Engine harmonics modulated by RPM & load
    const engineLevel =
      AUDIO.engineGain *
      (AUDIO.engineIdleLevel +
        state.engineLoad * AUDIO.engineThrottleLevel +
        rpmNorm * AUDIO.engineRpmLevel);
    const limiterDuck = state.revLimiterActive ? AUDIO.revLimiterDuck : 1;
    this.engineGain.gain.setTargetAtTime(
      this.muted ? 0 : engineLevel * limiterDuck,
      now,
      AUDIO.levelSmoothing,
    );

    if (this.engineFilter) {
      // Load opens the exhaust note: bright and raspy on throttle, muffled on lift.
      this.engineFilter.frequency.setTargetAtTime(
        AUDIO.engineFilterBaseHz +
          state.engineLoad * AUDIO.engineFilterLoadHz +
          rpmNorm * AUDIO.engineFilterRpmHz,
        now,
        AUDIO.levelSmoothing,
      );
    }
    const baseHz = AUDIO.engineBaseHz + rpmNorm * AUDIO.engineRangeHz;
    for (let i = 0; i < this.engineOsc.length; i++) {
      const osc = this.engineOsc[i]!;
      osc.frequency.setTargetAtTime(
        baseHz * (i + 1) * AUDIO.engineHarmonicSpread,
        now,
        AUDIO.engineFreqSmoothing,
      );
    }

    // Tire screech driven by tireSlipIntensity (attenuated off tarmac where gravel rumble dominates)
    const ws = state.wheelSurfaces;
    let tarmacShare = 0;
    let roughnessSum = 0;
    let looseShare = 0;
    for (let i = 0; i < 4; i++) {
      const surf = SURFACE[ws[i]!];
      roughnessSum += surf.roughness;
      if (surf.sound === 'tarmac') tarmacShare += 0.25;
      else if (surf.sound === 'dust') {
        tarmacShare += 0.12;
        looseShare += 0.12;
      } else looseShare += 0.25;
    }
    if (this.gravelGain) {
      const crunch =
        AUDIO.gravelGain *
        looseShare *
        Math.min(1, state.speed / AUDIO.rumbleSpeedRef) *
        (0.6 + 0.4 * state.tireSlipIntensity);
      this.gravelGain.gain.setTargetAtTime(this.muted ? 0 : crunch, now, AUDIO.levelSmoothing);
    }
    const avgRoughness = roughnessSum * 0.25;

    const tireLevel =
      AUDIO.tireGain *
      state.tireSlipIntensity *
      tarmacShare *
      Math.min(1, state.speed / AUDIO.tireSpeedRef);
    this.tireGain.gain.setTargetAtTime(this.muted ? 0 : tireLevel, now, AUDIO.levelSmoothing);
    if (this.tireOsc) {
      this.tireOsc.frequency.setTargetAtTime(
        AUDIO.tireBaseHz +
          state.tireSlipIntensity * AUDIO.tireSlipHz +
          state.speed * AUDIO.tireSpeedHz,
        now,
        AUDIO.engineFreqSmoothing,
      );
    }

    // Wind rush
    const windRatio = Math.min(1, state.speed / AUDIO.windSpeedRef);
    const windLevel = AUDIO.windGain * windRatio * windRatio;
    this.windGain.gain.setTargetAtTime(this.muted ? 0 : windLevel, now, AUDIO.levelSmoothing);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(
        AUDIO.windBaseHz + state.speed * AUDIO.windSpeedHz,
        now,
        AUDIO.levelSmoothing,
      );
    }

    // Per-wheel surface rumble (higher over dusty edge & gravel shoulder)
    const rumbleLevel =
      AUDIO.rumbleGain * avgRoughness * Math.min(1, state.speed / AUDIO.rumbleSpeedRef);
    this.rumbleGain.gain.setTargetAtTime(this.muted ? 0 : rumbleLevel, now, AUDIO.levelSmoothing);
    if (this.rumbleFilter) {
      this.rumbleFilter.frequency.setTargetAtTime(
        AUDIO.rumbleBaseHz + state.speed * AUDIO.rumbleSpeedHz,
        now,
        AUDIO.levelSmoothing,
      );
    }
  }

  private readonly onGearShift = (ev: GameEvents['gearShift']): void => {
    if (!this.readyForOneShot()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const startHz = ev.direction > 0 ? AUDIO.engineBaseHz * 2.2 : AUDIO.engineBaseHz * 3.0;
    const endHz = ev.direction > 0 ? AUDIO.engineBaseHz * 1.4 : AUDIO.engineBaseHz * 2.1;
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + DRIVETRAIN.shiftCutTime);
    g.gain.setValueAtTime(AUDIO.shiftBlipGain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + DRIVETRAIN.shiftCutTime);
    osc.connect(g);
    g.connect(this.master!);
    osc.start(now);
    osc.stop(now + DRIVETRAIN.shiftCutTime + 0.01);
  };

  private readonly onThrottleLift = (ev: GameEvents['throttleLift']): void => {
    if (!this.readyForOneShot() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const count = Math.max(1, Math.round(AUDIO.crackleCount * (0.5 + 0.5 * ev.intensity)));
    for (let i = 0; i < count; i++) {
      const t = now + i * AUDIO.crackleSpacing * (0.8 + Math.random() * 0.4);
      this.playNoiseBurst(
        t,
        AUDIO.crackleDuration,
        AUDIO.crackleFilterHz * (0.85 + Math.random() * 0.35),
        'bandpass',
        AUDIO.crackleGain * (0.6 + 0.4 * ev.intensity),
      );
    }
  };

  private readonly onScrape = (ev: GameEvents['scrape']): void => {
    if (!this.readyForOneShot() || !this.noiseBuffer) return;
    const now = this.ctx!.currentTime;
    if (now - this.lastScrapeTime < AUDIO.scrapeMinInterval) return;
    this.lastScrapeTime = now;
    this.playNoiseBurst(
      now,
      AUDIO.scrapeDuration,
      AUDIO.scrapeFilterHz,
      'bandpass',
      AUDIO.scrapeGain * ev.intensity,
    );
  };

  private readonly onImpact = (ev: GameEvents['impact']): void => {
    if (!this.readyForOneShot() || !this.noiseBuffer) return;
    const now = this.ctx!.currentTime;
    const scale = Math.min(1, ev.speed / AUDIO.impactSpeedRef);
    this.playNoiseBurst(
      now,
      AUDIO.impactDuration,
      AUDIO.impactFilterHz,
      'lowpass',
      AUDIO.impactGain * scale,
    );
  };

  private readyForOneShot(): boolean {
    return !this.muted && this.started && !!this.ctx && !!this.master && this.ctx.state === 'running';
  }

  private playNoiseBurst(
    startTime: number,
    duration: number,
    filterHz: number,
    filterType: BiquadFilterType,
    peakGain: number,
  ): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterHz, startTime);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, peakGain), startTime);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master!);
    src.start(startTime, Math.random() * Math.max(0.1, AUDIO.noiseSeconds - duration), duration);
  }

  private buildGraph(): void {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : AUDIO.masterGain;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = AUDIO.compThresholdDb;
    comp.knee.value = AUDIO.compKnee;
    comp.ratio.value = AUDIO.compRatio;
    comp.attack.value = AUDIO.compAttack;
    comp.release.value = AUDIO.compRelease;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = AUDIO.engineFilterBaseHz;
    this.engineFilter.Q.value = AUDIO.engineFilterQ;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);

    this.gravelGain = ctx.createGain();
    this.gravelGain.gain.value = 0;
    this.gravelGain.connect(this.master);

    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0;
    this.tireGain.connect(this.master);

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windGain.connect(this.master);

    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    this.rumbleGain.connect(this.master);
  }

  private startSources(): void {
    const ctx = this.ctx!;
    for (let i = 0; i < AUDIO.engineHarmonics; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sawtooth' : 'square';
      const g = ctx.createGain();
      g.gain.value = AUDIO.engineHarmonicGain / (i + 1);
      osc.connect(g);
      g.connect(this.engineFilter!);
      osc.start();
      this.engineOsc.push(osc);
    }

    this.tireOsc = ctx.createOscillator();
    this.tireOsc.type = 'sawtooth';
    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = AUDIO.tireFilterHz;
    tireFilter.Q.value = AUDIO.tireFilterQ;
    this.tireOsc.connect(tireFilter);
    tireFilter.connect(this.tireGain!);
    this.tireOsc.start();

    // Shared white noise buffer for wind, surface rumble, crackles, scrapes & impacts
    const len = Math.floor(ctx.sampleRate * AUDIO.noiseSeconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    const windNoise = ctx.createBufferSource();
    windNoise.buffer = buffer;
    windNoise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = AUDIO.windBaseHz;
    windNoise.connect(this.windFilter);
    this.windFilter.connect(this.windGain!);
    windNoise.start();

    const rumbleNoise = ctx.createBufferSource();
    rumbleNoise.buffer = buffer;
    rumbleNoise.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = AUDIO.rumbleBaseHz;
    rumbleNoise.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain!);
    rumbleNoise.start();

    const gravelNoise = ctx.createBufferSource();
    gravelNoise.buffer = buffer;
    gravelNoise.loop = true;
    const gravelFilter = ctx.createBiquadFilter();
    gravelFilter.type = 'bandpass';
    gravelFilter.frequency.value = AUDIO.gravelFilterHz;
    gravelFilter.Q.value = AUDIO.gravelFilterQ;
    gravelNoise.connect(gravelFilter);
    gravelFilter.connect(this.gravelGain!);
    gravelNoise.start(0, AUDIO.noiseSeconds * 0.5);
  }

  /** Tab hidden → suspend the audio clock; visible again → resume (only if already unlocked). */
  setHidden(hidden: boolean): void {
    if (!this.ctx) return;
    if (hidden && this.ctx.state === 'running') void this.ctx.suspend();
    else if (!hidden && this.ctx.state === 'suspended' && this.started) void this.ctx.resume();
  }
}
