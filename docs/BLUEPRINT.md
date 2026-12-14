     1|AUTONOMOUS GAME-DEV TECHNICAL MANUAL
     2|GrokBot Forza-Style Car Game — Complete Tooling &
     3|Execution Manual
     4|What GrokBot must use, how every tool operates on a single shared GitHub repository, and the exact steps
     5|to build a realistic Forza-style open-road racing experience
     6|Target Genre: Realistic Open-Road / Horizon-Style Sim-Arcade Racer | Runtime: Browser 3D (Vite + TypeScript +
     7|Three.js) | Asset Tool: Blender ( .glb )
     8|This manual defines the complete operational instructions for GrokBot to build a realistic, Forza
     9|Horizon-inspired 3D driving game in the browser. It specifies every tool GrokBot is permitted and
    10|required to use, how all tools collaborate on one single GitHub repository without merge conflicts,
    11|and the exact technical systems—sim-arcade handling, gear ratios, multi-surface physics, golden-
    12|hour PBR visuals, drift/skill chains, and telemetry HUD—needed to capture the Forza feel at a locked
    13|60 FPS .
    14|1. What GrokBot Must Use (And What Is Forbidden)
    15|GrokBot must orchestrate five approved tools connected to one shared repository while strictly
    16|excluding heavy desktop engines that break rapid web iteration:
    17|Tool 	Repo Access Mode What GrokBot Uses It For & How It Operates
    18|1. Cursor 	Direct Local
    19|Checkout
    20|Used whenever code implementation, Three.js scene assembly, PBR
    21|shader wiring, GLTFLoader setup, Web Audio synthesis, HUD styling,
    22|or surgical bug fixes are needed directly on the local Git tree.
    23|2. Google
    24|Antigravity
    25|Local Mode /
    26|Worktree Mode
    27|Autonomous scaffolding, dependency setup, tsc --noEmit /
    28|npm run build verification, and automated headless browser
    29|playtests. Uses New worktree mode whenever running alongside
    30|active Cursor edits.
    31|3. Google AI
    32|Studio
    33|Two-Way GitHub
    34|Sync + Image Gen
    35|Generates custom images/textures (asphalt surface maps,
    36|sky/horizon references, brake/road sign decals, UI icons) saved to
    37|public/assets/ , plus vehicle physics math, gear curves, and
    38|camera architecture via GitHub Pull/Push sync.
    39|4. Google Flow 	Media Export to
    40|public/assets/
    41|Generates realistic golden-hour lighting images, coastal/mountain
    42|road mood frames, material reference sheets, and motion/particle
    43|references saved into docs/moodboard/ and
    44|public/assets/ .
    45|5. Blender
    46|(Phase 4 Only)
    47|Exports .glb to
    48|public/models/
    49|Used selectively after playable physics are locked to model/refine
    50|the realistic hero car chassis, brake calipers, separate
    51|spinning/steering wheels, and key roadside props (guardrails, road
    52|signs, rock formations).
    53|GrokBot Forza-Style Car Game — Complete Tooling & Execution Manual 	Page 1 of 5
    54|
    55|-- 1 of 5 --
    56|
    57|Tool 	Repo Access Mode What GrokBot Uses It For & How It Operates
    58|Unreal Engine
    59|(FORBIDDEN)
    60|Do Not Install or
    61|Use
    62|Excluded completely. Unreal introduces multi-gigabyte binary
    63|.uasset files, slow C++ compiles, and no native web export,
    64|breaking the unified GitHub + AI agent pipeline.
    65|2. Single-Repository Synchronization Rules
    66|All tools operate on one single GitHub repository ( forza-web-racer ). GrokBot must enforce these
    67|four repository hygiene rules so tools never overwrite each other:
    68|1. Isolate Extra Reference Repos: Keep any cloned reference or template GitHub repositories in a
    69|separate sibling directory (e.g., ~/dev/references/ ). Never nest another .git folder inside the
    70|active game repository.
    71|2. Commit AGENTS.md at the Repo Root: Maintain a root AGENTS.md file containing the project
    72|architecture, physics constants, and coding rules so Cursor, Antigravity, Google AI Studio, and
    73|GrokBot read identical instructions automatically.
    74|3. Prevent Parallel File Collisions: Run Cursor in the primary local checkout. Whenever Antigravity
    75|runs autonomous multi-file tasks simultaneously, switch Antigravity to New worktree mode and
    76|merge its verified branch cleanly.
    77|4. Clean Git State Before AI Studio Sync: Always run git status and commit/push local changes
    78|before pulling or pushing via Google AI Studio's two-way GitHub sync.
    79|3. What GrokBot Must Build to Capture the “Forza” Feel
    80|A Forza-style driving game stands apart from basic arcade racers through believable weight transfer,
    81|progressive tire grip, multi-surface roads, natural golden-hour lighting, and rewarding driving
    82|feedback. GrokBot must engineer these six core pillars:
    83|Sim-Arcade Physics with Weight Transfer & 6-Speed Transmission: Build a deterministic 60Hz
    84|physics loop ( FIXED_DT = 1 / 60 ) featuring longitudinal weight shift (nose dive under braking,
    85|rear squat under throttle), speed-sensitive steering lock, a simulated 6-speed gearbox with realistic
    86|RPM climb/upshift drops, and a tunable traction/stability balance so cars feel heavy, planted, and
    87|controllable on a keyboard or gamepad.
    88|Progressive Tire Slip & Multi-Surface Grip: Model lateral tire force with a clear peak grip zone
    89|followed by progressive breakaway—allowing smooth trail-braking into apexes and controllable
    90|power-oversteer drifts with Spacebar handbrake or throttle modulation. Differentiate surface
    91|friction across clean asphalt ( 1.00× grip), painted apex curbs ( 0.95× ), dusty road shoulders
    92|( 0.78× ), and off-road gravel/grass ( 0.62× grip + rolling drag).
    93|Sweeping Open-Road / Scenic Stage Design: Construct a continuous, high-speed coastal and
    94|mountain tarmac route using a smooth 3D spline ( CatmullRomCurve3 ) with realistic road camber
    95|(banking in fast sweepers), elevation climbs and crests, passing zones, galvanized steel
    96|guardrails, braking distance boards ( 300m / 200m / 100m ), and checkpoint gates.
    97|GrokBot Forza-Style Car Game — Complete Tooling & Execution Manual 	Page 2 of 5
    98|
    99|-- 2 of 5 --
   100|
   101|Golden-Hour PBR Visuals & Atmospheric Depth: Avoid flat plastic shading or artificial neon
   102|effects. Use physically based materials ( MeshStandardMaterial / MeshPhysicalMaterial ) with
   103|clearcoat metallic car paint, high-roughness weathered asphalt grain, matte rubber tires, natural
   104|sun shadows ( 2048×2048 soft shadow map), hemisphere sky-ground bounce lighting, and
   105|exponential horizon fog blended into a warm late-afternoon sky dome.
   106|Dynamic Chase Camera & Physical Car Animation: Build a critically damped spring camera rig
   107|with velocity-scaled FOV widening, subtle camera lag under hard acceleration, apex look-ahead
   108|into corners, and micro-shake over gravel shoulders. Animate visible suspension pitch/roll on the
   109|car body, spinning/steering front wheels, glowing red brake lights under deceleration, and pooled
   110|tire skid ribbons plus surface-specific smoke/gravel dust.
   111|Clean Forza-Style Telemetry HUD & Skill Feedback: Display a crisp, minimal HUD in the lower-
   112|right and top corners: analog/digital tachometer arc with gear indicator and KM/H readout,
   113|sector/lap split timer, subtle clean-driving/drift/near-miss skill chain counter, and instant <0.5s
   114|restart on pressing R .
   115|4. Unified Repository Structure
   116|GrokBot must organize the shared GitHub repository into this exact layout:
   117|forza-web-racer/ ├── AGENTS.md # Shared rules & architecture spec read by all AI
   118|tools ├── index.html # Full-viewport canvas shell + clean editorial font ├──
   119|package.json # Vite, TypeScript, Three.js, ESLint ├── tsconfig.json # Strict
   120|TypeScript configuration ├── docs/ │ └── moodboard/ # Google Flow golden-hour
   121|lighting & material references ├── public/ │ └── models/ # Phase 4 Blender .glb
   122|assets (hero_car.glb, wheels.glb, props.glb) └── src/ ├── main.ts # Entry
   123|bootstrap, resize handler, visibility pause guard ├── config/ │ └── tuning.ts #
   124|Gear ratios, torque curve, grip/slip, surface & camera constants ├── core/ │ ├──
   125|GameEngine.ts # Fixed 60Hz accumulator loop, state machine & instant R-reset │ ├──
   126|InputManager.ts # WASD / Arrow keys, Space handbrake, Shift nitro/surge, Gamepad │
   127|└── EventBus.ts # Typed events for gear shifts, drift chains, surface & impacts
   128|├── physics/ │ ├── VehiclePhysics.ts # Weight transfer, 6-speed RPM/torque,
   129|lateral slip & surface drag │ ├── TrackCollider.ts # Spline road projection,
   130|surface zone detection & rail deflection │ └── CameraRig.ts # Damped chase cam,
   131|apex look-ahead, speed FOV & surface shake ├── world/ │ ├── SceneManager.ts #
   132|Three.js WebGLRenderer, ACESFilmic tone mapping, sun & fog │ ├── TrackBuilder.ts #
   133|Cambered asphalt spline, curbs, shoulders, guardrails & terrain │ ├── CarView.ts #
   134|Blender .glb loader (with procedural fallback), wheels & suspension │ └──
   135|EffectsPool.ts # Ring-buffer skid ribbons, tire smoke, gravel dust & brake glow
   136|├── audio/ │ └── SoundEngine.ts # Web Audio multi-harmonic engine RPM, gear
   137|blowoff, tire & gravel SFX └── ui/ └── HudController.ts # Tachometer, gear/KMH
   138|readout, split timer, skill chain & overlays
   139|5. Step-by-Step Execution Roadmap for GrokBot
   140|Step 1: Repo Alignment, AGENTS.md & Spec Lock
   141|Tools: GrokBot + Antigravity + Google AI Studio | Deliverable: Clean repo + AGENTS.md +
   142|src/config/tuning.ts .
   143|GrokBot Forza-Style Car Game — Complete Tooling & Execution Manual 	Page 3 of 5
   144|
   145|-- 3 of 5 --
   146|
   147|Verify that the active repository is clean, isolated from any reference repos, and contains
   148|AGENTS.md with all engineering constraints ( 60Hz fixed timestep, zero allocations inside update
   149|ticks, strict TypeScript, no Unreal Engine, Blender deferred to Step 5).
   150|Use Google AI Studio to generate src/config/tuning.ts containing realistic 6-speed gear
   151|ratios, torque curve, weight-transfer coefficients, surface friction multipliers, and spring camera
   152|parameters.
   153|Step 2: Golden-Hour Visuals, Images & Material Bible
   154|Tools: Google AI Studio + Google Flow + GrokBot | Deliverable: Images & textures in docs/moodboard/ and
   155|public/assets/ + PBR lighting constants.
   156|Use Google AI Studio and Google Flow to generate realistic coastal/mountain golden-hour
   157|reference images, sky/horizon backdrops, weathered asphalt/curb textures, and distance braking
   158|sign decals ( 300m / 200m / 100m ), saving all outputs into docs/moodboard/ and
   159|public/assets/ .
   160|Translate those visual references into exact Three.js lighting and material values in
   161|SceneManager.ts (using Cursor as needed): ACESFilmicToneMapping , warm directional sunlight
   162|with 2048×2048 soft shadows, sky-ground hemisphere fill, exponential distance fog, and realistic
   163|roughness/metalness values.
   164|Step 3: Sim-Arcade Physics, Gearbox & Camera Prototype
   165|Tools: Google AI Studio + Cursor | Deliverable: Weighty, driftable driving model verified on a test track.
   166|Implement VehiclePhysics.ts with longitudinal weight transfer, 6-speed automatic/manual
   167|RPM calculation, progressive lateral tire grip vs. slip angle, and off-tarmac shoulder drag.
   168|Implement CameraRig.ts so the chase camera leans smoothly into corners, widens FOV cleanly
   169|above 140 KM/H , and transmits subtle road/gravel vibration without nausea.
   170|Step 4: Scenic Open-Road Stage, HUD & Audio Vertical Slice
   171|Tools: Cursor + Antigravity | Deliverable: Full playable loop with placeholder car mesh at 60 FPS .
   172|Build TrackBuilder.ts with a sweeping coastal/mountain asphalt route, banking turns, painted
   173|apex curbs, gravel shoulders, steel guardrails with smooth tangent deflection, distance braking
   174|signs, and sector checkpoints.
   175|Build HudController.ts (tachometer, gear, KM/H , sector/lap timer, skill chain, instant R restart)
   176|and SoundEngine.ts (Web Audio engine RPM harmonics, gear shift pops, tire screech, and gravel
   177|crunch).
   178|Step 5: Selective Blender .glb Asset Pass & Visual Polish
   179|Tools: Blender + Cursor | Deliverable: Realistic car and prop .glb models + pooled tire/dust effects.
   180|GrokBot Forza-Style Car Game — Complete Tooling & Execution Manual 	Page 4 of 5
   181|
   182|-- 4 of 5 --
   183|
   184|Model or refine the hero performance car in Blender ( 1 unit = 1 meter , centered pivots,
   185|separate wheel meshes, clearcoat body material slots) plus key roadside landmarks, and export
   186|optimized .glb files ( <25k triangles) to public/models/ .
   187|Wire CarView.ts to load the .glb meshes with animated suspension pitch/roll, wheel
   188|rotation/steering, glowing brake lights, and pooled EffectsPool.ts skid marks, tire smoke, and
   189|gravel dust.
   190|Step 6: Automated QA, Stress Testing & Release
   191|Tools: Antigravity + GrokBot | Deliverable: Verified zero-error build and playtest report.
   192|Run npx tsc --noEmit and npm run build via Antigravity, then execute an automated browser
   193|stress test covering full-stage runs, high-speed drifts, gravel run-offs, guardrail scrapes,
   194|pause/resume, and 20 rapid R restarts at a steady 60 FPS .
   195|6. Master Prompt for GrokBot (Copy & Paste)
   196|Paste this prompt into GrokBot to run the unified single-repo Forza build
   197|You are GrokBot, autonomous technical lead building a realistic, Forza Horizon-
   198|inspired 3D open-road racing game in one unified GitHub repository (forza-web-
   199|racer) across Google AI Studio, Google Flow, Cursor, Google Antigravity, and (in
   200|Step 5 only) Blender. TARGET EXPERIENCE (FORZA-STYLE REALISTIC RACER): - Visuals:
   201|Golden-hour coastal and mountain tarmac road with weathered asphalt grain,
   202|clearcoat metallic car paint, matte rubber/steel/rock PBR materials, ACESFilmic
   203|tone mapping, soft directional sun shadows, and layered horizon fog. - Handling:
   204|Weighty sim-arcade physics with braking/throttle weight transfer, simulated 6-
   205|speed gearbox & RPM curve, progressive lateral tire grip vs. controllable drift
   206|slip, and distinct grip/drag across asphalt, apex curbs, and gravel shoulders. -
   207|Camera & Feedback: Spring-damped chase camera with apex look-ahead, speed-scaled
   208|FOV, visible suspension pitch/roll, spinning/steering wheels, glowing brake
   209|lights, pooled rubber skid marks, tire smoke, gravel dust, and Web Audio multi-
   210|harmonic engine/tire/gravel SFX. - HUD: Clean Forza-inspired tachometer + gear +
   211|KM/H cluster, sector/lap timer, subtle drift/clean-driving skill chain, and
   212|instant <0.5s restart on pressing R. SINGLE-REPO & TOOLING RULES (STRICT): 1. All
   213|tools work on the single forza-web-racer repository. Keep any extra cloned repos
   214|outside this folder. Maintain AGENTS.md at the repo root. 2. Use Vite + TypeScript
   215|+ Three.js. Never use Unreal Engine. Build Steps 1–4 with lightweight placeholder
   216|meshes first; use Blender selectively in Step 5 only to export clean .glb assets
   217|(hero_car.glb, wheels.glb, roadside props) into public/models/. 3. Coordinate
   218|tools cleanly: - Google AI Studio & Google Flow: Use both for generating images,
   219|golden-hour lighting boards, sky/horizon references, asphalt/curb textures, and
   220|road sign decals saved in docs/moodboard/ and public/assets/ (and use AI Studio
   221|via GitHub Pull/Push for physics/gearbox/camera architecture). - Cursor: Use
   222|whenever needed for Three.js scene assembly, PBR shader wiring, GLTFLoader setup,
   223|Web Audio synthesis, HUD implementation, and targeted code edits or debugging. -
   224|Google Antigravity: Use (in New worktree mode when parallel to Cursor) for
   225|scaffolding, tsc/build checks, and automated browser QA. 4. Enforce strict
   226|TypeScript, fixed 60Hz physics (FIXED_DT = 1/60), zero object allocations inside
   227|update ticks, ring-buffer particle/skid pools, smooth tangent guardrail deflection
   228|(no snagging), and zero neon/cyberpunk/glassmorphism clichés. Execute Steps 1
   229|through 6 sequentially and report verification results at every step gate. Begin
   230|now with Step 1 and Step 2.
   231|GrokBot Forza-Style Car Game — Complete Tooling & Execution Manual 	Page 5 of 5
   232|
   233|-- 5 of 5 --
   234|
   235|