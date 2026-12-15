# Moodboard

Reference stills for the coastal and mountain look. They are **not loaded by the game**. Use them to tune the `WORLD` block in `src/physics/vehicleConfig.ts`: sky colours, fog colour and density, sun colour and intensity, hemisphere fill, exposure.

| File | Generate in | Prompt |
|---|---|---|
| `mood_golden_hour_coast.jpg` | Google Flow | see docs/ASSET-PROMPTS.md §9 |
| `mood_overcast_alpine.jpg` | Google Flow | §9 |
| `mood_midday_mediterranean.jpg` | Google Flow | §9 |
| `mood_late_afternoon_haze.jpg` | Google Flow | §9 |

Rules:
- 1920×1080 JPG, natural photographic grading.
- Banned: neon, cyberpunk, synthwave, purple or cyan gradients, glassmorphism, glowing lines, text and watermarks.

How to use a reference:
1. Sample the horizon haze. It becomes `WORLD.fogColor` and `WORLD.skyHaze`.
2. Sample the zenith. It becomes `WORLD.skyZenith`.
3. Sample the sunlit and shadowed ground. They become `WORLD.sunColor` and `WORLD.hemiGround`.
4. Rebuild and compare the in-game screenshot side by side, using `npx playwright test tests/forza.spec.ts`, which writes to /workspace/autospiel-qa/.
