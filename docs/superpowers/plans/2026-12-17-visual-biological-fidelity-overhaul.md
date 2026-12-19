# EXPRESSION Visual & Biological-Fidelity Overhaul Implementation Plan

> **For agentic workers:** Execute tasks in Wave/After order using checkbox (`- [ ]`) tracking. **Claude Code sessions** dispatch and land tasks via `C:/ssw/tools` (`docs/WORKFLOW.md`, `packet.py`, `land.py`), slicing per-task briefs with `taskbrief.py`. **Codex / Antigravity sessions** execute tasks sequentially inline with strict test-first TDD (Step 1 failing test -> Step 2 verify red -> Step 3 implement -> Step 4 verify green -> Step 5 atomic commit).

**Goal:** Eliminate the shadow, cutaway-seam, organelle-morphology, label-occlusion, and molecular-anatomy defects identified across Chapters 0–4 and the 12 issue screenshots while keeping `IllustratedView.tsx` parity-locked, deterministic from `(chapter, progress)`, and within hardware GPU frame budgets.

**Architecture:** Fix the shared shadow-casting and shell-rim foundation (`StageCanvas.tsx`, `three/visuals.ts`, `three/helpers.ts`) and split the multi-chapter Node test files first (`Wave 1`), then execute four file-disjoint chapter overhauls in parallel (`Wave 2`: Ch0 Cell, Ch1 Transcription, Ch2 Processing, Ch3 Export), land Ch4 Translation after Ch3's `labels.ts` edit (`Wave 3`), and close with Ch4 `IllustratedView.tsx` parity, extended Playwright `smoke.browser.mjs` assertions, and `docs/rendering-performance.md` / `CHANGELOG.md` updates (`Wave 4`).

**Tech Stack:** Node.js 24 LTS (>=22), pnpm 9.15.0, TypeScript (strict), React 19.3.1, React Router 7.18.7, Vite 6.4.6, Tailwind CSS 4, Three.js 0.187.0, React Three Fiber 9.8.2, Drei 10.7.9, Playwright Chromium.

**Spec:** `docs/adr/0001-procedural-deterministic-rendering.md`, `AGENTS.md`, `docs/rendering-performance.md` (baseline `main` @ `f361d7c`).

Sections: Global Constraints=brief, Review Focus=brief, Reproducible Baseline=reference, Prior Review Traceability=reference, Screenshot & Problem Audit=reference, Frozen Interfaces=brief, Dispatch=brief, Tasks=brief, Adoption=brief

---

## Global Constraints

