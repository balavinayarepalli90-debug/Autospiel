# Asset prompts: Google Flow and Google AI Studio

Every texture below is **optional**. `src/assets/AssetLoader.ts` probes each path with a HEAD request. If the file is missing, it uses the procedural canvas fallback (no console errors), so the game always runs. Drop the generated files into `public/textures/` using the **exact filenames** below, then reload the game. `window.__TEXTURE_SOURCES__` shows which maps came from files and which are procedural.

**Tools**
- **Google AI Studio** (Imagen / Nano Banana): use it for the tileable material maps (square, flat, top-down).
- **Google Flow**: use it for the sky panorama and the lighting mood references (cinematic frames). Save the mood refs to `docs/moodboard/`.
- **AI Studio GitHub sync:** commit and push local work before pulling.

**General rules for all maps**
- The camera is orthographic and top-down, with flat, even, overcast lighting. There are no cast shadows, no specular hot-spots and no perspective.
- Every material map must tile seamlessly. After generating, check it in an image editor (Offset by 50%) and fix seams with a heal brush, or ask AI Studio to "make this image seamlessly tileable".
- Colour maps (`*_albedo`, the sky) are sRGB JPG at quality 90. Data maps (`*_normal`, `*_roughness`) are linear. Normal maps use OpenGL convention (green up).
- If AI Studio can't output a normal map directly, generate a greyscale height map with the same prompt plus "greyscale height map, white = high". Then convert it with any height-to-normal tool at strength about 2–4.

Shared negative prompt (append to every prompt):
> Negative prompt: neon, cyberpunk, synthwave, glowing lines, purple or cyan gradients, glassmorphism, lens flare, text, letters, logos, watermark, signature, people, vehicles, cartoon, illustration, CGI plastic look, oversaturated, HDR halos, vignette, perspective distortion

---

## 1. Weathered asphalt: `public/textures/asphalt_albedo.jpg`
- **Tool:** AI Studio. **Resolution:** 2048×2048. **Tiles** every 6 m in game (`WORLD.asphaltTileM`).
- **Prompt:** "Seamless tileable top-down photograph of weathered dark grey asphalt road surface, coarse aggregate with pale grey and light brown stone chips embedded in a dark bitumen binder, subtle sun-faded patches, faint tyre polish, a few thin dark sealant crack repairs, no road markings, flat even overcast light, orthographic, physically based albedo texture, 2048x2048"

## 2. Asphalt roughness: `public/textures/asphalt_roughness.jpg`
- **Tool:** AI Studio, from the albedo. **Resolution:** 1024×1024 greyscale, linear.
- **Prompt:** "Greyscale roughness map matching a weathered asphalt texture: binder mid-light grey (rough), exposed polished stone chips slightly darker (smoother), seamless tileable, no lighting, no shading, flat data map, 1024x1024"

## 3. Asphalt normal: `public/textures/asphalt_normal.jpg`
- **Tool:** AI Studio (height map, then normal). **Resolution:** 2048×2048, linear, OpenGL.
- **Prompt:** "Seamless tileable greyscale height map of coarse asphalt aggregate, raised stone chips white, binder valleys dark, fine grain, no lighting, orthographic, 2048x2048"

## 4. Shoulder gravel: `public/textures/gravel_albedo.jpg` (+ `gravel_normal.jpg`)
- **Tool:** AI Studio. **Resolution:** 2048×2048. **Tiles** every 3 m (`WORLD.gravelTileM`).
- **Prompt:** "Seamless tileable top-down photograph of a dusty road shoulder of compacted crushed limestone gravel and dry tan dirt, angular pebbles 5 to 30 mm, light dust coating, occasional dry grass blade, flat overcast light, orthographic, physically based albedo, 2048x2048"
- **Normal:** run the same prompt with "greyscale height map, pebbles white, dirt dark", then convert.

