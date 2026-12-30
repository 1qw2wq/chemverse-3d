# ChemVerse 3D — Build Progress Log

## Roadmap Status
- [x] **Phase 1:** Project Scaffold, Core Schemas, 3D Lab Bench & Base Fluid Shader
- [x] **Phase 2:** Scientific Simulation Engine (Web Worker) & Reagent Seeder
- [x] **Phase 3:** 3D Lab Interactions, In-Liquid Diffusion, Smoke Physics & Fancy VFX
- [x] **Phase 4:** Triggered 3D Slow-Mo Replay Studio, Live Telemetry & Molecule Viewer
- [x] **Phase 5:** Electrochemistry, Bio-Lab & 3D Mini-Electronics Sandbox
- [x] **Phase 6:** Curriculum Hub (AP / IB / A-Level) & 3D Asset Pipeline Tools
- [x] **Phase 7:** Offline-First PWA, IndexedDB Persistence & Performance Polish

---

## Verified Build & Test Outputs (All Gates Passed)

### 1. TypeScript Strict Check
- `npx tsc --noEmit` -> **exit 0 (0 errors)**
- `npx tsc --noEmit -p tsconfig.app.json` -> **exit 0 (0 errors)**
- `npx tsc --noEmit -p tsconfig.node.json` -> **exit 0 (0 errors)**

### 2. Vitest Automated Test Suite (`npx vitest run`)
- `Test Files  4 passed (4)`
- `Tests       53 passed (53)` (`Duration 3.74s`)
  - `src/tests/chemistry.test.ts` — **25/25 passed**
  - `src/tests/electro-bio-circuits.test.ts` — **18/18 passed**
  - `src/tests/curriculum.test.ts` — **6/6 passed**
  - `src/tests/replay.test.ts` — **4/4 passed**

### 3. CLI Tool Validation
- `npx tsx tools/seed-reagents.ts --dry-run` -> **exit 0** (`total=311`, `existing=130`, `added=181`, seed bank `284` compounds)
- `npx tsx tools/fetch-online-models.ts --dry-run` -> **exit 0** (`manifest has 10 models`, optimizer configured with `@gltf-transform/cli` Draco/WebP)
- `python -m py_compile tools/blenderkit-to-glb.py` -> **exit 0**

### 4. Production & PWA Build (`npm run build`)
- `tsc -b && vite build` -> **exit 0** (`3340 modules transformed`, `built in 18.99s`)
- Generated PWA artifacts:
  - `dist/manifest.webmanifest` (`0.70 kB`, `display: "standalone"`)
  - `dist/registerSW.js` (`0.13 kB`)
  - `dist/sw.js` (`generateSW`, `precache 27 entries`, `16502.64 KiB`, 20 unique cached URLs)
  - `dist/workbox-835c8c05.js`
  - `dist/assets/worker-Bopxm-o5.js` (`111.45 kB`, ES Web Worker)
  - `dist/wasm/RDKit_minimal.js` & `dist/wasm/RDKit_minimal.wasm`
  - `dist/icons/{icon-192,icon-512,icon-maskable-192,icon-maskable-512}.png`
  - `dist/models/manifest.json`

### 5. Real Browser Verification (Headless Chromium + SwiftShader WebGL)
- **Console errors:** `0`
- **Page exceptions:** `0`
- **WebGL / GLSL shader errors:** `0`
- **Titration diffusion plumes:** Verified visually (`Swirl Close-Up` shows pink pH tendrils, burette drops, stir bar, fixed-size screen-space badge).
- **Heavy fog cascade:** Verified visually (`Dry Ice Heavy Fog` `-10.0°C` pools CO₂ mist over beaker rim and benchtop with smoke generator).
- **Replay Studio scrubbing & free camera orbit:** Verified (`Rec` -> `Stop` -> `Play` -> scrubbed `4.055s` within `[3.675s, 4.439s]`, `orbitScreenshotChanged: true`).
- **Galvanic cell lights 3D LED:** Verified visually (`Zn(-)` / `Cu(+)` cell at `1.10 V`, `11.0 mA`, DMM reading `1.10 V`, breadboard switch closed lighting 3D LED at `74%`, gel electrophoresis tank alongside, zero stray bubbles).
- **PWA Service Worker & offline reload:** Verified (`swState: "activated"`, `manifestOk: true`, `controllerActive: true`, offline reload returned `readyState: "complete"`, `hasCanvas: true`, `hasHUD: true`, `offlineFailedRequests: []`).

---

## Realistic Solution Color & Non-Shiny Matte/Optical Pass (Verified)
Per user feedback (*"the color of the solution need to be as realistic as possble and the effect need to be the same too do not have they be shiny or all"*):
- **Optical & Shader Realism (`@scene-vfx`):**
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Switched to Beer-Lambert optical absorption (`exp(-...)`), suppressed specular (`pow(ndoth, 18.0) * 0.04`), reduced Fresnel rim (`0.08`) & top lip (`0.03`), matte precipitate/sediment/frost mask, realistic matte `#0b0e20` Iodine Clock front (zero electric glow), luminescence scaled by lighting mode (`0.08x` daylight, `0.55x` dim, `0.95x` UV).
  - `src/scene/glassware/BorosilicateVessel.tsx`: Neutral colorless borosilicate glass (`#f4f7fa`, `opacity: 0.13`, `roughness: 0.12`, `clearcoat: 0.15`, `envMapIntensity: 0.38`), muted rolled rim, removed `toneMapped={false}` glare from rings & hotplate coil (`#991b1b`), softened pour stream/shards.
  - `src/scene/equipment/BuretteStand3D.tsx` & `MagneticHotplate3D.tsx`: Eliminated vertical rod white blowout (`metalness: 0.55`, `roughness: 0.45`), clear `#dce7ee` titrant & non-shiny drops, realistic `#c41e68` phenolphthalein plume.
  - `src/scene/LabEnvironment.tsx` & `src/scene/LabScene.tsx`: Softened `<Environment>` (`0.45 / 0.25 / 0.15`), matte epoxy benchtop (`roughness: 0.58`), offset overhead task light, tightened `<Bloom>` (`threshold: 1.45 / 1.25 / 1.10`, `intensity: 0.08 / 0.22 / 0.42`).
  - `src/scene/vfx/`: Zero-emissive matte crystals (`CrystalGrowth3D`), porous matte iodine-ochre foam (`FoamEruption3D`), ambient-lit muted vapor (`VolumetricSmokeSystem`), translucent gas bubbles (`BubblesSystem`), natural `1.35x` sparks (`SparksAndFlameSpectra`).
- **Spectrophotometric Chemistry Colors (`@chem-engine`):**
  - `src/engine/chemistry/colorMixer.ts`: Upgraded to subtractive Beer-Lambert transmittance blending (`τ = -ln(T_linear) * pathScale`, `T = exp(-τ)`) and realistic indicator curves (phenolphthalein `#c41e68`, bromothymol blue, methyl orange).
  - Updated `src/engine/data/reagents.json` (91/130 entries), `src/engine/data/reactionRules.json` (31/40 entries), `gasAndPressure.ts`, `solubilitySolver.ts`, `simulationEngine.ts`, and `src/tests/chemistry.test.ts` assertions.
- **Bench Defaults & UI (`@ui-curriculum`):**
  - Default `lightingMode` changed to `'daylight'` for true wet-lab color clarity on load.
  - Removed fake `emissiveIntensity` from non-luminescent vessels (`PbI₂`, `CuSO₄+Hexane`); hexane layer realistic clear-straw `#e8e4d8` (`0.28`).
  - Toned down Luminol (`#1b3654`, glow `#1d63e6`, `0.45`) and all demo presets; fixed `Hood (Hood)` tab to `Hood`.
- **Re-Verification Results:**
  - `npx tsc --noEmit` -> **exit 0 (0 errors)**
  - `npx vitest run` -> **4/4 files, 53/53 passed** (`Duration 4.44s`)
  - `npm run build` -> **exit 0** (`3340 modules transformed`, `20.12s`, `precache 27 entries`, `16506.73 KiB`)
  - Headless Chromium visual pass (`Daylight Lab`, `Dim Lab`, `Titration Swirl`, `Dry Ice Heavy Fog`, `Luminol UV Darkroom`): **0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**, `hoodTabCheck: false`.

---

## Expanded Catalog, Micro-Animations, Custom Plotting, Mobile Mode & GitHub Pages (Verified)
- **Catalog & Simulation Metrics (`@chem-engine`):**
  - `src/engine/data/reagents.json`: **264 real reagents** (**40 solvents**, **16 indicators**, 60+ aqueous/transition-metal salts & complexes, 30+ playable solids/metals/cryo/gases including `ln2`, `cac2`, `(NH₄)₂Cr₂O₇`, `KClO₃`).
  - `src/engine/data/reactionRules.json`: **91 realistic reactions** (Prussian Blue, Blood-Red `Fe(SCN)²⁺`, Chromate/Dichromate, Copper-Ammonia `[Cu(NH₃)₄]²⁺`, Blue Bottle, Chemical Chameleon, Limewater CO₂, `LN₂` cryo-fog, etc.).
  - `src/engine/data/tools.json`: **222 unique tools & playable items** across **23 distinct 3D bench item models** (+ 6 built-in equipment models).
  - `src/engine/chemistry/colorMixer.ts`: 14+ pH/redox indicators (full Red Cabbage anthocyanin pH 1–13 spectrum) + nonpolar extraction tinting (`I₂`, `Br₂`, `Sudan III`).
  - `src/engine/chemistry/metrics.ts`: `computeVesselMetrics(vessel)` returning `{ absorbanceAu, gasEvolvedMl, conductivityMsCm, speciesConcM }`.
- **23 Playable 3D Bench Item Models & Mobile Performance (`@scene-vfx`):**
  - `src/scene/equipment/SpawnableItems3D.tsx`: 23 realistic, non-shiny procedural 3D models (including `calorimeter_cup`, `gas_syringe` w/ animated plunger, `water_bath` w/ live temp LCD, `distillation_rig`, `kipp_generator`, `pipette_pump`) with hover-only tooltips (`zIndexRange={[1, 0]}`), click-to-interact, and drag-to-reposition.
  - `src/scene/glassware/LiquidDiffusionMaterial.ts` & `BorosilicateVessel.tsx`: Capacity-scaled glassware (`getVesselScale(capacityMl)`) and luminance-scaled Fresnel/specular sheen so deep solutions retain rich wet-lab color without gray washout or plastic shine.
  - Mobile optimization reading `mobileMode`: `dpr={[1, 1.25]}`, `<EffectComposer>` disabled, `512` shadow map (no `<ContactShadows>`), smoke capped at `72` and bubbles at `64`, tuned touch `OrbitControls`.