- **Procedural & Client-Only (`AGENTS.md`, `ADR 0001`):** Preserve strict procedural TypeScript geometry and Three.js (`0.187.0`) `onBeforeCompile` shader hooks composed through `shaderExtension.ts` (`SHADER_SLOTS`). Zero external `.glb`/texture assets, zero server calls, zero dependency upgrades (`pnpm install --frozen-lockfile` exits `0`).
- **Rendering Baseline (`ADR 0001`, `docs/rendering-performance.md`):** Preserve `THREE.PCFShadowMap` (`StageCanvas.tsx`), default `aoMode = "off"`, native `GTAOPass`, studio PMREM (`createStudioEnvironment`), per-chapter `SCENE_LOOKS`, and linear scaling $O(n)$ in instances and vertices. Frame-loop code reuses module-level scratch objects and never allocates geometries or materials per frame.
- **Deterministic Progress (`AGENTS.md` Rule 7):** Every instructional state, animation, cutaway opacity, shadow flag, codon/base highlight, and caption derives strictly from `(chapter, progress)` with `progress` in `[0, 1]`, identical across forward playback, backward scrubbing, and `?xp-still=1` / `?xp-capture=1` captures. Keep ambient float (`state.clock.elapsedTime`) separate and honor `reducedMotion`.
- **Single Decision Owners & Maintenance Matrix (`AGENTS.md`):** Keep phase timing in `message.ts` / `timeline.ts`, captions in `sceneEvents.ts`, copy/legends in `chapters.ts`, look presets in `three/visuals.ts`, and instance uploads via `publishInstanceMatrices` (`three/instanceMatrices.ts`). Sync `labels.ts` `FOCUS_SPECS` whenever an anchor moves, and update `IllustratedView.tsx` only where instructional/semantic visual cues change.
- **Styling & Accessibility (`V02` Ruling):** Reference tokens in `DESIGN.md` are informative only; `apps/vite/client/global.css` semantic tokens, `three/visuals.ts` palettes (`PALETTE_TASK02` / `PALETTE_PREVIOUS`), keyboard access, focus indicators, and reduced-motion rules are binding.
- **Execution Ledger & Resume Workflow:** Track progress and verification claims solely through `.superpowers/sdd/2026-12-17-visual-biological-fidelity-overhaul/progress.md` using the existing `C:/ssw/tools/docs/RESUME.md` workflow (no custom ledger schema). Keep pre-existing workspace changes (`docs/superpowers/plans/2026-12-12-architecture-review.html` and `.kilo/`) untouched.
- **Commit & Branch Hygiene (`AGENTS.md`):** One logical change per atomic Conventional Commit (`<= 72` chars per line on subject and body, imperative lowercase subject after scope, blank line before body, no attribution trailers).
- **3D Skill Directives (`WebGLRenderer` Only):**
  - **Precedence & Exclusions:** Subordinate to `ADR 0001` (`docs/adr/0001-procedural-deterministic-rendering.md`) and `shaderExtension.ts` (`SHADER_SLOTS`). Targets `WebGLRenderer` (`Three.js 0.187.0`, `R3F 9.8.2`, `Drei 10.7.9`, `React 19.3.1`). **Explicitly skip:** WebGPU/TSL sections (`three/webgpu`, `three/tsl`, `NodeMaterial`), `threejs-animation` / `r3f-animation` (`AnimationMixer` / frame-delta damping), and `*-loaders` / `threejs-asset-pipeline` / `r3f-physics`.
  - **Lighting & Shadows (`r3f-lighting`, `threejs-lighting`):** `StageCanvas.tsx:287-288` configures `gl.shadowMap.enabled = true` and `THREE.PCFShadowMap` inside `onCreated` (equivalent to `<Canvas shadows="percentage">` without bare `<Canvas shadows>` / deprecated `PCFSoftShadowMap` r182+ warning; never switch back to `PCFSoftShadowMap` or bare `shadows`). Tighten shadow frustums and `bias` / `normalBias` (`-0.0005` / `0.03`) before increasing `mapSize`. `object.layers` do NOT filter directional lights per mesh in `WebGLRenderer`; toggle shadows via `SCENE_LOOKS[ch].castShadow` and per-mesh `castShadow` / `receiveShadow` flags.
  - **Geometry & Instancing (`r3f-geometry`, `references/instancing.md`, `threejs-geometry`):** Verify outward triangle winding and call `computeVertexNormals()` after vertex builds. Use `BufferGeometryUtils.mergeGeometries` (via `mergeAndDispose` in `three/helpers.ts`, matching attributes and index state). Call `computeBoundingBox()` / `computeBoundingSphere()` after CPU vertex or instance mutations (`publishInstanceMatrices` in `three/instanceMatrices.ts`). Reuse module-level / `useMemo` scratch `Object3D` / `Matrix4` / `Vector3` in `useFrame`; set `instanceMatrix.needsUpdate = true` and `instanceColor.needsUpdate = true` (initialize `setColorAt` in `useLayoutEffect` before frame 0 so `USE_INSTANCING_COLOR` compiles immediately); **never use negative instance scales**. Use `setDrawRange` or `DynamicDrawUsage` for dynamic strand lengths rather than reallocating buffers.
  - **Materials & Transparency (`threejs-materials`, `r3f-materials`):** Set `material.needsUpdate = true` (via `setTransparency` / `extendMaterialShader`) whenever toggling shader-compiled flags (`transparent`, `side`, `blending`, `vertexColors`, `flatShading`, `dithering`, adding/removing maps); uniform/scalar updates (`opacity`, `roughness`, `emissiveIntensity`, `color`) do not need `needsUpdate`. Draw opaque materials (`renderOrder = 0`, `depthWrite = true`) before transparent ones (`depthWrite = false`, explicit `renderOrder`). Avoid `THREE.DoubleSide` on transparent or curved shells where `FrontSide` winding suffices. Use `THREE.SRGBColorSpace` for color/emissive textures and `THREE.NoColorSpace` for scalar data textures (`roughnessMap`, `bumpMap`). Dispose owned geometries, materials, and textures via `disposeResources`.
  - **R3F, Drei & Overlays (`threejs-react-three-fiber`):** Mutate Three.js objects through refs inside `useFrame`—never call React `setState` in `useFrame`. `LabelProjector.tsx` projects labels onto fixed overlay DOM nodes; if Drei `<Html>` is ever introduced, pass `portal={overlay}` (fixed sibling DOM container) and `occlude="raycast"`. `DprManager` (`StageCanvas.tsx:42-65`) owns DPR; never add `<AdaptiveDpr>` or conflicting `PerformanceMonitor`. Ignore R3F 9.8.2's upstream `THREE.Clock` deprecation log; do not construct `new THREE.Clock()` in app code.
  - **Shaders (`threejs-shaders`, `r3f-shaders`):** Compose all GLSL edits through `extendMaterialShader` (`shaderExtension.ts`) using `SHADER_SLOTS` and stable structural `key`s (`#include <opaque_fragment>`, never `output_fragment`; `ShaderMaterial` is already GLSL ES 3.00). Never put backticks (`` ` ``) or unintended `${` inside GLSL strings or comments inside template literals. Keep normal/view vectors in the same coordinate space (view-space `normalMatrix` / `vNormal` + `vViewPosition` vs world-space `cameraPosition` + `mat3(modelMatrix) * normal`—never mix `normalMatrix` with `cameraPosition`).
  - **Performance & Stubs (`threejs-performance`, `r3f-debug-profiler`, `r3f-ui-designer`):** `r3f-debug-profiler` and `r3f-ui-designer` are **stubs** on disk (never reference unbuilt `inspect-r3f-canvas.mjs` or `window.__R3F_DIAGNOSTICS__`). Read `gl.info.render.calls`, `triangles`, `memory.geometries`, `textures`, and `programs.length` directly via `capture.ts:sampleRenderStats()` (`window.__xpCapture.getMetrics()`). Shadow passes add caster draws and triangles directly to `gl.info.render`.
- **Browser-Capture Serialization (`taskbrief.py` Self-Contained Rule):**
  - All `Mode: code` detached worktrees (`T2`–`T6`) run **Node and static gates only** (`pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`) and **NEVER** launch Chromium, Playwright, or `capture.ts` inside parallel or `Mode: code` worktrees.
  - Any Chromium / Playwright / `capture.ts` run (post-landing integration gating, `T1` `Mode: serial`, `T7` `Mode: serial`, and `Adoption`) **MUST** run serially via `python C:/ssw/tools/with_browser_lock.py ...` and write screenshots strictly to an untracked temp directory outside the git checkout (`$SMOKE_OUT` / `%TEMP%/xp-captures`).
- **External Web Search Policy:**
  - External web search is explicitly permitted during both specification review and downstream task execution when verifying `Three.js 0.187.0` / `@react-three/fiber 9.8.2` / `@react-three/drei 10.7.9` APIs, WebGL shader/transparency edge cases, or structural-biology morphology references, **provided** all findings are verified against the installed repo packages (`apps/vite/package.json`), `main` (`f361d7c`), and `ADR 0001` before editing code.

---

## Review Focus

1. **Shadow Ownership & Cutaway Blending:** Ch0 and Ch3 key-light shadow casting creates raster staircasing, hollow cutaway crescent shadows, filament streaks, duplicated bilayer shadows, and a mid-membrane shadow/opacity seam. Verify Ch0/Ch3 disable key-light shadows cleanly while Ch1/Ch2/Ch4 preserve `PCFShadowMap` without interior Reveal self-shadowing (`T1`, `T3`, `T5`).
2. **Depth-Write & Transparency Discipline:** `nearFade()` leaves `depthWrite = true` while `CellScene.tsx` fades `memOuter`/`memRim`/`memInner` during `Cutaway <-> Translucent`, occluding `renderOrder = 4` translucent organelles (`peroxi`, `vesicle`, `lyso`). Verify `depthWrite` tracks opacity boundaries cleanly across forward and backward transitions and `shellRimGeometry` bulges convexly outward (`T1`, `T2`).
3. **Organelle & Molecular Biological Fidelity:** Mitochondrial cristae must read as folded continuous membranes rising out of a darker matrix floor rather than negative slots carved in a solid block; Golgi must express cis-convex to trans-concave polarity plus a budding translucent lysosome; Rough/Smooth ER must differentiate terraced cisternae from multi-depth branching coral tubules; Ch1 ORF base-pair sticks must align perpendicularly; Ch2 U2 must seat inside the spliceosome socket without clipping; Ch3 receptors/adaptors must follow a twist-free curve frame; Ch4 tRNA must adopt an L-shaped fold with a clear dorsal 60S exit bore, eRF1 mimic silhouette, distinct 5' UTR/AUG boundary, and transient deterministic A/U/C/G codon base highlights (`T2`–`T6`).
4. **Anchor / Focus Coupling & Label Clearance:** Moving Ch3 `ex.pore` and Ch4 `tl.ribosome` anchors must update `labels.ts` `FOCUS_SPECS` offsets symmetrically so focus framing centers on the structure while labels sit unobstructed (`T5`, `T6`, `T7`).
5. **Dual-View Parity & Regression Discipline:** Sync Ch4 5' UTR/AUG boundary and A/U/C/G codon highlights in `IllustratedView.tsx` (`T7`), keep existing `runPhaseAudit()` 100% green, and pair programmatic Node geometry/bounds/shadow assertions with deterministic pinned `capture.ts` visual frames (`?xp-capture=1&xp-still=1&xp-ch=...&xp-p=...`).

---

## Reproducible Baseline

Verified against `main` (`f361d7c`) and `docs/rendering-performance.md` (`bf61729` WP1–WP5 benchmark):

- **Baseline Node Unit Suite (`pnpm --filter @vibe/app-vite test`):** `35` tests passing (`0` failures) across `aoComposer.test.mjs`, `cellTranscriptionGeometry.test.mjs`, `exportTranslationGeometry.test.mjs`, `instanceMatrices.test.mjs`, `lookSettings.test.mjs`, `phaseAudit.test.mjs`, `sceneGeometry.test.mjs`, and `shaderExtension.test.mjs`.
- **Full Static/Build Gate (`pnpm verify`):** Runs `format:check`, `lint`, `@vibe/app-vite` `typecheck`, `@vibe/ui` `tsc --noEmit`, `node --test "tests/**/*.test.mjs"`, `vite build`, and `node scripts/check-dist.mjs`.
- **Browser Smoke & Capture Gate:** `pnpm --filter @vibe/app-vite build:client && python C:/ssw/tools/with_browser_lock.py pnpm --filter @vibe/app-vite smoke` (runs `vite preview()` over `apps/vite/dist` on `port: 0, host: "127.0.0.1"` with screenshots written outside the git checkout).
- **RTX 3070 Steady-State Cohort Baseline (`bf61729` in `docs/rendering-performance.md`, `aoMode = "off"` unless noted):**
  - Desktop `Ch0 Cutaway` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `71` calls, `634,259` triangles, `73.12 MiB` heap.
  - Desktop `Ch1 Reveal` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `37` calls, `230,488` triangles, `29.85 MiB` heap.
  - Desktop `Ch2 Lariat` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `24` calls, `50,784` triangles, `26.56 MiB` heap.
  - Desktop `Ch3 Emerge` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `37` calls, `198,248` triangles, `48.63 MiB` heap.
  - Desktop `Ch4 Reveal` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `36` calls, `118,220` triangles, `73.61 MiB` heap.
  - Desktop `Ch4 Overview` (`translation`): `60.0 fps`, `p95 = 16.8 ms`, `72` calls, `225,524` triangles, `47.41 MiB` heap.
  - Mobile `Ch0 Cutaway` (`off`): `60.0 fps`, `p95 = 16.8 ms`, `70` calls, `632,879` triangles, `32.59 MiB` heap.

---

## Prior Review Traceability

### Candidates from `docs/superpowers/plans/2026-12-12-architecture-review.html`

| Candidate | Summary                                                          | Status on `main` (`f361d7c`) | Impact on This Overhaul                                                                                                                                                                  |
| --------- | ---------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cand 1    | Unify shader extension hooks and cell material composition       | `done`                       | Preserved. `shaderExtension.ts`, `surfaceFinish.ts`, `softScatter.ts`, and `cellMaterials.ts` stay canonical; `T1`/`T2`/`T3`/`T5`/`T6` extend via these seams.                           |
| Cand 2    | Collapse parallel look-preview stores and mutable palette global | `done`                       | Preserved. `three/lookSettings.ts` and frozen `visuals.ts` palettes stay canonical; `T1` adds `readonly castShadow` on `SceneLook`.                                                      |
| Cand 3    | Consolidate instructional phase tables and key chapters by id    | `open`                       | Out of scope. Chapter timing stays in `message.ts` / `timeline.ts` (`0..4` indices) so `runPhaseAudit()` and all existing contracts hold.                                                |
| Cand 4    | Invert hotspot focus anchors to remove parallel offset tables    | `open`                       | Full inversion is out of scope; instead `T5` and `T6` export anchor constants and keep `labels.ts` `FOCUS_SPECS` paired with unit tests asserting `anchor + offset` center invariants.   |
| Cand 5    | Deepen PR #13 geometry modules and retire shallow matrix shells  | `partial`                    | `transcriptionPolymeraseData.ts` and `cellEr.ts` were deepened; `instanceMatrices.ts` stays canonical. `T3` deepens Pol II data; `T6` replaces `trnaGeometry()` and adds `erf1Geometry`. |
| Cand 6    | Separate pure chapter models from R3F scene adapters             | `partial`                    | Pure helpers are Node-tested. `T1` splits multi-chapter test files (`cellTranscriptionGeometry`, `exportTranslationGeometry`, `sceneGeometry`) into per-chapter Wave 2 test files.       |

### Work Packages from `docs/superpowers/plans/2026-12-15-visual-overhaul.md`

| WP  | Summary                                                                    | Status on `main` (`f361d7c`)  | Follow-On Action Here                                                                                                                                                       |
| --- | -------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WP1 | Look controls, `PCFShadowMap`, studio IBL, rim presets, `aoMode = "off"`   | `done` (`7c08725`..`30b6c8e`) | Refined by `T1`: make key-light `castShadow` configurable per `SceneLook` and fix `shellRimGeometry` edge convexity sign bug in `three/helpers.ts`.                         |
| WP2 | Ch0 organellar depth/materials & Ch1 Pol II reveal shader                  | `done` (`ec74bc4`)            | Remediated by `T2` & `T3`: fixes Ch0 rim closure, fade `depthWrite` glitch, mito cristae, Golgi polarity/lysosome bud, ER network, Ch1 base pairs, and Reveal crown/shadow. |
| WP3 | ContextPanel scroll visibility, mobile HUD overlap, slider focus           | `done` (`db7982e`)            | Unaffected; no UI chrome changes in this overhaul.                                                                                                                          |
| WP4 | Ch2 `processingModel`, Ch3 `exportGeometry` seam/NPC, Ch4 `tunnelBore`/tRN | `done` (`a34a8cb`)            | Remediated by `T4`, `T5`, `T6`: fixes Ch2 U2 clipping, Ch3 `FADE_R0` seam/shadows/carriers/anchors, Ch4 tRNA L-fold/exit bore/eRF1/UTR-AUG/base highlights/label overlap.   |
| WP5 | `IllustratedView` semantic upgrades & `smoke.browser.mjs` + perf record    | `done` (`f361d7c`, `72bf390`) | Extended by `T7`: syncs Ch4 5' UTR/AUG + A/U/C/G codon highlights in `IllustratedView.tsx`, expands `smoke.browser.mjs`, and updates perf/changelog docs.                   |

---

## Screenshot & Problem Audit

All 12 uploaded screenshots under `C:/Users/peter/.gemini/antigravity/brain/1fda9db6-b66c-4037-bff4-de21c0d369bd/.user_uploaded/` were inspected against `main` (`f361d7c`):

| Screenshot                         | Chapter / Mode                               | Observed Defect (incl. Annotations)                                                                                                          | Verified Code Root Cause                                                                                                                                                                                                                                                    | Task       |
| ---------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `media_1797523164363_563b9adb.jpg` | Ch0 Cell, Cutaway (`xp-ch=0&xp-view=a`)      | Indented/hollow cutaway rim lip; staircased crescent mito shadow on `memInner`; flat empty cristae slots                                     | `three/helpers.ts:231` `e.th - e.dir * 0.03` bows `T` inward; `memRim` uses `DoubleSide` without scatter (`cellMaterials.ts:362-376`); `StageCanvas.tsx:218` forces Ch0 `castShadow`                                                                                        | `T1`, `T2` |
| `media_1797523531818_c230d750.jpg` | Ch0 Cell, Golgi (`xp-ch=0`)                  | Golgi cisternae bend monotonically one way without cis->trans reversal; no budding lysosome at trans                                         | `GOLGI_CIS` (`cellParts.ts:446-522`) uses uniformly positive `cx` (`+0.52..+0.70`); `lysosome` (`cellBuild.ts:903-911`) are standalone opaque spheres with no Golgi bud                                                                                                     | `T2`       |
| `media_1797523888127_95fc83a9.jpg` | Ch0 Cell, ER (`xp-ch=0`)                     | Uniform concentric Rough ER cylinders; sparse single-layer Smooth ER fence                                                                   | `ER_LAYERS` (`cellEr.ts:22-28`) uses monotonic radii/heights and uniform `ER_T = 0.028`; `serPaths` (`cellBuild.ts:697-766`) spans a single narrow exterior fence                                                                                                           | `T2`       |
| `media_1797528802847_cc53d0d5.jpg` | Ch0 Cell, Mito & Organelles (`xp-ch=0`)      | Red box: mito shows solid coral blocks carved by empty cristae slots + dim contrast; peroxisome/lysosome close-up                            | `mitoInnerMembrane` (`cellParts.ts:846`) carves `smax(fe, -cU)` negative slots; `mitoInner` adds `0.12` base emissive (`CellScene.tsx:482`); `lyso` is a solid opaque sphere rather than translucent sac + core                                                             | `T2`       |
| `media_1797524181073_dbd512f7.jpg` | Ch1 Transcription (`xp-ch=1`)                | Nascent RNA-DNA base-pair sticks (`rnaStubRef`) tilt off the template strand                                                                 | `TranscriptionScene.tsx:56-57,887,961`: `EX0/EX1` off-grid vs `X0/SP`, `S.x = ex + 0.25`, `S.z = 0.05` off template ray (`+0.026111`), approximate `T.set(0, -0.98, -0.19)`                                                                                                 | `T3`       |
| `media_1797524292397_f9e6555e.jpg` | Ch1 Transcription, Reveal (`xp-view=b`)      | Top red box: clipped crown hole exposing dark backfaces; bottom red box: jagged strand shadow on jaw                                         | `TranscriptionScene.tsx:809-816`: `DoubleSide` + `uClampAlpha = 0.08` exposes dark backfaces; lines `1058-1225` leave nucleic-acid `castShadow` enabled inside Reveal                                                                                                       | `T3`       |
| `media_1797524409790_dedd9c55.jpg` | Ch2 Processing (`xp-ch=2&xp-p~0.35`)         | Red box: U2 snRNP clips into right concave wall of spliceosome body; transparent depart sorting pop                                          | `processingModel.ts:277-290`: `u2Pos` ignores `bodyRotZ = 0.12`, sitting at `[+0.116, -0.318, +0.648]` (`p=0.35`), `[+0.247, -0.366, +0.620]` (`p=0.38`), `[+0.174, -0.417, +0.590]` (`p=0.55`) vs socket `(0.05, -0.52, 0.65)`; `ProcessingScene.tsx:467,476` shared order | `T4`       |
| `media_1797524471047_115aeca0.jpg` | Ch3 Export, Overview (`xp-ch=3`)             | Filament shadows streak across envelope; `ex.cyto` floats in void; `ex.pore` occluded behind filaments                                       | `StageCanvas.tsx:218` + `ExportScene.tsx:769` `castShadow`; `ex.cyto` at `[-1.2, 2.2, 0.6]` off tip; `ex.pore` at `[-0.8, 0.8, -0.75]` behind ring                                                                                                                          | `T1`, `T5` |
| `media_1797524552311_a8c92112.jpg` | Ch3 Export, Cutaway (`xp-ch=3`)              | Red box: curved shading/shadow discontinuity across middle of envelope (`r = 3.6`, `3.675`)                                                  | `exportGeometry.ts:18-20` `FADE_R0 = 3.6` splits shadow-casting opaque `envCore` from transparent non-casting `envUpper`/`envLower` and `capCore`/`capBand`                                                                                                                 | `T1`, `T5` |
| `media_1797524763627_46fde794.jpg` | Ch3 Export, Side/Detail (`xp-ch=3`)          | Green boxes: duplicated shadows on upper & lower bilayers; fade split; twisted receptors; bad pins                                           | Duplicated `envUpper` + `envLower` `receiveShadow`; `FADE_R0 = 3.6` split; `ExportScene.tsx:72-80,680,687` constant `_radHint` + `setFromUnitVectors(_posX, Q)` twists carriers                                                                                             | `T1`, `T5` |
| `media_1797525625187_ff3ac484.jpg` | Ch4 Translation, Overview (`xp-view=a`)      | Peptide pierces solid purple 60S wall with no exit pore; `tl.peptide` overlaps `tl.ribosome`; weak UTR                                       | `TranslationScene.tsx:289` `largeShape` dimple only `0.15` & `tunnelRef` hidden; `tl.ribosome` at `[0.3, 2.5, -0.4]` beneath `tl.peptide`; `m.utr` `#C99A58` ~ `m.coding` `#DCA14B`                                                                                         | `T6`       |
| `media_1797526520248_d5dd1751.jpg` | Ch4 Translation, Overview (`xp-view=a`, 61%) | Left box: thick wormy tRNA clips 60S overhang; peptide exits solid 60S mass without visible dorsal pore; `tl.peptide` overlaps `tl.ribosome` | `translationTrnaGeometry.ts:351-400` thick `helixArm` clips shallow 60S cleft; `largeShape` (`TranslationScene.tsx:289`) dimple only `0.15` & `tunnelRef` hidden in Overview; `tl.ribosome` at `[0.3, 2.5, -0.4]` beneath `tl.peptide`                                      | `T6`       |

Additional reported problem-statement items (R3.2, R3.6) audited directly against `main` (`f361d7c`):

- **R3.2 Top-down `Cutaway <-> Translucent` bubble loss (`CellScene.tsx:349-359`, `cellMaterials.ts:160-179,385-395`):** `nearFade()` leaves `depthWrite = true` while `CellScene.tsx` fades `memOuter`/`memRim`/`memInner` opacities, so `renderOrder = 1, 2` membrane shells depth-reject `renderOrder = 4` `peroxi`/`vesicle` outer translucent shells while opaque `renderOrder = 0` cores remain visible (`T2`).
- **R3.6 Reveal 60S translucency pocket & eRF1 silhouette (`TranslationScene.tsx:117,125-141,313-319`):** `REVEAL_FRONT = 0.2` without `(1.0 - uFront)` Fresnel pocket cues leaves Reveal interior hazy, and `g.factor` uses `blobGeometry([0.24, 0.72, 0.24])` lozenge clipping 60S instead of a multi-domain tRNA-mimic eRF1 silhouette (`T6`).

---

## Frozen Interfaces

All cross-task contracts frozen before Wave 2 executes:

1. **`three/visuals.ts` (`SceneLook`) & `StageCanvas.tsx` (`Rig`):**
   - `export interface SceneLook` adds `readonly castShadow: boolean` (`SCENE_LOOKS[0].castShadow = false`, `[1].castShadow = true`, `[2].castShadow = true`, `[3].castShadow = false`, `[4].castShadow = true`), plus `export function resolveKeyCastShadow(chapter: number, shadowProbe: boolean): boolean` returning `shadowProbe || SCENE_LOOKS[chapter].castShadow`.
   - `Rig({ shadowProbe = false }: { shadowProbe?: boolean })` sets `key.current.castShadow = resolveKeyCastShadow(chapter, shadowProbe)` (and `<directionalLight castShadow={resolveKeyCastShadow(chapter, shadowProbe)} ... />`), preserving `gl.shadowMap.enabled = true`, `THREE.PCFShadowMap`, `bias = -0.0005`, `normalBias = 0.03`.
2. **`three/helpers.ts` (`shellRimGeometry`):**
   - Signature preserved: `export function shellRimGeometry(o: ShellOptions, kIn: number, rows = 6): THREE.BufferGeometry`.
   - Center rim midpoint `T` uses `e.th + e.dir * 0.03` (convexly outward into the cutaway gap), and `r = 0` / `r = rows` boundary normals match analytical outer/inner ellipsoid normals from `o.scale`.
3. **Node Test Suite Split (`T1` -> Wave 2):**
   - `tests/cellGeometry.test.mjs` <- Ch0 tests from `cellTranscriptionGeometry.test.mjs` + `sceneGeometry.test.mjs:17-96` (`ER_LAYERS`, `erPath`, `erProfile`, `buildGolgi`).
   - `tests/transcriptionGeometry.test.mjs` <- Ch1 tests from `cellTranscriptionGeometry.test.mjs`.
   - `tests/processingGeometry.test.mjs` <- Ch2 tests from `exportTranslationGeometry.test.mjs`.
   - `tests/exportGeometry.test.mjs` <- Ch3 tests from `exportTranslationGeometry.test.mjs`.
   - `tests/translationGeometry.test.mjs` <- Ch4 tests from `exportTranslationGeometry.test.mjs` + `sceneGeometry.test.mjs:98-134` (`trnaGeometry`).
   - `tests/sceneGeometry.test.mjs` retains strictly shared `three/` geometry tests (`meshImplicit`, `beadGeometry`, `bakeRelief`, `capDomeGeometry`, `cutawayBevelRimGeometry`, `shellRimGeometry`). Remove `cellTranscriptionGeometry.test.mjs` and `exportTranslationGeometry.test.mjs`.
4. **Ch0 Fade Helper (`cellMaterials.ts` -> `CellScene.tsx`):**
   - `export function applyCellViewFade(mats: Pick<CellMaterials, "memInner" | "memRim" | "memOuter" | "memWhole">, t: number): void` updates opacities and sets `depthWrite = t <= 0.005` on `memInner`, `memRim`, and `memOuter`, keeping `memWhole.depthWrite = false`.
5. **Ch3 Cutaway Bundle & Export Anchors (`exportGeometry.ts` -> `ExportScene.tsx` -> `labels.ts`):**
   - Preserve `ExportCutawayBundle` keys (`envelope`, `envCore`, `envUpper`, `envLower`, `capCore`, `capCoreBack`, `capBand`, `capBandBack`, `capAngle0`, `capAngle1`, `seamSamples`) with `FADE_R0 = 4.6`, `FADE_SHADER_R0 = 4.675`, `FADE_R1 = R_MAX * 0.96` (`6.528`).
   - Export `createExportMrnaPath(): { curve: THREE.CatmullRomCurve3; L: number; sPore: number }` and `exportRadialFade(r: number): number` (`1 - smoothstep(FADE_SHADER_R0, FADE_R1, r)`) from `scenes/exportGeometry.ts` (consumed by both `ExportScene.tsx` and `tests/exportGeometry.test.mjs`).
   - Export `EX_CYTO_ANCHOR: readonly [number, number, number] = [-1.626, 2.25, 1.005]` and `EX_PORE_ANCHOR: readonly [number, number, number] = [0.727, 0.42, 1.078]` from `scenes/exportGeometry.ts`; export `FOCUS_SPECS` (read-only) from `labels.ts` and set `FOCUS_SPECS["ex.pore"].offset = [-0.727, -0.42, -1.078]` (`EX_PORE_ANCHOR + offset === [0, 0, 0]` within `1e-6`).
   - Export `exportCurveFrame(curve: THREE.Curve<THREE.Vector3>, u: number, prevNormal?: THREE.Vector3, out?: { tangent: THREE.Vector3; normal: THREE.Vector3; binormal: THREE.Vector3 }): { tangent: THREE.Vector3; normal: THREE.Vector3; binormal: THREE.Vector3 }` from `scenes/exportGeometry.ts`.
6. **Ch4 Anchor & Deterministic Nucleotide Highlighting (`translationTrnaGeometry.ts` -> `TranslationScene.tsx`, `labels.ts`, `IllustratedView.tsx`):**
   - Export `TL_RIBOSOME_ANCHOR: readonly [number, number, number] = [1.55, 1.75, -0.25]` and `TL_RIBOSOME_FOCUS_CENTER: readonly [number, number, number] = [0.15, 0.8, -0.1]` from `scenes/translationTrnaGeometry.ts`; `labels.ts` sets `FOCUS_SPECS["tl.ribosome"].offset = [-1.4, -0.95, 0.15]` (`TL_RIBOSOME_ANCHOR + offset === TL_RIBOSOME_FOCUS_CENTER` within `1e-6`).
   - Export `CAP_GAP = 0.155`, `UTR_SP = 0.145`, `UTR_BEAD_R = 0.072`, `ntX`, `CAP_AT_LOAD = -0.300`, and `SCAN_CODONS` from `scenes/translationTrnaGeometry.ts` (consumed by both `TranslationScene.tsx` and `tests/translationGeometry.test.mjs`).
   - Export `BASE_HIGHLIGHT_COLORS: Readonly<Record<"A" | "U" | "C" | "G", string>>` (`A: "#56B4E9"`, `U: "#D55E00"`, `C: "#009E73"`, `G: "#CC79A7"`, Okabe-Ito CVD-safe separation with `ΔsRGB >= 0.38` raw and `>= 0.35` across both raw and `1 + 0.16 * w`-boosted highlight colors against both `#DCA14B` and `#E6A052`).
   - Export `codingBaseHighlightWeights(p: number): Float32Array` returning length-`18` (`NCODING`) weights in `[0, 1]` driven strictly by `p`, `tlPhase(p)`, `tlInitArrive`, `tlArrive`, `tlMove`, `tlSplit`, and `tlTerminalExit` (only codons `0..4` docked with tRNA `> 0`; codon `5` `UAA` always `0`; `0` past `tlSplit(p) > TL.UNSEAT`).
   - Export `erf1Geometry(): THREE.BufferGeometry` authored directly in ribosome A-site coordinates.

---

## Dispatch

| Wave | Tasks                  | Peak Concurrency | `Touches` Disjoint?           | Landing Order                             |
| ---- | ---------------------- | ---------------- | ----------------------------- | ----------------------------------------- |
| 1    | `T1`                   | 1 (`serial`)     | Yes (single task)             | `T1` first                                |
| 2    | `T2`, `T3`, `T4`, `T5` | 4 (`code`)       | Yes (`T2 ∩ T3 ∩ T4 ∩ T5 = ∅`) | Any order after `T1` (`T5` unblocks `T6`) |
| 3    | `T6`                   | 1 (`code`)       | Yes (single task)             | After `T1` and `T5` (`labels.ts` sync)    |
| 4    | `T7`                   | 1 (`serial`)     | Yes (single task)             | Last, after `T2`–`T6` all land            |

**Wave 2 Pairwise Disjointness Proof:**

- `T2`: `CellScene.tsx`, `cellMaterials.ts`, `cellParts.ts`, `cellEr.ts`, `cellBuild.ts`, `tests/cellGeometry.test.mjs`
- `T3`: `TranscriptionScene.tsx`, `transcriptionPolymeraseData.ts`, `tests/transcriptionGeometry.test.mjs`
- `T4`: `ProcessingScene.tsx`, `processingModel.ts`, `tests/processingGeometry.test.mjs`
- `T5`: `ExportScene.tsx`, `exportGeometry.ts`, `labels.ts`, `tests/exportGeometry.test.mjs`
  Every path belongs to strictly one task (`T2 ∩ T3 = T2 ∩ T4 = T2 ∩ T5 = T3 ∩ T4 = T3 ∩ T5 = T4 ∩ T5 = ∅`). `T6` touches `labels.ts` only after `T5` lands.

**Gates (run from repo root in any detached worktree or main checkout):**

- Fast unit test gate (`Mode: code` detached worktrees `T2`–`T6`): `pnpm --filter @vibe/app-vite test`
- Format & diff hygiene gate: `pnpm format:check && git --no-pager diff --check`
- Full verify gate (required on `Wave 1` and `Wave 4`): `pnpm verify && git --no-pager diff --check`
- Live browser & screenshot smoke gate (serial only — `Wave 1`, post-landing integration, `Wave 4` `T7`, and `Adoption`; never inside `Mode: code` parallel worktrees; `build:client` must precede `smoke`; screenshots strictly in an untracked temp directory `$SMOKE_OUT` / `%TEMP%/xp-captures` outside the git checkout): `pnpm --filter @vibe/app-vite build:client && python C:/ssw/tools/with_browser_lock.py pnpm --filter @vibe/app-vite smoke`

**Browser-Capture Serialization Policy:** `Mode: code` detached worktrees (`T2`–`T5` in Wave 2, `T6` in Wave 3) run **ONLY Node and static gates** (`pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`) and **do NOT** spawn Playwright, Chromium, or `capture.ts`. Pinned `capture.ts` and `smoke.browser.mjs` browser runs execute strictly serially during Wave 1 (`T1`, `Mode: serial`), post-landing integration gating (after Wave 2 and Wave 3 patches land), Wave 4 (`T7`, `Mode: serial`), and `Adoption`, wrapped in `python C:/ssw/tools/with_browser_lock.py ...` writing into `$SMOKE_OUT` / `%TEMP%/xp-captures` so parallel worktrees never contend on GPU memory, preview ports, or untracked PNGs.

---

## Tasks

### Task 1: Configure Per-Chapter Shadow Casting, Fix Cutaway Shell Rim Convexity, and Split Chapter Tests

Wave: 1 · Touches: apps/vite/client/components/expression/three/visuals.ts, apps/vite/client/components/expression/StageCanvas.tsx, apps/vite/client/components/expression/three/helpers.ts, apps/vite/tests/lookSettings.test.mjs, apps/vite/tests/sceneGeometry.test.mjs, apps/vite/tests/cellTranscriptionGeometry.test.mjs, apps/vite/tests/exportTranslationGeometry.test.mjs, apps/vite/tests/cellGeometry.test.mjs, apps/vite/tests/transcriptionGeometry.test.mjs, apps/vite/tests/processingGeometry.test.mjs, apps/vite/tests/exportGeometry.test.mjs, apps/vite/tests/translationGeometry.test.mjs · After: none · Mode: serial

**Files:**

- Modify: `apps/vite/client/components/expression/three/visuals.ts:147-243`
- Modify: `apps/vite/client/components/expression/StageCanvas.tsx:146-228,309`
- Modify: `apps/vite/client/components/expression/three/helpers.ts:213-257`
- Modify: `apps/vite/tests/lookSettings.test.mjs`
- Modify: `apps/vite/tests/sceneGeometry.test.mjs`
- Create: `apps/vite/tests/cellGeometry.test.mjs`
- Create: `apps/vite/tests/transcriptionGeometry.test.mjs`
- Create: `apps/vite/tests/processingGeometry.test.mjs`
- Create: `apps/vite/tests/exportGeometry.test.mjs`
- Create: `apps/vite/tests/translationGeometry.test.mjs`
- Remove: `apps/vite/tests/cellTranscriptionGeometry.test.mjs`
- Remove: `apps/vite/tests/exportTranslationGeometry.test.mjs`

**Interfaces:**

- Consumes: `SceneLook` (`three/visuals.ts`), `Rig` (`StageCanvas.tsx`), `shellRimGeometry` (`three/helpers.ts`).
- Produces: `SceneLook.castShadow` (`[0]=false, [1]=true, [2]=true, [3]=false, [4]=true`), `resolveKeyCastShadow(chapter, shadowProbe)` (`three/visuals.ts`), `Rig({ shadowProbe })`, convex outward `shellRimGeometry` with smooth finite boundary normals, and 5 chapter-isolated Node test files.

**Skills:** `r3f-lighting`, `r3f-geometry`, `threejs-react-three-fiber`. Keep `onCreated` `THREE.PCFShadowMap` intact (no bare `<Canvas shadows>` / `PCFSoftShadowMap`); include `shadowProbe` in `Rig`'s `useEffect` deps; after overwriting `shellRimGeometry` boundary normals, ensure `v === 0` / `v === segV` poles yield finite unit-length normals (`computeBoundingSphere()` after build).

**Concrete Design & Ambiguity Rulings:**

- _Shadow ruling & `?xp-shadow-probe=1` isolation:_ Disable key-light shadow casting on Ch0 (aqueous cytoplasm where `15x15` ortho frustum causes raster staircasing and hollow crescent shadows) and Ch3 (diffuse nuclear envelope where NPC filaments create duplicated streaks across the two bilayers and fade split). Keep `gl.shadowMap.enabled = true`, `THREE.PCFShadowMap`, `bias = -0.0005`, and `normalBias = 0.03` active for Ch1, Ch2, and Ch4. Export `resolveKeyCastShadow(chapter: number, shadowProbe: boolean): boolean` returning `shadowProbe || SCENE_LOOKS[chapter].castShadow` from `three/visuals.ts`. Pass `shadowProbe` into `<Rig shadowProbe={shadowProbe} />`, set `key.current.castShadow = resolveKeyCastShadow(chapter, shadowProbe)`, and add `shadowProbe` to `Rig`'s `useEffect` dependency array (`StageCanvas.tsx:209`: `[chapter, gl, scene, SHAPE, viewportDpr, shadowProbe]`) so `react-hooks/exhaustive-deps` and dynamic probe toggles stay clean even on Ch0. Preserve `<ShadowProbe />`'s isolation invariant (`StageCanvas.tsx:231-244, 313, 320`): `<ShadowProbe />` owns its own `castShadow` sphere (`[0, 1.35, 0]`) and `receiveShadow` plane (`[0, -0.4, 0]`), and `<group key={palette} visible={!shadowProbe}>` hides Ch0–Ch4 scenes while `shadowProbe` is active, so `T2` disabling `CELL_SHADOW_RULES` cannot break `?xp-shadow-probe=1` even on `chapter === 0`.
- _Rim convexity fix (`three/helpers.ts:213-257`):_ In `shellGeometry`, the solid shell spans `[gapStart + gapLength, gapStart + 2*Math.PI]`. At edge `{ th: gapStart, dir: 1 }`, `+dir` points into the gap (`[gapStart, gapStart + gapLength]`); at `{ th: gapStart + gapLength, dir: -1 }`, `+dir` (`-0.03`) also points into the gap. Change `e.th - e.dir * 0.03` (`line 231`) to `e.th + e.dir * 0.03` so `T` bulges convexly outward into the cutaway gap, matching the triangle winding. At `r = 0` (`A`, outer leaflet) and `r = rows` (`B`, inner leaflet), overwrite the vertex normal attribute with analytical ellipsoid normals `(x/rx^2, y/ry^2, z/rz^2)` normalized (negated for inner `r = rows`), using `sign = r === 0 ? 1 : -1` for the boundary pole fallback (`(0, sign, 0)` at `v === 0` and `(0, -sign, 0)` at `v === segV`), and for interior pole rows (`1 <= r < rows`) when computed normal `lengthSq <= 1e-10`, fall back cleanly to `(0, 1, 0)` at `v === 0` / `(0, -1, 0)` at `v === segV` (or edge radial direction) so all vertex normals are finite and unit-length (`|len - 1| < 1e-4`), followed by `computeBoundingSphere()`.
- _Test split:_ Move Ch0 tests (`cellTranscriptionGeometry.test.mjs:34-168` and `sceneGeometry.test.mjs:17-96`) into `tests/cellGeometry.test.mjs`; Ch1 tests (`cellTranscriptionGeometry.test.mjs:175-238`) into `tests/transcriptionGeometry.test.mjs`; Ch2 tests (`exportTranslationGeometry.test.mjs:46-265`) into `tests/processingGeometry.test.mjs`; Ch3 tests (`exportTranslationGeometry.test.mjs:273-464`) into `tests/exportGeometry.test.mjs`; Ch4 tests (`exportTranslationGeometry.test.mjs:471-589` and `sceneGeometry.test.mjs:98-134`) into `tests/translationGeometry.test.mjs`. Delete `cellTranscriptionGeometry.test.mjs` and `exportTranslationGeometry.test.mjs`, and remove the `cellEr.ts` `ssrLoadModule` import in `sceneGeometry.test.mjs:17` (`before()`) so `sceneGeometry.test.mjs` has zero `scenes/*` imports and covers strictly shared `three/` geometry tests.

**`IllustratedView.tsx` Parity:** Unaffected. Key-light shadow flags and 3D cutaway bevel rim normals have no 2D SVG equivalent.

**Out-of-Scope Boundaries:** Do NOT alter lighting hues, camera presets, `AOComposer.tsx`, `shaderExtension.ts`, or any `scenes/*` file in `T1`.

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.25&xp-view=a` (convex rim lip + zero staircased mito shadow on `memInner`)
- `?xp-capture=1&xp-still=1&xp-ch=3&xp-p=0.52&xp-view=a` (zero filament/bilayer shadow streaks on nuclear envelope)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/lookSettings.test.mjs`, add a `test("SCENE_LOOKS disables key-light shadows on Cell and Export while keeping Ch1, Ch2, and Ch4 active", ...)` asserting `[0, 1, 2, 3, 4].map((i) => visuals.SCENE_LOOKS[i].castShadow)` deep-equals `[false, true, true, false, true]` and `visuals.resolveKeyCastShadow(0, true) === true` even though `SCENE_LOOKS[0].castShadow === false` (while `resolveKeyCastShadow(0, false) === false`).
In `apps/vite/tests/sceneGeometry.test.mjs`, add `test("shellRimGeometry bulges convexly into the cutaway gap with finite boundary normals", ...)`: construct `shellRimGeometry({ scale: [4.1, 3.0, 3.7], amp: 0.05, freq: 1.2, seed: 3, gapStart: 0.02, gapLength: Math.PI / 2 - 0.04, segU: 88, segV: 56 }, 0.965, 6)`, verify all normals (including `v === 0` and `v === segV` poles across `r = 0..rows`) are finite and unit length (`|len - 1| < 1e-4`), verify explicit boundary pole signs (`r = 0`: `n.y > 0` at `v = 0` and `n.y < 0` at `v = segV`; `r = rows`: `n.y < 0` at `v = 0` and `n.y > 0` at `v = segV`), verify midpoint `r = 3` vertices at equatorial `v = 28` have angular displacement strictly inside the cutaway gap `[gapStart, gapStart + gapLength]` compared to endpoints `r = 0` and `r = 6` (`midAngle > gapStart + 1e-4` on edge 0 and `midAngle < gapStart + gapLength - 1e-4` on edge 1), and verify `fn · vn > 0` on interior rim vertices (`1 <= r <= rows - 1`) and `fn · avgVertexNormal > 0` per non-degenerate triangle (`Math.hypot(...fn) > 1e-8`). Also perform the 5-file chapter test split keeping all 35 baseline assertions intact.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL on `SCENE_LOOKS[0].castShadow` (`undefined !== false`) and `shellRimGeometry` convexity check (`midAngle` bowed back into shell instead of into `[gapStart, gapStart + gapLength]`).

- [ ] **Step 3: Implement `SceneLook.castShadow`, `Rig({ shadowProbe })`, `shellRimGeometry` convexity, and test split**

1. Update `apps/vite/client/components/expression/three/visuals.ts`: add `readonly castShadow: boolean` to `SceneLook`, `castShadow: false` on `LOOKS[0]` and `LOOKS[3]`, `castShadow: true` on `LOOKS[1]`, `LOOKS[2]`, `LOOKS[4]`, and export `resolveKeyCastShadow(chapter: number, shadowProbe: boolean): boolean`.
2. Update `apps/vite/client/components/expression/StageCanvas.tsx`: change `Rig` signature to `function Rig({ shadowProbe = false }: { shadowProbe?: boolean })`, set `const cast = resolveKeyCastShadow(chapter, shadowProbe); key.current.castShadow = cast` inside `useEffect` (adding `shadowProbe` to the `useEffect` dependency array `[chapter, gl, scene, SHAPE, viewportDpr, shadowProbe]`), pass `castShadow={resolveKeyCastShadow(chapter, shadowProbe)}` on `<directionalLight name="xp-key-light" ... />`, and pass `<Rig shadowProbe={shadowProbe} />` in `StageCanvas` (preserving `<ShadowProbe />` isolation under `visible={!shadowProbe}`).
3. Update `apps/vite/client/components/expression/three/helpers.ts`: in `shellRimGeometry`, change `e.th - e.dir * 0.03` (`line 231`) to `e.th + e.dir * 0.03`, after `g.computeVertexNormals()`, assign analytical ellipsoid normals at `r = 0` (outer) and `r = rows` (negated inner) using `[rx, ry, rz] = o.scale` with `sign = r === 0 ? 1 : -1` for the boundary pole fallback (`(0, sign, 0)` at `v === 0` and `(0, -sign, 0)` at `v === segV`) when `lengthSq <= 1e-10` or on pole rows, fall back cleanly on interior pole rows (`1 <= r < rows`) to `(0, 1, 0)` at `v === 0` / `(0, -1, 0)` at `v === segV` (or edge radial direction) when `lengthSq <= 1e-10`, and call `g.computeBoundingSphere()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm verify && git --no-pager diff --check`
Expected: PASS (`format:check`, `lint`, both `typecheck` jobs, all Node tests passing, Vite build + `check-dist` green, clean diff). Also run pinned `capture.ts` checks serially via `python C:/ssw/tools/with_browser_lock.py ...` writing into an untracked temp directory outside the checkout (`$SMOKE_OUT` / `%TEMP%/xp-captures`) at Ch0 `p=0.25` and Ch3 `p=0.52` (plus `?xp-shadow-probe=1&xp-ch=0`) to verify rim convexity, shadow removal, and probe isolation.

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/three/visuals.ts apps/vite/client/components/expression/StageCanvas.tsx apps/vite/client/components/expression/three/helpers.ts apps/vite/tests/lookSettings.test.mjs apps/vite/tests/sceneGeometry.test.mjs apps/vite/tests/cellGeometry.test.mjs apps/vite/tests/transcriptionGeometry.test.mjs apps/vite/tests/processingGeometry.test.mjs apps/vite/tests/exportGeometry.test.mjs apps/vite/tests/translationGeometry.test.mjs
git rm apps/vite/tests/cellTranscriptionGeometry.test.mjs apps/vite/tests/exportTranslationGeometry.test.mjs
git commit -m "fix(rendering): scope key-light shadows and fix shell rim convexity" -m "Scope SceneLook.castShadow per chapter, bulge shellRimGeometry
outward, and split chapter tests. Verified via pnpm verify."
```

---

### Task 2: Overhaul Ch0 Cell — Rim Closure, Translucent Fade DepthWrite, Mito Cristae, Golgi Polarity & Lysosome Budding, and Rough/Smooth ER

Wave: 2 · Touches: apps/vite/client/components/expression/scenes/CellScene.tsx, apps/vite/client/components/expression/scenes/cellMaterials.ts, apps/vite/client/components/expression/scenes/cellParts.ts, apps/vite/client/components/expression/scenes/cellEr.ts, apps/vite/client/components/expression/scenes/cellBuild.ts, apps/vite/tests/cellGeometry.test.mjs · After: T1 · Mode: code

**Files:**

- Modify: `apps/vite/client/components/expression/scenes/cellMaterials.ts`
- Modify: `apps/vite/client/components/expression/scenes/cellParts.ts`
- Modify: `apps/vite/client/components/expression/scenes/cellEr.ts`
- Modify: `apps/vite/client/components/expression/scenes/cellBuild.ts`
- Modify: `apps/vite/client/components/expression/scenes/CellScene.tsx`
- Modify: `apps/vite/tests/cellGeometry.test.mjs`

**Interfaces:**

- Consumes: `SCENE_LOOKS[0].castShadow === false` and convex `shellRimGeometry` (`T1`).
- Produces: `applyCellViewFade(mats, t)` and updated `CELL_SHADOW_RULES` (`cellMaterials.ts`), folded cristae + sunken `mitoMatrix` (`cellParts.ts`), cis-to-trans polarized `GOLGI_CIS` + `golgiBudLysosome` (`cellParts.ts`, `cellBuild.ts`, `CellScene.tsx`), varied `ER_LAYERS` + multi-depth coral `serPaths` (`cellEr.ts`, `cellBuild.ts`).

**Skills:** `r3f-geometry` (`references/instancing.md`), `threejs-materials`, `r3f-materials`, `threejs-performance`. Use `THREE.SRGBColorSpace` on color maps and `THREE.NoColorSpace` on `roughnessMap`/`bumpMap`; switch `memRim` to `THREE.FrontSide`; call `applyCellViewFade` to flip `depthWrite = t <= 0.005` on `memInner`/`memRim`/`memOuter` without toggling `transparent` mid-fade; keep `memWhole` at `renderOrder={5}` (`depthWrite: false`) strictly above `renderOrder = 4` translucent organelles (`lyso`, `lysoBud`, `peroxi`, `vesicle`, `pcm`); stay within Ch0 Cutaway steady-state budget (`<= 75` calls, `<= 650,000` triangles, `aoMode = "off"`) and dispose all new resources via `disposeResources`.

**Concrete Design & Ambiguity Rulings:**

- _Cell membrane rim & `Cutaway <-> Translucent` fade (`cellMaterials.ts`, `CellScene.tsx`):_
  - Apply `applySoftScatter(..., SCATTER)` to `memRim`, match `memRim` edge color `"#88B9AA"` with `side: THREE.FrontSide` (eliminating harsh `DoubleSide` dark crease), and adjust `nearFade` on `memOuter`/`memRim` (`near = 0.75, far = 1.9, min = 0.62`) so grazing angles do not hollow the wall.
  - Export `export type CellMaterials = ReturnType<typeof createCellMaterials>` and `export function applyCellViewFade(mats: Pick<CellMaterials, "memInner" | "memRim" | "memOuter" | "memWhole">, t: number): void` in `cellMaterials.ts`: set `memInner.opacity = 1 - smoothstep(0.0, 0.52, t)`, `memRim.opacity = 1 - smoothstep(0.04, 0.62, t)`, `memOuter.opacity = 1 - smoothstep(0.0, 0.85, t)`, `const dw = t <= 0.005; memInner.depthWrite = memRim.depthWrite = memOuter.depthWrite = dw`, `memWhole.opacity = WHOLE_OPACITY`, and `memWhole.depthWrite = false`. Keep `memWhole` at `renderOrder={5}` (`scale={1.003}`) strictly above `renderOrder = 4` translucent organelles (`lyso`, `lysoBud`, `peroxi`, `vesicle`, `pcm`). Call `applyCellViewFade(m, t)` inside `CellScene.tsx` `useFrame`.
  - Convert `lyso` into a translucent outer shell (`transparent: true, opacity: 0.54, depthWrite: false`, `renderOrder = 4`) wrapping a darker enzyme core (`lysoCore`, `roleMat("protein", "#7A2D4F", { roughness: 0.58 })`, `renderOrder = 0`), matching `peroxi`/`vesicle` anatomy so `Cutaway <-> Translucent` never occludes translucent shells.
  - Update `CELL_SHADOW_RULES` (`cellMaterials.ts:21-52`) so all Ch0 roles (`nucleus`, `er`, `ser`, `golgi`, `mitoOuter`, `mitoMatrix`, `centrosome`, `featured`, `ribo`, `lyso`, `lysoCore`, etc.) set `{ castShadow: false, receiveShadow: false }` cleanly matching `SCENE_LOOKS[0].castShadow = false`. Apply `cellShadowProps("lyso")` to `golgiBudLysosome` (`lysoBud`) as well.
- _Mitochondria & Ch0 Cutaway budget guardrail (`cellParts.ts`, `cellMaterials.ts`, `cellBuild.ts`, `CellScene.tsx`):_
  - Replace the slot-carved block (`smax(fe, -cU, 0.036)` in `mitoInnerMembrane`) with true closed inward-folded cristae baffle membranes (`smin` union of cristae folds against a thin inner boundary shell inside `mitoOuterIn`) rising distinctly above a sunken, darker-toned mitochondrial matrix core mesh (`matrix`, returned alongside `geo` and `planes`, rendered with `m.mitoMatrix[i]` dark `#6F4230`, `roughness: 0.84`, `clippingPlanes: mitoClip[i]`).
  - Remove the `0.12 +` base emissive offset in `CellScene.tsx:482` (`lift([m.mitoInner[i]], 0.4 * hi)`) and initialize `mitoInner` material with `emissiveIntensity: 0` so resting emissive intensity is `0` with strong matrix-to-cristae tonal contrast.
  - Enforce a Ch0 Cutaway (`aoMode = "off"`, Ch0 `castShadow = false`) steady-state ceiling guardrail of **`<= 75` draw calls and `<= 650,000` triangles** (verified via `window.__xpCapture.getMetrics()` / `gl.info` post-landing and in `T7`), keeping `mitoInnerMembrane` / `serNetwork` voxel sizes `>= 0.018` if needed to stay under the ceiling.
- _Golgi polarity & budding lysosome (`cellParts.ts`, `cellBuild.ts`, `CellScene.tsx`):_
  - Rewrite `GOLGI_CIS` curvature offsets (`cx`) from monotonic `+0.52..+0.70` to biological cis->trans progression: cis cisternae (`k = 0, 1`) convex toward ER (`cx = 0.44, 0.24`), medial cisternae (`k = 2, 3`) flattened (`cx = 0.06, -0.06`), trans / TGN cisternae (`k = 4, 5`) concave outward (`cx = -0.28, -0.48`, `cz` stepping `0.20, 0.16, 0.10, 0.04, -0.06, -0.14`).
  - Update `cisternaPrim` (`cellParts.ts:601-607`) `min[1]` and `max[1]` using `Math.min(0, c.cx)` / `Math.max(0, c.cx)` and `Math.min(0, c.cz)` / `Math.max(0, c.cz)` so negative trans curvatures never clip the bounding box; align `buildGolgi()` vertex-color `p.y` bounds (`smoothstep(-0.48, 0.54, p.y)`).
  - Add `golgiBudLysosome` (`pos`, `neckGeo` / constricting neck, `r: 0.095`) on the trans-Golgi face (`buildGolgi()` -> `buildCell()`), rendered inside `golgiRef` (outside the drifting `g.lysosomes` loop in `CellScene.tsx:419-428` so drift never detaches it from the neck) using translucent `m.lysoBud` (`renderOrder = 4`, `cellShadowProps("lyso")`) + `m.lysoCore` (`renderOrder = 0`, `cellShadowProps("lysoCore")`), registered under `"cell.lysosome"` with `instanceKey = "bud"` (so `0..lysosomeCount - 1` indices remain untouched) and lifted in `CellScene.tsx:475` via `lift([m.lysoBud], 0.45 * on("cell.lysosome", "bud"))`.
- _Rough & Smooth ER (`cellEr.ts`, `cellBuild.ts`):_
  - Vary `ER_LAYERS` (`R: [1.56, 1.78, 2.02, 2.26]`, `H: [0.96, 0.84, 0.72, 0.58]`) with scalloped crest modulation and non-uniform luminal thickness in `erProfile` plus explicit inter-cisternal helical ramps bridging inner and outer layers.
  - Rebuild `serPaths` (`cellBuild.ts`) into a denser 3D multi-depth branching coral network (`COLS = 12, ROWS = 4`, alternating radial excursion bands and smooth saddle junctions) anchored within contact tolerance (`<= 0.04`) of outer Rough ER (`layer = 3`).

**`IllustratedView.tsx` Parity:** Unaffected. Existing Ch0 2D schematic already depicts cis-to-trans curved Golgi, mitochondrial cristae, and Rough/Smooth ER zones; no new phase or instructional text is added.

**Out-of-Scope Boundaries:** Do NOT modify nucleus chromatin/nucleolus, cytoskeleton polymerization rules, hotspot IDs in `chapters.ts`, or `three/helpers.ts` (`T1`).

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.25&xp-view=a` (Overview rim + organelles)
- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.5&xp-view=b` (Translucent mode with visible `peroxi`/`vesicle`/`lyso` shells)
- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.25&xp-view=a&xp-cam=2.82,1.37,-0.37&xp-tgt=1.12,0.32,-1.87` (Golgi cis/trans + budding lysosome)
- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.25&xp-view=a&xp-cam=3.66,0.94,0.95&xp-tgt=2.3,0.1,-0.25` (Mito 0 cristae + sunken matrix)
- `?xp-capture=1&xp-still=1&xp-ch=0&xp-p=0.25&xp-view=a&xp-cam=2.70,1.35,2.25&xp-tgt=0.65,0.1,0.45` (Rough & Smooth ER)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/cellGeometry.test.mjs`:

1. Update the `CELL_SHADOW_RULES` assertion so every Ch0 role (`memOuter`, `memRim`, `memInner`, `memWhole`, `nucleus`, `er`, `ser`, `golgi`, `mitoOuter`, `mitoMatrix`, `lyso`, `lysoCore`, `featured`, `ribo`, etc.) asserts `castShadow === false` and `receiveShadow === false`.
2. Add `test("applyCellViewFade clears depthWrite during Cutaway <-> Translucent transitions and restores it at t=0", ...)`: verify forward (`0 -> 0.25 -> 0.5 -> 1`) and reverse (`1 -> 0.5 -> 0`) transitions set `depthWrite === false` whenever `t > 0.005` on `memOuter`, `memRim`, and `memInner`, restore `depthWrite === true` at `t = 0`, keep `memWhole.depthWrite === false` (with `CELL_RENDER_ORDER.memWhole = 5 > 4` strictly above translucent `lyso`, `lysoBud`, `peroxi`, `vesicle`, `pcm`), and fail on negative-control mutation (`depthWrite` left `true` at `t = 0.5`).
3. Add `test("mitoInnerMembrane builds folded cristae baffles over a darker distinct matrix core", ...)`: assert `mitoInnerMembrane` returns `{ geo, matrix, planes }`, `geo` and `matrix` have positive vertex counts inside `mitoOuterIn` within Ch0 Cutaway triangle budget (`mitoInnerMembrane` + `ser` triangle count bounded so total Ch0 Cutaway stays `<= 650,000` triangles), resting `m.mitoInner[0].emissiveIntensity === 0`, and mean matrix luminance is strictly lower than mean cristae luminance.
4. Add `test("GOLGI_CIS reverses curvature cis-to-trans within unclipped cisternaPrim bounds and buds a trans lysosome", ...)`: assert `GOLGI_CIS[0].cx > 0`, `GOLGI_CIS[5].cx < 0`, `buildGolgi()` exposes `budLysosome` attached at the trans face with 12 central ray crossings still intact (`6` sacs), and all `buildGolgi().geo` vertices lie strictly inside `cisternaPrim` bounds.
5. Add `test("ER_LAYERS varies cisternae height/thickness and Smooth ER connects across multiple depth bands", ...)` and update the migrated `erPath` outer-cisterna radius expectation (from `2.16` to `2.26`, migrated from `sceneGeometry.test.mjs:28-29` into `tests/cellGeometry.test.mjs`): assert `ER_LAYERS` heights strictly decrease (`H[0] > H[3]`), `erProfile` has distinct outer/luminal thickness across layers, and `buildCell().ser` vertices span radial excursion variance above the outer Rough ER skirt while keeping minimum distance `<= 0.05` at Rough ER attachment roots.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL (`applyCellViewFade` not exported, `CELL_SHADOW_RULES` `castShadow` still `true`, `mitoInnerMembrane` missing `matrix`, `GOLGI_CIS[5].cx > 0`, uniform `ER_LAYERS` / missing `budLysosome`).

- [ ] **Step 3: Implement Ch0 Cell materials, mitochondria, Golgi polarity + budding lysosome, and Rough/Smooth ER**

Implement the rulings above across `cellMaterials.ts`, `cellParts.ts`, `cellEr.ts`, `cellBuild.ts`, and `CellScene.tsx`. Ensure `CellScene.tsx` registers `"cell.lysosome"` `"bud"` resolver cleanly alongside indices `0..lysosomes.length - 1` and disposes all new geometries/materials via `disposeResources`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`
Expected: PASS on all Node tests, Prettier formatting, and diff hygiene. Pinned Ch0 `capture.ts` views and Ch0 Cutaway `getMetrics()` (`<= 75` calls, `<= 650,000` triangles) are captured serially post-landing via `python C:/ssw/tools/with_browser_lock.py` into `$SMOKE_OUT` and in `T7` (never inside `Mode: code` detached worktrees).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/scenes/CellScene.tsx apps/vite/client/components/expression/scenes/cellMaterials.ts apps/vite/client/components/expression/scenes/cellParts.ts apps/vite/client/components/expression/scenes/cellEr.ts apps/vite/client/components/expression/scenes/cellBuild.ts apps/vite/tests/cellGeometry.test.mjs
git commit -m "feat(cell): overhaul mito cristae, golgi, ER, and fade depthWrite" -m "Fix Ch0 fade depthWrite, cristae over matrix, Golgi polarity/bud,
and ER network. Verified via cellGeometry tests and captures."
```

---

### Task 3: Fix Ch1 Transcription ORF Base-Pair Alignment and Reveal Pol II Crown Hole & Interior Shadow

Wave: 2 · Touches: apps/vite/client/components/expression/scenes/TranscriptionScene.tsx, apps/vite/client/components/expression/scenes/transcriptionPolymeraseData.ts, apps/vite/tests/transcriptionGeometry.test.mjs · After: T1 · Mode: code

**Files:**

- Modify: `apps/vite/client/components/expression/scenes/transcriptionPolymeraseData.ts:196-307`
- Modify: `apps/vite/client/components/expression/scenes/TranscriptionScene.tsx:50-80,469-486,805-825,885-970,1050-1245`
- Modify: `apps/vite/tests/transcriptionGeometry.test.mjs`

**Interfaces:**

- Consumes: `SCENE_LOOKS[1].castShadow === true` (`T1`).
- Produces: grid-aligned `EX0`/`EX1`/`S0` and `RNA_HYBRID_STUB_DIR` (`transcriptionPolymeraseData.ts` / `TranscriptionScene.tsx`), `FrontSide` translucent Pol II Reveal crown (`polRevealMaterial` with `uClampAlpha = 0.26`), and shadow-free interior strands in Reveal.

**Skills:** `r3f-lighting`, `r3f-geometry` (`references/instancing.md`), `threejs-materials`, `threejs-shaders`, `r3f-shaders`. Keep `m.fused.side = THREE.FrontSide` (no `DoubleSide` or depth pre-pass); author `polRevealMaterial` Fresnel in view space (`vNormal` + `vViewPosition`) with no backticks/`${` in GLSL comments via `extendMaterialShader`; toggle `castShadow={!revealView}` on nucleic meshes instead of `object.layers` (which do not filter directional lights in `WebGLRenderer`).

**Concrete Design & Ambiguity Rulings:**

- _ORF base-pair alignment (`TranscriptionScene.tsx`, `transcriptionPolymeraseData.ts`):_
  - Export and share grid constants or compute `EX0 = X0 + 26 * SP` (`-2.635`), `EX1 = X0 + 57 * SP` (`2.635`), `S_OFF_X = 2 * SP` (`0.34`), and `S_Z = -0.04 + ((-0.22 - (-0.56)) / (0.88 - (-0.56))) * (0.24 - (-0.04))` (`+0.026111`). Set `S0 = new THREE.Vector3(EX1 + S_OFF_X, -0.22, S_Z)` and `S.set(ex + S_OFF_X, -0.22, S_Z).addScaledVector(LIFT, tx.lift)`.
  - Export `RNA_HYBRID_ORIGIN = [S_OFF_X, -0.32, S_Z]` and `RNA_HYBRID_STUB_DIR` (exact `normalize(B - A)` where `A = (0, 0.88, 0.24)`, `B = (0, -0.56, -0.04)` -> `[0, -0.98162, -0.19087]`) from `transcriptionPolymeraseData.ts` (or export `TX_GRID` constants consumed by both `TranscriptionScene.tsx` and `transcriptionPolymeraseData.ts` so `sEnz` in `buildPolExitChannelCut()` equals `(S_OFF_X, -0.32, S_Z)` and `rnaStubRef` line `961` uses `RNA_HYBRID_STUB_DIR`).
- _Reveal Pol II crown & backface elimination (`TranscriptionScene.tsx`, `transcriptionPolymeraseData.ts`):_
  - Keep `m.fused.side = THREE.FrontSide` at all times (never switch `m.fused.side` to `THREE.DoubleSide` in Reveal; do NOT add a `fzPre` depth pre-pass that would occlude the interior cleft).
  - Raise Reveal `clampTarget` from `0.08` to `0.26`, and enhance `polRevealMaterial` with view-dependent Fresnel edge highlighting (`float xpPolFres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.1);`) blended by `(1.0 - uClampAlpha) * vClamp` so the front clamp reads as a continuous front-facing translucent glass shield without exposing dark crown backfaces.
  - Keep `polClampWeight(z) = smoothstep(0.24, 0.52, z)` strictly `z`-monotonic (`0` at `0.24`, `1` at `0.52`, zero `y`-band dropoff).
- _Eliminate jagged strand shadows inside Reveal Pol II (`TranscriptionScene.tsx`):_
  - Read `const revealView = useXState((s) => s.views[IDX] === "b")` and set `castShadow={!revealView}` on `beadsA`, `beadsB`, `segA`, `segB`, `rnaRef`, `intronRef`, `stubRef`, `linkRef`, `intronLinkRef`, `rnaStubRef`, and `capLinkRef` (also keeping them synced in `useFrame`) while `fz` / outer enzyme meshes continue casting exterior shadows in Overview.

**`IllustratedView.tsx` Parity:** Unaffected. Ch1 2D schematic already draws perpendicular base-pair sticks and an open active-site cleft without 3D Reveal crown/shadow artifacts.

**Out-of-Scope Boundaries:** Do NOT alter `TX` timing phases (`message.ts`), polymerase trajectories, or hotspot IDs (`chapters.ts`).

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=1&xp-p=0.58&xp-view=a` (Overview perpendicular ORF base-pair sticks)
- `?xp-capture=1&xp-still=1&xp-ch=1&xp-p=0.58&xp-view=b` (Reveal Pol II crown free of backface holes + jaw free of strand shadow bands)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/transcriptionGeometry.test.mjs`, add tests asserting:

1. `TX_HYBRID_GRID` / exported constants satisfy `(EX0 - X0) / SP === 26`, `(EX1 - X0) / SP === 57`, `S_OFF_X === 2 * SP` (`0.34`), `S_Z` within `1e-4` of linear interpolation on `B -> A` at `y = -0.22`, `RNA_HYBRID_STUB_DIR` dot product with `normalize(B - A) > 0.9999`, and `buildPolExitChannelCut()` clears `sEnz = (0.34, -0.32, 0.026111)` (negative-control: shifting `S_Z` back to `0.05` or `S_OFF_X` to `0.25` fails).
2. `polClampWeight(z)` remains strictly `z`-monotonic (`0` at `0.24`, `1` at `0.52`), and `polRevealConfig` / `TX_REVEAL_CLAMP_ALPHA` is `>= 0.24` (`0.26`) with `FrontSide` Reveal mode (`revealSide === THREE.FrontSide`) and `revealCastsNucleicShadows === false` (exported pure config/helper tested in Node alongside `polClampWeight`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL (`TX_HYBRID_GRID` / `RNA_HYBRID_STUB_DIR` / `TX_REVEAL_CLAMP_ALPHA` not exported, `sEnz` still `(0.25, -0.32, 0.05)`).

- [ ] **Step 3: Implement Ch1 hybrid base-pair alignment and Reveal Pol II crown/shadow fixes**

Export `TX_HYBRID_GRID`, `RNA_HYBRID_STUB_DIR`, and `TX_REVEAL_CLAMP_ALPHA = 0.26` from `transcriptionPolymeraseData.ts`, update `buildPolExitChannelCut()` to use `(TX_HYBRID_GRID.sOffX, -0.32, TX_HYBRID_GRID.sZ)`, and wire `TranscriptionScene.tsx` (`EX0`, `EX1`, `S0`, `S`, `rnaStubRef` direction, `m.fused.side = THREE.FrontSide`, `clampTarget = revealView ? TX_REVEAL_CLAMP_ALPHA : 1`, Fresnel rim in `polRevealMaterial`, and `castShadow={!revealView}` on nucleic acid meshes).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`
Expected: PASS on all Node tests, Prettier formatting, and diff hygiene. Pinned Ch1 `p=0.58` Overview and Reveal `capture.ts` views are captured serially post-landing via `python C:/ssw/tools/with_browser_lock.py` into `$SMOKE_OUT` and in `T7` (never inside `Mode: code` detached worktrees).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/scenes/TranscriptionScene.tsx apps/vite/client/components/expression/scenes/transcriptionPolymeraseData.ts apps/vite/tests/transcriptionGeometry.test.mjs
git commit -m "fix(transcription): align hybrid base pairs and seal Reveal Pol II" -m "Align ORF base-pair sticks, keep Pol II FrontSide, and hide Reveal
shadows. Verified via transcriptionGeometry tests and captures."
```

---

### Task 4: Fix Ch2 Processing U2/Spliceosome Socket Clearance and Transparent Depart Sorting

Wave: 2 · Touches: apps/vite/client/components/expression/scenes/ProcessingScene.tsx, apps/vite/client/components/expression/scenes/processingModel.ts, apps/vite/tests/processingGeometry.test.mjs · After: T1 · Mode: code

**Files:**

- Modify: `apps/vite/client/components/expression/scenes/processingModel.ts:277-291`
- Modify: `apps/vite/client/components/expression/scenes/ProcessingScene.tsx:98-138,463-480,698-714`
- Modify: `apps/vite/tests/processingGeometry.test.mjs`

**Interfaces:**

- Consumes: `SCENE_LOOKS[2].castShadow === true` (`T1`).
- Produces: collision-free U2-in-spliceosome socket seating across `p in [0, 1]` and depth-ordered `depart` blending (`u2` `renderOrder = 2`, `splBody` `renderOrder = 1`).

**Skills:** `r3f-geometry`, `threejs-materials`, `threejs-react-three-fiber`. Keep `m.splBody`/`m.u2` opaque (`depthWrite = true`) until fade (`opacity < 0.995` -> `transparent = true, needsUpdate = true, depthWrite = false`), enforce `u2Ref` `renderOrder={2}` > `bodyRef` `renderOrder={1}`, and avoid per-frame allocations inside `useFrame`.

**Concrete Design & Ambiguity Rulings:**

- _Pure U2-body relative pose & socket clearance (`processingModel.ts`, `ProcessingScene.tsx`):_
  - Export socket geometry constants (`SPLICE_SOCKET = { ux: 0.05, uy: -0.52, uz: 0.72, usx: 0.43, usy: 0.37, usz: 0.39 }`) and `spliceosomeSocketClearance(u2Mesh, bodyMesh, p)` helper (or pure SDF clearance check) in `processingModel.ts`, consumed directly by `buildSpliceosomeBody` in `ProcessingScene.tsx` so the sculpted recess matches the seating coordinates identically.
  - In `processingModel.ts:277-291`, compute U2's bound position when engaged (`engage = seg(p, 0.24, 0.31)`, monotonic and matching `bodyRotZ = 0.12 * seg(p, 0.24, 0.31)` — NEVER `ph.activate`, which is a `bell()` that drops back to `0` at `p >= 0.31`!) directly from `bodyPos` plus `SPLICE_SOCKET` local saddle `(0.05, -0.52, 0.74)` rotated around `Z` by `bodyRotZ`, smoothly blending from its pre-docked branch-point arrival (`engage < 1`) into the rotated socket seat (`engage = 1` for all `p >= 0.31`) so U2 never drifts into the right concave wall (`[+0.116, -0.318, +0.648]` at `p = 0.35`, `[+0.247, -0.366, +0.620]` at `p = 0.38`, `[+0.174, -0.417, +0.590]` at `p = 0.55` eliminated) and maintains minimum surface clearance `>= 0.025` against `body` across `p in [0.18, 0.68]` (both forward and backward seeks).
- _Depart transparency ordering (`ProcessingScene.tsx`):_
  - Keep `m.splBody` and `m.u2` opaque (`transparent = false`, `depthWrite = true`) whenever opacity `>= 0.995` (preserving `setFadeOpacity`), and during `depart` fading set `depthWrite = false` with explicit `renderOrder` (`u2Ref` at `renderOrder = 2`, `bodyRef` at `renderOrder = 1`) so translucent overlapping contours never punch holes in each other.

**`IllustratedView.tsx` Parity:** Unaffected. Ch2 2D schematic renders U1/U2/spliceosome schematically without 3D mesh interpenetration.

**Out-of-Scope Boundaries:** Do NOT alter `PR` phase boundaries (`message.ts`), the `pr.*` visible/absent anchor matrix, `exonLinks`/`intronLinks` gating, or U1/PAP/capping geometry.

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=2&xp-p=0.35&xp-view=a` (peak spliceosome engagement, zero U2 clipping)
- `?xp-capture=1&xp-still=1&xp-ch=2&xp-p=0.58&xp-view=a` (post-cut departure sorting)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/processingGeometry.test.mjs`, add `test("Ch2 U2 snRNP maintains >= 0.025 surface clearance inside spliceosome socket across activation, reaction, and departure", ...)`: evaluate `evaluateProcessingFrame(p, 0)` across `p in [0.18, 0.25, 0.31, 0.35, 0.38, 0.45, 0.55, 0.63, 0.68]` (forward and backward), transform actual `u2` sculpted vertices (`scale [0.34, 0.28, 0.3]`, `seed 52`) into `body`-local space via inverse `(bodyPos, bodyRotZ)` and `bodyScale`, evaluate `buildSpliceosomeBody` SDF (`SPLICE_SOCKET`), and assert minimum signed distance to `body` surface is `>= 0.025` (no negative interpenetration!). Include negative control verifying that unrotated `(beads[BRANCH] + (0.05, -0.04, -0.39))` at `p = 0.35` fails clearance (`< 0`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL at `p = 0.35` / `0.38` because current `u2Pos` penetrates the rotated spliceosome socket wall (`clearance < 0`).

- [ ] **Step 3: Implement U2 rotated-socket seating, widened pocket recess, and depart renderOrder**

Update `processingModel.ts` with `SPLICE_SOCKET` and `bodyRotZ`-rotated U2 seating, update `ProcessingScene.tsx` `buildSpliceosomeBody` to use `SPLICE_SOCKET`, and set `renderOrder={2}` on `u2Ref` and `renderOrder={1}` on `bodyRef`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`
Expected: PASS on all Node tests, Prettier formatting, and diff hygiene. Pinned Ch2 `p=0.35` and `p=0.58` `capture.ts` views are captured serially post-landing via `python C:/ssw/tools/with_browser_lock.py` into `$SMOKE_OUT` and in `T7` (never inside `Mode: code` detached worktrees).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/scenes/ProcessingScene.tsx apps/vite/client/components/expression/scenes/processingModel.ts apps/vite/tests/processingGeometry.test.mjs
git commit -m "fix(processing): seat U2 cleanly inside spliceosome socket" -m "Rotate U2 pose with spliceosome body and enforce depart renderOrder.
Verified via processingGeometry clearance tests and captures."
```

---

### Task 5: Fix Ch3 Export Envelope Mid-Membrane Seam, Receptor Orientation, and Label Anchors

Wave: 2 · Touches: apps/vite/client/components/expression/scenes/ExportScene.tsx, apps/vite/client/components/expression/scenes/exportGeometry.ts, apps/vite/client/components/expression/labels.ts, apps/vite/tests/exportGeometry.test.mjs · After: T1 · Mode: code

**Files:**

- Modify: `apps/vite/client/components/expression/scenes/exportGeometry.ts:18-21,60-95,265-416`
- Modify: `apps/vite/client/components/expression/scenes/ExportScene.tsx:72-149,492-510,594-601,671-775,847`
- Modify: `apps/vite/client/components/expression/labels.ts:84`
- Modify: `apps/vite/tests/exportGeometry.test.mjs`

**Interfaces:**

- Consumes: `SCENE_LOOKS[3].castShadow === false` (`T1`).
- Produces:
  - `FADE_R0 = 4.6`, `FADE_SHADER_R0 = 4.675`, `FADE_R1 = R_MAX * 0.96` (`6.528`) in `exportGeometry.ts` (preserving `ExportCutawayBundle` keys).
  - `createExportMrnaPath()` and `exportRadialFade(r)` exported from `exportGeometry.ts` (consumed by both `ExportScene.tsx` and `tests/exportGeometry.test.mjs`).
  - `exportCurveFrame(curve, u, prevNormal, out)` twist-free curve basis helper in `exportGeometry.ts`.
  - `EX_CYTO_ANCHOR = [-1.626, 2.25, 1.005]` and `EX_PORE_ANCHOR = [0.727, 0.42, 1.078]` exported from `exportGeometry.ts`.
  - `FOCUS_SPECS["ex.pore"].offset = [-0.727, -0.42, -1.078]` in `labels.ts`.

**Skills:** `r3f-lighting`, `threejs-materials`, `threejs-shaders`, `r3f-shaders`, `threejs-react-three-fiber`. Keep `FrontSide` on `membraneCore`/`membrane`/`cutCore`/`cut` with `castShadow={false}` and `receiveShadow={false}`; enforce strict `depthWrite = true` (`renderOrder = 0`) on `envCore`/`capCore*`, `depthWrite = false` (`renderOrder = 1/2`) on `envUpper`/`envLower`, `3` on `capBand*`, `4` on `fg`; compute `exportCurveFrame` using reused scratch vectors without negative scales.

**Concrete Design & Ambiguity Rulings:**

- _Eliminate `r = 3.675` mid-membrane discontinuity (`exportGeometry.ts`, `ExportScene.tsx`):_
  - Export `createExportMrnaPath(): { curve: THREE.CatmullRomCurve3; L: number; sPore: number }` (moving the Ch3 Catmull-Rom spline + `L` + `sPore` out of `ExportScene.tsx:312-343`) and `exportRadialFade(r: number): number` (`1 - smoothstep(FADE_SHADER_R0, FADE_R1, r)`) from `exportGeometry.ts`, consumed by both `ExportScene.tsx` and `tests/exportGeometry.test.mjs` (DRY).
  - Preserve `ExportCutawayBundle` keys (`envelope`, `envCore`, `envUpper`, `envLower`, `capCore`, `capCoreBack`, `capBand`, `capBandBack`, `capAngle0`, `capAngle1`, `seamSamples`) while moving `FADE_R0` outward from `3.6` to `4.6` (`FADE_SHADER_R0 = 4.675`, `FADE_R1 = R_MAX * 0.96 = 6.528`), keeping the entire `p = 0.52` visible mRNA transit span inside `r <= 4.6` (`envCore` opaque region) and `exportRadialFade(r) === 1.0` across `r in [4.6, 4.675]` (`radialFade(..., "lathe" | "cap")` continuous across `[4.675, 6.528]`) with zero mid-membrane split near the pore.
  - Set `castShadow={false}` and `receiveShadow={false}` on ALL envelope (`envCore`, `envUpper`, `envLower`), cap (`capCore`, `capCoreBack`, `capBand`, `capBandBack`), and `npcScaffold` meshes (matching `SCENE_LOOKS[3].castShadow = false`).
  - Keep `envCore`, `capCore`, and `capCoreBack` strictly opaque (`depthWrite = true`, `renderOrder = 0`, covering `r <= FADE_R0 = 4.6` around the entire pore and mRNA transit zone), update `ExportScene.tsx:594-601` `useFrame` ordering to `eu.renderOrder = above ? 2 : 1` and `el.renderOrder = above ? 1 : 2` (with `depthWrite = false` on `envUpper`/`envLower`), place `capBand`/`capBandBack` at `renderOrder = 3`, and place `fg` at `renderOrder = 4` (do NOT add a full-skirt `membraneDepth` `depthWrite` pre-pass over `envUpper`/`capBand`, which would depth-cull `envLower` behind the translucent `r > 4.675` skirt and collide with `useFrame`'s `renderOrder` toggle!). Preserve paired seam continuity and pore clearance `>= 0.75`.
- _Twist-free adaptor & receptor seating (`exportGeometry.ts`, `ExportScene.tsx`):_
  - Export `exportCurveFrame(curve, u, prevNormal, out)` from `exportGeometry.ts`: computes tangent `T = curve.getTangentAt(u)`, projects `prevNormal` (or camera-facing horizontal `(0.86, 0, 0.51)` at `u = 0`, blended smoothly across the vertical pore transition `y in [-2, +2]` into `Y-up` outside the pore) orthogonal to `T`, normalizes `N`, and sets `B = T x N`.
  - In `ExportScene.tsx`, replace constant `_radHint` + `setFromUnitVectors(_posX, Q)` in `adaptorPoseOn`/`carrierPoseOn` with `exportCurveFrame` (`makeBasis(N, B, T)` converted to quaternion) so adaptors and receptors track the mRNA curve smoothly without twisting/flipping, keeping `>= 0.015` clearance from the `r = 0.10` mRNA bead during transport and releasing smoothly along `exportRelease(p, k)`.
- _Export label anchors & focus sync (`exportGeometry.ts`, `ExportScene.tsx`, `labels.ts`):_
  - Export `EX_CYTO_ANCHOR: readonly [number, number, number] = [-1.626, 2.25, 1.005]` (filament `k = 3` tip) and `EX_PORE_ANCHOR: readonly [number, number, number] = [0.727, 0.42, 1.078]` (outer front cytoplasmic ring shoulder between filaments `k = 6` and `k = 7`), bind `anchorRef("ex.cyto")` and `anchorRef("ex.pore")` to them in `ExportScene.tsx`, and set `FOCUS_SPECS["ex.pore"].offset = [-0.727, -0.42, -1.078]` in `labels.ts`.

**`IllustratedView.tsx` Parity:** Unaffected. Ch3 2D schematic already draws a continuous cutaway envelope and unobstructed cytoplasmic/pore labels.

**Out-of-Scope Boundaries:** Do NOT alter `EXPORT` travel/release timing (`message.ts`), FG fiber anchor positions, or `tl.*` entries in `labels.ts` (`T6`).

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=3&xp-p=0.52&xp-view=a` (seamless envelope, twist-free carriers, unobstructed `ex.cyto` / `ex.pore` pins)
- `?xp-capture=1&xp-still=1&xp-ch=3&xp-p=0.8&xp-view=a` (released mRNA & dispersed receptors)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/exportGeometry.test.mjs`, add tests asserting:

1. `FADE_R0 === 4.6`, `FADE_SHADER_R0 === 4.675`, `FADE_R1 === 6.528`, `envCore` spans continuously past `r = 3.6` with zero seam/split before `r = 4.6`, `exportRadialFade(r) === 1` across `r in [FADE_R0, FADE_SHADER_R0]` (`[4.6, 4.675]`), and via `createExportMrnaPath()` + `exportHead(0.52)` all active mRNA transit beads/cap at `p = 0.52` satisfy `hypot(x, z) <= FADE_R0` (`4.6`), while paired seam continuity, outward winding, bevel span, and `poreClearanceRadius >= 0.75` remain valid.
2. `exportCurveFrame` sampled at `32` evenly spaced `u in [0, 1]` along the Ch3 mRNA spline yields smooth orthonormal frames with consecutive normal dot products `N_i · N_{i+1} > 0.9` (no sudden twist flips across the vertical-to-horizontal curve) and positive radial offset clearance `>= 0.015` from `r = 0.10` mRNA beads.
3. `EX_CYTO_ANCHOR` matches filament `k = 3` tip (`[-1.626, 2.25, 1.005]` within `0.02`), `EX_PORE_ANCHOR` equals `[0.727, 0.42, 1.078]`, and `EX_PORE_ANCHOR + FOCUS_SPECS["ex.pore"].offset` (or exported `FOCUS_SPECS` / `resolveTarget` helper) equals `[0, 0, 0]` within `1e-6`. (Note: export a pure `getFocusSpec(id)` getter or `FOCUS_SPECS` from `labels.ts` so Node tests verify the coupling directly.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL (`FADE_R0` is `3.6`, `exportCurveFrame` / `EX_CYTO_ANCHOR` / `EX_PORE_ANCHOR` not exported, `FOCUS_SPECS["ex.pore"].offset` is `[0.8, -0.8, 0.75]`).

- [ ] **Step 3: Implement Ch3 envelope fade shift, non-colliding `renderOrder`, twist-free carrier basis, and synced pore/cyto anchors**

Update `exportGeometry.ts` (including `createExportMrnaPath` and `exportRadialFade`), `ExportScene.tsx` (consuming `createExportMrnaPath`), and `labels.ts` (exporting `FOCUS_SPECS` read-only for unit verification) per the concrete design rulings above.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`
Expected: PASS on all Node tests, Prettier formatting, and diff hygiene. Pinned Ch3 `p=0.52` (verifying zero visible luminance/opacity step across the `envCore` -> `envUpper`/`envLower` handoff) and `p=0.80` `capture.ts` views are captured serially post-landing via `python C:/ssw/tools/with_browser_lock.py` into `$SMOKE_OUT` and in `T7` (never inside `Mode: code` detached worktrees).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/scenes/ExportScene.tsx apps/vite/client/components/expression/scenes/exportGeometry.ts apps/vite/client/components/expression/labels.ts apps/vite/tests/exportGeometry.test.mjs
git commit -m "fix(export): remove envelope fade seam and anchor pore labels" -m "Push FADE_R0 to 4.6, stabilize carrier basis, and sync pore/cyto
anchors. Verified via exportGeometry tests and captures."
```

---

### Task 6: Overhaul Ch4 Translation — L-Shaped tRNA, Visible 60S Exit Bore, eRF1 Silhouette, 5' UTR/AUG Boundary, Per-Base A/U/C/G Highlighting & Ribosome Label Placement

Wave: 3 · Touches: apps/vite/client/components/expression/scenes/TranslationScene.tsx, apps/vite/client/components/expression/scenes/translationTrnaGeometry.ts, apps/vite/client/components/expression/labels.ts, apps/vite/tests/translationGeometry.test.mjs · After: T1, T5 · Mode: code

**Files:**

- Modify: `apps/vite/client/components/expression/scenes/translationTrnaGeometry.ts`
- Modify: `apps/vite/client/components/expression/scenes/TranslationScene.tsx`
- Modify: `apps/vite/client/components/expression/labels.ts:91`
- Modify: `apps/vite/tests/translationGeometry.test.mjs`

**Interfaces:**

- Consumes: `SCENE_LOOKS[4].castShadow === true` (`T1`) and `labels.ts` (`T5`).
- Produces:
  - Slender L-shaped `trnaGeometry()` (`translationTrnaGeometry.ts`).
  - `erf1Geometry(): THREE.BufferGeometry` (`translationTrnaGeometry.ts`).
  - `CAP_GAP = 0.155`, `UTR_SP = 0.145`, `UTR_BEAD_R = 0.072`, `ntX`, `CAP_AT_LOAD = -0.300`, `SCAN_CODONS` (`translationTrnaGeometry.ts`, consumed by `TranslationScene.tsx` and `tests/translationGeometry.test.mjs`).
  - `BASE_HIGHLIGHT_COLORS: Readonly<Record<"A" | "U" | "C" | "G", string>>` (`U: "#D55E00"`) and `codingBaseHighlightWeights(p: number): Float32Array` (`translationTrnaGeometry.ts`).
  - `TL_RIBOSOME_ANCHOR = [1.55, 1.75, -0.25]` and `TL_RIBOSOME_FOCUS_CENTER = [0.15, 0.8, -0.1]` (`translationTrnaGeometry.ts`), plus `FOCUS_SPECS["tl.ribosome"].offset = [-1.4, -0.95, 0.15]` (`labels.ts`).

**Skills:** `r3f-geometry` (`references/instancing.md`), `threejs-materials`, `threejs-shaders`, `r3f-shaders`, `threejs-react-three-fiber`. Initialize `codingRef.current.setColorAt(...)` in `useLayoutEffect` before frame 0 so `USE_INSTANCING_COLOR` compiles once, then mutate `instanceColor.needsUpdate = true` in `useFrame` using reused scratch `THREE.Color` (no `setState` in `useFrame`); split `m.codingLink` from `m.coding` (`color: "#ffffff"`, `emissive: C.rna`, `sheen: 0`); keep `revealMaterial` Fresnel in view space with no GLSL template-literal backticks/`${` and `material.needsUpdate = true` only via `setTransparency` when toggling `seeThrough`.

**Concrete Design & Ambiguity Rulings:**

- _L-shaped tRNA & 60S pocket clearance (`translationTrnaGeometry.ts`, `TranslationScene.tsx`):_
  - Refactor `trnaGeometry()` into a slender ~90° L-shaped tertiary tRNA fold: coaxial acceptor-TψC upper arm, D-anticodon vertical arm with crisp elbow junction (`75°..110°` bend), thinner helical backbone/rungs (`r ~ 0.058..0.068` vs old `0.105` + `0.135` elbow spheres), 3 distinct downward anticodon prongs contacting `x = -0.2, 0, 0.2`, and angled 3' CCA stem connecting to `ACC`. Preserve `auditTrna()` (`< 0.17` to `ACC`, 3 codon contacts).
  - Deepen the front-lower A/P/E cleft in `largeShape` (`TranslationScene.tsx:296-298`) so docked and rotating/exiting tRNAs maintain strict positive clearance (`>= 0.025`) from the 60S surface across `p in [0, 1]`.
- _Visible dorsal 60S exit bore & Reveal soft-alpha Fresnel pocket (`TranslationScene.tsx`):_
  - Carve a deep sculpted dorsal exit vestibule crater in `largeShape` around `TUNNEL_DIR` (`0.15 -> 0.42 * smoothstep(0.84, 0.994, dTun)` with raised annular collar `0.06`) AND bake dark cavity shading (`#2B243D` tint) at the crater floor (`dTun > 0.86`) inside `largeOpts` vertex colors so Overview `shellRef` exposes a visible open dark exit bore where the polypeptide emerges, while keeping `tunnelRef` (`m.tunnel`, `renderOrder = 2`) inset inside Reveal (`revK > 0.01`).
  - Keep `depthRef` (`m.largeDepth`, `renderOrder = 3`), `innerRef` (`m.largeInner`, `renderOrder = 1`), and `shellRef` (`m.large`, `renderOrder = 4`); tune `REVEAL_FRONT = 0.11` (from `0.20`) and add Fresnel rim emphasis keyed to `(1.0 - uFront)` in `revealMaterial`.
- _Release factor eRF1 silhouette & docking (`translationTrnaGeometry.ts`, `TranslationScene.tsx`):_
  - Export `erf1Geometry()` authored directly in ribosome A-site coordinates: Domain 1 codon-recognition tip reaching `(CW, 0.16, 0.16)` over `UAA`, Domain 2 GGQ catalytic arc reaching `(0.38, 1.48, -0.18)` inside the PTC pocket, Domain 3 lateral shoulder at `(CW + 0.30, 0.86, 0.28)` clearing 60S (`>= 0.025` clearance from 60S and 40S at `stop`). Mount `<mesh ref={factorMeshRef} geometry={g.factor} position={[0, 0, 0]} rotation={[0, 0, 0]} ... />`.
- _Compressed 5' UTR / AUG boundary & deterministic A/U/C/G highlighting (`translationTrnaGeometry.ts`, `TranslationScene.tsx`):_
  - Keep `U5 = 6` (`q = -6..-1`), compress 5' UTR spacing (`UTR_SP = 0.145`, slimmer UTR beads `UTR_BEAD_R = 0.072`) ONLY for the 5' UTR (`q < 0`), ending at `ntX(-1) = -0.38` (`q = -6` at `-1.105`) and leaving an explicit `0.18` Kozak step before `AUG` (`ntX(0) = -0.20`), while keeping the 2-nt 3' UTR (`q >= NCODING`) continuous with `TranslationScene.tsx:554` (`B.x + 0.18`). Adjust `CAP_GAP` from `0.19` to `0.155` so the 5' cap (`capDomeGeometry()` rotated `[0, Math.PI, 0]`) remains cleanly seated against `ntX(-6)` with `r = 0.072` without widening the exposed collar (`CAP_AT_LOAD = ntX(-U5) - ntX(LOAD_Q) + ntX(1) - CAP_GAP = -0.300`), derive `SCAN_CODONS = (ntX(1) - ntX(LOAD_Q)) / CW` (`~1.4545`), export `CAP_GAP`, `UTR_SP`, `UTR_BEAD_R`, `ntX`, `CAP_AT_LOAD`, and `SCAN_CODONS` from `translationTrnaGeometry.ts` (consumed by both `TranslationScene.tsx` and `tests/translationGeometry.test.mjs`), and update the dev check (`TranslationScene.tsx:277`) to `U5 >= 3 && SCAN_CODONS > 0.8 && ntX(-1) <= ntX(0) - 0.18`. Use muted cool-taupe `#7C8594` for `m.utr`.
  - For `m.coding`, preserve live palette parity (`getPalette().molecular.rna`: `#DCA14B` default / `#E6A052` `PALETTE_PREVIOUS`) while leaving backbone `linkRef` unpolluted by `instanceColor`: split `m.codingLink = roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 })` for `<instancedMesh ref={linkRef} args={[g.link, m.codingLink, NBODY - 1]} />`, pass `emissive: C.rna` explicitly on `m.coding = roleMat("nucleic", "#ffffff", { roughness: 0.44, emissive: C.rna, emissiveIntensity: 0.06, sheen: 0 })` (mirroring `TranscriptionScene.tsx:654-658`, since `helpers.ts:587` defaults `emissive` to `#ffffff` and `:632` skips `sheen: 0` without `vertexColors`), include `m.codingLink` in `useHighlight("tl.mrna", [m.coding, m.codingLink, m.utr, m.capM, m.tail], 0.5, 0.05)`, and initialize `codingRef.current.setColorAt(...)` in `useLayoutEffect` before frame 0 so `USE_INSTANCING_COLOR` compiles immediately.
  - Export `BASE_HIGHLIGHT_COLORS` (`{ A: "#56B4E9", U: "#D55E00", C: "#009E73", G: "#CC79A7" }`, Okabe-Ito Vermilion for `U` so `ΔsRGB >= 0.38` raw and `>= 0.35` across both raw and `1 + 0.16 * w`-boosted highlight colors against both `#DCA14B` and `#E6A052`) and `codingBaseHighlightWeights(p: number): Float32Array` (length `18`) in `translationTrnaGeometry.ts`, driven purely by `p`, `tlPhase(p)`, `tlInitArrive`, `tlArrive`, `tlMove`, `tlSplit`, and `tlTerminalExit`: codon `5` (`UAA`) is always `0`; codons `0..4` light (`> 0`) while actively paired with a docked tRNA in P-site or A-site and fade cleanly across `tlMove`, `tlTerminalExit(3, p)` (`E_EXIT`), and `tlTerminalExit(4, p)` (`P_EXIT`), clamped to `0` past `tlSplit(p) > TL.UNSEAT` (`p > 0.855`). In `TranslationScene.tsx` `useFrame`, lerp each coding nucleotide `i in 0..17` from `getPalette().molecular.rna` toward `BASE_HIGHLIGHT_COLORS[base]` by `weights[i]` using a reused scratch `THREE.Color`, apply a deterministic luminance/contrast lift `multiplyScalar(1 + 0.16 * weights[i])` (clamping RGB channels to `[0, 1]`) so active codon bases read crisply alongside `emissive: C.rna, emissiveIntensity: 0.06`, and mark `codingRef.current.instanceColor.needsUpdate = true`. Leave amino acid residues (`resRefs`) untouched.
- _Ribosome label relocation (`translationTrnaGeometry.ts`, `TranslationScene.tsx`, `labels.ts`):_
  - Export `TL_RIBOSOME_ANCHOR = [1.55, 1.75, -0.25]` and `TL_RIBOSOME_FOCUS_CENTER = [0.15, 0.8, -0.1]`; bind `anchorRef("tl.ribosome")` to `TL_RIBOSOME_ANCHOR` and set `FOCUS_SPECS["tl.ribosome"].offset = [-1.4, -0.95, 0.15]` in `labels.ts`.

**`IllustratedView.tsx` Parity:** Requires Ch4 SVG parity in `T7` (retain `data-role="mrna"` on coding strand `<line>`, add `data-role="utr5"` + `"5′ UTR"` label + AUG cue + matching 3-base A/U/C/G `codingBaseHighlightWeights(p)` highlights).

**Out-of-Scope Boundaries:** Do NOT edit `timeline.ts`, `message.ts`, `sceneEvents.ts`, `chapters.ts`, or `IllustratedView.tsx` (`T7`).

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-capture=1&xp-still=1&xp-ch=4&xp-p=0.48&xp-view=a` (Overview dorsal exit bore, separated `tl.ribosome`/`tl.peptide`, UTR/AUG boundary, A/U/C/G highlights)
- `?xp-capture=1&xp-still=1&xp-ch=4&xp-p=0.48&xp-view=b` (Reveal L-shaped tRNA + Fresnel pocket)
- `?xp-capture=1&xp-still=1&xp-ch=4&xp-p=0.69&xp-view=b` (multi-domain eRF1 at UAA stop)

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/translationGeometry.test.mjs`, add tests asserting:

1. L-shaped `trnaGeometry()` keeps 3 codon probes (`-0.2, 0, 0.2`) and `ACC` reach `< 0.17`, has upper/vertical arm bend angle in `75°..110°`, and maintains `>= 0.025` clearance from the 60S cleft across `p in [0.2, 0.48, 0.68, 0.85]`.
2. Sculpted dorsal 60S vestibule crater depth `>= 0.35` with dark cavity floor vertex luminance `< 0.5 *` outer body luminance.
3. `erf1Geometry()` reaches `(CW, 0.16, 0.16)` at `UAA`, `(0.38, 1.48, -0.18)` inside PTC, and clears 60S/40S by `>= 0.025`.
4. Compressed 5' UTR spacing applies strictly to `q < 0` (`ntX(-1) <= ntX(0) - 0.18`, `CAP_AT_LOAD === -0.300`), while `q >= NCODING` 3' UTR preserves `0.18` continuity into the poly(A) tail; measure `capDomeGeometry()`'s rotated `+X` extent (`-min.x`) and assert `CAP_GAP - (capPlusXExtent + UTR_BEAD_R)` lies strictly in `[0.002, 0.025]` (no clipping, no visual gap, bridged cleanly by `capLinkRef` `r = 0.034`); `m.coding` sets `emissive` to `C.rna` (not `#ffffff`) and `sheen === 0` while `m.codingLink` remains a separate `C.rna` material for `linkRef`.
5. `BASE_HIGHLIGHT_COLORS.U === "#D55E00"`, sRGB Euclidean color distance `>= 0.35` (both raw and after `1 + 0.16 * w` boost, with raw `ΔsRGB >= 0.38`) between every `BASE_HIGHLIGHT_COLORS[base]` (`A`, `U`, `C`, `G`) and **both** `PALETTE_TASK02.molecular.rna` (`#DCA14B`) and `PALETTE_PREVIOUS.molecular.rna` (`#E6A052`), `codingBaseHighlightWeights(p)` returns length `18`, produces identical results on forward (`0.1 -> 0.48 -> 0.92`) and backward (`0.92 -> 0.48 -> 0.1`) seeks, keeps `UAA` indices `15..17 === 0` at every `p`, lights active paired codons during `p = 0.48`, and returns all `0` at `p = 0.88` and `p = 0.92` (with negative control: mutating `UAA` weight or omitting `tlSplit > TL.UNSEAT` clamp fails).
6. `TL_RIBOSOME_ANCHOR + FOCUS_SPECS["tl.ribosome"].offset === TL_RIBOSOME_FOCUS_CENTER` within `1e-6`, and distance between `TL_RIBOSOME_ANCHOR` and `tl.peptide` at `p = 0.48` is `>= 1.2`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite test`
Expected: FAIL (`erf1Geometry`, `BASE_HIGHLIGHT_COLORS`, `codingBaseHighlightWeights`, `TL_RIBOSOME_ANCHOR` not exported; `FOCUS_SPECS["tl.ribosome"].offset` is `[-0.15, -1.7, 0.3]`).

- [ ] **Step 3: Implement Ch4 L-tRNA, dorsal exit bore, eRF1 silhouette, compressed 5' UTR, A/U/C/G highlights, and ribosome anchor**

Implement all `T6` rulings across `translationTrnaGeometry.ts`, `TranslationScene.tsx`, and `labels.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @vibe/app-vite test && pnpm format:check && git --no-pager diff --check`
Expected: PASS on all Node tests, Prettier formatting, and diff hygiene. Pinned Ch4 `capture.ts` views (`p=0.48` Overview verifying 5' cap seating, `p=0.48` Reveal, `p=0.69` Reveal) are captured serially post-landing via `python C:/ssw/tools/with_browser_lock.py` into `$SMOKE_OUT` and in `T7` (never inside `Mode: code` detached worktrees).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/scenes/TranslationScene.tsx apps/vite/client/components/expression/scenes/translationTrnaGeometry.ts apps/vite/client/components/expression/labels.ts apps/vite/tests/translationGeometry.test.mjs
git commit -m "feat(translation): sculpt L-tRNA, exit bore, eRF1, UTR, and base cues" -m "Add L-tRNA, dorsal 60S pore, eRF1 mimic, UTR cue, base weights,
and anchor. Verified via translationGeometry tests and captures."
```

---

### Task 7: Sync IllustratedView Ch4 Semantics, Extend Browser Smoke Assertions, and Verify Capture & Perf Gates

Wave: 4 · Touches: apps/vite/client/components/expression/IllustratedView.tsx, apps/vite/tests/smoke.browser.mjs, docs/rendering-performance.md, CHANGELOG.md · After: T2, T3, T4, T5, T6 · Mode: serial

**Files:**

- Modify: `apps/vite/client/components/expression/IllustratedView.tsx:794-843`
- Modify: `apps/vite/tests/smoke.browser.mjs`
- Modify: `docs/rendering-performance.md`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: finalized Ch0–Ch4 scene fixes (`T2`–`T6`), `BASE_HIGHLIGHT_COLORS` (`U: "#D55E00"`) and `codingBaseHighlightWeights` (`T6`).
- Produces: Ch4 5' UTR/AUG + per-base A/U/C/G SVG parity (`IllustratedView.tsx`), automated label-overlap / Cutaway-Translucent / fallback-Ch4 / deterministic-capture smoke gates (`tests/smoke.browser.mjs`), post-overhaul `docs/rendering-performance.md` metrics, and `CHANGELOG.md` Unreleased entries.

**Skills:** `threejs-react-three-fiber`, `threejs-performance` (plus `r3f-debug-profiler` & `r3f-ui-designer` STUB rules). Do not reference missing `r3f-debug-profiler` scripts (`inspect-r3f-canvas.mjs`, `window.__R3F_DIAGNOSTICS__`); read `gl.info` counters directly via `window.__xpCapture.getMetrics()` (`capture.ts:sampleRenderStats()`) and verify SVG/DOM label bounds directly in `smoke.browser.mjs`.

**Concrete Design & Ambiguity Rulings:**

- _`IllustratedView.tsx` parity (Ch4 only):_
  - Retain `data-role="mrna"` on the coding strand `<line>` (`x1={codonStart - 10}` to `x2={432}`) so `smoke.browser.mjs:636, 1009` continues matching cleanly.
  - Add `<line data-role="utr5" x1={56} y1={mY} x2={codonStart - 10} y2={mY} stroke="#7C8594" strokeWidth="4.2" strokeLinecap="round" />` plus `<SvgLabel x={84} y={mY - 12} fill="#7C8594" size={8.8}>5′ UTR</SvgLabel>` (clearing `"5′ cap"` at `(48, 205)`, `"AUG"` at `(124, 200)`, and `60S`).
  - Inside each `CODONS.map` codon slot, render 3 deterministic nucleotide pips (`data-role="codon-base"`, `data-base={base}`, `data-weight={w.toFixed(3)}`) positioned across `[cx - 10, cx, cx + 10]` at `cy = mY - 5`, colored via `BASE_HIGHLIGHT_COLORS[base]` blended smoothly against `D.rna` by `codingBaseHighlightWeights(p)[idx * 3 + b]`.
- _`tests/smoke.browser.mjs`:_
  - Extend `readFallbackTopology` and `checkFallbackParity` to assert Ch4 renders `[data-role="utr5"]` and active `data-role="codon-base"` (`maxWeight > 0`, `UAA` weight `=== 0`) at `p = 0.48` and returns all weights to `0` at `p = 0.92` (with negative-control check if `utr5` or `codon-base` highlight is frozen).
  - Add a WebGL interaction check toggling Ch0 `Cutaway` -> `Translucent` -> `Cutaway` asserting `0` console/page errors and non-blank canvas variance.
  - Add screen-projected label non-overlap assertions (pre-`CANVAS_ONLY_CSS`) checking `rectIntersectionArea === 0` between `tl.peptide` and `tl.ribosome` in Ch4 `p = 0.48` and checking `ex.cyto` / `ex.pore` visibility and bounds in Ch3 `p = 0.52` across desktop (`1440x900`) and mobile (`390x844`).
  - Capture deterministic `?xp-capture=1&xp-still=1` PNGs for all repaired views into `$SMOKE_OUT` (temporary directory, never committed) and verify `canvasStdDev > MIN_STDDEV`.
- _`docs/rendering-performance.md` & `CHANGELOG.md`:_
  - Measure steady-state FPS/p95, draw calls, and triangles across Ch0–Ch4 (`aoMode = "off"`, verifying Ch0 Cutaway `<= 75` calls / `<= 650,000` triangles and noting Ch0/Ch3 shadow removal savings) using `window.__xpCapture.getMetrics()` (`capture.ts:sampleRenderStats()`) and the repository smoke flow, append a dated `Overhaul benchmark (2026-12-17)` section to `docs/rendering-performance.md`, and add user-visible entries under `## [Unreleased]` in `CHANGELOG.md`.

**`IllustratedView.tsx` Parity:** Directly implements Ch4 5' UTR/AUG & per-base A/U/C/G parity; verifies Ch0–Ch3 SVGs already match updated 3D scenes.

**Out-of-Scope Boundaries:** Do NOT edit any 3D scene or shared `three/` file during `T7` unless an integration blocker is uncovered (fix in its owning file with a separate atomic commit before landing). Do NOT commit generated screenshot PNGs into the git tree.

**Pinned `capture.ts` Before/After Artifacts:**

- `?xp-fallback=1&xp-still=1&xp-ch=4&xp-p=0.48` (desktop & mobile fallback Ch4 UTR + A/U/C/G codon highlights)
- Full 12-view repaired `?xp-capture=1&xp-still=1` regression sweep into `$SMOKE_OUT`

- [ ] **Step 1: Write the failing test**

In `apps/vite/tests/smoke.browser.mjs`, add the Ch4 fallback `utr5` / `codon-base` assertions (`p = 0.48` active vs `p = 0.92` zeroed), Ch0 `Cutaway <-> Translucent` toggle assertion, and Ch3/Ch4 label bounding-box non-overlap checks (`1440x900` and `390x844`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @vibe/app-vite build:client && python C:/ssw/tools/with_browser_lock.py pnpm --filter @vibe/app-vite smoke`
Expected: FAIL on missing `[data-role="utr5"]` and `[data-role="codon-base"]` in `IllustratedView.tsx`.

- [ ] **Step 3: Implement `IllustratedView.tsx` Ch4 parity, `docs/rendering-performance.md` metrics, and `CHANGELOG.md` entries**

Update `IllustratedView.tsx` (`TranslationSchematic`), run the serialized smoke/benchmark suite, and record verified measurements in `docs/rendering-performance.md` and `CHANGELOG.md`.

- [ ] **Step 4: Run test to verify it passes**

Run: `git --no-pager diff --check && pnpm install --frozen-lockfile && pnpm verify && pnpm --filter @vibe/app-vite build:client && python C:/ssw/tools/with_browser_lock.py pnpm --filter @vibe/app-vite smoke`
Expected: ALL exit `0` with zero console errors, zero page errors, zero label overlaps, Ch0 Cutaway `<= 75` calls / `<= 650,000` triangles, and verified frame metrics (with screenshots written outside the git checkout).

- [ ] **Step 5: Commit**

```bash
git add apps/vite/client/components/expression/IllustratedView.tsx apps/vite/tests/smoke.browser.mjs docs/rendering-performance.md CHANGELOG.md
git commit -m "feat(fallback): sync Ch4 base highlights and expand browser smoke" -m "Sync Ch4 SVG parity, add label/toggle smoke gates, and record
perf. Verified via pnpm verify and smoke."
```

---

## Adoption

Shipped changes are accepted when **all** of the following pass cleanly on the final integrated branch against clean `main` (`f361d7c`):

1. **Automated Unit, Static, & Build Gates:**
   - `git --no-pager diff --check` exits `0`.
   - `pnpm install --frozen-lockfile` exits `0`.
   - `pnpm verify` exits `0` (Prettier format check, ESLint, `@vibe/app-vite` + `@vibe/ui` TypeScript checks, all `apps/vite/tests/*.test.mjs` unit/phase/geometry/material suites including `runPhaseAudit()`, Vite production build, and `scripts/check-dist.mjs`).
2. **Browser Smoke, Dual-View Parity, & Label Separation:**
   - `pnpm --filter @vibe/app-vite build:client && python C:/ssw/tools/with_browser_lock.py pnpm --filter @vibe/app-vite smoke` exits `0` across desktop (`1440x900`) and mobile (`390x844`) viewports in both WebGL and `?xp-fallback=1` illustrated view, verifying zero console/WebGL errors, zero `tl.peptide` / `tl.ribosome` label overlap, unobstructed `ex.pore` / `ex.cyto` pins, and synchronized Ch4 5' UTR/AUG + A/U/C/G codon highlights (`U: "#D55E00"`).
3. **Deterministic Capture & Performance Verification:**
   - Pinned `capture.ts` frames (`?xp-capture=1&xp-still=1`) verify every repaired view against the 12 issue screenshots (`563b9adb`, `c230d750`, `95fc83a9`, `dbd512f7`, `f9e6555e`, `dedd9c55`, `115aeca0`, `a8c92112`, `46fde794`, `ff3ac484`, `d5dd1751`, `cc53d0d5`), and `docs/rendering-performance.md` confirms steady-state frame budgets meet or improve on the `f361d7c` cohort baselines (`aoMode = "off"`, Ch0/Ch3 key-light shadows off).
4. **Handoff & Ledger Continuity:**
   - Execution progress and completion claims are tracked through `.superpowers/sdd/2026-12-17-visual-biological-fidelity-overhaul/progress.md` using `C:/ssw/tools/docs/RESUME.md` and `C:/ssw/tools/claims_check.py`.
