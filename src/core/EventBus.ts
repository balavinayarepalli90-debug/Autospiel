import type { SurfaceId } from '../physics/vehicleConfig';

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type GameEvents = {
  gearShift: {
    gear: number;
    fromGear: number;
    direction: 1 | -1;
    rpm: number;
  };
  throttleLift: {
    rpm: number;
    rpmNorm: number;
    intensity: number;
  };
  driftChain: { multiplier: number; active: boolean };
  surfaceChange: { surface: SurfaceId };
  impact: { speed: number; x: number; y: number; z: number };
  scrape: {
    point: Vec3Like;
    tangent: Vec3Like;
    intensity: number;
  };
  reset: Record<string, never>;
  mute: { muted: boolean };
};

type Handler<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof GameEvents, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(event: K, handler: Handler<GameEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => set!.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      (handler as Handler<GameEvents[K]>)(payload);
    }
  }
}
