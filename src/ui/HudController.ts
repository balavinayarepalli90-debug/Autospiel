import type { VehicleState } from '../physics/VehiclePhysics';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const whole = Math.floor(s);
  const ms = Math.floor((s - whole) * 1000);
  return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export class HudController {
  private readonly kmh: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly time: HTMLElement;
  private sectorTime = 0;
  private bestSector = Infinity;

  constructor(root: HTMLElement = document.getElementById('hud')!) {
    this.kmh = root.querySelector('#hud-kmh')!;
    this.gear = root.querySelector('#hud-gear')!;
    this.time = root.querySelector('#hud-time')!;
  }

  resetTimer(): void {
    this.sectorTime = 0;
  }

  noteLap(): void {
    if (this.sectorTime > 1 && this.sectorTime < this.bestSector) {
      this.bestSector = this.sectorTime;
    }
    this.sectorTime = 0;
  }

  update(dt: number, state: VehicleState): void {
    this.sectorTime += dt;
    const kmh = Math.round(state.speed * 3.6);
    this.kmh.textContent = String(kmh);
    const gearLabel = state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : String(state.gear);
    this.gear.textContent = `${gearLabel} · ${Math.round(state.rpm)} rpm`;
    this.time.textContent = formatTime(this.sectorTime);
  }
}