- **Curriculum Micro-Animations, Custom Plotting, Zen Mode & Mobile UI (`@ui-curriculum`):**
  - `src/engine/data/curriculum.json`: All 13 AP (5), IB SL (2), IB HL (2), and A-Level (4) practicals enriched with `animationType`, `balancedEquation`, `keyEquations`, `examKeyPoints`, and `recommendedPlots`.
  - `src/ui/CurriculumMicroAnimation.tsx` + `src/ui/CurriculumHub.tsx`: Animated SVG particle-level mechanism viewer (Play/Pause, callouts, equations, exam pitfalls), 1-click **Plot Exam Graphs**, and Minimize (`–`).
  - `src/store/telemetryStore.ts` + `src/ui/TelemetryDock.tsx`: Always-on 10 Hz recording (even when closed/minimized) across all channels + **+ Add Plot** custom builder working before and after experiments (X-axis, 1–3 Y channels including species molarity, optional 1st derivative).
  - Global **Minimize All / Zen Mode** (`H` shortcut + single `Show UI` restore chip) and per-panel **Minimize** (`–`) buttons.
  - Full **Mobile Mode** (auto-detected + manual toggle): compact top header, 44px bottom touch bar (`Tools/Inspect/Plots/AP-IB/Replay/More`), single slide-up bottom sheet, **0 horizontal overflow** at `390×844`.
  - Safe non-overlapping benchtop spawn slots and 18 realistic preset demos in `src/store/labStore.ts`.
- **GitHub Pages Deployment Readiness (`@infra-pwa`):**
  - `vite.config.ts`: `base: process.env.GITHUB_PAGES === 'true' ? '/chemverse-3d/' : '/'`, relative PWA manifest & icon paths.
  - Created `.gitignore`, `.github/workflows/deploy-pages.yml`, and `README.md` (`https://1qw2wq.github.io/chemverse-3d/`).
- **Verified Outputs:**
  - `npx tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `npx vitest run` -> **4/4 files, 60/60 passed** (`Duration 4.02s`: `chemistry` 30/30, `electro-bio-circuits` 18/18, `curriculum` 8/8, `replay` 4/4)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (confirmed `/chemverse-3d/assets/...`, `/chemverse-3d/manifest.webmanifest`, `/chemverse-3d/registerSW.js`)
  - `npm run build` (standard `/` local base) -> **exit 0** (`3343 modules transformed`, `precache 27 entries`, `16778.45 KiB`)
  - Headless Chromium verification (**Desktop `1280×800`** & **Mobile `390×844`**): **0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**; `264 reagents • 222 tools`; Curriculum SVG micro-mechanism + equations + `Plot Exam Graphs (2)` + custom `+ Add Plot` builder; Minimize-All (`H`) -> `Show UI`; Mobile `innerWidth: 390, scrollWidth: 390` (`noHorizontalOverflow: true`).

---

## FPS Optimization, Delete UX & Empty-Table Course Auto-Spawn (Verified)
- **3D Rendering FPS Optimizations (`@scene-vfx`):**
  - `src/scene/LabEnvironment.tsx`: Baked `<ContactShadows frames={1} resolution={256} />`, desktop directional shadow `2048 -> 1024` (mobile `512`), removed `castShadow` from decorative shelf bottles.
  - `src/scene/LabScene.tsx`: `dpr={mobileMode ? [1, 1.15] : [1, 1.5]}`, `<EffectComposer multisampling={0}>` skipped on mobile **and** in Daylight Lab, `<Physics paused={true}>` (zero 60 Hz Rapier WASM overhead for static/kinematic bodies), FPS readout throttled to `1.2s`.
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Switched to `side: THREE.FrontSide`, reduced `fbm()` to 3 octaves, reused `turbA/turbB` in precipitate loop.
  - `src/scene/glassware/glassGeometries.ts` & `BorosilicateVessel.tsx`: Lathe segments `56 -> 32`, liquid steps `22 -> 12`, removed `castShadow` from transparent glass.
  - **Measured Software-WebGL (SwiftShader) Gain:** Jumped from **1–2 FPS** to **6–8 FPS** (~**3×–5× speedup**, `avgFrameMs: 177.2` on empty startup; full hardware GPU runs smoothly at 60 FPS).
- **Non-Reactive Telemetry Buffering (`@ui-curriculum`):**
  - `src/store/telemetryStore.ts` & `src/ui/TelemetryDock.tsx`: 10 Hz samples buffered inside non-reactive `rawPoints` (zero React/Plotly re-renders while closed/minimized; throttled to ~1.5 Hz while open).
- **Effortless Delete UX (`@scene-vfx` & `@ui-curriculum`):**
  - Inline red **`✕`** delete button right on the selected vessel's 3D floating badge.
  - Right-click (`onContextMenu`) to delete any spawned bench item + hover/selected 3D pill with **Use** & **`✕`** delete buttons.
  - `Delete`/`Backspace` keyboard shortcut (`deleteSelected()`), top-bar quick `Trash2` icon, Inspector **Delete** (`Trash2`) button, and **Clear All** + per-item `Trash2` in Equipment tab.
- **Clean Empty-Table Startup & Course Auto-Spawn (`@ui-curriculum` & `@scene-vfx`):**
  - App starts on a completely empty bench (`vessels: []`, `benchItems: []`, `showElectroSandbox: false`, all built-in equipment gated off in `LabScene.tsx`) with an empty-bench card (`Browse Tools` / `Pick a Course`).
  - Clicking any AP / IB SL / IB HL / A-Level course in `CurriculumHub` calls `loadCourseSetup(labId)` to auto-spawn that course's exact vessel(s), starting reagents, and matching 3D apparatus (`Acid-Base Titration` -> Erlenmeyer + Burette + Hotplate; `Calorimetry` -> Erlenmeyer + Insulated Calorimeter Cup; `Galvanic Cells` -> `ElectroBioSandbox3D`, etc.).
- **Verified Outputs:**
  - `npx tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `npx vitest run` -> **4/4 files, 61/61 passed** (`Duration 3.98s`: `chemistry` 30/30, `electro-bio-circuits` 18/18, `curriculum` 9/9, `replay` 4/4)
  - `GITHUB_PAGES=true npm run build` & standard `npm run build` -> **both exit 0** (`precache 27 entries / 16791.60 KiB`)
  - Headless Chromium: **0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**; empty startup (`showsEmptyPrompt: true`, `hasVesselBadge: false`, `6 FPS` SwiftShader), course auto-spawns (`Titration`, `Calorimetry` w/ `calorimeter_cup`, `Galvanic` w/ `8 FPS` SwiftShader), and Delete UX (`Clear All` + `Delete` key returning to empty bench) all verified visually.

---

## Enlarged Animations, Catalog Thumbnails, Grabbable Thermometer, Burette Fill/Stand & Heat/Stir Controls (Verified)
- **Catalog Visual Thumbnails (`@ui-curriculum`):** `src/ui/CatalogThumbnail.tsx` renders crisp `44×44` realistic non-shiny SVG previews for all 10 `VesselKind`s, all 29 `itemModel`s, and every reagent/solvent/solution/solid/metal/gas/indicator in `InventoryDrawer`.
- **Larger Detailed AP/IB/A-Level Animations & Study Modal (`@ui-curriculum`):** `src/ui/CurriculumMicroAnimation.tsx` upgraded to `viewBox="0 0 420 220"` (`h-52`) with Stage Controls (`Loop`, `1. Before`, `2. Mech`, `3. After`), Speed (`0.5×/1×/2×`), Play/Pause, and 1-click **Expand** Study Modal (`max-w-4xl`, `h-80` SVG + Balanced Equation + Key Exam Equations + Exam Focus & Pitfalls).
- **Grabbable Thermometer, Burette Fill/Stand & Tactile Heat/Stir Controls (`@scene-vfx` & `@ui-curriculum`):**
  - Target selector (`Vessel` vs `Long Tube (Burette)`) fills the burette directly with any colored reagent/solvent (`Copper(II) Sulfate` verified).
  - Separated Retort Stand from grabbable Long Burette Tube (detaches flat onto benchtop or snaps onto stand; fixed React #185 Zustand 5 object selector in `BuretteStand3D.tsx`).
  - Independently grabbable 3D thermometer (`moveThermometer`, snaps into vessel liquid within `0.13 m`), vessel **Stand** clamp toggles, clickable 3D hotplate Heat/Stir knobs, draggable Bunsen burner w/ flame height scaling.
- **Verified Outputs:**
  - `npx tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `npx vitest run` -> **4/4 files, 61/61 passed** (`Duration 3.62s`)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16824.52 KiB`)
  - Headless Chromium: **0 console errors, 0 page exceptions, 0 WebGL/GLSL issues** (`React error #185` caught & resolved).

---

## Live Reaction Monitor, Physical 3D Bottle / Pour / Pipette / Spoon Dispenser, 3D Solids & 1-Click Clear Table (Verified)
- **Physical 3D Reagent Bottle & Dispensing (`@scene-vfx` & `@ui-curriculum`):**
  - `src/scene/equipment/ReagentDispenser3D.tsx`: Physical 3D borosilicate/amber reagent bottle or wide-mouth solid jar w/ printed CanvasTexture formula/name label, resting open screw cap, and 3 animated dispensing modes: **Pour** (lifts & tilts bottle w/ curved translucent stream), **Pipette** (glass Pasteur pipette w/ matte rubber bulb releasing droplets), and **Spoon** (stainless lab spoon carrying solid crystal mound tipping falling grains). Uses 8 primitive Zustand selectors (zero React #185 risk).
  - `src/ui/InventoryDrawer.tsx` & `src/ui/LabHUD.tsx`: Reagent cards feature **Bottle** + quick `+` buttons; floating **Physical Dispenser Bar** (`Pour` hold-to-pour, `Pipette` drop, `Spoon` scoop, live added moles/mL/scoops, `Put Away`).
- **Simulated 3D Solid Particles & Upgraded VFX (`@scene-vfx` & `@ui-curriculum`):**
  - `src/scene/vfx/SolidsInSolution3D.tsx`: Matte `InstancedMesh` (`MAX_SOLIDS = 180`, `DodecahedronGeometry`) reading `solidParticles` transiently (gravity fall, liquid drag, magnetic stir swirl, dissolution shrinking, alkali-metal surface skittering).
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Added `uSplash` concentric surface ripple + sharper curl tendrils & heat convection plumes (`FrontSide`, 3-octave FBM).
  - `src/scene/vfx/BubblesSystem.tsx` & `VolumetricSmokeSystem.tsx`: Effervescent micro-bubble streams directly off reacting solids; instant cleanup on `clearVfxNonce`.
- **Live Reactions in Beaker (`@ui-curriculum` & `@scene-vfx`):**
  - `getActiveVesselReactions(vessel)` + throttled `stepSimulationLocal()` (~5 Hz) populate real chemistry when mixing manually.
  - Inspector displays **Live Reactions in Beaker** (name, balanced equation, exothermic/endothermic ΔH badge, rate, physical explanation) + **Solids & Contents** breakdown (`Zn + HCl Hydrogen Evolution`, `ΔH -154 kJ`, `pH 0.41`, `24 CHUNKS` verified visually).
- **1-Click Clear Table Fix (`@ui-curriculum` & `@scene-vfx`):**
  - Prominent top-bar **`Clear Table`** button calls `resetBench()`, wiping vessels, bench items, staged bottle, solid particles, burette/stand (`burette.visible: false`), hotplate, burner, thermometer, legacy flags, smoke/bubbles (`clearVfxNonce++`), and Replay Studio playback cleanly in 1 click.
- **Verified Outputs:**
  - `npx tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `npx vitest run` -> **4/4 files, 62/62 passed** (`Duration 4.35s`: `chemistry` 30/30, `electro-bio-circuits` 18/18, `curriculum` 10/10, `replay` 4/4)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16849.99 KiB`)
  - Headless Chromium: **0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**; Spoon/Pipette/Pour 3D models, visible falling/sinking Zn granules (`16`/`24 CHUNKS`), Live Reaction Monitor (`Zn + HCl Hydrogen Evolution`, `ΔH -154 kJ`), and 1-click `Clear Table` back to spotless empty bench (`6 FPS` SwiftShader) all verified visually.