## 5. Coastal rock and cliff: `public/textures/rock_cliff_albedo.jpg`
- **Tool:** AI Studio. **Resolution:** 2048×2048. It's blended onto steep terrain slopes.
- **Prompt:** "Seamless tileable photograph of weathered coastal sandstone and limestone cliff face, horizontal sediment strata, warm grey and ochre tones, lichen specks, fine cracks, flat diffuse light, no sky, orthographic, physically based albedo, 2048x2048"

## 6. Dry grass and dirt ground: `public/textures/ground_grass_dry_albedo.jpg`
- **Tool:** AI Studio. **Resolution:** 2048×2048. **Tiles** every 9 m. It's multiplied by the terrain vertex colours, so keep it **light and low-contrast**.
- **Prompt:** "Seamless tileable top-down photograph of sparse dry Mediterranean hillside grass and bare light dirt, short sun-bleached straw-coloured grass tufts, small stones, light and low contrast, flat overcast light, orthographic, albedo texture, 2048x2048"

## 7. Coastal water normal: `public/textures/sea_normal.jpg`
- **Tool:** AI Studio (height map, then normal). **Resolution:** 1024×1024, linear. **Tiles** every 14 m and scrolls slowly.
- **Prompt:** "Seamless tileable greyscale height map of a calm open sea surface seen from above, gentle long swell with small wind ripples, soft rounded crests, no foam, no lighting, 1024x1024"

## 8. Sky and horizon panorama: `public/textures/sky_horizon.jpg`
- **Tool:** Google Flow (or AI Studio). **Resolution:** 4096×2048, **equirectangular 2:1**. The horizon sits exactly at mid-height and the sun is about 25° above the horizon. It's used as the background and for image-based lighting.
- **Prompt:** "Equirectangular 360 degree sky panorama, late afternoon over the Mediterranean coast, clear deep blue zenith fading to warm pale haze at the horizon, thin high cirrus streaks, sun 25 degrees above the horizon, soft natural atmospheric scattering, horizon line exactly at half height, lower half plain muted olive grey ground, photographic, 4096x2048"

## 9. Lighting mood references (Flow → `docs/moodboard/`)
1080p stills used only to tune `WORLD` colours (sky, fog, sun and hemisphere values in `src/physics/vehicleConfig.ts`). They are not loaded by the game. See `docs/moodboard/README.md`.
- `mood_golden_hour_coast.jpg`: "Cinematic photograph of a winding two-lane coastal road with steel guardrails above sandstone cliffs and calm sea, golden hour, low warm sun, long soft shadows, light sea haze, a dark red sports coupe in the distance, 35mm lens, natural colour grading, 1920x1080"
- `mood_overcast_alpine.jpg`: "Cinematic photograph of a mountain pass road with galvanised guardrails and gravel shoulders, overcast soft light, low clouds on grey alpine slopes, wet-looking dark asphalt, muted natural colours, 35mm, 1920x1080"
- `mood_midday_mediterranean.jpg`: "Photograph of a sunlit coastal road at midday in southern Europe, high sun, short crisp shadows, dry golden grass hills, deep blue sea, slight heat haze on the asphalt, natural colours, 1920x1080"
- `mood_late_afternoon_haze.jpg`: "Photograph of a long open road through dry hills toward distant blue-grey mountains, late afternoon atmospheric haze, layered silhouettes fading into the sky, warm muted palette, 1920x1080"

## 10. HUD icons (optional, `public/textures/hud/`)
- **Tool:** AI Studio. **Resolution:** 256×256 PNG with transparency. Flat, single colour (#F2EEE6), 2 px-equivalent stroke, no gradients, no glow, no 3D. These are reference art. The HUD stays text-first and uncluttered.
- `icon_gear.png`: "minimal flat line icon of a manual gearbox H-pattern shifter, single off-white colour on transparent background, clean geometric strokes, 256x256"
- `icon_speed.png`: "minimal flat line icon of a speedometer arc with needle, single off-white colour on transparent background, 256x256"
- `icon_timer.png`: "minimal flat line icon of a stopwatch, single off-white colour on transparent background, 256x256"
- `icon_mute.png`: "minimal flat line icon of a speaker with a diagonal slash, single off-white colour on transparent background, 256x256"
