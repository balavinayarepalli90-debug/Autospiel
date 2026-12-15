import { loadGameTextures } from './assets/AssetLoader';
import { GameEngine } from './core/GameEngine';

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas');
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('#game-canvas missing');
  }

  const { textures, sources } = await loadGameTextures();
  console.info('[Autospiel] texture sources', sources);
  (window as unknown as { __TEXTURE_SOURCES__: typeof sources }).__TEXTURE_SOURCES__ = sources;

  const engine = new GameEngine(canvas, textures, sources);
  // Expose for Playwright stress harness
  (window as unknown as { __AUTOSPIEL__: GameEngine }).__AUTOSPIEL__ = engine;

  engine.start();

  const bootEl = document.getElementById('boot');
  if (bootEl) {
    bootEl.classList.add('hidden');
    window.setTimeout(() => bootEl.remove(), 500);
  }

  canvas.focus();
}

boot().catch((err: unknown) => {
  console.error('[Autospiel] boot failed', err);
  const bootEl = document.getElementById('boot');
  if (bootEl) {
    bootEl.innerHTML = `<div><h1>Boot Error</h1><p>${String(err)}</p></div>`;
  }
});
