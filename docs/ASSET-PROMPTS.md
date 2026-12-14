# Asset Generation Prompts

Use these exact prompts in **Google Flow** and **Google AI Studio** image generation. Save outputs to the paths below. The game loads them when present and falls back to procedural textures when missing.

Visual bible: golden-hour or crisp daylight coastal & mountain tarmac. Physically grounded materials. **No** neon, cyberpunk glow, purple/cyan gradients, or sci-fi UI.

---

## 1. Sky / Horizon Environment Map

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/sky_golden_hour.jpg` |
| **Resolution** | 2048 × 1024 (equirectangular 2:1) |
| **Tiling** | None — used as environment / background map |
| **Tool** | Google Flow or AI Studio |

**Prompt:**

```
Photorealistic equirectangular 360-degree sky and horizon panorama, late golden hour on a Mediterranean coastal mountain highway. Warm amber sun low on the western horizon, soft peach and pale blue sky gradient, distant sea haze, faint cirrus. Natural photographic look, no fantasy colors, no neon, no lens flare stickers, no UI. Soft volumetric atmospheric depth toward the horizon. Flat lighting reference suitable as a game skybox, 2:1 aspect ratio.
```

**Negative notes:** neon, cyberpunk, purple haze, lens flares as stickers, oversaturated sunset cartoon.

---

## 2. Tileable Asphalt Road Albedo

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/asphalt_albedo.png` |
| **Resolution** | 1024 × 1024 |
| **Tiling** | Seamless tile; UV scale ~0.08–0.12 m⁻¹ on road mesh |
| **Tool** | Google AI Studio |

**Prompt:**

```
Seamless tileable weathered asphalt road surface texture top-down orthographic, photorealistic. Fine aggregate grain, subtle tar patches, light tire polishing in center band, warm grey-brown asphalt under golden hour light. No lane markings, no cracks larger than pebble scale, no logos. Flat albedo PBR map look, even lighting, seamless edges on all four sides, 1024x1024.
```

---

## 3. Tileable Asphalt Roughness (optional companion)

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/asphalt_roughness.png` |
| **Resolution** | 1024 × 1024 |
| **Tiling** | Same UV as albedo |
| **Tool** | Google AI Studio |

**Prompt:**

```
Seamless tileable greyscale PBR roughness map matching weathered asphalt. Mid-grey overall (rough aggregate), slightly darker polished tire tracks, no color, no specular highlights baked in, seamless edges, 1024x1024.
```

---

## 4. Shoulder Gravel / Dirt Albedo

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/gravel_albedo.png` |
| **Resolution** | 1024 × 1024 |
| **Tiling** | Seamless; UV scale ~0.15 m⁻¹ on shoulder strips |
| **Tool** | Google AI Studio |

**Prompt:**

```
Seamless tileable dusty gravel and packed dirt road shoulder texture, top-down orthographic, photorealistic. Mixed pebble aggregate, light dry dust, warm ochre and grey stones, coastal mountain roadside look under daylight. No vegetation clumps larger than a few pixels, no tire tracks forming a pattern that would repeat obviously. Seamless edges, 1024x1024 albedo.
```

---

## 5. Lighting Mood Frame — Coastal Sweeper

| Field | Value |
| --- | --- |
| **Target file** | `docs/moodboard/mood_coastal_sweeper.jpg` |
| **Resolution** | 1920 × 1080 |
| **Tiling** | Reference only |
| **Tool** | Google Flow |

**Prompt:**

```
Cinematic still of a sports coupe on a two-lane coastal mountain tarmac road, long sweeper turn with steel guardrail, ocean far below, golden hour sunlight, long soft shadows, clearcoat car paint catching warm light, weathered asphalt grain visible, atmospheric haze in valleys. Photoreal Forza Horizon style open-road photography. No HUD, no neon, no cyberpunk, no purple grading.
```

---

## 6. Lighting Mood Frame — Mountain Crest

| Field | Value |
| --- | --- |
| **Target file** | `docs/moodboard/mood_mountain_crest.jpg` |
| **Resolution** | 1920 × 1080 |
| **Tiling** | Reference only |
| **Tool** | Google Flow |

**Prompt:**

```
Cinematic still of a performance car cresting a mountain tarmac road at golden hour, elevation climb, rocky roadside, distant ridgelines in warm haze, directional sun from camera-left, realistic PBR materials, asphalt aggregate detail, galvanized guardrail. Photoreal open-road racing mood board. No neon grids, no glowing lines, no sci-fi UI.
```

---

## 7. HUD Icon — Tach Needle / Skill Mark

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/hud_skill_mark.png` |
| **Resolution** | 256 × 256 (transparent PNG) |
| **Tiling** | None |
| **Tool** | Google AI Studio |

**Prompt:**

```
Minimal editorial HUD icon on transparent background: simple warm amber geometric chevron mark suggesting skill chain multiplier for a racing game. Flat vector style, single accent color #C9843A, no glow, no glassmorphism, no neon outline, centered, 256x256 PNG with alpha.
```

---

## 8. Distance Board Decal (optional Phase 3+)

| Field | Value |
| --- | --- |
| **Target file** | `public/textures/decal_brake_300.png` |
| **Resolution** | 512 × 256 |
| **Tiling** | None — applied as decal |
| **Tool** | Google AI Studio |

**Prompt:**

```
Photoreal racing brake distance board face reading "300", white numerals on dark blue rectangular panel with thin white border, slightly weathered, orthographic flat, no perspective, 512x256, transparent outside the board.
```

Repeat for `decal_brake_200.png` and `decal_brake_100.png` with numerals 200 and 100.

---

## Pipeline notes

1. Drop generated files into the paths above (create folders if needed).
2. `src/assets/textureManifest.ts` lists expected keys/paths.
3. `src/assets/AssetLoader.ts` attempts to load each file; on failure it builds a procedural CanvasTexture substitute so CI and first-run always work.
4. Prefer sRGB for albedo/sky; linear/non-color for roughness maps when imported.
