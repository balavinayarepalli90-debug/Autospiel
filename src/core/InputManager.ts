export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  reset: boolean;
  mute: boolean;
  qualityToggle: boolean;
  manualMode: boolean;
}

export class InputManager {
  private keys = new Set<string>();
  private edgeUp = false;
  private edgeDown = false;
  private edgeReset = false;
  private edgeMute = false;
  private edgeQuality = false;
  manualMode = false;

  readonly state: InputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    shiftUp: false,
    shiftDown: false,
    reset: false,
    mute: false,
    qualityToggle: false,
    manualMode: false,
  };

  constructor(target: HTMLElement | Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
  }

  dispose(target: HTMLElement | Window = window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
  }

  private onKeyDown = (e: Event): void => {
    const ke = e as KeyboardEvent;
    if (ke.repeat) return;
    const k = ke.code;
    this.keys.add(k);

    if (k === 'ShiftLeft' || k === 'ShiftRight' || k === 'KeyE') {
      this.edgeUp = true;
      this.manualMode = true;
    }
    if (k === 'ControlLeft' || k === 'ControlRight' || k === 'KeyQ') {
      this.edgeDown = true;
      this.manualMode = true;
    }
    if (k === 'KeyR') this.edgeReset = true;
    if (k === 'KeyM') this.edgeMute = true;
    if (k === 'KeyO') this.edgeQuality = true;

    // prevent page scroll on arrows/space when focused on game
    if (
      k === 'Space' ||
      k === 'ArrowUp' ||
      k === 'ArrowDown' ||
      k === 'ArrowLeft' ||
      k === 'ArrowRight'
    ) {
      ke.preventDefault();
    }
  };

  private onKeyUp = (e: Event): void => {
    const ke = e as KeyboardEvent;
    this.keys.delete(ke.code);
  };

  update(): InputState {
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');

    this.state.throttle = up ? 1 : 0;
    this.state.brake = down ? 1 : 0;
    this.state.steer = (left ? -1 : 0) + (right ? 1 : 0);
    this.state.handbrake = this.keys.has('Space');
    this.state.shiftUp = this.edgeUp;
    this.state.shiftDown = this.edgeDown;
    this.state.reset = this.edgeReset;
    this.state.mute = this.edgeMute;
    this.state.qualityToggle = this.edgeQuality;
    this.state.manualMode = this.manualMode;

    this.edgeUp = false;
    this.edgeDown = false;
    this.edgeReset = false;
    this.edgeMute = false;
    this.edgeQuality = false;

    return this.state;
  }
}
