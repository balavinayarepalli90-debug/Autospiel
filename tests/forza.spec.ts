import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const QA = process.env.QA_DIR ?? '/workspace/autospiel-qa';
type S = { speed: number; x: number; z: number; yaw: number; drifting: boolean; surface: string; wheelSurfaces: string[]; slipAngle: number; tireSlipIntensity: number; pitch: number; roll: number; gear: number; rpm: number };
const st = (p: Page) => p.evaluate(() => { const s = (window as any).__AUTOSPIEL__.vehicle.state; return { speed: s.speed, x: s.x, z: s.z, yaw: s.yaw, drifting: s.drifting, surface: s.surface, wheelSurfaces: [...s.wheelSurfaces], slipAngle: s.slipAngle, tireSlipIntensity: s.tireSlipIntensity, pitch: s.pitch, roll: s.roll, gear: s.gear, rpm: s.rpm } as S; });
const finite = (s: S) => [s.speed, s.x, s.z, s.yaw, s.pitch, s.roll].every(Number.isFinite);
async function hold(p: Page, keys: string[], ms: number, every = 100) {
  for (const k of keys) await p.keyboard.down(k);
  const samples: S[] = [];
  for (let t = 0; t < ms; t += every) { await p.waitForTimeout(every); samples.push(await st(p)); }
  for (const k of keys) await p.keyboard.up(k);
  return samples;
}
async function reset(p: Page) { await p.evaluate(() => (window as any).__AUTOSPIEL__.requestReset()); await p.waitForTimeout(150); }

