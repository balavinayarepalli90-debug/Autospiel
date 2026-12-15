# Autospiel

Forza Horizon-inspired open-road browser racer. Vite + TypeScript + Three.js.

Golden-hour coastal / mountain tarmac, sim-arcade weight transfer, 6-speed gearbox, progressive drift, spring chase camera, editorial HUD, procedural Web Audio.

## Run locally

```bash
npm install
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173`). Click the canvas once to unlock audio.

```bash
npm run build      # tsc --noEmit + production bundle
npm run preview    # serve dist/
npm run typecheck
```

## Controls

| Input | Action |
| --- | --- |
| W / ↑ | Throttle |
| S / ↓ | Brake |
| A/D or ←/→ | Steer |
| Space | Handbrake |
| Q / Ctrl | Downshift (manual) |
| E / Shift | Upshift (manual) |
| R | Instant reset (<0.5s) |
| M | Mute audio |

Auto gearbox is default until you shift manually once.

## Project layout

See `AGENTS.md` and `docs/BLUEPRINT.md`. Tuning constants live only in `src/physics/vehicleConfig.ts`.

Optional textures: generate via prompts in `docs/ASSET-PROMPTS.md` into `public/textures/`. Missing files fall back to procedural canvases.

## Phase status

- **Phase 0–3:** playable vertical slice with procedural car / track meshes
- **Phase 4:** Blender `.glb` hero car & props (not in this slice)
