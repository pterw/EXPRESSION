# EXPRESSION Visual Overhaul Specification & Implementation Plan

> Execute Work Packages in dependency order. Check each Acceptance Box only after running its verification command or live browser check and observing the stated result.

**Goal** — Elevate EXPRESSION's visual clarity, material depth, lighting contrast, spatial framing, UI readability, and illustrated fallback parity across all five chapters without compromising instructional fidelity, client-only packaging, accessibility, or 60 fps desktop interactivity.

**Architecture** — Upgrade the existing Three.js r187 / React Three Fiber 9.8.2 / Drei 10.7.9 rendering stack first (directional `PCFShadowMap` lighting, studio IBL contrast, scale-scoped `GTAOPass`, Fresnel/concavity surface shaders, and scale-aware stage depth) behind the existing `three/` and scene seams (`shaderExtension.ts`, `lookSettings.ts`, `SceneDirector.tsx`, `StageCanvas.tsx`), then resolve chapter-specific geometry, cutaway, and framing defects, DOM HUD overflow, keyboard focus traps, and semantic SVG parity in `IllustratedView.tsx`.

**Tech Stack** — Node.js 24 LTS (>=22), pnpm 9.15.0, TypeScript (strict), React 19.3.1, React Router 7.18.7, Vite 6.4.6, Tailwind CSS 4, Three.js 0.187.0, React Three Fiber 9.8.2, Drei 10.7.9, Playwright Chromium.