test('forza feel stress + screenshots', async ({ page }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(QA, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  // Software-GL headless is ~4x slower at high quality; run scenarios on 'low' (override with Q=high) and measure both presets for FPS.
  const Q = process.env.Q ?? 'low';
  await page.goto('http://127.0.0.1:4173/?quality=' + Q, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => { const g = (window as any).__AUTOSPIEL__; return !!g && g.frameCount > 30; }, { timeout: 30_000 });
  await page.click('#game-canvas');
  const r: Record<string, unknown> = {};
  await page.evaluate(() => {
    const w = window as any;
    w.__scrapes = 0;
    w.__AUTOSPIEL__.bus.on('scrape', () => { w.__scrapes++; });
  });
  r.textureSources = await page.evaluate(() => (window as any).__TEXTURE_SOURCES__ ?? 'n/a');

  // (v) coastal vista near the western cliffs
  await page.evaluate(() => { const g = (window as any).__AUTOSPIEL__; g.vehicle.state.x = -86; g.vehicle.state.z = -40; g.requestReset(); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(QA, 'cliffs_vista.png') });
  // (v2) hero car close-up: freeze the chase rig, place a front-3/4 camera at car height
  await reset(page);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const g = (window as any).__AUTOSPIEL__; const v = g.vehicle.state;
    g.cameraRig.update = () => {};
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    g.camera.position.set(v.x + fx * 4.2 + fz * 3.0, v.y + 1.05, v.z + fz * 4.2 - fx * 3.0);
    g.camera.fov = 40; g.camera.updateProjectionMatrix();
    g.camera.lookAt(v.x + fx * 0.3, v.y + 0.55, v.z + fz * 0.3);
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(QA, 'car_closeup.png') });
  // (v3) spark close-up: rail-contact scrape events at the car's right flank, same frozen camera framing
  await page.evaluate(() => {
    const g = (window as any).__AUTOSPIEL__; const v = g.vehicle.state;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const rx = -fz, rz = fx; // right-hand side
    g.camera.position.set(v.x + rx * 3.2 + fx * 2.2, v.y + 0.9, v.z + rz * 3.2 + fz * 2.2);
    g.camera.lookAt(v.x + rx * 1.0, v.y + 0.35, v.z + rz * 1.0);
    const w = window as any;
    w.__sparkTimer = setInterval(() => {
      g.bus.emit('scrape', { point: { x: v.x + rx * 1.0 + fx * 0.6, y: v.y + 0.45, z: v.z + rz * 1.0 + fz * 0.6 }, tangent: { x: fx, y: 0, z: fz }, intensity: 1.0 });
    }, 30);
  });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(QA, 'sparks_closeup.png') });
  await page.evaluate(() => clearInterval((window as any).__sparkTimer));
  await page.evaluate(() => { const g = (window as any).__AUTOSPIEL__; delete g.cameraRig.update; g.camera.fov = 60; g.camera.updateProjectionMatrix(); });
  await reset(page);
  await page.evaluate(() => { const g = (window as any).__AUTOSPIEL__; g.vehicle.state.x = 0; g.vehicle.state.z = -30; g.requestReset(); });
  await page.waitForTimeout(300);

  // (a) straight at speed
  const acc = await hold(page, ['KeyW'], 6000);
  const top = acc[acc.length - 1];
  await page.keyboard.down('KeyW');
  await page.screenshot({ path: path.join(QA, 'straight_at_speed.png') });
  await page.keyboard.up('KeyW');
  r.straight = { speedMs: top.speed, gear: top.gear, rpm: top.rpm, surface: top.surface, maxPitch: Math.min(...acc.map((s) => s.pitch)) };

  // (b) trail-braking into a corner
  const tb = await hold(page, ['KeyS', 'KeyA'], 1200);
  const yaw0 = top.yaw, yaw1 = tb[tb.length - 1].yaw;
  r.trailBrake = { speedIn: top.speed, speedOut: tb[tb.length - 1].speed, yawChange: yaw1 - yaw0, maxPitch: Math.max(...tb.map((s) => Math.abs(s.pitch))), allFinite: tb.every(finite), surfaceOut: tb[tb.length - 1].surface };

  // (c) long drift
  await reset(page);
  await hold(page, ['KeyW'], 3500);
  const d1 = await hold(page, ['KeyW', 'KeyA', 'Space'], 350, 50);
  const d2 = await hold(page, ['KeyW', 'KeyA'], 500, 50);
  await page.keyboard.down('KeyW'); await page.keyboard.down('KeyD');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(QA, 'mid_drift.png') });
  const d3: S[] = [];
  for (let i = 0; i < 15; i++) { await page.waitForTimeout(100); d3.push(await st(page)); }
  await page.keyboard.up('KeyW'); await page.keyboard.up('KeyD');
  const drift = [...d1, ...d2, ...d3];
  r.drift = { everDrifting: drift.some((s) => s.drifting), driftSamples: drift.filter((s) => s.drifting).length, total: drift.length, maxSlipDeg: Math.max(...drift.map((s) => Math.abs(s.slipAngle))) * 57.3, minSpeed: Math.min(...drift.map((s) => s.speed)), allFinite: drift.every(finite) };

  // (d) shoulder
  await reset(page);
  await hold(page, ['KeyW'], 2500);
  let shoulder: S | null = null; let shot = false;
  for (let i = 0; i < 40 && !shot; i++) {
    const s = (await hold(page, ['KeyW', i % 4 === 0 ? 'KeyD' : 'KeyW'], 100, 100))[0];
    if (s.wheelSurfaces.includes('gravel')) { shoulder = s; await page.keyboard.down('KeyW'); await page.waitForTimeout(250); await page.screenshot({ path: path.join(QA, 'shoulder_dust.png') }); await page.keyboard.up('KeyW'); shot = true; }
  }
  r.shoulder = shoulder ? { wheelSurfaces: shoulder.wheelSurfaces, speed: shoulder.speed } : 'never reached gravel';

  // (e) guardrail at speed
  await reset(page);
  await hold(page, ['KeyW'], 4000);
  const scrapes0 = await page.evaluate(() => (window as any).__scrapes);
  const g = await hold(page, ['KeyW', 'KeyD'], 1400, 100);
  // keep throttle and screenshot while still in rail contact so sparks are in frame
  await page.keyboard.down('KeyW'); await page.keyboard.down('KeyD');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(QA, 'guardrail_sparks.png') });
  await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW');
  const scrapes1 = await page.evaluate(() => (window as any).__scrapes);
  const g2 = await hold(page, ['KeyW'], 1000, 100);
  const all = [...g, ...g2];
  r.guardrail = { speedBefore: g[0].speed, minSpeedDuring: Math.min(...all.map((s) => s.speed)), speedAfter: g2[g2.length - 1].speed, allFinite: all.every(finite), surfaces: [...new Set(all.map((s) => s.surface))], scrapeEvents: scrapes1 - scrapes0 };

  // (f) 20 rapid resets
  const rt: number[] = [];
  for (let i = 0; i < 20; i++) { rt.push(await page.evaluate(() => { const t = performance.now(); (window as any).__AUTOSPIEL__.requestReset(); return performance.now() - t; })); await page.waitForTimeout(30); }
  const afterReset = await st(page);
  r.resets = { maxMs: Math.max(...rt), speedAfter: afterReset.speed, surfaceAfter: afterReset.surface };

  // (g) resize
  await page.setViewportSize({ width: 900, height: 500 }); await page.waitForTimeout(400);
  await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(400);
  r.resize = await page.evaluate(() => { const c = document.getElementById('game-canvas') as HTMLCanvasElement; return { w: c.clientWidth, h: c.clientHeight }; });

  // (h) visibilitychange
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(500);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  const f0 = await page.evaluate(() => (window as any).__AUTOSPIEL__.frameCount);
  await page.waitForTimeout(800);
  const f1 = await page.evaluate(() => (window as any).__AUTOSPIEL__.frameCount);
  r.visibility = { framesAfterResume: f1 - f0 };

  // (i) FPS
  await reset(page);
  await page.keyboard.down('KeyW');
  const fps: number[] = [];
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(1000); fps.push(await page.evaluate(() => (window as any).__AUTOSPIEL__.lastFps)); }
  await page.keyboard.up('KeyW');
  r.fps = { avg: fps.reduce((a, b) => a + b, 0) / fps.length, samples: fps };
  const other = Q === 'low' ? 'high' : 'low';
  await page.evaluate((q) => (window as any).__AUTOSPIEL__.setQuality(q), other);
  await reset(page);
  await page.keyboard.down('KeyW');
  const fps2: number[] = [];
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(1000); fps2.push(await page.evaluate(() => (window as any).__AUTOSPIEL__.lastFps)); }
  await page.keyboard.up('KeyW');
  r.fpsByQuality = { [Q]: r.fps, [other]: { avg: fps2.reduce((a, b) => a + b, 0) / fps2.length, samples: fps2 } };
  r.errors = errors;
  fs.writeFileSync(path.join(QA, 'forza-report.json'), JSON.stringify(r, null, 2));
  console.log(JSON.stringify(r));

  expect(errors).toEqual([]);
  expect(rt.every((t) => t < 500)).toBe(true);
  expect(f1 - f0).toBeGreaterThan(0);
  expect(all.every(finite)).toBe(true);
});
