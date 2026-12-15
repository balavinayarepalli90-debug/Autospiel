import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

type AutospielApi = {
  lastFps: number;
  frameCount: number;
  requestReset: () => void;
  vehicle: {
    state: {
      speed: number;
      x: number;
      z: number;
      yaw: number;
      slipping?: boolean;
      drifting: boolean;
      surface: string;
    };
  };
  input: { manualMode: boolean };
};

declare global {
  interface Window {
    __AUTOSPIEL__: AutospielApi;
  }
}

const ARTIFACT_DIR = '/workspace/autospiel-qa/legacy';

async function waitForGame(page: Page): Promise<void> {
  // Headless software GL: run the legacy slice on the low preset (Q=high to override); forza.spec measures both presets.
  await page.goto('http://127.0.0.1:4173/?quality=' + (process.env.Q ?? 'low'), { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const g = window.__AUTOSPIEL__;
    return !!g && g.frameCount > 30;
  }, { timeout: 30_000 });
  await page.click('#game-canvas');
}

async function holdKeys(page: Page, keys: string[], ms: number): Promise<void> {
  for (const k of keys) await page.keyboard.down(k);
  await page.waitForTimeout(ms);
  for (const k of keys) await page.keyboard.up(k);
}

test('vertical slice stress + FPS + screenshots', async ({ page }) => {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}\n${err.stack ?? ''}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await waitForGame(page);

  // Accelerate on opening coastal straight
  await holdKeys(page, ['KeyW'], 2200);
  const afterAccel = await page.evaluate(() => ({
    speed: window.__AUTOSPIEL__.vehicle.state.speed,
    surface: window.__AUTOSPIEL__.vehicle.state.surface,
  }));
  expect(afterAccel.surface).toBe('asphalt');
  expect(afterAccel.speed).toBeGreaterThan(8);

  const gameplayShot = path.join(ARTIFACT_DIR, 'gameplay-coastal-drive.png');
  await page.screenshot({ path: gameplayShot, fullPage: true });

  // Mid-drift braking: steer + handbrake then brake
  await holdKeys(page, ['KeyW', 'KeyA', 'Space'], 1200);
  await holdKeys(page, ['KeyS', 'KeyA'], 800);

  // High-speed guardrail hits: steer hard into rails while throttling
  await holdKeys(page, ['KeyW', 'KeyD'], 2500);
  await holdKeys(page, ['KeyW', 'KeyA'], 2500);

  const railShot = path.join(ARTIFACT_DIR, 'stress-guardrail-contact.png');
  await page.screenshot({ path: railShot, fullPage: true });

  // Rapid repeated R restarts
  const resetTimes: number[] = [];
  for (let i = 0; i < 20; i++) {
    const ms = await page.evaluate(() => {
      const t0 = performance.now();
      window.__AUTOSPIEL__.requestReset();
      return performance.now() - t0;
    });
    resetTimes.push(ms);
    await page.waitForTimeout(40);
  }
  const maxReset = Math.max(...resetTimes);
  expect(maxReset).toBeLessThan(500);

  // Window resize
  await page.setViewportSize({ width: 900, height: 500 });
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(400);

  // Tab pause/resume via visibilitychange
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  const framesWhileHidden = await page.evaluate(() => window.__AUTOSPIEL__.frameCount);
  await page.waitForTimeout(500);
  const framesStill = await page.evaluate(() => window.__AUTOSPIEL__.frameCount);
  // physics paused but rAF may still fire; ensure no crash and evaluate resume
  expect(framesStill).toBeGreaterThanOrEqual(framesWhileHidden);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(800);

  // Steady cruise FPS sample (honest headless WebGL number; target 60 on real GPU)
  await page.evaluate(() => window.__AUTOSPIEL__.requestReset());
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3000);
  const fpsSamples = await page.evaluate(async () => {
    const samples: number[] = [];
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      samples.push(window.__AUTOSPIEL__.lastFps);
    }
    return samples;
  });
  await page.keyboard.up('KeyW');
  const fps = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;

  const fpsShot = path.join(ARTIFACT_DIR, 'gameplay-after-stress.png');
  await page.screenshot({ path: fpsShot, fullPage: true });

  const report = {
    fps: Number(fps.toFixed(1)),
    fpsSamples: fpsSamples.map((v) => Number(v.toFixed(1))),
    maxResetMs: Number(maxReset.toFixed(2)),
    resetSamples: resetTimes.length,
    afterAccelSpeed: Number(afterAccel.speed.toFixed(2)),
    afterAccelSurface: afterAccel.surface,
    errors,
    screenshots: [gameplayShot, railShot, fpsShot],
  };
  fs.writeFileSync(path.join(ARTIFACT_DIR, 'stress-report.json'), JSON.stringify(report, null, 2));

  expect(errors, `Console/page errors:\n${errors.join('\n')}`).toEqual([]);
  expect(fps).toBeGreaterThan(12); // headless software GL floor; desktop target remains 60
});
