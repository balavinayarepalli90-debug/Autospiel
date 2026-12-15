# Autospiel — Agent Conventions

Shared rules for Cursor, Antigravity, AI Studio, and GrokBot working on this single repository.

## Stack

- **Runtime:** Vite + TypeScript (strict) + Three.js in the browser
- **Forbidden:** Unreal Engine, nested `.git` repos, neon/cyberpunk UI clichés
- **Phase 0–3:** procedural / placeholder meshes only
- **Phase 4 only:** Blender `.glb` under `public/models/`

## Layout

```
AGENTS.md
index.html
docs/BLUEPRINT.md
docs/ASSET-PROMPTS.md
docs/moodboard/
public/textures/   # asphalt, gravel, sky, HUD icons (optional; procedural fallback)
public/models/     # Phase 4 glb only
src/
  main.ts
  assets/          # texture manifest + loader with procedural fallback
  core/            # GameEngine, InputManager, EventBus
  physics/         # vehicleConfig, VehiclePhysics, TrackCollider, CameraRig
  world/           # SceneManager, TrackBuilder, CarView, EffectsPool
  audio/           # SoundEngine
  ui/              # HudController
```

## Engineering invariants

1. **Fixed timestep:** `FIXED_DT = 1/60`, accumulator loop, clamp `dt <= 0.05`.
2. **No magic numbers:** all vehicle / surface / camera tuning lives in `src/physics/vehicleConfig.ts`.
3. **Zero allocations in hot update ticks** where practical; pool skid marks and particles.
4. **Strict TypeScript:** `tsc --noEmit` must pass; never swallow errors in empty `catch`.
5. **Asset pipeline:** load from `public/textures/` when present; otherwise generate procedural textures so the game always runs.
6. **Visual direction:** golden-hour / crisp daylight coastal–mountain tarmac. PBR roughness/metalness, clearcoat paint, aggregate road grain, directional shadows, depth fog. No neon grids, purple/cyan gradients, glassmorphism, or cluttered HUD badges.
7. **Controls:** WASD/arrows, Space handbrake, Shift/Ctrl or Q/E manual shift, R reset (<0.5s), M mute.
8. **Commit hygiene:** one repo only; feature branches; keep `AGENTS.md` current.

## Bug protocol

Reproduce → read `tsc` / build / browser console → fix root cause surgically → verify with Playwright (FPS, stress tests, zero console errors).
