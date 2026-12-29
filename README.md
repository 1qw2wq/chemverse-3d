# ChemVerse 3D

**Live Demo:** [https://1qw2wq.github.io/chemverse-3d/](https://1qw2wq.github.io/chemverse-3d/)

An offline-first interactive **3D Chemistry, Biochemistry, and Electronics Laboratory** built with React 19, TypeScript, Three.js / React Three Fiber, custom GLSL fluid shaders, Web Worker scientific solvers, RDKit WASM, Plotly telemetry, and Workbox PWA caching.

---

## Key Features

### Realistic 3D Lab & Fluid Optics
- Procedural **borosilicate glassware** (`LatheGeometry` with rolled rims, capillary meniscus, enamel `BORO 3.3` graduations, and capacity-proportional scaling from 50 mL to 1000 mL).
- Custom GLSL **`LiquidDiffusionMaterial`** supporting up to 8 simultaneous localized plumes (`diffusion`, `precipitate_cloud`, `clock_wave`, `glow`), swirl advection tied to magnetic stir RPM & thermal convection, Beer-Lambert depth shading (preserving authentic dark colors like Prussian Blue, Copper-Ammonia, KMnO₄, and Blood-Red Fe(SCN)²⁺ without gray washout), immiscible phase layering, settling sediment floors, frost overlay, vigorous boiling agitation, and over-pressure shattered glass.
- **Buoyant Volumetric Smoke & VFX**: real molar-mass gas buoyancy (`CO₂` dry ice & `LN₂` fog pool and cascade over beaker rims; `NH₃ + HCl` white smoke & hot gases rise into the fume hood), bubbles, branching crystal dendrites, Elephant Toothpaste foam eruption, flame emission spectra, and Tyndall laser scattering.
- 3-mode lighting: **Daylight Lab**, **Dim Lab**, and **UV Darkroom** with selective HDR bloom.

### 260+ Reagents, 90+ Reactions & 215+ Lab Tools
- Real scientific Web Worker simulation engine covering stoichiometry, thermochemistry (`ΔH`, `ΔG`, `Cp`, boiling/melting plateaus), Arrhenius kinetics, ideal gas + Antoine vapor pressure, exact acid-base pH (strong/weak/buffers/polyprotic), `Ksp` solubility precipitation, redox `E°` spontaneity, and 14+ pH/redox indicators including the full Red Cabbage anthocyanin spectrum and nonpolar `I₂`/`Br₂`/Sudan III extractions.
- **215+ searchable vessels, equipment & playable 3D bench items** including 23 distinct realistic, non-shiny procedural 3D item models (Crucible, Evaporating Dish, Petri Dish, Büchner Funnel, Mortar & Pestle, Reagent Bottle, Dropper Pipette, Test Tube Rack, Condenser, Ice Bath, Centrifuge, UV-Vis Spectrophotometer, Wash Bottle, pH Strip Pack, Spatula, Stir Rod, Crucible Tongs, Calorimeter Cup, Gas Syringe, Water Bath, Distillation Rig, Kipp's Gas Generator, and Pipette Pump).
- **18 one-click preset demonstrations** (Titration Swirl, PbI₂ Precipitate, Dry Ice Fog, NH₃ + HCl Smoke, Luminol Glow, Elephant Toothpaste, Iodine Clock, Hot Ice Crystals, Over-Pressure Shatter, Prussian Blue, Blood-Red Complex, Chromate/Dichromate, Blue Bottle, Chemical Chameleon, Copper-Ammonia, Liquid Nitrogen Fog, Calcium Carbide Gas, Red Cabbage Rainbow).

### Electrochemistry, Biochemistry & 3D Circuits Sandbox
- **Galvanic / Electrolytic Half-Cells**: interchangeable electrodes (`Zn`, `Cu`, `Ag`, `Fe`, `Mg`, `Pt`, `C`), Nernst voltage, Faraday plating mass/corrosion & electrolysis gas evolution.
- **Interactive Breadboard & MNA Solver**: DC supply, color-banded resistors, potentiometer, toggleable switch, LEDs with brightness & over-current burnout smoke puff, digital multimeter — wired so the Galvanic cell lights a 3D LED.
- **Enzyme Kinetics & Gel Electrophoresis**: Michaelis-Menten kinetics with temperature denaturation, pH curve, competitive/non-competitive inhibitors, colorimetric bio-assays (Biuret, Benedict's, Lugol's, Sudan III), and fluorescent DNA band migration proportional to `log10(bp)`.

### AP / IB / A-Level Curriculum Hub & Micro-Animations
- **13 guided practicals** across AP Chemistry (5), IB SL/HL (4), and A-Level Chemistry (4) with live auto-verified step checklists, `% error` calculation, and exportable Lab Reports.
- **Interactive SVG Particle-Level Micro-Animations** for all 13 labs, complete with balanced chemical equations, exam formula-sheet equations, exam key points, and 1-click **"Plot Exam Graphs"**.

### Replay Studio, Custom Pre/Post Telemetry Plotting & Molecular Viewer
- **3D Slow-Mo Replay Studio**: 30–60 Hz ring buffer with 3-second pre-trigger, auto-triggers, `0.05×–10×` playback, A–B looping, free OrbitControls camera while paused/scrubbing, IndexedDB save, and `.webm` video export.
- **Continuous 10 Hz Telemetry & Custom Plot Builder**: records all channels (`T`, `P`, `pH`, `V`, reaction rate, Beer-Lambert absorbance, gas evolved, conductivity, voltage/current/power, and species molarities) even when panels are closed. Build custom Plotly graphs **before starting or after finishing** any experiment, with optional 1st-derivative `dpH/dV` equivalence markers and CSV/PNG export.
- **3D Molecular Viewer & Periodic Table**: `@rdkit/rdkit` WASM SMILES parser with ball-and-stick / space-filling viewer and interactive 118-element Periodic Table.

### Mobile Mode, Zen Minimize & Offline-First PWA
- **Mobile Mode** (auto-enabled on narrow/touch viewports with manual toggle): bottom touch navigation bar, single active slide-up sheet, reduced shadow/particle budgets, and touch-tuned OrbitControls.
- **Per-panel Minimize & Zen Mode (`H`)**: collapse individual panels or minimize everything to a single compact restore chip.
- **Offline-First PWA**: Workbox Service Worker caches the app shell, RDKit WASM, chemistry catalogs, and `/models/*.glb` assets; IndexedDB (`idb`) persists benches, replays, asset packs, and reagent caches.

---

## Local Development

```bash
npm install --legacy-peer-deps
npm run dev
```

### Scripts
| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run test` | Run Vitest unit & curriculum test suites |
| `npm run build` | Production build with `/` base path |
| `GITHUB_PAGES=true npm run build` | Production build with `/chemverse-3d/` base path |
| `npm run preview` | Preview production build locally |

### Optional Asset & Data Pipeline Tools
```bash
# Enrich / expand reagents.json via PubChem PUG-REST API
npx tsx tools/seed-reagents.ts --dry-run

# Fetch & Draco/WebP-optimize CC0/CC-BY models from Sketchfab / Poly Pizza
npx tsx tools/fetch-online-models.ts --dry-run

# Convert .blend / .fbx / .obj assets to normalized Draco .glb via Blender
blender --background --python tools/blenderkit-to-glb.py -- --input asset.blend --output public/models/asset.glb
```

---

## Deployment

Pushing to `main` triggers [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml), which builds with `GITHUB_PAGES=true npm run build` and deploys `dist/` directly to GitHub Pages at **`https://1qw2wq.github.io/chemverse-3d/`**.