---

## Full-System Audit, Upgrades & Final Verification Matrix (All Passed)
### Static & Build Gates
- **Zustand 5 Selector Audit (`src/`):** **0** unsafe object/array-returning selectors across the entire codebase.
- **TypeScript Strict Check:** `tsc --noEmit` & `tsc --noEmit -p tsconfig.node.json` -> **exit 0 (0 errors)**.
- **Vitest Full Suite (`npx vitest run`):** **4/4 files, 72/72 tests passed** (`Duration 7.30s`):
  - `src/tests/chemistry.test.ts` — **32/32 passed** (data catalog integrity: 264 reagents / 91 reactions / 222 tools, 0 duplicate IDs, 0 broken refs, `NaN`/empty/buffer resilience)
  - `src/tests/electro-bio-circuits.test.ts` — **20/20 passed** (Nernst dynamic concentration evolution, Faraday, Michaelis-Menten, gel migration, MNA `2× Zn|Cu` LED ON vs `1× Zn|Cu` LED OFF)
  - `src/tests/curriculum.test.ts` — **15/15 passed** (13 enriched AP/IB/A-Level labs, custom pre/post plotting, empty startup & course spawn, multi-bottle dispenser stoichiometry, `resolveSafeBenchPos` collision & wall avoidance, thermal conduction/burner/cooling/boiling plateau, mutually exclusive drawers & 5-tab workspace switcher)
  - `src/tests/replay.test.ts` — **5/5 passed** (ring buffer, pre-trigger, interpolation, inverted-loop/empty/unsorted-deserialize resilience)
- **Production & PWA Builds:**
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3348 modules`, `/chemverse-3d/` base, `precache 27 entries / 16930.65 KiB`)
  - Standard `npm run build` -> **exit 0** (`3348 modules`, `/` base for `http://127.0.0.1:4173/`, `precache 27 entries / 16930.47 KiB`)

### End-to-End Headless Chromium Verification Matrix (0 Console / Page / WebGL / GLSL Errors)
| Subsystem | Verification Check | Status |
|---|---|---|
| **Multi-Bottle & Fixed IK Pour** | 3 bottles (`H2O`, `C2H5OH`, `CuSO4`) staged simultaneously with grounded caps; tilted `C2H5OH`/`H2O` neck lands inside rim w/ delicate translucent parabolic stream into liquid surface; exact stoichiometry (`24.0 mL` = `0.4110 mol EtOH`); zero blue smudge in pure water; Dispenser Bar hidden outside Chem Lab | **PASS** |
| **Real Thermal Physics** | Direct `Temp (°C)` slider removed; live Thermal Readout (`°C/K`, `°C/s`, heat source badge); `Place Over Burner` puts beaker on steel tripod + wire gauze (`+1.4°C/s` -> `+1.6°C/s` rising live); `Hold Lighter` 3D piezo torch; `Put on Hotplate`; `Move Off Heat` Newton's Law cooling; solvent boiling plateaus | **PASS** |
| **3D LED Fix & Micro-Views** | `2× Zn/Cu` (`2.21 V`, `3.8 mA`) lights **3D Green LED (`LED 25%`)** visibly in BOTH **Daylight Lab** & **Dim Lab** (die core + radial halo + local pointLight + wire `e⁻` beads + half-cell `Zn²⁺`/`Cu²⁺`/`K⁺`/`Cl⁻` ion streams); `1× Zn/Cu` turns LED off w/ `V < Vf` note; `ElectroBioMicroView` live-synced across Electro / Circuits / Bio tabs | **PASS** |
| **Bio-Lab Gel Tank** | Compact flat rim `− CATHODE` / `+ ANODE` markers (zero lid overlap), pixel-aligned bp ruler, glowing DNA bands, live Catalase kinetics + DNA gel micro-view | **PASS** |
| **Particle Systems & Render** | Volumetric depth-lit FBM smoke shader (`Dry Ice Heavy Fog` `-10.0°C`, zero quad edges), Fresnel gas bubbles, crystalline solid variation, velocity-aligned streaked sparks, porous matte foam bump, matte epoxy benchtop micro-grain | **PASS** |
| **UI Navigation & Focus** | 5-tab top workspace switcher (`Chem Lab / Courses / Electro / Bio-Lab / Circuits`), mutually exclusive left drawer, zero-overlap Dispenser Bar above `ReplayStudioBar`, `?` Shortcuts guide, `Esc` dismiss, double-click camera focus (`Focus:` chip), 1-click `Clear Table` back to spotless empty bench | **PASS** |
| **Mobile `390×844`** | `innerWidth: 390, scrollWidth: 390` (`noHorizontalOverflow: true`), bottom touch bar, single slide-up sheet | **PASS** |

---

## `Na + H2SO4` Live Reaction Sync, 1200 RPM Anti-Striping Shader, Crisp 2 mm Sparks & Submerged Thermometer (Verified)
- **Metal+Acid & Acid+Base Reaction Expansion (`@chem-engine`):**
  - `src/engine/data/reagents.json`: **264 -> 270 reagents** (added `k2so4`, `li2so4`, `caso4`, `mg_no3_2`, `al_no3_3`, `fe_no3_2`).
  - `src/engine/data/reactionRules.json`: **91 -> 111 balanced rules** (added `rxn_na_h2so4`, `rxn_na_hcl`, `rxn_na_hno3`, `rxn_k_h2so4`, `rxn_k_hcl`, `rxn_li_h2so4`, `rxn_li_hcl`, `rxn_mg_h2so4`, `rxn_zn_h2so4`, `rxn_al_h2so4`, `rxn_fe_h2so4`, `rxn_ca_hcl`, `rxn_ca_h2so4`, plus missing acid+base/carbonate rules).
  - `src/engine/chemistry/simulationEngine.ts`: Clear ripple plumes (`#e6eff5`, `0.22`) for colorless reagents & metals instead of harsh gray/colored plumes.
- **Live Reaction Sync in `advancePlumes(dt)` (`@ui-curriculum`):**
  - `src/store/labStore.ts`: Fixed bug where `advancePlumes` discarded `stepSimulationLocal` output; now syncs `rxnDeltaT`, `contents`, `pH`, `activeReactionRates`, `smokeEmissions` (preserving boiling steam + `h2`/`co2`/`no2`/`nh4cl`), `sedimentHeight`, `foamExpansion`, `crystalProgress`, and deduplicated plumes; adds aqueous `h2o` solvent when pouring aqueous stocks; retires aged non-glow plumes (`ageSec > 10`); adds emergent fallback detection in `getActiveVesselReactions`.