**Contract** — [Repository rules and maintenance matrix](../../../AGENTS.md), [rendering performance record](../../rendering-performance.md), and [PR #19](https://github.com/pterw/EXPRESSION/pull/19) baseline (`a9a4d5e920fd8054d516bc3ee3d94fecd337a5fe`). Reference design tokens in [DESIGN.md](../../../apps/vite/design/DESIGN.md) are informative only, not binding.

---

## Global Constraints

- **Scope boundary (until user approval):** Only housekeeping and this specification document are authorized initially. Application implementation, dependency installation, and publication wait until explicit specification approval.
- **Core instructional & interaction rules (`AGENTS.md`):** Preserve journey order (`Cell -> Transcription -> RNA processing -> Nuclear export -> Translation`), single illustrative message continuity (`message.ts` / `timeline.ts` / `sceneEvents.ts`), deterministic phase mapping `[0, 1]` across playback and bidirectional scrubbing, selection vs. camera separation (`SceneDirector.tsx` / `store.ts`), `?xp-capture=1` query semantics (`window.__xpCapture`), reduced-motion behavior, and `?xp-fallback=1` usability.
- **Design & test discipline:** Apply KISS, YAGNI, separation of concerns, and DRY. Extend nearest existing tests (`lookSettings.test.mjs`, `shaderExtension.test.mjs`, `sceneGeometry.test.mjs`, `phaseAudit.test.mjs`, `smoke.browser.mjs`) and add wave-disjoint unit suites (`aoComposer.test.mjs`, `cellTranscriptionGeometry.test.mjs`, `exportTranslationGeometry.test.mjs`, auto-discovered by `tests/**/*.test.mjs`) with deterministic boundary and negative-control checks; never treat a clean render or empty fallback pass as proof of correctness.
- **Branch & commit hygiene:** Work on branches cut from up-to-date `main`. One logical change per commit; Conventional Commit subject in imperative mood, lowercase after scope, max 72 chars per line across subject and body, wrapped body stating what changed, why, and observed verification; no attribution trailers; no local-only worktree, scratch, or tooling paths in tracked files.
- **Pending architecture seams (`2026-12-12-architecture-review.html`):** Candidates 1 (`shaderExtension.ts`) and 2 (`lookSettings.ts`) are merged; Candidates 3–6 (phase table consolidation, `FOCUS_SPECS` anchor inversion, Pol II module extraction, pure `*Model.ts` extraction) remain unmerged. Extend existing `three/helpers.ts`, `three/shaderExtension.ts`, and `three/lookSettings.ts` seams without breaking pending refactor boundaries or inventing parallel tracking wrappers.

---

## Reproducible Baseline & Performance Record

**Source Revision:** `a9a4d5e920fd8054d516bc3ee3d94fecd337a5fe` (merged PR #19, clean `pnpm verify`: 25/25 Node tests, Vite 6.4.6 client build `index` 1,107.14 kB / `StageCanvas` 413.34 kB / CSS 58.31 kB / `index.html` 2,489 B).

**Probe Environment:** Playwright HeadlessChrome `159.0.8154.6` on Windows with NVIDIA GeForce RTX 3070 (`ANGLE D3D11 vs_5_0 ps_5_0`), built `vite preview` server:

- Desktop viewport: `1440 x 900`, `deviceScaleFactor: 1` (canvas `1075 x 640`, `dpr: 1`).
- Mobile viewport: `390 x 844`, `deviceScaleFactor: 3` (`StageCanvas` clamps canvas `dpr: 1.5`, drawing buffer `534 x 781`, CSS `356 x 521`).
- Queries exercised: `?xp-capture=1&xp-still=1&xp-labels=1&xp-cyto=0`, steady-state `?xp-capture=1&xp-ch=N&xp-view=...&xp-p=...&xp-ao=...`, live `/` interaction session, and `?xp-fallback=1` across chapters 0–4.
- Console status: `0` console errors, `0` page errors, `1` repeating third-party deprecation warning (`THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.`, emitted by `@react-three/fiber@9.8.2` internally).

### Baseline Rendering & Timing Metrics (`a9a4d5e`)

| Sample                   | Viewport / DPR             | AO Mode (`aoActive`)   | Draw Calls | Triangles | Programs / Geom / Tex | rAF FPS (p50 / p95 / max ms) | JS Heap (MiB) |
| ------------------------ | -------------------------- | ---------------------- | ---------: | --------: | --------------------- | ---------------------------- | ------------: |
| Ch0 Cutaway `p=0.50`     | Desktop `1075x640` / `1.0` | `global` (`true`)      |        116 |   714,759 | 32 / 38 / 18          | 60.00 (16.7 / 16.7 / 16.8)   |         34.27 |
| Ch0 Cutaway `p=0.50`     | Desktop `1075x640` / `1.0` | `off` (`false`)        |         59 |   387,119 | 25 / 37 / 9           | 60.00 (16.7 / 16.8 / 16.8)   |         24.56 |
| Ch0 Translucent `p=0.50` | Desktop `1075x640` / `1.0` | `global` (`true`)      |        111 |   691,367 | 35 / 42 / 18          | —                            |             — |
| Ch1 Overview `p=0.42`    | Desktop `1075x640` / `1.0` | `global` (`true`)      |         46 |   245,868 | 62 / 51 / 18          | —                            |             — |
| Ch1 Reveal `p=0.42`      | Desktop `1075x640` / `1.0` | `global` (`true`)      |         47 |   279,708 | 21 / 11 / 12          | 59.67 (16.7 / 16.8 / 33.3)   |         37.93 |
| Ch1 Reveal `p=0.42`      | Desktop `1075x640` / `1.0` | `off` (`false`)        |         22 |   156,772 | 61 / 50 / 9           | —                            |             — |
| Ch2 Lariat `p=0.38`      | Desktop `1075x640` / `1.0` | `global` (`true`)      |         28 |    50,788 | 68 / 56 / 18          | —                            |             — |
| Ch2 Lariat `p=0.38`      | Desktop `1075x640` / `1.0` | `off` (`false`)        |         12 |    25,392 | 61 / 55 / 9           | —                            |             — |
| Ch3 Emerge `p=0.38`      | Desktop `1075x640` / `1.0` | `global` (`true`)      |         46 |   211,916 | 18 / 16 / 12          | 60.00 (16.7 / 16.7 / 16.8)   |         20.34 |
| Ch3 Emerge `p=0.38`      | Desktop `1075x640` / `1.0` | `off` (`false`)        |         21 |   105,956 | 77 / 69 / 9           | —                            |             — |
| Ch4 Overview `p=0.48`    | Desktop `1075x640` / `1.0` | `translation` (`true`) |         38 |   112,764 | 14 / 8 / 12           | 60.00 (16.7 / 16.7 / 16.8)   |         24.44 |
| Ch4 Reveal `p=0.48`      | Desktop `1075x640` / `1.0` | `global` (`true`)      |         43 |   127,864 | 18 / 9 / 12           | 60.00 (16.7 / 16.8 / 16.8)   |         13.84 |
| Ch4 Reveal `p=0.48`      | Desktop `1075x640` / `1.0` | `off` (`false`)        |         20 |    66,180 | 84 / 76 / 9           | —                            |             — |
| Ch0 Cutaway `p=0.50`     | Mobile `534x781` / `1.5`   | `global` (`true`)      |        116 |   714,759 | 32 / 38 / 18          | 60.00 (16.7 / 16.8 / 16.8)   |             — |

**Additional Baseline Observations:**

- Desktop cold load to `[data-ready="true"]` + `waitSettled(4)`: `12,226 ms` (under `AO=global` + PMREM studio compile). `StageCanvas.tsx:271` conditionally mounts/unmounts `{ao && <AOComposer />}` on a single `<Canvas>` (no `<Canvas key=...>` remount), yet toggling `aoMode` from `"global"` to `"off"` still took `5,282 ms` (`ch0-ao-off.switchMs`) in baseline capture.
- `AO=global` nearly doubles draw calls (`59 -> 116` in Ch0, `22 -> 47` in Ch1) and triangles (`387k -> 715k` in Ch0, `157k -> 280k` in Ch1) and doubles GPU textures (`9 -> 18`) while producing minimal visible contact contrast on RTX 3070 (`AO_RES = 0.5`, `AO_BLEND = 0.35`, `samples = 10`, `AO_RADIUS = [0.45, 0.3, 0.22, 0.3, 0.3]`, default `AO.radius = 0.3`).

---

## Baseline Audit & Root-Cause Classification

### 1. Confirmed Defects (Live Browser + Source Evidence)

1. **D1 — `ContextPanel` vertical overflow clips structure buttons, `CodonStrip`, and takeaway below the fold without visible scroll cue.**
   - _Evidence:_ At `1440x900`, `aside.xp-context` (`apps/vite/client/components/expression/expression.css:79-82`, `ContextPanel.tsx:111-295`) overflows vertically; in Ch0 only 3 primary chips (`Nucleus`, `Ribosome`, `Cell membrane`) fit above the fold while `Mitochondrion`, `Rough ER`, `Smooth ER`, `Golgi apparatus`, `All structures (16)`, and the takeaway footer sit unseen below scroll. In Ch4 (`Translation`), selecting `Ribosome` and toggling `Show codons` places the entire `CodonStrip` off-screen below the fold.
2. **D2 — `AOComposer` defaults to heavy `"global"` pass with weak grounding and zero directional shadows.**
   - _Evidence:_ `lookSettings.ts:45` defaults `aoMode` to `"global"`, contradicting `Header.tsx:235-237` (`"Translation = safe scope · Global = review"`). `StageCanvas.tsx:188-194, 221-224` mounts `<Rig>` with shadowless lights (no `castShadow`) and `<Canvas>` with no `shadows` prop. `AOComposer.tsx:49-63, 315-339` already filters `excludedFromGBuffer` meshes (`transparent`, `BackSide`, `MeshBasicMaterial`, no-color, and clipping-plane objects) out of `gtao.render`, lines `65-76, 259-313` already mask translucent pixels via `skipsAO` / `renderMask`, and lines `369-372` already update `AO_RADIUS[ch]` per chapter. The residual defect is that defaulting `aoMode` to `"global"` forces a half-resolution (`AO_RES = 0.5`, `samples = 10`), conservatively blended (`AO_BLEND = 0.35`, `AO_RADIUS = [0.45, 0.3, 0.22, 0.3, 0.3]`) `GTAOPass` across all 5 chapters—nearly doubling Ch0 draw calls (`59 -> 116`) and triangles (`387k -> 715k`) while delivering weak grounding without directional shadow maps—and in `"translation"` mode `translucentOnStage` (`134-148`) suppresses AO whenever any color-writing transparent mesh is visible.
3. **D3 — Production build exposes 5 developer review rows inside public "About" popover.**
   - _Evidence:_ `lookSettings.ts:3` sets `export const REVIEW_TOOLS = true` unconditionally, and `Header.tsx:80-109` renders `"Lighting (preview)"` **outside** any `REVIEW_TOOLS` guard while only the other 4 rows (`Header.tsx:110, 142, 183, 215` — `"Palette (dev)"`, `"Surface finish"`, `"Soft scattering"`, `"Contact shading (experimental)"`) check `REVIEW_TOOLS`. Opening `About` (`Header.tsx:79-275`) overlays a ~420 px tall panel covering ~40% of the stage on desktop and nearly the full stage on mobile.
4. **D4 — Translation `Reveal` exhibits boxy translucent tunnel cutoff and buried peptide bonds.**
   - _Evidence:_ In `TranslationScene.tsx:202-289, 700-738`, `tunnelBore` (`BackSide` translucent cylinder with hard mesh ends) draws a sharp rectangular cutout inside the 60S interior cavity (`desktop-ch4-reveal-p48.png`, `mobile-ch4-reveal-p48.png`). Meanwhile, bound peptide spheres (`mesh.scale.setScalar(0.17)` at `:715`, diameter `0.34`) exceed `RES_SP = 0.32` (`:84`), intersecting adjacent beads and concealing the `bondRef` peptide cylinders (radius `0.05` at `:736`) inside the ribosome tunnel; released-chain placement uses separate spacing `PRESENT_SP = 0.38` with alternating `±0.09` Y offsets (`:76, 719-727`).
5. **D5 — Transcription `Reveal` detaches bottom Pol II lobe as a floating oval and `Overview` occludes the bubble.**
   - _Evidence:_ `TranscriptionScene.tsx:642-650` computes a per-vertex `aClamp` weight (`smoothstep(0.28, 0.58, z) * (1 - smoothstep(-0.74, -1.04, y))`) and `658-670` blends fragment alpha (`diffuseColor.a *= mix(1.0, uClampAlpha, vClamp);` — no GLSL `discard`). Because `1 - smoothstep(-0.74, -1.04, y)` drops to `0` for `y <= -1.04`, vertices below `-1.04` remain fully opaque (`alphaFactor = 1.0`) even at front `z >= 0.58`, leaving a detached lower jaw oval below the faded upper-front belt (`desktop-ch1-reveal-p42.png`, `mobile-ch1-reveal-p42.png`). Left-side chromatin also crowds the top-left legend.
6. **D6 — Nuclear Export `ShapeGeometry` cutaway caps create a hard shading seam against `LatheGeometry` bilayer.**
   - _Evidence:_ `ExportScene.tsx:534-576, 885-898` caps the sliced nuclear envelope with planar `ShapeGeometry` faces (`capCore`, `capBand`) meeting curved `LatheGeometry` rings at sharp unblended normals (`desktop-ch3-emerge-p38.png`), while the emerging 5' mRNA tail sweeps close to the bottom `EventCaption`.
7. **D7 — Illustrated fallback (`?xp-fallback=1`) fails pedagogical clarity, contrast, and phase reactivity.**
   - _Evidence:_ `IllustratedView.tsx:9-108` already reads `getPalette(palette).display` (`D.rna`, `D.dna`, etc.) and uses `opacity="0.85"` (`:50`) and `opacity="0.9"` (`:95`) only on machinery/60S ellipses (no 10–35% opacity wrapper, and Ch4 renders an mRNA line, two ribosome ellipses, a tRNA path, and three peptide circles). The real pedagogical defects are dark low-contrast fills (`hsl(205 30% 14%)`, `hsl(206 35% 22%)`), sparse small geometry, zero text/callout labels, and static phase presentation that ignores `useProgress()` and `message.ts` / `timeline.ts` (`desktop-fallback-ch0.png`, `desktop-fallback-ch4.png`, `mobile-fallback-ch0.png`).
8. **D8 — Keyboard shortcut `Escape` and chapter `[` / `]` keys fail when `#xp-progress` range slider retains focus.**
   - _Evidence:_ `Stage.tsx:200-209` returns early for any `target.tagName === "INPUT"`. After scrubbing `#xp-progress` (`type="range"`), pressing `Escape` fails to clear structure selection (confirmed in live browser automation).
9. **D9 — Mobile stage top HUD (`[data-reserve="top"]`) wraps legend text onto two lines and pushes controls downward over the upper model band.**
   - _Evidence:_ In `Stage.tsx:295-324`, the `[data-reserve="top"]` container holds the location/legend card and live toggles; in `mobile-ch1-reveal-p42.png` and `mobile-ch4-reveal-p48.png`, long `subtitle` + 4 legend swatches wrap and displace `Overview | Reveal | Labels` below the top card.
10. **D10 — Unstyled `/404` catch-all route breaks exhibit shell visual continuity.**
    - _Evidence:_ `apps/vite/client/pages/NotFound.tsx:1-7` renders bare `<main><p>Page not found</p></main>` with default browser styling and no navigation link back to `/`.

### 2. Subjective Aesthetic Opportunities

- **A1 — Lighting, shadow grounding, and specular material separation (`StageCanvas.tsx` `<Rig>`, `studioEnvironment.ts`, `cellMaterials.ts`, `shaderExtension.ts`):** All scenes currently rely exclusively on shadowless hemisphere + directional/rim lights (`StageCanvas.tsx:188-194`) and a neutral softbox `STUDIO_ENV`, making spherical/implicit meshes read uniformly matte-pastel (`desktop-ch0-cutaway-p50.png`) with weak depth layering between foreground molecules and background shells. Adding directional soft shadows (`PCFShadowMap`), Fresnel rim sheen tuned per macromolecule class (lipid bilayer vs. nucleic acid vs. globular enzyme), and stronger key-to-fill color temperature separation will markedly improve 3D legibility.
- **A2 — Scale-appropriate stage backdrop (`Stage.tsx:106-154`):** `CellBackdrop` uses a single static blurred SVG (`feGaussianBlur stdDeviation="16"`) behind all five chapters, creating mismatched large-cell shapes behind 2 nm molecular close-ups (`Ch1`–`Ch4`). Replacing it with chapter-scale subtle depth gradients / faint structural context improves focus on foreground macromolecules.
- **A3 — `Ch2` RNA Processing spatial staging (`ProcessingScene.tsx:100-140,458-572`):** At `p=0.38` (`desktop-ch2-lariat-p38.png`), `exon 1` floats across an empty gap left of a low-contrast lilac `spliceosome-body`, making catalytic assembly along a flat horizontal axis visually sparse. Giving the spliceosome stronger volumetric contrast and staging exon/intron proximity in 3D depth improves visual storytelling without changing biological sequence order.
- **A4 — Bead-chain micro-detail & ribosome/Pol II surface contrast:** Replacing uniform bead sameness with subtle scale/specular cues between sugar-phosphate backbones, bases, and polypeptide residues sharpens molecular hierarchy.

### 3. Architectural Limitations

- **L1 — Conditional `AOComposer` mount/unmount pause (`StageCanvas.tsx:221-224, 271`):** Although `StageCanvas` keeps a single `<Canvas>` (no `<Canvas key=...>` prop) and mounts `{ao && <AOComposer />}`, toggling `aoMode` from `"global"` to `"off"` still incurred a `5,282 ms` pause (`ch0-ao-off.switchMs`) in baseline capture. Toggling post-processing must be profiled and reduced without remounting `<Canvas>`.
- **L2 — React 19 / Three r187 `THREE.Clock` deprecation warning:** `@react-three/fiber@9.8.2` triggers `THREE.Clock` deprecation warning once on canvas mount; cannot be eliminated downstream without upstream R3F update or suppressing harmless warning in tests (must remain reported transparently in docs).
- **L3 — Mobile `dpr` clamp (`cap = 1.5`, `dpr={[0.7, 1.5]}` in `StageCanvas.tsx:55, 223`):** Necessary on `390x844` (`deviceScaleFactor: 3`) to protect fill-rate when `Ch0` pushes `715k` triangles under `AO=global`; disabling unnecessary AO on mobile/Ch0 gives headroom for crisp `dpr` up to `2.0` on lightweight molecular chapters.
- **L4 — Pending architecture candidates 3–6 (`2026-12-12-architecture-review.html`):** Scene files (`TranscriptionScene.tsx` 1,349 lines, `ProcessingScene.tsx` 811 lines, `CellScene.tsx` 814 lines) couple pure geometry builders with R3F hooks; visual fixes in WPs 3–4 should keep pure geometry helpers modular (`three/helpers.ts`, `cellMaterials.ts`) rather than deepening R3F component closures.

### 4. Speculative Enhancements (Explicitly Deferred / Non-Goals)

- **S1 — Instanced HDR PBR texture atlases or external `.glb`/KTX2 asset pipeline:** Unnecessary and risks breaking procedural determinism, load speed, and bundle size targets; stay procedural.
- **S2 — Real-time bloom, chromatic aberration, or DoF post-processing:** Bloom washes out dark-room pastel palette and hurts legibility of thin beads/labels; avoid bloom/DoF.
- **S3 — Adopting `n8ao@2.1.1` + `postprocessing@6.39.6` immediately by default:** Deferred unless a gated Task 1.2 benchmark shows upgraded `GTAOPass` + `PCFShadowMap` cannot achieve clean contact shading within budget.

### 5. Genuine Instruction Conflicts Surfaced

Note on tokens: `DESIGN.md:1-179` and `global.css:10-46` agree on HSL primitive tokens (`210 46.7% 5.9%`, `174.4 56.1% 66.1%`) and typography (`IBM Plex Sans`, `JetBrains Mono`, `Space Grotesk`), while `visuals.ts` owns the separate 3D/legend hex palette (`getPalette(palette)`). Two genuine conflicts require explicit resolution:

1. **`lookSettings.ts` `"global"` default + `REVIEW_TOOLS = true` vs. `Header.tsx` copy & `AGENTS.md` YAGNI:** Default `"global"` contradicts `"Translation = safe scope · Global = review"` and doubles GPU draw calls for ordinary visitors, while `Header.tsx:80-109` renders `"Lighting (preview)"` outside `REVIEW_TOOLS`. _Resolution:_ Add `reviewToolsVisible` gated behind `?xp-review=1` (or dev mode), wrap all 5 review rows in `Header.tsx`, and make `"off"` (or verified safe-scoped `"translation"`) the default.
2. **`@vibe/ui` workspace coupling vs. zero runtime consumers:** `apps/vite/package.json` depends on `@vibe/ui` and `global.css` scans `packages/ui/src`, yet `apps/vite/client` imports `0` symbols from `@vibe/ui`. _Resolution:_ Keep `@vibe/ui` untouched unless a component genuinely benefits multiple consumers (e.g., shared `NotFound` action only if styled with existing `.ds-button` / semantic tokens).

---

## Version-Verified Rendering Stack & Skill Mapping

### Verified Package Compatibility (`pnpm view` against locked `pnpm-lock.yaml`)

| Package                   | Installed / Candidate                   | Peer Constraint Against `three@0.187.0` / `react@19.3.1`                                                | Assessment                                                                                                                                                                                                                                                                               |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `three` / `@types/three`  | `0.187.0` (installed)                   | —                                                                                                       | Keep pinned. Use `PCFShadowMap` (`PCFSoftShadowMap` deprecated in r182+).                                                                                                                                                                                                                |
| `@react-three/fiber`      | `9.8.2` (installed)                     | React `^19.0.0`, Three `>=0.156`                                                                        | Keep pinned. Do not mount new `EffectComposer` per remount key.                                                                                                                                                                                                                          |
| `@react-three/drei`       | `10.7.9` (installed)                    | R3F `^9`, Three `>=0.159`                                                                               | Keep pinned. `LocalEnvironment` (`StageCanvas.tsx:69-127`) bakes PMREM from `createStudioEnvironment()` (`STUDIO_ENV.panels`); upgrade `STUDIO_ENV` panel contrast natively without adding external HDR fetches.                                                                         |
| `three/addons` `GTAOPass` | bundled in `0.187.0`                    | Native                                                                                                  | Upgrade first: credit existing `excludedFromGBuffer` (`AOComposer.tsx:49-63, 315-339`) and `skipsAO` / `renderMask` (`65-76, 259-313`); focus on validating/retuning `AO_RADIUS`, `AO_BLEND`, and `AO_RES` alongside `PCFShadowMap` shadows, and export/unit-test `excludedFromGBuffer`. |
| `n8ao` + `postprocessing` | `2.1.1` + `6.39.6` (optional candidate) | `n8ao`: `three >=0.137`, `postprocessing >=6.30.0`; `postprocessing@6.39.6`: `three >=0.168.0 <0.188.0` | **Contingency only:** adds two runtime deps and caps `three <0.188.0`. Require measured proof that native `GTAOPass` + shadows falls short before installing.                                                                                                                            |

### Skill-to-Step Execution Mapping

Invoke relevant repository skills at task start in each Work Package:

- **WP1 (Lighting, Shadows, Shaders, Postprocessing):** `threejs-lighting`, `threejs-materials`, `threejs-shaders`, `threejs-postprocessing`, `threejs-performance`, `r3f-lighting`, `r3f-materials`, `r3f-postprocessing`.
- **WP2 (HUD, Layout, Accessibility, Routes):** `frontend-design`, `web-design-guidelines`, `tdd`.
- **WP3 & WP4 (Chapter Geometry, Meshes, Cutaways, Animation):** `threejs-geometry`, `threejs-materials`, `threejs-animation`, `r3f-geometry`, `r3f-animation`, `codebase-design` (respecting pure helper seams).
- **WP5 (Illustrated Fallback & Final Verification):** `frontend-design`, `web-design-guidelines`, `verification-before-completion`.

---

## Shared Visual Direction & Execution Strategy

**Visual Direction ("Luminous Cryo-EM Atlas"):** Retain `global.css` semantic tokens (`--background` deep slate void and `--primary` teal UI accent) and `visuals.ts` (`getPalette(palette)`) biological identity hues while upgrading 3D scenes from uniform matte-pastel clay to tactile structural contrast: directional key-light warmth with grounded `PCFShadowMap` contact shadows, cool grazing Fresnel rim separation on membranes and proteins, per-class roughness contrast (waxy lipid bilayers `~0.42`, matte nucleic-acid backbones `~0.68`, satin enzyme surfaces `~0.35`, glowing active-site caps/bonds), clean continuous cutaway caps with no floating alpha-fade debris, unobstructed HUD layout (`xp-context` scannable without hidden `CodonStrip`), and bold phase-reactive SVG diagrams in `?xp-fallback=1`.

### Dependency-Derived Three-Agent Execution Strategy

Parallelism is derived strictly from file ownership and rendering dependencies (provider-agnostic across Codex, Claude Code, Antigravity, or OpenCode sessions):

```text
Wave 1 (Serial PR #1):   WP1 — Shared Rendering, Lighting, Shadows, Shaders & Review-Flag Hygiene
                           │
         ┌─────────────────┼─────────────────┐  (Wave 2: 3 parallel disjoint-file PRs after WP1 merges)
         ▼                 ▼                 ▼
Wave 2:  WP2               WP3               WP4
         UI / HUD / A11y   Ch0 Cell &        Ch2 Processing, Ch3 Export &
         & Keyboard / 404  Ch1 Transcription Ch4 Translation Scenes
         └─────────────────┼─────────────────┘
                           ▼
Wave 3 (Serial PR #5):   WP5 — Illustrated Fallback Parity & Cross-Exhibit Regression Gate
```

- **Why WP1 is serial:** All scenes consume `three/{visuals,lookSettings,studioEnvironment,shaderExtension,surfaceFinish,softScatter,relief,helpers}.ts` and `StageCanvas.tsx` (`<Rig>`). Merging WP1 first gives every scene WP stable lighting, shadow-casting conventions, and surface shader slots.
- **Why WP2, WP3, WP4 parallelize safely:** Once WP1 merges, every source and test file in Wave 2 has strictly one owner (`WP2 ∩ WP3 = ∅`, `WP2 ∩ WP4 = ∅`, `WP3 ∩ WP4 = ∅`): WP2 owns DOM/CSS/Router files (`expression.css`, `ContextPanel.tsx`, `Stage.tsx`, `JourneyDock.tsx`, `LabelProjector.tsx`, `NotFound.tsx`, `tests/smoke.browser.mjs`); WP3 owns Ch0/Ch1 scene files (`scenes/{cellBuild,cellParts,cellEr,cellMaterials,CellScene,TranscriptionScene,transcriptionPolymeraseData}.*`, `tests/cellTranscriptionGeometry.test.mjs`); and WP4 owns Ch2–Ch4 scene files (`scenes/{ProcessingScene,ExportScene,TranslationScene,translationTrnaGeometry}.*`, `tests/exportTranslationGeometry.test.mjs`). Cross-wave edits stay cleanly serialized (`Stage.tsx` WP1 -> WP2; `expression.css` & `smoke.browser.mjs` WP2 -> WP5).
- **Handoff & Resumability Protocol:** Every Work Package merges via an independent PR checkpoint (`pnpm verify`, `git --no-pager diff --check`, Playwright screenshot/interaction verification) and leaves a verified state record so any agent/provider can resume cleanly at WP or Task boundaries.

---

## Work Package 1 — Rendering Stack, Lighting, Shadows & Surface Foundation

- **PR Checkpoint:** PR #1 (`feat(rendering): ground scenes with shadows, shader relief, and clean defaults`)
- **Prerequisites:** Merged PR #19 (`main` at `a9a4d5e` or newer).
- **Merge-Order Dependency:** **Must merge before WP2, WP3, WP4, and WP5.**
- **Scope & Owned Files:** `apps/vite/client/components/expression/{StageCanvas.tsx,Header.tsx,Stage.tsx}`, `apps/vite/client/components/expression/three/{lookSettings.ts,studioEnvironment.ts,AOComposer.tsx,shaderExtension.ts,surfaceFinish.ts,softScatter.ts,relief.ts,helpers.ts,visuals.ts}`, `apps/vite/tests/{lookSettings.test.mjs,shaderExtension.test.mjs,sceneGeometry.test.mjs,aoComposer.test.mjs}` (new `aoComposer.test.mjs`, auto-discovered by `tests/**/*.test.mjs`).
- **Non-Goals:** Do not install `n8ao`/`postprocessing` unless Task 1.2 benchmark proves native `GTAOPass` + `PCFShadowMap` fails contact-shading acceptance criteria; do not modify scene geometry placement (WP3/WP4) or `ContextPanel.tsx` layout (WP2); leave `SceneAtmosphere.tsx` untouched (unused/unimported module, out of scope — do not import or delete).
- **Integration Gate & Completion Criteria:** `pnpm verify` exits `0`, `git --no-pager diff --check` exits `0`, desktop `1440x900` stays `>= 58 fps` (`p95 <= 16.8 ms`) across all 5 chapters, zero console/page errors, `About` popover hides all 5 review rows by default, and measurable before/after lighting+shadow contrast captures confirm smooth single-Canvas AO toggles (`<= 300 ms` repeat warm toggle).

### Task 1.1 — Gate All 5 Dev Review Rows & Eliminate Costly Global AO Default

- **Dependencies:** None (first task in WP1).
- **Scope & Files:** `three/lookSettings.ts`, `Header.tsx`, `three/AOComposer.tsx`, `StageCanvas.tsx`, `apps/vite/tests/lookSettings.test.mjs`.
- **Technical Requirements:**
  1. Add `readonly reviewToolsVisible: boolean` to `LookSettings` (`lookSettings.ts:11-21`) and include `"reviewToolsVisible"` in `LookSettingsPatch` `Omit<LookSettings, "legacyBaseline" | "aoSupported" | "roleMaterials" | "reviewToolsVisible">` (`lookSettings.ts:23-25`). Expose a pure SSR-safe signature `parseLookSettings(search = "", dev = false): LookSettings` where `reviewToolsVisible = dev || new URLSearchParams(search).get("xp-review") === "1"`. At module init (`lookSettings.ts:160`), pass `Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV)` as `dev` so production builds hide review tools by default while Vite-SSR Node tests (`lookSettings.test.mjs`) remain deterministic (`dev = false` unless explicitly passed). Wrap the entire 5-row review-controls container (`Header.tsx:79-275`, covering `"Lighting (preview)"` at `:80-109` plus `"Palette (dev)"`, `"Surface finish"`, `"Soft scattering"`, and `"Contact shading (experimental)"`) in a single `{reviewToolsVisible && (...)}` guard and remove/unexport unused `REVIEW_TOOLS = true`, while keeping URL capture overrides (`?xp-ao=...`, `?xp-light=...`, `?xp-palette=...`) independent of `reviewToolsVisible`.
  2. Change default `aoMode` in `parseAOMode` (`lookSettings.ts:45`) from `"global"` to `"off"` (or verified `"translation"` if Task 1.2 proves it meets budget) so ordinary visitors do not pay a 2x triangle/draw-call `EffectComposer` cost.
  3. Keep a single `<Canvas>` in `StageCanvas.tsx` (no `<Canvas key=...>` prop). Profile the `5,282 ms` pause when toggling `{ao && <AOComposer />}` (`StageCanvas.tsx:271` + `AOComposer.tsx` setup/compile/render) and eliminate or reduce the warm toggle cost (target repeat warm toggle `<= 300 ms` while keeping `aoMode: "off"` free of `AOComposer` overhead at startup).
- **Verification & Negative Controls:**
  - Update the 4 existing deep-equality fixtures (`lookSettings.test.mjs:39, 54, 69, 84`) from `aoMode: "global"` to the new default (`"off"` / `"translation"`) and include `reviewToolsVisible: false`. Add table-driven assertions for `""` (`reviewToolsVisible: false`, `aoMode: "off"`), `"?xp-review=1"` (`reviewToolsVisible: true`), `dev = true` (`reviewToolsVisible: true`), and `"?xp-ao=global"` (`aoMode: "global"` with `reviewToolsVisible: false`).
  - _Negative control:_ Temporarily assert `aoMode === "global"` or `reviewToolsVisible === true` on empty query string (`dev = false`) and confirm test fails.
- **Performance & Visual Check:** Compare `About` popover capture before vs. after (`1440x900` & `390x844`): verify production `About` popover contains exhibit description only (0 review rows) by default, displays all 5 rows with `?xp-review=1`, and `ch0-cutaway` draw calls drop from `116` to `<= 65`.

- [ ] Add `reviewToolsVisible` (`parseLookSettings(search = "", dev = false)`), gate all 5 review rows in `Header.tsx:79-275`, update `parseAOMode` (`lookSettings.ts:45`) default, and profile/reduce single-Canvas `{ao && <AOComposer />}` warm toggle cost (`<= 300 ms`).
- [ ] Update the 4 existing fixtures (`lookSettings.test.mjs:39, 54, 69, 84`) and add table-driven assertions + negative control for defaults, `?xp-review=1`, `dev = true`, and `?xp-ao=global`; run `pnpm --filter @vibe/app-vite test`.
- [ ] Verify in `vite preview` (`1440x900` and `390x844`) that production `About` shows 0 review rows by default and all 5 rows with `?xp-review=1`, `?xp-capture=1` queries still work, and Ch0 draw calls drop below 65 with `0` console errors.

### Task 1.2 — Directional `PCFShadowMap` Grounding, Studio IBL Upgrade & Stack-First AO Evaluation

- **Dependencies:** Task 1.1.
- **Scope & Files:** `StageCanvas.tsx`, `three/studioEnvironment.ts`, `three/AOComposer.tsx`, `three/visuals.ts`, `apps/vite/tests/aoComposer.test.mjs`.
- **Technical Requirements:**
  1. Enable shadow rendering on `<Canvas>` in `StageCanvas.tsx:221-255` with explicit `gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap` in `onCreated` (explicitly avoid deprecated `THREE.PCFSoftShadowMap`). Configure the live `key` `<directionalLight>` in `<Rig>` (`StageCanvas.tsx:190`) with `castShadow`, calibrated tight orthographic shadow frustum (`shadow-camera-left/right/top/bottom/near/far`) keyed to chapter scale (`Ch0` vs `Ch1–Ch4`), `shadow-mapSize={[1024, 1024]}` (desktop; `512` on low DPR), and `shadow-bias` / `shadow-normalBias` tuned to eliminate shadow acne.
  2. Upgrade `STUDIO_ENV.panels` (`visuals.ts:295-338`) and `createStudioEnvironment()` (`studioEnvironment.ts`) with higher-contrast warm key (`#fff6e8`) vs. cool cyan/slate rim (`#6db3d8`) radiance panels and calibrated `environmentIntensity` so specular highlights trace organelle contours and macromolecular grooves.
  3. Build on existing `AOComposer.tsx:49-63, 315-339` (`excludedFromGBuffer` + visibility hiding in `gtao.render`), `65-76, 259-313` (`skipsAO` / `renderMask`), and `369-372` (per-chapter `AO_RADIUS[ch]` updates): validate and retune `AO_RADIUS` (`[0.45, 0.3, 0.22, 0.3, 0.3]`, default `0.3`), `AO_BLEND` (`0.35`), and `AO_RES` (`0.5`) alongside `PCFShadowMap` shadows so AO adds clean crevice darkening without noisy haloes. Export `excludedFromGBuffer` (pure predicate, no WebGL/DOM required) for unit testing.
  4. _Gated `n8ao` Contingency:_ Benchmark `Ch0` and `Ch4` frame times and capture contact depth after steps 1–3. Only if `GTAOPass` + `PCFShadowMap` fails visual crevice grounding OR drops below `58 fps` under active AO on desktop `1440x900`, spike `n8ao@2.1.1` + `postprocessing@6.39.6` (`three < 0.188.0`) in an isolated check before proposing a lockfile change.
- **Verification & Negative Controls:**
  - Verify `renderer.shadowMap.type === THREE.PCFShadowMap` and live `<Rig>` `directionalLight.castShadow === true` via `window.__xpCapture` or unit helper check; confirm zero shadow-acne striping at oblique camera angles in Ch0 and Ch4.
  - Add `apps/vite/tests/aoComposer.test.mjs` testing exported `excludedFromGBuffer`: verify `transparent: true`, `BackSide`, `MeshBasicMaterial`, `userData.noAO`, and `clippingPlanes` meshes return `true` while an opaque `MeshPhysicalMaterial` returns `false`.
  - _Negative control:_ Temporarily remove or invert the `x.transparent` branch in `excludedFromGBuffer` and confirm `aoComposer.test.mjs` fails loudly.
- **Performance & Visual Check:** Desktop `1440x900` steady-state `>= 58 fps` (`p95 <= 16.8 ms`) with shadows active across Ch0–Ch4; side-by-side before/after captures at `Ch0 p=0.50`, `Ch1 p=0.42`, `Ch4 p=0.48`.

- [ ] Enable `THREE.PCFShadowMap` on `<Canvas>` and configure live `<Rig>` key directional shadow rig (`StageCanvas.tsx:190, 221-255`) + warm/cool `STUDIO_ENV` panel contrast (`visuals.ts`, `studioEnvironment.ts`).
- [ ] Validate and retune `AO_RADIUS`, `AO_BLEND`, and `AO_RES` alongside `PCFShadowMap` shadows in `three/AOComposer.tsx`, export `excludedFromGBuffer`, and document benchmark results comparing upgraded native stack vs. `n8ao` contingency.
- [ ] Add `apps/vite/tests/aoComposer.test.mjs` (with negative control) and capture Ch0/Ch1/Ch4 desktop & mobile renders confirming contact grounding, absence of shadow acne, `>= 58 fps` desktop budget, and reduced-motion stillness.

### Task 1.3 — Surface Finish, Fresnel Rim, Shared Cutaway Helpers & Scale-Aware Backdrop

- **Dependencies:** Task 1.2.
- **Scope & Files:** `three/{shaderExtension.ts,surfaceFinish.ts,softScatter.ts,relief.ts,helpers.ts}`, `Stage.tsx`, `apps/vite/tests/{shaderExtension.test.mjs,sceneGeometry.test.mjs}`.
- **Technical Requirements:**
  1. Extend `shaderExtension.ts` / `surfaceFinish.ts` / `softScatter.ts` with biological material-class presets + Fresnel rim / specular differentiation (lipid membrane sheen/Fresnel rim vs. nucleic-acid matte-satin contrast vs. enzyme globular micro-relief) while keeping semantic base hues distinguishable and tested against `shaderExtension.test.mjs` cache-key invariants.
  2. Strengthen `relief.ts` vertex-color concavity curve carefully within bounded hue-preserving range so folded ER, Golgi, Pol II, and ribosome cavities read sharply even with AO off.
  3. Building on the existing `capDomeGeometry()` helper (`helpers.ts:118-127`, already used by all four molecular/cutaway scenes), add a **new shared smooth cutaway rim / bevel helper** in `three/helpers.ts` for reuse in WP3/WP4.
  4. Replace the oversized blurred cell silhouette in `CellBackdrop` (`Stage.tsx:106-154`) for molecular chapters (`Ch1`–`Ch4`) with a clean scale-appropriate dark-lab depth gradient/grid or subtle bokeh matching each chapter's compartment (`Nucleus` vs `Cytoplasm`) while keeping `Ch0` contextual halo.
- **Verification & Negative Controls:**
  - Credit existing baseline coverage (`shaderExtension.test.mjs:165-209` cache-key composition/idempotence, `sceneGeometry.test.mjs:232-256` relief hue preservation, `sceneGeometry.test.mjs:263-305` `capDomeGeometry` freshness/taper) and extend tests strictly for newly added work:
    1. Extend `shaderExtension.test.mjs` for the **new** Fresnel/material-class shader extension slots and multi-slot `customProgramCacheKey` combinations.
    2. Extend `sceneGeometry.test.mjs` for **manifold closure / outward winding** of the new shared cutaway rim helper (and updated `relief.ts` inner-vs-outer contrast bounds if tightened).
  - _Negative control:_ Mutate/omit a new Fresnel/material-class slot or cache-key suffix in `shaderExtension.test.mjs` and invert cutaway rim winding in `sceneGeometry.test.mjs`; confirm both checks fail loudly.
- **Performance & Visual Check:** Confirm `pnpm verify` exits `0`, `?xp-capture=1` shader compilation introduces no WebGL warnings/errors, and Ch0–Ch4 backdrop contrast improves subject-ground separation on `1440x900` and `390x844`.

- [ ] Implement biological material-class presets, Fresnel rim tuning, and hue-safe concavity refinement in `three/{shaderExtension,surfaceFinish,softScatter,relief}.ts`.
- [ ] Add the new shared smooth cutaway rim / bevel helper in `three/helpers.ts` (building alongside existing `capDomeGeometry`) and scale-aware `CellBackdrop` separation in `Stage.tsx`.
- [ ] Extend `shaderExtension.test.mjs` (new Fresnel/material-class slot keys) and `sceneGeometry.test.mjs` (new cutaway rim manifold closure/winding) with negative controls; run `pnpm verify` and inspect Ch0–Ch4 visual captures.

---

## Work Package 2 — UI/HUD Layout, Accessibility, Keyboard Ergonomics & Route Polish

- **PR Checkpoint:** PR #2 (`fix(ui): fix ContextPanel scroll visibility, mobile HUD overlap, and slider focus shortcuts`)
- **Prerequisites:** WP1 merged.
- **Merge-Order Dependency:** Parallelizable with WP3 and WP4 (disjoint file ownership).
- **Scope & Owned Files:** `apps/vite/client/components/expression/{ContextPanel.tsx,expression.css,Stage.tsx,JourneyDock.tsx,LabelProjector.tsx}`, `apps/vite/client/pages/NotFound.tsx`, `apps/vite/tests/smoke.browser.mjs`.
- **Non-Goals:** Do not alter `chapters.ts` instructional copy, `message.ts` phase math, or 3D scene geometry/materials.
- **Integration Gate & Completion Criteria:** `pnpm verify` and `pnpm --filter @vibe/app-vite smoke` exit `0`; `CodonStrip` and primary structure buttons fit or provide clear accessible scroll affordance without hidden cutoffs at `1440x900`; `Escape` clears selection when `#xp-progress` is focused; mobile `390x844` top HUD preserves canvas height without 2-line control collision; `/missing-route` renders themed 404 with `<Link to="/">`.

### Task 2.1 — `ContextPanel` Fold Budget, Scroll Affordance & Mobile Stage HUD Compactness

- **Dependencies:** WP1 merged.
- **Scope & Files:** `ContextPanel.tsx`, `expression.css`, `Stage.tsx` (HUD bar classes on `[data-reserve="top"]` / `[data-reserve="bottom"]`), `LabelProjector.tsx`, `apps/vite/tests/smoke.browser.mjs`.
- **Technical Requirements:**
  1. Rebalance `ContextPanel.tsx` and `expression.css` spacing (`1440x900` desktop): ensure primary `A closer look` structure chips, selected structure detail + `CodonStrip` (Ch4 when `Show codons` toggled), and takeaway are either visible above the fold or signaled by a persistent scroll-affordance gradient + sticky selected/codon drawer so `Show codons` never opens unseen below the viewport fold.
  2. Tighten mobile (`<=767px`) `[data-reserve="top"]` (`Stage.tsx:295-324`) and `[data-reserve="bottom"]` (`Stage.tsx:393-415`) layout in `Stage.tsx` / `expression.css` so view toggles (`Cutaway/Translucent`, `Overview/Reveal`) and labels align cleanly without pushing down over the 3D centerpiece.
  3. Improve `LabelProjector.tsx` label separation / clamping on narrow viewports so `.xp-label[data-on="true"]` callouts (`Ribosome`, `tRNA`, `RNA polymerase`) do not clip into HUD chrome or stack identically.
- **Verification & Negative Controls:**
  - Add an explicit **`390x844` (`deviceScaleFactor: 3`) mobile page** in `apps/vite/tests/smoke.browser.mjs` (for both 3D stage and `?xp-fallback=1`) in addition to desktop (`1440x900` / `1280x800`).
  - Add Playwright assertions in `smoke.browser.mjs`:
    - Desktop `1440x900`: select `Ribosome` in Ch4, click `Show codons`, and assert the `CodonStrip` element (`details` / `ol`) bounding box intersects visible `aside.xp-context` viewport (`box.top >= ctx.top && box.bottom <= ctx.bottom`).
    - Mobile `390x844` (with labels enabled): assert `await page.locator('.xp-label[data-on="true"]').count() > 0` (preventing a vacuous 0-element pass), assert `[data-reserve="top"]` bottom does not overlap any `.xp-label[data-on="true"]` box or canvas upper-center band (`topBox.bottom <= stageBox.top + stageBox.height * 0.35`).
  - _Negative control:_ Simulate top-HUD overlap or hidden/overflowing `CodonStrip` and verify `smoke.browser.mjs` fails loudly.
- **Performance & Visual Check:** Capture before/after `desktop-ch0-cutaway-p50`, `desktop-ui-ch4-codons-selected`, and `mobile-ch1-reveal-p42` / `mobile-ch4-reveal-p48`; `0` layout shifts during play/scrub.

- [ ] Redesign `ContextPanel.tsx` & `expression.css` vertical budget / scroll affordance so `CodonStrip` and structure chips are reachable and visible at `1440x900`.
- [ ] Refine mobile `[data-reserve="top"]` / `[data-reserve="bottom"]` wrapping (`Stage.tsx:295-324, 393-415`) and `LabelProjector.tsx` clamping at `390x844`.
- [ ] Add desktop `CodonStrip` visibility and mobile `390x844` (`deviceScaleFactor: 3`) `.xp-label[data-on="true"]` / `[data-reserve="top"]` overlap checks (with negative controls) to `apps/vite/tests/smoke.browser.mjs`; verify captures + `pnpm verify`.

### Task 2.2 — Keyboard Shortcuts After Slider Scrub, Focus Rings & Styled `NotFound` Route

- **Dependencies:** Task 2.1.
- **Scope & Files:** `Stage.tsx`, `JourneyDock.tsx`, `apps/vite/client/pages/NotFound.tsx`, `apps/vite/tests/smoke.browser.mjs`.
- **Technical Requirements:**
  1. Fix `onGlobalKey` in `Stage.tsx:197-226`: allow `Escape` (clear active selection) when focus is on `<input type="range">` (`#xp-progress`) or `<button>`, blocking shortcut keys only on text-entry inputs (`text`, `search`, `textarea`, `select`, `contentEditable`) or when `[` / `]` / arrow keys natively belong to range slider interaction.
  2. Verify visible focus indicators (`focus-visible`) on all interactive controls (`Start journey`, `Play/Pause`, chapter tabs, `#xp-progress`, structure chips, `About`, `Reset view`) and `prefers-reduced-motion: reduce` behavior.
  3. Style `NotFound.tsx` using existing dark-atlas tokens (`bg-background text-foreground`) and a React Router `<Link to="/">` action (preserving Vite `BASE_URL`, checked above catch-all in `App.tsx`, updating `smoke.browser.mjs` check if locator text stays `"Page not found"` inside `#root main`).
- **Verification & Negative Controls:**
  - Extend `smoke.browser.mjs`: scrub `#xp-progress`, select a structure, scrub again, press `Escape`, and assert selection clears (`Clear selection` disappears); reload `/missing/chapter/` and verify visible `Page not found` inside `#root main` plus functional `<Link to="/">` returning to lesson.
  - _Negative control:_ Restore old `target.tagName === "INPUT"` guard temporarily in scratch trial and verify `smoke.browser.mjs` fails.
- **Performance & Visual Check:** Manual keyboard walkthrough (`Tab`, `Space`, `ArrowLeft/Right`, `Escape`, `r`, `[`, `]`) with reduced-motion enabled.

- [ ] Fix `Escape` handling on `#xp-progress` focus in `Stage.tsx` and verify `focus-visible` + `prefers-reduced-motion` across controls.
- [ ] Style `NotFound.tsx` with exhibit theme tokens and React Router `<Link to="/">` keeping `#root main` `"Page not found"` contract.
- [ ] Add slider-scrub -> `Escape` and 404-home-link checks to `smoke.browser.mjs`; run `pnpm verify` and `pnpm --filter @vibe/app-vite smoke`.

---

## Work Package 3 — Cellular & Transcription Scene Fidelity (Ch0 & Ch1)

- **PR Checkpoint:** PR #3 (`feat(scenes): refine Cell organelle material depth and Transcription Pol II cutaway`)
- **Prerequisites:** WP1 merged.
- **Merge-Order Dependency:** Parallelizable with WP2 and WP4 (disjoint scene files).
- **Scope & Owned Files:** `apps/vite/client/components/expression/scenes/{cellBuild.ts,cellParts.ts,cellEr.ts,cellMaterials.ts,CellScene.tsx,TranscriptionScene.tsx,transcriptionPolymeraseData.ts}`, `apps/vite/tests/cellTranscriptionGeometry.test.mjs` (new suite auto-discovered by `tests/**/*.test.mjs`; leaves WP1-owned `sceneGeometry.test.mjs` and `shaderExtension.test.mjs` untouched).
- **Non-Goals:** Do not touch `ProcessingScene.tsx`, `ExportScene.tsx`, `TranslationScene.tsx`, `ContextPanel.tsx`, `message.ts` phase boundaries, or WP1-owned tests (`sceneGeometry.test.mjs`, `shaderExtension.test.mjs`).
- **Integration Gate & Completion Criteria:** `pnpm verify` exits `0`; Ch0 organelle classes show distinct specular/roughness response and clean `Translucent` interior legibility; Ch1 `Reveal` has zero detached floating jaw fragments and `Overview` reveals DNA-RNA cleft context; Ch0 desktop draw calls `<= 75` (shadows on, AO off) at `>= 58 fps`.

### Task 3.1 — Ch0 Cell Organelle Material Differentiation & Cutaway Rim Polish

- **Dependencies:** WP1 merged.
- **Scope & Files:** `scenes/{cellBuild.ts,cellParts.ts,cellEr.ts,cellMaterials.ts,CellScene.tsx}`, `apps/vite/tests/cellTranscriptionGeometry.test.mjs`.
- **Technical Requirements:**
  1. Assign distinct biological finish presets from WP1 (`cellMaterials.ts`) across cell membrane (translucent phospholipid sheen + crisp cutaway bevel rim), nuclear envelope (subtle nuclear pore relief + inner chromatin depth), rough/smooth ER cisternae (layered tubular specular highlights), Golgi stacks (warm pink-amber subsurface sheen), and mitochondria (inner cristae shadow reception vs. outer capsule).
  2. Enable `castShadow` / `receiveShadow` selectively on hero organelles (`nucleus`, `ER`, `Golgi`, `mitochondria`, `plasmaCutaway`), keeping small cytoplasmic vesicles/particles `castShadow={false}` and excluding `membraneOuter` (`Translucent` view) from casting shadows so interior organelles stay bright.
  3. Verify `Cytoskeleton` (`xp-cyto=1`) filament alpha/depth sorting does not wash out organelle picks or exceed `<= 780k` triangles.
- **Verification & Negative Controls:**
  - Run existing `sceneGeometry.test.mjs` read-only via `pnpm verify` (Golgi ray test, ER path, sphere/nuclear bounds remain green), and add Ch0 material distinctness checks (`roughness` / shader finish keys differ across membrane vs. organelle materials and `membraneOuter` excludes shadow casting in `Translucent`) in `apps/vite/tests/cellTranscriptionGeometry.test.mjs`.
  - _Negative control:_ Force `membraneOuter.castShadow = true` in `Translucent` mode or flatten all organelle roughness to equal `0.5` and confirm `cellTranscriptionGeometry.test.mjs` catches loss of differentiation.
- **Performance & Visual Check:** Capture Ch0 `Cutaway`, `Cutaway+Cytoskeleton`, and `Translucent` (`p=0.50`) at `1440x900` & `390x844`; verify interior organelles shadow onto cutaway bowl cleanly and picking two distinct ribosomes/mitochondria preserves instance identity.

- [ ] Apply per-organelle biological finish/Fresnel contrast and cutaway wall rim polish in `scenes/cellMaterials.ts`, `scenes/cellBuild.ts`, and `scenes/CellScene.tsx`.
- [ ] Configure selective `castShadow` / `receiveShadow` (`membraneOuter` excluded in Translucent) and test instance picking + `Cytoskeleton` toggle.
- [ ] Add Ch0 material-distinctness test in `apps/vite/tests/cellTranscriptionGeometry.test.mjs`, run `pnpm verify` (including read-only `sceneGeometry.test.mjs`), and compare Ch0 before/after desktop/mobile captures (`>= 58 fps`).

### Task 3.2 — Ch1 Transcription Pol II Continuous Clamp Reveal & Chromatin Framing

- **Dependencies:** WP1 merged.
- **Scope & Files:** `scenes/{TranscriptionScene.tsx,transcriptionPolymeraseData.ts}`, `apps/vite/tests/cellTranscriptionGeometry.test.mjs`.
- **Technical Requirements:**
  1. Replace the `y`-gated `aClamp` vertex weight (`TranscriptionScene.tsx:642-650`: `smoothstep(0.28, 0.58, z) * (1 - smoothstep(-0.74, -1.04, y))`, which drives `658-670` fragment alpha blend `diffuseColor.a *= mix(1.0, uClampAlpha, vClamp)` with no GLSL `discard`) with a **pure `z`-only front cutaway** (e.g., `aClamp = smoothstep(zCut0, zCut1, z)` with `zCut0 = 0.24, zCut1 = 0.52`, independent of `y`), keeping smooth alpha blending (`uClampAlpha = 0.08` in `Reveal`) + subtle cut-rim highlight so vertices at `y < -1.04` fade continuously with the rest of the front clamp and never leave an opaque floating oval (`desktop-ch1-reveal-p42.png`). Extract pure helpers `polClampWeight(y: number, z: number): number` and `polRevealAlpha(y: number, z: number, uClampAlpha: number): number = 1 - (1 - uClampAlpha) * polClampWeight(y, z)` (matching `mix(1.0, uClampAlpha, vClamp)`).
  2. In `Overview`, slightly open/sculpt the front clamp silhouette or add subtle translucent windowing on the upper-front cleft so learners still sense DNA-RNA engagement before toggling `Reveal`.
  3. Re-route the left-side `chromatin` curve away from the top-left HUD legend box (`[0..0.35]` screen height on left) and enable `castShadow` / `receiveShadow` between DNA helix, Pol II core, and nascent RNA strand.
- **Verification & Negative Controls:**
  - Add unambiguous unit tests in `apps/vite/tests/cellTranscriptionGeometry.test.mjs` across a dense grid of `(y, z)` on `y in [-1.4, 0]` and `z in [-0.5, 1.0]`: assert `polClampWeight(y, z)` is **monotonically non-decreasing in `z`** (equivalently `polRevealAlpha(y, z, 0.08)` is **monotonically non-increasing in `z`**) AND **invariant across `y <= 0`**, with `polClampWeight(y, 0.60) >= 0.99` (`polRevealAlpha(y, 0.60, 0.08) <= 0.09`) for all `y <= 0` including `y = -1.15`.
  - _Negative control:_ Evaluate the old `smoothstep(0.28, 0.58, z) * (1 - smoothstep(-0.74, -1.04, y))` formula in the test suite and confirm it fails loudly because at `(y = -1.15, z = 0.60)` `polClampWeight === 0` (`polRevealAlpha === 1.0 > 0.09`).
- **Performance & Visual Check:** Inspect Ch1 `Overview` & `Reveal` at `p=0.10`, `0.42`, `0.92` (`1440x900` and `390x844`) and test `Overview -> Reveal -> Overview` transitions cleanly with `0` shader errors.

- [ ] Replace `y`-gated `aClamp` in `TranscriptionScene.tsx:642-650` with pure `z`-only front cutaway + subtle cut-rim highlight and extract pure `polClampWeight` / `polRevealAlpha` helpers (`TranscriptionScene.tsx` / `transcriptionPolymeraseData.ts`) so no detached bottom jaw island appears.
- [ ] Re-frame left chromatin arc clear of top-left HUD legend and tune DNA/Pol II key shadows + `Overview` cleft readability.
- [ ] Add `y <= 0` / `z` monotonicity + `(y = -1.15, z = 0.60)` negative-control tests in `apps/vite/tests/cellTranscriptionGeometry.test.mjs`; run `pnpm verify` and capture before/after Ch1 frames at `p=0.10, 0.42, 0.92`.

---

## Work Package 4 — Processing, Export & Translation Scene Fidelity (Ch2, Ch3 & Ch4)

- **PR Checkpoint:** PR #4 (`feat(scenes): fix spliceosome staging, nuclear pore cutaway seam, and ribosome tunnel/peptide bonds`)
- **Prerequisites:** WP1 merged.
- **Merge-Order Dependency:** Parallelizable with WP2 and WP3 (disjoint scene files).
- **Scope & Owned Files:** `apps/vite/client/components/expression/scenes/{ProcessingScene.tsx,ExportScene.tsx,TranslationScene.tsx,translationTrnaGeometry.ts}`, `apps/vite/tests/exportTranslationGeometry.test.mjs` (new suite auto-discovered by `tests/**/*.test.mjs`; leaves WP1-owned `sceneGeometry.test.mjs` untouched).
- **Non-Goals:** Do not change `message.ts` / `timeline.ts` phase thresholds or `Translation` 5-residue peptide sequence (derive residue names/order directly from `CODONS` in `timeline.ts` excluding `"Stop"`, i.e., `Met-Ala-Phe-Glu-Leu` / `UAA` stop, never duplicating literal residue arrays).
- **Integration Gate & Completion Criteria:** `pnpm verify` exits `0`; Ch2 `p=0.38` shows cohesive exon-intron-spliceosome composition; Ch3 cutaway wall has no planar normal seam and emerging tail clears `EventCaption`; Ch4 `Reveal` shows smooth cavity + visibly distinct peptide beads and bond cylinders across `Overview -> Reveal -> Overview`; `>= 58 fps` desktop.

### Task 4.1 — Ch2 RNA Processing Spliceosome Silhouette & Spatial Depth

- **Dependencies:** WP1 merged.
- **Scope & Files:** `scenes/ProcessingScene.tsx`.
- **Technical Requirements:**
  1. Re-stage `exon 1`, U1/U2 snRNPs, `spliceosome-body`, intron lariat curve, and `exon 2` (`ProcessingScene.tsx`) with subtle 3D arc depth and tighter exon-to-spliceosome proximity during catalysis (`p=0.15–0.55`) so `exon 1` never looks orphaned across dark void (`desktop-ch2-lariat-p38.png`).
  2. Strengthen `spliceosome-body` lighting/concavity relief and rim contrast against the background, unify cutaway/transparency toggles via WP1 `helpers.ts`, and enable crisp contact shadows among spliceosome, lariat loop, and poly(A) polymerase.
- **Verification & Negative Controls:**
  - Verify all Ch2 hotspot pins (`pr.exon`, `pr.intron`, `pr.mature`, `pr.spliceosome`, `pr.u1`, `pr.u2`, `pr.branch`, `pr.pap`, `pr.adaptor`, `pr.receptor`) stay inside stage bounds across `p=0.15, 0.38, 0.75, 0.92` without overlapping HUD chrome.
  - _Negative control:_ Verify backward seek from `p=0.92 -> 0.15` restores pre-cut continuous exon-intron-exon state identically (`still` pose determinism).
- **Performance & Visual Check:** Capture before/after Ch2 at `p=0.15, 0.38, 0.75, 0.92` (`1440x900` & `390x844`).

- [ ] Refine Ch2 exon/intron 3D arc staging and spliceosome silhouette/relief contrast in `scenes/ProcessingScene.tsx`.
- [ ] Verify backward-seek phase consistency, hotspot pin positions, and before/after captures at `p=0.15, 0.38, 0.75, 0.92`.

### Task 4.2 — Ch3 Nuclear Export Cutaway Seam Removal & Tail Clearance

- **Dependencies:** WP1 merged.
- **Scope & Files:** `scenes/ExportScene.tsx`, `apps/vite/tests/exportTranslationGeometry.test.mjs`.
- **Technical Requirements:**
  1. Eliminate the lighting seam where `ShapeGeometry` `capCore` / `capBand` meet the `LatheGeometry` double nuclear membrane (`ExportScene.tsx:534-576,885-898`) by building a single continuous rounded-profile extruded/lathed cutaway cross-section (or matching edge-bevel normals & shared bilayer material) with welded seam vertices.
  2. Improve contrast between NPC octagonal ring spokes, cytoplasmic filaments, nuclear basket, FG-repeat gel glow, and transiting mRNA (`cap -> receptors -> poly(A) tail`).
  3. Adjust emerging cytoplasmic mRNA arc / vertical stage lift so the emerging strand at `p=0.38` clears the bottom `EventCaption` pill cleanly on both desktop and mobile (`desktop-ch3-emerge-p38.png`, `mobile-ch3-emerge-p38.png`).
- **Verification & Negative Controls:**
  - Add geometry check in `apps/vite/tests/exportTranslationGeometry.test.mjs` verifying cutaway membrane normals at the cut boundary align smoothly without inverted winding (`dot(normal, radial)`) and NPC central pore clearance holds.
  - _Negative control:_ Flip cutaway cap winding or zero out bevel thickness and confirm `exportTranslationGeometry.test.mjs` catches inverted cap normal / gap.
- **Performance & Visual Check:** Capture Ch3 `p=0.15, 0.38, 0.68, 0.90` (`1440x900` & `390x844`) and inspect oblique orbit angles for seam disappearance.

- [ ] Replace hard `ShapeGeometry` cutaway seam on the nuclear envelope in `scenes/ExportScene.tsx` with continuous rounded/normal-matched cross-section geometry.
- [ ] Elevate NPC scaffold/FG contrast and route emerging cytoplasmic mRNA tail clear of `EventCaption`; add `exportTranslationGeometry.test.mjs` seam/clearance checks and verify `p=0.15, 0.38, 0.68, 0.90`.

### Task 4.3 — Ch4 Translation 60S Exit Cavity & Distinct Peptide Bond Geometry

- **Dependencies:** WP1 merged.
- **Scope & Files:** `scenes/{TranslationScene.tsx,translationTrnaGeometry.ts}`, `apps/vite/tests/exportTranslationGeometry.test.mjs`.
- **Technical Requirements:**
  1. Replace `tunnelBore` (`BackSide` translucent box-edge sleeve in `TranslationScene.tsx:202-289`) with either a smooth recessed channel baked directly into the 60S implicit/cutaway mesh or a feathered radial-alpha cavity shader with no visible rectangular silhouette edges (`desktop-ch4-reveal-p48.png`).
  2. Export/extract pure peptide spacing constants and helper (`PEPTIDE_BEAD_RADIUS`, `PEPTIDE_BOND_RADIUS`, `RES_SP`, `PRESENT_AT`, `PRESENT_DIR`, `PRESENT_SP`, `releasedResiduePos(r)` with alternating `r % 2 === 0 ? 0.09 : -0.09` Y offsets) from `TranslationScene.tsx` / `translationTrnaGeometry.ts`. Update `TranslationScene.tsx:715, 736` targets consistently (e.g., `PEPTIDE_BEAD_RADIUS = 0.12` vs. `RES_SP = 0.32` leaving `0.08` visible cylinder neck, and `PEPTIDE_BOND_RADIUS = 0.038`) + distinct linker color so individual peptide bonds between `Met–Ala–Phe–Glu–Leu` (derived from `CODONS` in `timeline.ts`) remain clearly legible both inside the ribosome tunnel (`p=0.48`) and after release (`p=0.92`).
  3. Preserve `Overview <-> Reveal` transition invariants (shader `needsUpdate`, `alphaTest` / `depthWrite`, tRNA A/P/E docking clearance, and `release factor` UAA stop appearance).
- **Verification & Negative Controls:**
  - Add assertions in `apps/vite/tests/exportTranslationGeometry.test.mjs` covering both spacing regimes and deriving residue count/order from `CODONS` in `timeline.ts` (filtering `"Stop"`):
    1. **Bound tunnel regime (`p=0.48`):** `RES_SP - 2 * PEPTIDE_BEAD_RADIUS >= 0.06` (`0.32 - 0.24 = 0.08`) and `PEPTIDE_BOND_RADIUS < PEPTIDE_BEAD_RADIUS`.
    2. **Released chain regime (`p=0.92`):** For all `r in 0..3`, compute `dist = releasedResiduePos(r).distanceTo(releasedResiduePos(r + 1))` using `PRESENT_SP = 0.38` and `±0.09` Y offsets, and assert `dist - 2 * PEPTIDE_BEAD_RADIUS >= 0.08` and `PEPTIDE_BOND_RADIUS < PEPTIDE_BEAD_RADIUS`.
  - _Negative controls:_ Setting `PEPTIDE_BEAD_RADIUS = 0.17` fails the bound check; setting `PRESENT_SP = 0.18` (or `PEPTIDE_BEAD_RADIUS = 0.22`) fails the released check.
- **Performance & Visual Check:** Verify Ch4 `Overview` and `Reveal` at `p=0.10, 0.48, 0.92` (`1440x900` & `390x844`), confirming zero boxy artifact inside 60S and clearly visible peptide links.

- [ ] Replace `tunnelBore` boxy sleeve in `scenes/TranslationScene.tsx` with smooth recessed/feathered 60S exit-tunnel geometry and preserve `Overview <-> Reveal` shader invariants.
- [ ] Export pure spacing constants/`releasedResiduePos`, set `PEPTIDE_BEAD_RADIUS = 0.12` and `PEPTIDE_BOND_RADIUS = 0.038` (`TranslationScene.tsx:715, 736`), and add `exportTranslationGeometry.test.mjs` bound + released peptide clearance tests (with negative controls for both regimes and `CODONS`-derived sequence check).
- [ ] Run `pnpm verify` and compare Ch4 before/after captures across `p=0.10, 0.48, 0.92` and `Overview -> Reveal -> Overview`.

---

## Work Package 5 — Illustrated Fallback Parity & Cross-Exhibit Regression Gate

- **PR Checkpoint:** PR #5 (`feat(fallback): bring semantic, phase-reactive clarity to IllustratedView and add visual regression checks`)
- **Prerequisites:** WP1 and WP2 merged (WP3 and WP4 recommended merged for final cross-exhibit parity verification).
- **Merge-Order Dependency:** Final integration WP; tasks inside WP5 run serially (`5.1 -> 5.2`).
- **Scope & Owned Files:** `apps/vite/client/components/expression/IllustratedView.tsx`, `apps/vite/client/components/expression/expression.css`, `apps/vite/tests/smoke.browser.mjs`, `docs/rendering-performance.md`, `CHANGELOG.md`.
- **Non-Goals:** Do not duplicate `message.ts` phase math inside `IllustratedView.tsx` (derive exclusively from shared `message.ts` / `timeline.ts` / `visuals.ts` exports); do not install new SVG/chart dependencies; keep 3D-only view controls (`Cutaway/Translucent`, `Overview/Reveal`, `Cytoskeleton`, `Follow`, `Labels`, `Reset view`) hidden under `?xp-fallback=1` per `AGENTS.md` and `Stage.tsx:304, 326-389` (`{live && ...}`), leaving `IllustratedView({ chapter })` signature and `Stage.tsx` outside WP5 scope.
- **Integration Gate & Completion Criteria:** `pnpm verify`, `git --no-pager diff --check`, `pnpm install --frozen-lockfile`, and `pnpm --filter @vibe/app-vite smoke` all exit `0`; `?xp-fallback=1` renders legible, color-keyed, phase-reactive diagrams across Ch0–Ch4 on desktop (`1440x900`) and mobile (`390x844`); `docs/rendering-performance.md` and `CHANGELOG.md` reflect verified metrics and changes.

### Task 5.1 — Phase-Reactive, Semantic-Palette SVG Diagrams in `IllustratedView.tsx`

- **Dependencies:** WP1 and WP2 merged.
- **Scope & Files:** `IllustratedView.tsx`, `expression.css`, `apps/vite/tests/smoke.browser.mjs`.
- **Technical Requirements:**
  1. Replace the low-contrast dark fills and sparse shapes in `IllustratedView.tsx` with clear, legible, high-contrast biological schematics for all 5 chapters (`Cell`, `Transcription`, `RNA processing`, `Nuclear export`, `Translation`) reading semantic colors exclusively via `getPalette(palette).display` (`visuals.ts:137`, matching live `DISPLAY_TASK02` `rna: "#E2A955"`, `dna: "#5A9DB4"`, etc., and preserving `PaletteMode` `task02` vs `previous` switching) + `swatchVars(palette)` (`visuals.ts:142`), and reusing existing `getPalette(palette).molecular.membrane` / `.molecular.nucleus` or CSS `--border` / `--foreground` tokens where membrane/container tones are needed, so every legend swatch in the top-left HUD corresponds directly to visible elements in the SVG.
  2. Bind diagram elements directly to `useProgress()` + existing `message.ts` / `timeline.ts` phase functions (`cellTravel`, `txPhase`, `prPhase`, `exPhase`, `tlPhase`) so play and scrubbing move the nascent transcript, lariat excision, nuclear pore transit, and growing 5-residue peptide chain cleanly in fallback mode (with `viewBox` labels and ARIA summary).
  3. Honor `prefers-reduced-motion` cleanly without animation flashing; 3D-only view controls remain hidden under `?xp-fallback=1` per `AGENTS.md` (`Stage.tsx:304, 326-389`), keeping `IllustratedView({ chapter })` signature unchanged.
- **Verification & Negative Controls:**
  - Extend `smoke.browser.mjs` `checkFallback` to inspect `svg` child geometry/contrast across chapters (e.g., verify non-zero semantic colored elements matching chapter role and SVG bounding state changes between `p=0.10` and `p=0.90`).
  - _Negative control:_ Strip semantic fill/stroke elements or freeze `p=0.10` vs `p=0.90` SVG positions and verify `smoke.browser.mjs` fails.
- **Performance & Visual Check:** Capture `?xp-fallback=1` screenshots across Ch0–Ch4 (`1440x900` and `390x844`) and visually verify contrast, label clarity, and zero HUD overlap.

- [ ] Rebuild `IllustratedView.tsx` chapter 0–4 SVGs with high-contrast semantic colors from `visuals.ts`, legible inline annotations, and phase-reactive positions from `message.ts` / `timeline.ts`.
- [ ] Add fallback diagram & progress-reactivity assertions to `apps/vite/tests/smoke.browser.mjs` (with negative control) and verify `?xp-fallback=1` across Ch0–Ch4 at `1440x900` and `390x844`.

### Task 5.2 — Final Cross-Exhibit Benchmark, Regression Audit & Documentation Update

- **Dependencies:** WP2, WP3, WP4, and Task 5.1 complete.
- **Scope & Files:** `apps/vite/tests/smoke.browser.mjs`, `docs/rendering-performance.md`, `CHANGELOG.md`.
- **Technical Requirements:**
  1. Run full headless/hardware-accelerated Playwright comparison suite on `vite preview` matching every baseline pose, viewport (`1440x900` DPR 1, `390x844` DPR 3 clamped), query (`?xp-capture=1`, `?xp-fallback=1`, `?xp-cyto=1`), steady-state rAF FPS/p95/heap capture, and live interaction sequence (Start journey -> Orbit -> Select -> Focus -> Scrub -> Escape -> `[`/`]` -> Reload `/missing/chapter/`).
  2. Record reproducible before-vs-after tables, exact commit SHAs, test/smoke results, and retained limitations (including upstream R3F `THREE.Clock` warning if unchanged) in `docs/rendering-performance.md` and summarize user-visible improvements under `Unreleased` in `CHANGELOG.md`.
  3. Run full release gate from repository root (`git --no-pager diff --check`, `pnpm install --frozen-lockfile`, `pnpm verify`, `pnpm --filter @vibe/app-vite smoke`) and inspect `apps/vite/dist/` assets.
- **Verification & Negative Controls:**
  - Verify `dist/index.html` and hashed chunk assets exist and load cleanly over `vite preview`; verify `0` console errors, `0` page errors, `>= 58 fps` desktop on all chapters.
- **Performance & Visual Check:** All 39 matched baseline comparison views inspected side-by-side against baseline (`a9a4d5e`).

- [ ] Run matched post-overhaul Playwright benchmark & interaction suite across desktop (`1440x900`) and mobile (`390x844`), recording delta tables in `docs/rendering-performance.md`.
- [ ] Update `CHANGELOG.md` Unreleased section and run full release gates (`git --no-pager diff --check`, `pnpm install --frozen-lockfile`, `pnpm verify`, `pnpm --filter @vibe/app-vite smoke`); verify all checks green.
