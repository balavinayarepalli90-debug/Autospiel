import { AUDIO } from '../physics/vehicleConfig';
import type { VehicleState } from '../physics/VehiclePhysics';

/** Procedural Web Audio: engine harmonics, tire screech, wind rush */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private tireGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private engineOsc: OscillatorNode[] = [];
  private tireOsc: OscillatorNode | null = null;
  private windNoise: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  muted = false;
  private started = false;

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
    if (!this.ctx || !this.engineGain || !this.tireGain || !this.windGain) return;
    const now = this.ctx.currentTime;

    const rpmNorm = (state.rpm - 850) / (7200 - 850);
    const engineLevel = AUDIO.engineGain * (0.25 + state.throttle * 0.75 + rpmNorm * 0.35);
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : engineLevel, now, 0.05);

    for (let i = 0; i < this.engineOsc.length; i++) {
      const osc = this.engineOsc[i]!;
      const base = 45 + rpmNorm * 140;
      osc.frequency.setTargetAtTime(base * (i + 1) * 0.85, now, 0.04);
    }

    const slip = Math.abs(state.slipAngle);
    const tireLevel =
      slip > 0.08 && state.speed > 10
        ? AUDIO.tireGain * Math.min(1, (slip - 0.08) * 4) * Math.min(1, state.speed / 30)
        : 0;
    this.tireGain.gain.setTargetAtTime(this.muted ? 0 : tireLevel, now, 0.08);
    if (this.tireOsc) {
      this.tireOsc.frequency.setTargetAtTime(900 + slip * 800 + state.speed * 4, now, 0.05);
    }

    const windLevel = AUDIO.windGain * Math.min(1, (state.speed / 55) ** 2);
    this.windGain.gain.setTargetAtTime(this.muted ? 0 : windLevel, now, 0.1);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(400 + state.speed * 12, now, 0.1);
    }
  }

  private buildGraph(): void {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = AUDIO.masterGain;
    this.master.connect(ctx.destination);

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);

    this.tireGain = ctx.createGain();
    this.tireGain.gain.value = 0;
    this.tireGain.connect(this.master);

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windGain.connect(this.master);
  }

  private startSources(): void {
    const ctx = this.ctx!;
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sawtooth' : 'square';
      const g = ctx.createGain();
      g.gain.value = 0.22 / (i + 1);
      osc.connect(g);
      g.connect(this.engineGain!);
      osc.start();
      this.engineOsc.push(osc);
    }

    this.tireOsc = ctx.createOscillator();
    this.tireOsc.type = 'sawtooth';
    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1200;
    tireFilter.Q.value = 4;
    this.tireOsc.connect(tireFilter);
    tireFilter.connect(this.tireGain!);
    this.tireOsc.start();

    // Soft noise buffer for wind
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.windNoise = ctx.createBufferSource();
    this.windNoise.buffer = buffer;
    this.windNoise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 600;
    this.windNoise.connect(this.windFilter);
    this.windFilter.connect(this.windGain!);
    this.windNoise.start();
  }
}