- **Liquid Shader, Sparks & Thermometer Fixes (`@scene-vfx`):**
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Eliminated infinite angular wind-up in `swirlCoord()` (bounded rigid spin + bounded helical twist), removing ALL vertical zebra wood-grain stripes and moiré rings even at **1200 RPM**.
  - `src/scene/vfx/SparksAndFlameSpectra.tsx`: Shrunk sparks from giant ovals to razor-crisp **1.8–3.2 mm** ember needles spawning strictly at the vessel's live liquid surface Y.
  - `src/scene/equipment/AttachableProbes3D.tsx`: Submerges attached thermometer bulb cleanly inside scaled `liquidBaseY..liquidTopY` (`rotation.z = -0.14`).
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 74/74 passed** (`Duration 4.01s`: `chemistry` 33/33, `electro-bio-circuits` 20/20, `curriculum` 16/16, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16955.87 KiB`)
  - Headless Chromium (**0 console / page / WebGL errors**):
    - Verified **`Na` + aqueous solution** heats live from `22.0 °C` -> **`56.4 °C (329.6 K)`** with `Exothermic Rxn` badge, `pH 12.66`, `⚗ Reacting` pill, skittering Na chunks, Fresnel H₂ bubbles, volumetric H₂ mist, and **crisp 2 mm incandescent ember sparks** (zero giant yellow ovals!).
    - Verified **`1200 RPM`** stirred liquid renders crystal-clear translucent water with **zero vertical zebra stripes or moiré rings**.

---

## Pro Wet-Lab Liquid Realism, Hydrodynamic In-Water Particles & Blackbody Sparks (Verified)
- **Beer–Lambert Soluble Salts, Henderson–Hasselbalch Indicators & Coordination Complexes (`@chem-engine`):**
  - `src/engine/chemistry/colorMixer.ts`: Fixed bug skipping soluble colored solids (`CuSO₄`, `KMnO₄`, `K₂Cr₂O₇`, `K₂CrO₄`, `FeCl₃`, `CoCl₂`, `NiSO₄`, `CrCl₃`, etc.); included aqueous reagents in `aqVolMl`; upgraded all 15 indicators (added `phenol_red`, **271 reagents total**) to continuous Henderson–Hasselbalch sigmoids; added dynamic coordination-complex optics (`[Fe(SCN)]²⁺`, `[Cu(NH₃)₄]²⁺`, Prussian Blue, starch-iodine, `CrO₄²⁻ ↔ Cr₂O₇²⁻`, `Co²⁺/CoCl₄²⁻`); exported `lerpHex`.
- **Smooth Color Convergence & 3D Hydrodynamic Particles (`@ui-curriculum`):**
  - `src/store/labStore.ts`: Replaced rough pH approximation with `solveExactPH`; smooth non-snapping `baseColorHex`/`baseOpacity` Beer–Lambert convergence (`kMix` scaled by `stirRpm`); upgraded `VesselSolidChunk` with 3D `vel`, `kind: 'metal' | 'crystal' | 'powder' | 'floc'`, Rankine vortex + toroidal recirculation + thermal convection + drag, alkali-metal Leidenfrost/H₂-jet skittering, colored crystal dissolution plume trails, and automatic precipitate micro-flocs (`MAX_SOLID_PARTICLES = 260`).
- **Cinema-Grade Liquid Shader, Multi-Material Particles & Blackbody Sparks (`@scene-vfx`):**
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Concave capillary meniscus + physical Rankine vortex depression + analytic wave slope normals + cylinder-chord Beer–Lambert optical edge depth + refractive meniscus rim (`FrontSide`, 3-octave FBM, bounded `swirlCoord()`).
  - `src/scene/vfx/SolidsInSolution3D.tsx`: 3 distinct `InstancedMesh` layers — molten brushed metallic globules (`metalness: 0.86, roughness: 0.22`), translucent faceted crystals (`roughness: 0.24, opacity: 0.86`), and up to `260` matte precipitate micro-flocs.
  - `src/scene/vfx/BubblesSystem.tsx`: `360` desktop / `96` mobile Stokes-law spiraling refractive glass-clear bubbles nucleating straight off live `activeReactiveOrigins`.
  - `src/scene/vfx/SparksAndFlameSpectra.tsx`: Blackbody Planckian color ramp, aerodynamic drag, glass/bench ricochet, secondary starburst forks, and razor-thin `0.9–1.8 mm` photographic shutter streaks launched from exact skittering metal coordinates.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 76/76 passed** (`Duration 3.53s`: `chemistry` 34/34, `electro-bio-circuits` 20/20, `curriculum` 17/17, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16971.88 KiB`)
  - Headless Chromium (**0 console / page / WebGL errors**): visually confirmed translucent faceted `CuSO₄` blue crystals turning solution sapphire blue, rich Beer–Lambert `phenolphthalein` magenta titration Erlenmeyer (`pH 12.51`, `560 RPM`), and gleaming molten `Na` globules skittering on the concave `1200 RPM` Rankine vortex meniscus firing razor-thin golden blackbody sparks (`56.8 °C`, `pH 12.66`, `5 FPS` SwiftShader).

---

## Realistic Graduated Spirit Thermometer & Multi-Node Thermal Simulation (Verified)
- **Graduated 3D Glass Alcohol Thermometer (`@scene-vfx`):** `src/scene/equipment/AttachableProbes3D.tsx` features clear borosilicate stem (`ior: 1.47`), hanging ring loop, `64×512` white enamel `0–120 °C` graduated `CanvasTexture`, glossy crimson capsule bulb, red alcohol column calibrated to lagged `thermometerTempK`, smoothly lerped immersion height (`In Liquid` emerald vs `Not in Liquid · Air/Vapor` amber vs `Hot Air` vs `Room Air`), and full disposal on unmount.
- **Hotplate Residual Thermal Glow (`@scene-vfx`):** `src/scene/equipment/MagneticHotplate3D.tsx` reads live `hotplate.currentTempK` (`+18 K/s` warm-up, `-5.5 K/s` residual cooling), subtly tints ceramic top plate, glows residual ring & `HOT` LED above `60 °C`, and displays live surface `°C`.
- **Bulb Immersion Lag & Multi-Node Thermal Physics (`@ui-curriculum`):** `src/store/labStore.ts` + `src/ui/LabHUD.tsx` implement first-order lagged bulb temperature (`liquid` / `vapor` / `flame` / `air`), multi-component specific heat capacity (`computeVesselHeatCapacityJK`), Stefan–Boltzmann radiative + convective loss, sub-boiling vapor wisps, boiling latent-heat evaporation (`dVolMl`), live `In: +W | Loss: -W`, hotplate surface readout, and 1-click **`Lift to Air` / `Dip in Liquid`** controls.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 77/77 passed** (`Duration 14.63s`: `chemistry` 34/34, `electro-bio-circuits` 20/20, `curriculum` 18/18, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16980.30 KiB`)
  - Headless Chromium (**0 console / page / WebGL errors**): verified dipped graduated thermometer (`22.0 °C · In Liquid`, `Plate 34°C`, `In: +64 W`) AND lifted thermometer hovering visibly in Erlenmeyer neck air (`22.1 °C · Not in Liquid · Air/V...`, `Plate 53°C`, `In: +170 W`, `+0.2 °C/s`).

---

## Cinematic Liquid Optics & Reaction VFX Upgrade (Verified)
- **Liquid Optics & Borosilicate Contrast (`@scene-vfx`):**
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Dual-light studio softbox reflections (`pow(..., 64.0)`) + Fresnel reflection (`pow(1 - ndotv, 3.8)`), **double-band refractive capillary meniscus contact line**, animated interior floor caustic shimmer, sharper helical ink-in-water diffusion ribbons (`FrontSide`, 3-octave FBM, bounded `swirlCoord()`).
  - `src/scene/glassware/BorosilicateVessel.tsx`: Transmitted tinted floor caustic disc (`CanvasTexture`) + crisp borosilicate catchlights (`clearcoat: 0.45`, `opacity: 0.09`).
- **Upgraded Reaction VFX (`@scene-vfx`):**
  - `src/scene/vfx/BubblesSystem.tsx`: Surface effervescence **meniscus fizz-bubble collar** (`120` desktop / `40` mobile) clustering & popping on gas-evolving liquid surfaces.
  - `src/scene/vfx/SolidsInSolution3D.tsx`: 4th `InstancedMesh` layer of **fluttering golden hexagonal `PbI₂` platelets** (`roughness: 0.34, metalness: 0.38`) with specular glint.
  - `src/scene/vfx/SparksAndFlameSpectra.tsx`: Flickering **element-tinted surface ignition flame wisp** (`Na`/`K`/`Li`) + dynamic `pointLight` illuminating the vortex & beaker base alongside blackbody sparks & starburst forks.
  - `src/scene/vfx/VolumetricSmokeSystem.tsx`, `FoamEruption3D.tsx`, `CrystalGrowth3D.tsx`: Enhanced volumetric rim scattering, micro-cell foam sheen, and crisp faceted translucent crystals.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 77/77 passed** (`Duration 4.71s`)
  - `GITHUB_PAGES=true npm run build` & local `npm run build` -> **both exit 0** (`precache 27 entries / 16985.43 KiB`)
  - Headless Chromium (**0 console / page / WebGL errors**): verified all 4 hero close-ups (`CuSO₄` sapphire caustic & crystals, `Phenolphthalein` magenta Erlenmeyer, `PbI₂` golden rain hexagonal platelets, and `Na` ignition flame wisp + amber glow + meniscus fizz collar + blackbody sparks at `1200 RPM`).

---

## Sprint 8 — Real Particle Physics, Turbulent Flame VFX, Professional Titration Engine, Burner/Boiling & UI Cleanup (Verified)
- **Real Particle Physics & Dense `PbI₂` Golden Rain (`@ui-curriculum` & `@scene-vfx`):**
  - `src/store/labStore.ts`: Pairwise soft-sphere repulsion, varied natural `3–6` alkali globules darting independently across `r <= 0.86`, real gravity settling (`0 RPM` on floor; `stirRpm > 250` lifts into swirling orbits), `MAX_SOLID_PARTICLES = 420`; `case 'pbi2_precipitate'` now seeds `110` swirling `#d19b12` `PbI₂` micro-flocs with `stirRpm: 280`.
  - `src/scene/vfx/SolidsInSolution3D.tsx`: Raised `MAX_PLATELETS = 420` / `MAX_FLOCS = 420` with shimmering hexagonal `PbI₂` mica spangles (`r=0.0020`, `metalness: 0.62`, `roughness: 0.22`), velocity-coupled tumbling, and exact Rankine vortex surface placement.
  - `src/scene/glassware/LiquidDiffusionMaterial.ts`: Replaced flat opaque sediment band with uneven granular settling bed (`sedMound` + `sedGrain`/`sedFine`, `alpha 0.62–0.88`) and tapered boiling rim waves (`edgeDamp`).
- **Turbulent Flame Wisps, Burner Clamping & Removal of Fake Halo Rings (`@scene-vfx`):**
  - `src/scene/vfx/SparksAndFlameSpectra.tsx` & `BubblesSystem.tsx`: Replaced rigid teardrop cone with billboarded GLSL turbulent flame wisps (`MAX_FLAME_WISPS = 12`) + wake steam from `activeReactiveOrigins`; replaced opaque meniscus polka-dots with refractive Fresnel micro-foam bubbles (`150` desktop / `48` mobile).
  - `src/scene/vfx/HeatShimmerAndPop.tsx`: Removed all hard rising `TorusGeometry` ghost halo rings (`shimmerRef`, `ringGeo`, `shimmerMat`); thermal steam/vapor is now rendered solely by `VolumetricSmokeSystem`'s soft FBM shader.
  - `src/scene/equipment/BunsenBurner3D.tsx`: Tripod/gauze aligned to `TRIPOD_TOP_Y = 0.185`, flame strictly clamped beneath gauze (`0.182`), flickering radial underside halo, dimmed soft `flameLightRef`.
- **Professional Titration Engine & UI Cleanup (`@ui-curriculum` & `@scene-vfx`):**
  - `src/scene/equipment/BuretteStand3D.tsx`: Added Class A `0–50 mL` `CanvasTexture` graduation scale, removed stale `localOpenRef`, scaled drop interval (`0.48s` -> `0.12s`), live liquid surface impact alignment.
  - `src/store/labStore.ts`, `src/store/telemetryStore.ts`, `src/ui/LabHUD.tsx`, `src/ui/TelemetryDock.tsx`: Removed editable `Sediment`/`Luminescence` sliders and fake cheat buttons (`Indicator`, `PbI₂`, `Clock`, `Luminol`, `Clear Plumes`); added real `Seal Stopper`/`Unseal` toggle; centered `Focus:` pill at `top-[58px]`; stacked Titration Control Strip cleanly with `Plot Curve` jumping straight to the `'titration'` (`pH`) S-curve tab; lifted desktop `TelemetryDock` dynamically (`bottom-[124px]` / `bottom-[178px]` when strips are active) for zero overlap.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 79/79 passed** (`Duration 6.82s`: `chemistry` 34/34, `electro-bio-circuits` 20/20, `curriculum` 20/20, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3348 modules`, `precache 27 entries / 17001.50 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3348 modules`, `precache 27 entries / 17001.31 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s8-01-boiling-burner.png`: Clean `100 mL Beaker` over Bunsen tripod/gauze (`42.3 °C`, `+10.4 °C/s`), zero ghost rings, zero neon floor flood, no fake sliders/cheat buttons, `Focus:` pill centered at `top: 58`.
    - `s8-02-titration-strip-curve.png`: Class A 50 mL burette dropping into `250 mL Erlenmeyer (HCl)` (`Delivered: 25.30 mL`, `pH 10.86`), full Titration Strip visible, `Telemetry Plots` auto-opened on `pH` tab (`Equivalence pH 10.09` @ `25.05 mL`) with **zero overlap** against Left Rail, Inspector, or Titration Strip.
    - `s8-03-pbi2-dense-rain.png`: Vivid swirling golden `PbI₂` hexagonal platelets filling `400 mL Beaker` above uneven granular settling bed.
    - `s8-04-na-turbulent-flame.png`: Non-overlapping gleaming molten `Na` globules skittering at `1200 RPM`, organic GLSL turbulent flame wisps, refractive fizz wake, rising steam, crisp blackbody sparks (`73.5 °C`, `pH 12.39`, `ΔH -368 kJ`).

---

## Sprint 9 — 3D Molecular & Dipole Physics Studio, 5 New Interactive Instruments & Deep Debug Audit (Verified)
- **Pure Scientific Dipole, VSEPR, ESP & Conductivity Engines (`@chem-engine`):**
  - `src/engine/chemistry/molecularDipole.ts`: Complete H–Og `PAULING_EN` table, `COVALENT_RADII`, `VDW_RADII`, `CPK_COLORS`, **24 curated exact 3D molecules** with explicit hydrogens/lone pairs/VSEPR metadata (16 polar + 8 symmetric nonpolar incl. `CO₂`, `CCl₄`, `BF₃`, `CH₄`, `SF₆`, `trans-DCE`), `build3DMolecule`, `computeMolecularDipole` (exact charge conservation `Σq_i = 0`, bond/net Debye vectors), `sampleElectrostaticPotential`, `stepDipoleInElectricField` (quaternion damped torque `τ = μ×E`), `measureBondDistanceAngstrom`, `measureBondAngleDeg`.
  - `src/engine/chemistry/metrics.ts`: `computeSolutionConductivityMsCm` using Kohlrausch limiting molar conductivities + Ostwald partial dissociation (`HCl > NaCl >> CH₃COOH >> Ethanol / H₂O`).
  - `src/engine/data/tools.json`: **222 -> 226 unique tools** across **34 distinct `itemModel` values** (added/wired `ph_meter_console`, `vortex_mixer`, `conductivity_meter`, `heating_mantle`, `vacuum_pump`).
- **World-Class 3D Molecular & Dipole Physics Studio (`@ui-curriculum`):**
  - `src/ui/MolecularModal.tsx`: 4 view modes (`Ball & Stick`, `Space-Filling (VdW)`, `Licorice`, **`ESP Map`**), 5 overlays (`Bond Dipoles`, `Net Dipole (μ)`, `Charges (δ)`, `Lone Pairs`, `IR Vibration`), live **Electric Field Capacitor Simulation** (`Off`, `DC (+ → −)`, `Rev (− → +)`, `AC Oscillate`, `0–100 kV/cm`, `50–600 K`), 3D raycast measurement (atom `χ`/`δ`, dashed distance `Å`, bond angle `°`), **Periodic Table `Electronegativity (χ)` Heatmap**, and full WebGL teardown/disposal fix.
  - `src/store/labStore.ts` & `src/ui/CatalogThumbnail.tsx`: Wired all 5 new interactive benchtop instruments (`ph_meter_console`, `vortex_mixer`, `conductivity_meter`, `heating_mantle` 420 W, `vacuum_pump` floc filtration) + crisp SVG thumbnails.
- **5 New 3D Benchtop Instruments & Scene Audit (`@scene-vfx`):**
  - `src/scene/equipment/SpawnableItems3D.tsx`: High-craft matte 3D models & live `CanvasTexture` LCDs for `ph_meter_console` (pH + Nernstian mV), `vortex_mixer` (oscillating cup), `conductivity_meter` (mS/cm + TDS + class), `heating_mantle` (ceramic glow), and `vacuum_pump` (analog gauge needle + silicone hose). Fixed frame-1 LCD draw, `FoamEruption3D` & `BubblesSystem` bounds/NaN guards, and verified 0 unsafe Zustand selectors and full disposal across `src/scene/**`.
- **Verified Outputs:**
  - Zustand 5 unsafe selector audit (`src/`): **0 hits**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 81/81 passed** (`Duration 3.74s`: `chemistry` 35/35, `electro-bio-circuits` 20/20, `curriculum` 21/21, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3349 modules`, `precache 27 entries / 17056.01 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3349 modules`, `precache 27 entries / 17055.83 KiB`)
  - Headless Chromium (**0 console errors, 0 console warnings, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s9-01-mol-h2o-dipole-esp.png`: `Water (H₂O)` `Bent (104.5°)`, `1.80 D` `Polar`, `ESP Map`, `DC (+ → −)` capacitor plates (`|τ| 2.71`, `Angle θ 20°`, `U = −5.83`).
    - `s9-02-mol-co2-cancel.png`: `Carbon Dioxide (CO₂)` `Linear (180°)`, `0.00 D` `Nonpolar (Symmetric Cancellation)` despite `1.00 D` polar C=O bonds (`|τ| 0.00`).
    - `s9-03-ptable-en-heatmap.png`: 118-element Periodic Table Pauling `Electronegativity (χ)` heatmap (`F 4.0` -> `Fr 0.7`, live `Z = 8 O χ = 3.44`).
    - `s9-04-five-new-tools.png`: Crisp non-shiny matte 3D `Digital Benchtop pH Meter` (`7.00` live LCD), `Vortex Mixer`, and `Reflux Heating Mantle` alongside `Beaker 250 mL` (note: script search matched `Electrical Conductivity Probe` & `Vacuum Desiccator Jar`; console `conductivity_meter` & `vacuum_pump` unit-tested & verified in `SpawnableItems3D`).
    - **WebGL Context Leak Stress Test (5× open/close `3D Mol` modal):** `webglLeakStressPassed: true` (`0` warnings/errors).
    - **Regression Smoke:** `Clear Table` empty OK, `Electro` tab OK, Mobile `390×844` `innerWidth: 390, scrollWidth: 390` (`noHorizontalOverflow: true`).

---

## Sprint 10 — Real-Life Solid Colors/Morphologies, Mineral-Oil `Na` Jar & Forceps, Curved Labels, Unstretched Graduations & Burner Collision (Verified)
- **Authentic Real-Life Solid Colors (`@chem-engine`):**
  - `src/engine/data/reagents.json`: Updated 26 solid reagents to true physical colors (`na: #8f98a6`, `k: #9ba4b2`, `li: #7c8490`, `mg: #c2cad4`, `cu: #b5623a`, `zn: #86909c`, `fe: #4d535c`, `cuso4: #1868b8`, `kmno4: #3d144d`, `k2cr2o7: #cf4a12`, `k2cro4: #d9ad14`, `i2: #2c1a38`, `sulfur: #d4b81e`, `mno2: #22252a`, `fe2o3: #7c2d1d`, `niso4: #1f8a64`, `cocl2: #9e2246`, `fecl3: #8f5416`).
  - `src/engine/chemistry/colorMixer.ts`: Added `AQUEOUS_ION_COLOR` override map so dark bulk solids retain rich Beer–Lambert aqueous transmittance colors (e.g., magenta-violet `KMnO₄(aq)`).
- **Realistic Jar Interiors, Lab Forceps, Curved Labels, Pyrex Graduations & Particle Shapes (`@scene-vfx`):**
  - `src/scene/equipment/ReagentDispenser3D.tsx`:
    - 5 solid archetypes (`alkali` mineral oil + 6 submerged cut pewter chunks + spring-joined **stainless-steel lab forceps**, `metal` ribbons/turnings/granules/filings, `crystal` bumpy heap + 14 top prisms + 8-shard spoon cluster, `pellet` pearls, `powder` granular matte mound).
    - Resting forceps/spoon placed cleanly beside the jar (overhead arc `+0.14 m` on dispense) — **zero glass neck clipping**; cap offset cleanly outside the blue selection ring.
    - Replaced flat protruding `planeGeometry` bottle label with **curved cylinder arc** (`thetaStart=-0.78, thetaLength=1.56`, `320×210`) hugging the glass wall.
  - `src/scene/vfx/SolidsInSolution3D.tsx`: Alkali chunks fall as angular pewter nuggets and morph into gleaming molten silver beads on the meniscus; distinct shapes for `Mg`, `Cu`, `Zn`, `Fe`, `Al`; per-grain luminance variation for crystals & flocs.
  - `src/scene/glassware/glassGeometries.ts` & `BorosilicateVessel.tsx`: Mapped enamel graduations onto a front-facing curved arc (`thetaStart=-0.62, thetaLength=1.24`) with aspect-matched canvas for crisp 1:1 unstretched `400 mL / BORO 3.3` & `250 mL` typography.
  - `src/scene/vfx/sceneBridge.ts` & `src/scene/equipment/BunsenBurner3D.tsx`: Added burner (`r=0.068`) obstacle and flame-hide + tripod auto-elevation safety.
- **Solid Spawn, Forceps UI Label & Bidirectional Burner Collision (`@ui-curriculum`):**
  - `src/store/labStore.ts`: Updated `SOLUBLE_SALTS_COLOR`; alkali scoop spawns `3` varied cut chunks (max `6` active per vessel); added `burner` obstacle in all spawn/move actions; both `moveVessel` over burner and `setBurner` under vessel auto-elevate the vessel onto `BENCH_TOP_Y + 0.185`.
  - `src/ui/LabHUD.tsx`: Dispenser Bar shows **`Forceps` / `Drop Piece (Forceps)`** for piece metals.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 82/82 passed** (`Duration 3.75s`: `chemistry` 35/35, `electro-bio-circuits` 20/20, `curriculum` 22/22, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3349 modules`, `precache 27 entries / 17068.62 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3349 modules`, `precache 27 entries / 17068.43 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s10b-01-na-jar-forceps.png`: Translucent mineral oil `Na` jar with submerged cut pewter-silver chunks (zero white chalk), curved label, forceps resting flat outside glass neck, cap clear of blue ring, `Forceps` UI label.
    - `s10b-02-cuso4-spoon-crystals.png`: Vivid cobalt-blue `CuSO₄` jar, spoon clear above neck holding clustered crystal shards, varied translucent blue crystals inside `400 mL` beaker.
    - `s10-03-cu-kmno4-jars-erlenmeyer.png`: Curved `KMnO₄` & `CuSO₄` labels hugging cylinders, cap clear of ring, unstretched `250 mL` Erlenmeyer markings.
    - `s10b-03-burner-tripod-400ml.png`: `400 mL / BORO 3.3` beaker unstretched 1:1 typography elevated cleanly on tripod wire gauze (`y + 0.185 m`), zero burner-through-beaker overlap.

---

## Sprint 11/12 — Photorealistic Architectural Lighting Rig, GLSL Volumetric Turbulent Flames & Camera Room-Wall Bounds (Verified)
- **Custom GLSL Turbulent Laboratory Flames (`@scene-vfx`):**
  - `src/scene/equipment/flameShader.ts`: New `createLabFlameMaterial()` and `createGauzeSpreadFlameMaterial()` (3-octave upward/radial FBM turbulence, additive double-sided, `precision highp float;` across vertex & fragment stages matching Three.js default `highp` uniforms after headless Chromium caught a `uTime` precision mismatch!).
  - `BunsenBurner3D.tsx` & `LabLighter3D.tsx`: Replaced solid `LatheGeometry` `MeshBasicMaterial` cones with 3-plane crossed volumetric rigs (`0°/60°/120°`).
    - Roaring Blue (`airCollar → 1`): electric-cyan primary inner combustion cone inside fluttering sapphire-violet outer mantle.
    - Yellow Safety (`airCollar → 0`): pale-blue radical base → incandescent white-yellow core → curling orange-amber turbulent tip.
    - Tripod Gauze: vertical flame strictly clamped beneath gauze (`y <= 0.183`) with horizontal GLSL radial underside flame sheet (`y = 0.182`).
    - Flame Test emission spectra tinting (`Na`, `K`, `Cu`, `Sr`, `Ba`, `Ca`, `Li`, `Mg`).
- **Photorealistic Multi-Light Architectural Rig (`@scene-vfx`):**
  - `src/scene/LabEnvironment.tsx`: Dropped flat ambient wash (`ambientLight: 0.14 / 0.05 / 0.025`, `hemisphereLight: 0.34 / 0.10 / 0.05`); added soft overhead daylight key (`[-1.4, 4.6, 2.4]`, `1.55`, `shadow-radius={4.0}`, tight frustum), cool window fill (`[3.2, 2.4, 2.2]`, `0.42`), back-top rim light, focused warm/cool Dim Lab task lamp, restrained `365 nm` UV Darkroom tube; upgraded `<Environment resolution={256} frames={1}>` w/ linear troffers & cool window; glazed ceramic subway tiles with matching `roughnessMap` (`~0.22` tile / `~0.94` grout); room enclosure w/ brushed-aluminum overhead LED troffers; satin-glass riser bottles with curved labels.
  - `src/scene/LabScene.tsx`: Enabled `shadows="soft"` (desktop) / `"percentage"` (mobile) and `ExposureSync` (`daylight: 0.96`, `dim: 0.92`, `uv_darkroom: 0.90`).
- **Rock-Solid Camera Angle & Room-Wall Bounds (`@scene-vfx`):**
  - `src/scene/LabScene.tsx` (`CameraRig`): Explicit `<OrbitControls>` azimuth (`±0.46π`), polar (`[0.14, 0.475π]`), distance (`[0.28, 3.9]`), plus per-frame clamping of `controls.target`, `camera.position` (`z >= -0.38`, `y >= BENCH_TOP_Y + 0.07`), and fume-hood left divider wall nudge.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 82/82 passed** (`Duration 4.10s`: `chemistry` 35/35, `electro-bio-circuits` 20/20, `curriculum` 22/22, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3350 modules`, `precache 27 entries / 17078.84 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3350 modules`, `precache 27 entries / 17078.65 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s12-01-lighting-daylight.png`: Soft diffused overhead shadows, glazed subway tiles w/ matte grout, satin-glass shelf bottles, zero harsh diagonal slash.
    - `s12-05-uv-darkroom.png`: Authentic restrained `365 nm` UV blacklight lab (zero flat purple wash).
    - `s12-06-camera-wall-clamp.png`: Extreme left/right/down/pan `-Z` stress test stays cleanly inside tiled walls & above benchtop.
    - `s12b-01-blue-bunsen-flame.png`: Volumetric roaring blue GLSL Bunsen flame w/ cyan inner cone & sapphire mantle.
    - `s12b-02-yellow-bunsen-flame.png`: Luminous yellow GLSL safety flame w/ blue base & curling amber tips.
    - `s12b-03-tripod-and-lighter.png`: GLSL piezo lighter flame + `400 mL` beaker elevated on tripod with flame strictly beneath gauze.

---

## Sprint 13/14 — Solid Dispense Realism, Dry Beaker Physics, Grounded Bottle Ring, Zero Fume-Hood Z-Fighting & Manual Indicator Titration (Verified)
- **Physically Valid Dispense Tools & Dry Beaker Physics (`@ui-curriculum`):**
  - `src/store/labStore.ts` & `src/ui/LabHUD.tsx`: Exported `PIECE_METALS` & `getAllowedDispenseModes(reagentId, phase)` (`piece metals` -> `Forceps` only; `dry solids` -> `Spoon` + `Shake`; `pure liquids/acids` -> `Pour` + `Pipette`; `crystalline aqueous salts` -> `Pour` + `Pipette` + `Spoon`). Enforced in `stageReagentBottle` & `setStagedToolMode`.
  - Adding dry solids into a dry empty beaker keeps `volumeMl === 0` (no fake water puddle), suppresses premature reactions/steam/dissolution while `volumeMl < 1`, and still spawns dry solid chunks on the glass bottom; pouring `h2o` or acid immediately erupts the real exothermic reaction!
- **Manual Indicator-Only Titration (`@ui-curriculum`):**
  - `src/store/labStore.ts` & `src/ui/LabHUD.tsx`: Removed pre-loaded `phenolphthalein` from `setupTitrationBench` and `loadCourseSetup('ap-titration' | 'al-standard-titration')` (explicit `titration_swirl` showcase demo preserved); `dispenseBuretteDrop` only spawns indicator swirls when an indicator is actually present; Titration Strip shows amber hint badge **`No indicator (add from Reagents)`** when none is loaded.
- **Grounded Bottle Ring, Dry Shake & Dry Solids (`@scene-vfx`):**
  - `src/scene/equipment/ReagentDispenser3D.tsx`: Decoupled `activeRingRef` outside `bottleGroupRef` (stays flat on benchtop, hides when lifted/tilted); guarded `pourStreamRef` with `!isSolid` so `Shake` emits only dry tumbling grains.
  - `src/scene/vfx/SolidsInSolution3D.tsx`: Added `isDry = v.volumeMl < 1` guard so solids sit cleanly on the dry glass floor and never morph dry `Na` into molten beads or emit water-reaction sparks/flames.
- **Zero Fume-Hood Z-Fighting (`@scene-vfx`):**
  - `src/scene/LabEnvironment.tsx`: Shrunk spill floor (`0.852`, lifted `+1 mm`), lifted side walls (`+2 mm`), offset rear phenolic baffle/louvers/header/duct, confined `<Grid>` to open left benchtop, lifted `<ContactShadows>` `+1.6 mm` above `<Grid>`, and trimmed backsplash inside side walls.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 84/84 passed** (`Duration 3.99s`: `chemistry` 35/35, `electro-bio-circuits` 20/20, `curriculum` 24/24, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3350 modules`, `precache 27 entries / 17081.31 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3350 modules`, `precache 27 entries / 17081.13 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s14-01-fumehood-seam-closeup.png`: Spotless fume hood wall, spill floor, and benchtop seams (zero Z-fighting).
    - `s14-02-titration-no-indicator.png`: `Strong (HCl)` dispensed past `25.0 mL` (`26.05 mL`, `pH 11.39`) stays colorless with `No indicator (add from Reagents)` badge.
    - `s14-03-na-dry-beaker-forceps.png`: `Na` shows only `Forceps` / `Drop Piece (Forceps)`; `VOL: 0/250 mL`, 3 dry pewter chunks calmly resting on dry glass bottom (no puddle/steam).
    - `s14-04-na-plus-h2o-erupts.png`: Pouring `H₂O` (`Pour | Pipette`) onto dry `Na` immediately triggers `Sodium + Water Violent Redox` (`82.7 °C`, `pH 12.92`, `4/250 mL`, flames & steam).
    - `s14-05-dry-powder-shake.png`: `NaHCO₃` shows `Spoon | Shake | Hold to Shake` (no `Pipette`), `VOL: 0/250 mL`, dry powder specks, flat grounded ring, zero liquid stream.

---

## Sprint 16 / 16B / 17 — Flame Layers, Movable Built-In Rigs, Vessel-to-Vessel Pour, Pipette Gun, Cross-Tool Integrations & Sculpted 3D Tool Gallery (Verified)
- **Simulated Bunsen & Lighter Flame Layers (`@chem-engine`):**
  - `src/engine/chemistry/flameZones.ts`: `computeBunsenFlameZone` (roaring blue: `cool_gas_core` 350°C, `inner_cone_tip` 1500°C hottest, `outer_mantle` 1050°C, decaying `hot_plume`, `above_flame`; yellow safety: `yellow_base`, sooty `yellow_luminous` 760°C, sooty `yellow_tip` 920°C) & `computeLighterFlameZone`.
- **Adjustable Retort Stand Height, Balance Mass/Tare, Pour/Pipette & Cross-Tool Integrations (`@ui-curriculum`):**
  - `src/store/labStore.ts` & `src/ui/LabHUD.tsx`: Adjustable `retortStand.ringHeight` (`0.145..0.340 m`) driving live `flameZone` badge + burner/lighter heat power; `computeObjectMassG` / `computeBalanceGrossMassG` + `moveBalance` / `tareBalance` (fixed `resetBench()` & `setBalance({ enabled: false })` clearing `taredOffsetG: 0` so `Clear Table` resets to `0.00 g`!); explicit Bunsen **`LIT`/`OFF`** badge & **`Turn Off`/`Ignite`** button.
  - Sprint 16B: Upgraded `pourVessel` (exact proportional stoichiometry, `solveExactPH`, thermal mix, dry reactive solid trigger, `activePour`), `pourVesselIntoBurette`, `PipettePayload` + `aspiratePipette` / `dispensePipette` for `dropper_pipette` & `pipette_pump` + `Pour Into` / `Draw` / `Drop` / `Dispense` UI.
  - Sprint 17: Smart proximity `findTargetVesselForItem`, zero-no-op standalone handlers across all 28 `itemModel`s, `water_bath` 60°C regulator, `condenser`/`distillation_rig` reflux condensation, `gas_syringe` gas capture (`0–100 mL`), `vortex_mixer` 1200 RPM proximity stir, `vacuum_pump` + `buchner_funnel` `-85 kPa` filtration synergy, `crucible` stand heating & `38.5 g` balance mass, `mortar_pestle` solid grinding, and live ~2 Hz `ph_meter_console`/`conductivity_meter`/`uv_vis_spec` sync.
- **Movable Built-In Rigs & Sculpted `LatheGeometry`/`TubeGeometry` Tool Overhaul (`@scene-vfx`):**
  - `AnalyticalBalance3D`, `MagneticHotplate3D`, `SmokeGenerator3D`, `LaserPointer3D`, `LabLighter3D`: bench-draggable, frame-1 LCD draws, clickable green front **TARE**, dynamic stand/laser anchors, zero stale refs.
  - `BuretteStand3D`, `BunsenBurner3D`, `BorosilicateVessel`: dynamic `ringHeight` w/ direct bosshead vertical drag + `▲`/`▼` buttons, live gauze flame clamping, smooth vessel arc-to-pour kinematics.
  - `SpawnableItems3D.tsx`: High-craft sculpted models (`crucible`, `evaporating_dish`, `mortar_pestle`, `buchner_funnel`, `ice_bath`, `reagent_bottle`, `wash_bottle` swan-neck, `crucible_tongs`, `spatula`, `dropper_pipette`, ergonomic **Pipette Gun**, clamped `condenser` & `distillation_rig`, 3-globe `kipp_generator`, graduated `gas_syringe`, `uv_vis_spec`, `centrifuge`, `calorimeter_cup`, `petri_dish`).
- **Verified Outputs:**
  - `tsc -p tsconfig.app.json --noEmit` & `-p tsconfig.node.json --noEmit` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 91/91 passed** (`Duration 7.87s`: `chemistry` 36/36, `electro-bio-circuits` 20/20, `curriculum` 30/30, `replay` 5/5)
  - `GITHUB_PAGES=true npm run build` -> **exit 0** (`3351 modules`, `precache 27 entries / 17165.39 KiB`)
  - Local `npm run build` (`/` base in `dist/`) -> **exit 0** (`3351 modules`, `precache 27 entries / 17165.20 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues**):
    - `s17-01-balance-tare-clear.png`: Analytical Balance weighing `250 mL Beaker` (`105.00 g` live LCD & Inspector; `Tare` -> `0.00 g`; `Clear Table` resets to `0.00 g`).
    - `s17-02-flame-inner-cone-tip.png`: Retort Stand at `19.5 cm`, `LIT`/`Turn Off`, `Inner Cone Tip (Hottest) · 1500°C · 1495 W`, flame clamped beneath gauze, balance `0.00 g`.
    - `s17-03-flame-high-above.png`: Retort Stand raised to `33.0 cm`, `Hot Combustion Plume · 407°C · 276 W`, full unclamped roaring blue GLSL flame burning freely below.
    - `s17-04-pour-and-pipette-gun.png`: Two `250 mL` beakers (blue `CuSO₄`) + sculpted ergonomic Pipette Gun on weighted stand.
    - `s17-05-refined-tools-gallery.png`: Crucible, Mortar & Pestle, clamped Distillation Rig (Vigreux + Liebig + thermometer + receiver), 3-globe Kipp Generator, swan-neck DI H₂O Wash Bottle, and cradled Gas Syringe — crisp geometry, zero floating parts.

---

## Sprint 18 — All 226 Tools Real Physics, Hotplate/Turret/Rack/Meter Fixes, Tilt-Pour Studio & Target-Animated Pipettes (Verified)
- **All 226 Tools Differentiated (`@chem-engine`, `@ui-curriculum`, `@scene-vfx`):**
  - `src/engine/chemistry/toolSpecs.ts` & `src/engine/data/tools.json`: Exact per-tool `ToolBehaviorSpec` across all **158/158 bench items** and **68 vessel items** (`getRackSlotLocalOffset` 12-slot `2×6` / 6-slot `1×6`); updated 28 `actionHint` strings.
  - `src/store/labStore.ts`: Wired every tool via `resolveToolBehavior` (ethanol/acetone/DI wash bottles, H₂/H₂S/CO₂ Kipp generators, 37/60/95/150°C water/oil baths + shaking RPM, 0/-10/-78°C cryo + -196°C LN₂ Dewar, Bunsen/Meker/Alcohol lamps, 365 nm UV lamp & 532 nm green laser, 4/2-decimal balances & real `massG`, micropipette µL precision, `meltingPointK`, gas syringe caps, real `test_tube_rack` hosting w/ `rackedVesselIds` & rigid drag, desiccator, titration tile, weighing boat, watch glass, litmus red/blue, magnetic retriever, centrifuges).
- **3 User Screenshot Fixes (`@scene-vfx` & `@ui-curriculum`):**
  - `MagneticHotplate3D.tsx` & `LabEnvironment.tsx`: Raised hotplate onto 4 rubber feet sitting flat on `BENCH_TOP_Y` (`HOTPLATE_TOP_HEIGHT = 0.044`, unclipped LCD/knobs); lengthened brass gas turret stem/spindle so wing knob seats solidly (zero gap).
  - `SpawnableItems3D.tsx`: Deleted all 6 fake static rack tubes; `test_tube_rack` now renders authentic empty wood/steel/plastic holes hosting real `test_tube` vessels.
  - `ph_meter_console` & `conductivity_meter`: Raised unclipped LCD (`STBY / --.-- / PLACE BEAKER` when no vessel near probe), moved electrode stand arm to right side clear of screens.
- **Vessel-to-Vessel Tilt-Pour Overhaul (`@ui-curriculum` & `@scene-vfx`):**
  - `ActivePourControlState`, shared `transferLiquidStep`, `stagePour`, `setPourTarget`, `setPourFlow`, `startContinuousPour`, `stopPour`, continuous 60 Hz streaming inside `advancePlumes`, **Floating Pour Control Dock** (`HOLD TO POUR`, `Space` hold, 4 speed pills, `0.5–35 mL/s` slider, measured buttons, live `Poured: X.X mL`).
  - Fixed `BorosilicateVessel.tsx` tilt-pour bugs caught during verification: moved `pourStreamRef` & `stirPadRef` outside `tiltGroupRef`, exact rotated lower-lip IK for both left→right and right→left pours, hid stir pad/shadow/caustic/ring while flying/pouring.
- **Pipette Target-Vessel Choreography (`@ui-curriculum` & `@scene-vfx`):**
  - `ActivePipetteAction`, `setPipetteTarget`, `clearPipetteAction`, `emptyPipette`, **Floating Pipette Control Dock** (fill bar, target pills, scaled presets, `Draw`/`Dispense`/`Rinse / Empty`/`Rest Pipette`), upright tip-down choreography + bulb squeeze + emerald/cyan target rings.
- **Verified Outputs:**
  - `tsc -p tsconfig.app.json --noEmit` & `-p tsconfig.node.json --noEmit` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 94/94 passed** (`Duration 4.84s`: `chemistry` 37/37, `electro-bio-circuits` 20/20, `curriculum` 32/32, `replay` 5/5)
  - `GITHUB_PAGES=true vite build` -> **exit 0** (`3352 modules`, `precache 27 entries / 17244.38 KiB`)
  - Local `vite build` (`/` base in `dist/`) -> **exit 0** (`3352 modules`, `precache 27 entries / 17244.20 KiB`)
  - Headless Chromium (**0 console errors, 0 page exceptions, 0 WebGL/GLSL issues, empty startup confirmed, `1280×800` zero overflow**):
    - `s18-01-hotplate-and-turret.png`: Clean `250 mL Beaker` on raised hotplate (`+0.044`), brass gas turret knob seated solidly on stem.
    - `s18-02-test-tube-rack-real.png`: Empty 12-slot `2×6` wood rack (zero fake static tubes) holding real `test_tube` vessels.
    - `s18-03-ph-and-cond-meters.png`: Unclipped pH & Conductivity meter LCDs (`STBY / --.-- / PLACE BEAKER`), right-side probe arms clear of screens.
    - `s18-04-specialized-tools.png`: Green-cap Ethanol Wash Bottle, `150.0 °C` Silicone Oil Bath, Titration Tile, Weighing Boat, Vacuum Desiccator, Red Litmus Pack.
    - `s18-05-pour-control-dock.png`: Lower lip poised over target rim, curved stream straight into blue `CuSO₄`, zero floating stir pad/ring, cyan receiving ring, full Floating Pour Control Dock (`POURED: 3.6 mL`).
    - `s18-06-pipette-target-anim.png`: Sculpted green `Pipette Pump 10 mL` pointing straight down w/ blue column animating toward target `250 mL Beaker`.

---

## Sprint 15 — Dry Sodium Visibility, Movable Multi-Tool Retort Stand Rig, Faucet/Gas Turret Fix, Separatory Funnel & Burette Hardware, and 100% Working Tools Audit (Verified)
- **Dry Sodium Visibility in Empty Beakers (`src/store/labStore.ts`, `src/scene/vfx/SolidsInSolution3D.tsx`, `src/scene/equipment/ReagentDispenser3D.tsx`):**
  - Fixed fatal dry/airborne physics escape: zeroed high horizontal jet speeds when `!hasLiquid`, added gravity, damped floor bounce, dry-glass friction, radial glass-wall clamp (`maxR = 0.76`), stir-bar clearance nudge, and post-repulsion clamping so sodium chunks NEVER fly out of empty beakers.
  - Added missing catalog aliases (`sodium_metal_piece`, `copper_wire`, `steel_wool`) across store, solids renderer, and dispenser.
  - Pre-initialized `instanceColor` on all 4 `InstancedMesh` layers at mount to eliminate lazy `USE_INSTANCING_COLOR` issues on empty startup benches; animated full dry drop to glass floor; tuned metallic silvery-pewter dry nugget contrast (`#c6cfd9`, `metalness: 0.62`, `roughness: 0.34`).
- **Movable Multi-Tool Retort Stand Rig + Under-Stand Burner & Lighter (`src/store/labStore.ts`, `src/scene/equipment/BuretteStand3D.tsx`, `BorosilicateVessel.tsx`, `BunsenBurner3D.tsx`, `LabLighter3D.tsx`, `LabScene.tsx`, `LabHUD.tsx`):**
  - Added full `retortStand` state (`visible`, `position`, `mountedVesselId`, `mountedBottleId`, `mountedBenchItemIds`, `underStandHeat`).
  - Made the stand base & vertical rod directly draggable so the ENTIRE connected rig (stand, mounted beaker/flask, bottle, burette, attached utility-clamp tools, thermometer, and burner/lighter underneath) moves together rigidly as one unit.
  - Added steel support ring + ceramic-center wire gauze (`y = 0.185`), secondary side-clamp arms for additional bench tools, automatic upper burette clamp lift, auto-nudge of unmounted bottles clear of the burner base in `placeBurnerUnderStand`, upright centered `LabLighter3D` under the stand, and redundant tripod hiding on `BunsenBurner3D`.
- **Benchtop DI Water Faucet & Brass Gas Turret Fix (`src/scene/LabEnvironment.tsx`):**
  - Fixed horizontal/disconnected gooseneck torus rotation (`[0, -Math.PI / 2, 0]`) so the arch rises vertically from the riser straight down into a serrated aerator spout tip, added side blue cross-valve handle, connected brass gas turret stem cleanly to hose barb + wing knob, and made the faucet clickable to add 25 mL DI water.
- **Separatory Funnel, Burette & Narrow Glassware Scales + Hardware (`glassGeometries.ts`, `BorosilicateVessel.tsx`, `labStore.ts`, `LabHUD.tsx`):**
  - Added horizontal inverse-stretch compensation & Class A top-down scale to `createGraduationsTexture`; hugged conical `separatory_funnel` & `volumetric_flask` walls tightly; added clickable PTFE stopcock valves (`drainSeparatoryLayer` & `dispenseFromBuretteVessel`), ground-glass stopper, bench support ring cradle (separatory funnel), weighted base collars (`burette`/`test_tube`), and volumetric neck calibration ring.
- **100% Working Tools Audit (`tools.json`, `labStore.ts`):**
  - Fixed 10 mismapped `tools.json` entries (`watch_glass_100`, `cuvette_quartz`, `cuvette_ps`, `bomb_calorimeter`, `eudiometer_50`, `distillation_adapter`, `tripod_gauze`, `retort_stand`, `burette_clamp`, `bosshead_clamp`); routed `balance` (`enabled: true`), stand hardware, workspace kits, `magnetic_stir_bar`, `rubber_stopper`, `fire_extinguisher`, `spill_tray`, `fume_hood_sash`, `safety_goggles`; implemented ALL 9 previously generic `itemModel` handlers (`crucible`, `evaporating_dish`, `petri_dish`, `buchner_funnel`, `reagent_bottle`, `test_tube_rack`, `condenser`, `spatula`, `crucible_tongs`) plus upgraded `kipp_generator` & `dropper_pipette`.
- **Verified Outputs:**
  - `tsc --noEmit` & `-p tsconfig.node.json` -> **exit 0 (0 errors)**
  - `vitest run` -> **4/4 files, 87/87 passed** (`chemistry` 35/35, `electro-bio-circuits` 20/20, `curriculum` 27/27, `replay` 5/5)
  - `GITHUB_PAGES=true vite build` & local `vite build` -> **both exit 0** (`precache 27 entries / 17112.53 KiB`)
  - Headless Chromium (**0 console/page/WebGL/GLSL errors**): confirmed fixed gooseneck faucet & gas turret (`s15-01`), separatory funnel & burette stopcocks/bases/unstretched scales (`s15-02`), 3 dry silvery-pewter `Na` chunks clearly visible inside empty `0/250 mL` beaker after 3.2 s (`s15-03`), and beaker mounted on Retort Stand with blue Bunsen flame cleanly underneath (`s15-04`).

---

## Bugs Caught & Fixed During Verification
1. `src/scene/glassware/BorosilicateVessel.tsx`: Removed `distanceFactor={2.6}` from floating `<Html>` vessel badge so labels stay crisp fixed screen-space size in close-up views.
2. `src/scene/LabScene.tsx`: Guarded `<VfxGroup />` with `{!showSandbox && <VfxGroup />}` to eliminate stray chemistry vessel bubbles while viewing the Electro/Bio/Circuits rig.
3. `src/scene/LabScene.tsx`: Switched `focusModule` for `'electro'` and `'circuits'` to `'all'` and shifted `ElectroBioSandbox3D` to `[-0.22, BENCH_TOP_Y + 0.002, 0.24]` (`scale={0.95}`) so Galvanic half-cells, wired Breadboard/LED, and Gel tank display together clear of the fume hood wall.
4. `src/store/labStore.ts`: Moved `vessel-rbf-luminol` to `[0.24, BENCH_TOP_Y, 0.22]` so it clears the fume hood left wall (`x=0.405`) without clipping.
5. `src/ui/LabHUD.tsx` & `src/ui/InventoryDrawer.tsx`: Fixed Inspector vessel selector labels from `"mL"` to readable vessel names (`Erlenmeyer`, `Beaker`, `RBF`, `Graduated`, `Hood`).

---

## Phase Summary

### Phase 1 — Project Scaffold, Core Schemas, 3D Lab Bench & Base Fluid Shader
- Vite 6, React 19, TypeScript 5.7 strict, Tailwind CSS v4, shadcn/ui primitives, Zustand 5, Three.js `0.175.0`, R3F `9.1.2`, Drei `10.0.6`, Postprocessing `3.0.4`, Rapier `2.1.0`, `three-mesh-bvh`, and Vitest 3.
- Frozen shared scientific schemas in `src/engine/types.ts`, procedural epoxy-resin benchtop, recessed fume hood, 3-mode lighting (Daylight / Dim Lab / UV Darkroom), hollow borosilicate glassware, and base GLSL fluid shader.

### Phase 2 — Scientific Simulation Engine (Web Worker) & Reagent Seeder
- `src/engine/data/reagents.json` (**130 reagents**), `src/engine/data/reactionRules.json` (**40 rules**), `src/engine/data/tools.json` (**111 items**).
- Pure TS solvers in `src/engine/chemistry/` (`constants`, `reagentCatalog`, `phSolver`, `thermoKinetics`, `gasAndPressure`, `solubilitySolver`, `colorMixer`, `simulationEngine`).
- Comlink Web Worker (`src/engine/worker.ts`) and client adapters (`src/engine/workerClient.ts` with `LocalWorkerBackend` + `RemoteFastAPIBackend`).
- PubChem PUG-REST reagent seeder CLI at `tools/seed-reagents.ts` (284-compound seed bank, `--dry-run`, `--offline`, rate-limit backoff).

### Phase 3 — 3D Lab Interactions, In-Liquid Diffusion, Smoke Physics & Fancy VFX
- Full GLSL `LiquidDiffusionMaterial.ts` (up to 8 plumes: `diffusion`, `precipitate_cloud`, `clock_wave`, `glow`; immiscible layering; frost overlay; boiling agitation; vortex swirl).
- `BorosilicateVessel.tsx` with tilt-to-pour stream, crack/shatter state, and drag/snap placement.
- 7 benchtop equipment rigs (`BunsenBurner3D`, `MagneticHotplate3D`, `BuretteStand3D`, `SmokeGenerator3D`, `LaserPointer3D`, `AnalyticalBalance3D`, `AttachableProbes3D`).
- 6 VFX systems (`VolumetricSmokeSystem` with real molar-mass buoyancy, `BubblesSystem`, `CrystalGrowth3D`, `FoamEruption3D`, `SparksAndFlameSpectra`, `HeatShimmerAndPop`).
- Rapier fixed colliders and free `OrbitControls` camera even while paused/scrubbing.

### Phase 4 — Triggered 3D Slow-Mo Replay Studio, Live Telemetry & Molecule Viewer
- `src/engine/replay/ReplayRecorder.ts` (30–60 Hz ring buffer, 3 s pre-trigger, auto-triggers, interpolation, A-B loop, serialization).
- `src/store/replayStore.ts` + `src/ui/ReplayStudioBar.tsx` (0.05×–10× speed, scrubber with event markers, A-B loop, frame step, IndexedDB save, `.webm` capture).
- `src/store/telemetryStore.ts` + `src/ui/TelemetryDock.tsx` (10 Hz `plotly.js-dist-min` graphs synced with replay playhead, 1st-derivative titration equivalence marker, CSV/PNG export).
- `src/ui/MolecularModal.tsx` (`@rdkit/rdkit` WASM SMILES parser + Three.js 3D viewer with deterministic fallback + 118-element Periodic Table).

### Phase 5 — Electrochemistry, Bio-Lab & 3D Mini-Electronics Sandbox
- `src/engine/electrochem/electrochemSolver.ts` (Nernst, Faraday, electrodes Zn/Cu/Ag/Fe/Mg/Pt/C, salt bridges, electrolysis gases).
- `src/engine/biochem/biochemSolver.ts` (Michaelis-Menten, denaturation/pH curves, competitive/non-competitive inhibition, colorimetric assays, gel migration linear in `−log10(bp)`).
- `src/engine/circuits/mnaSolver.ts` (`mathjs` Modified Nodal Analysis DC solver, piecewise-linear LED with burnout latching).
- `src/scene/electro-sandbox/` (`GalvanicCellRig3D`, `BreadboardCircuit3D`, `GelElectrophoresisTank3D`, `ElectroBioSandbox3D`).

### Phase 6 — Curriculum Hub (AP / IB / A-Level) & 3D Asset Pipeline Tools
- `src/engine/data/curriculum.json` (**13 guided practicals**: 5 AP, 2 IB SL, 2 IB HL, 4 A-Level).
- `src/store/curriculumStore.ts` + `src/ui/CurriculumHub.tsx` (live auto-verified checklists, % error, Markdown/HTML lab report export).
- Asset pipeline CLIs: `tools/fetch-online-models.ts` (Sketchfab v3 / Poly Pizza + `@gltf-transform/cli`) and `tools/blenderkit-to-glb.py` (headless Blender PBR bake + decimate + Draco `.glb`).

### Phase 7 — Offline-First PWA, IndexedDB Persistence & Performance Polish
- `vite.config.ts` (`vite-plugin-pwa`, standalone manifest, 50 MiB Workbox limit, CacheFirst runtime caching for `/models/*.glb` and `/wasm/*`).
- `src/lib/offlineDb.ts` (IndexedDB wrapper for benches, replays, asset packs, reagent cache).
- `src/scene/AssetRegistry.ts` (`.glb` loader with procedural fallback & IndexedDB cache).
- `src/ui/OfflineManager.tsx` (`OfflineManager` modal + `OfflineStatusBadge`).
