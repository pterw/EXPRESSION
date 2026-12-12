# Scene Performance and Visual Refinement Plan

Execute the tasks in order. Keep each implementation task independently
reviewable and run its listed gate before proceeding. Use a Conventional Commit
with a required, wrapped body for each logical task. Do not push without explicit
authorization.

**Goal**

Make the five-scene eukaryotic gene-expression journey more visually refined,
biologically legible, and deliberate in camera/timing while keeping rendering
cost grounded in reproducible browser measurements.

**Design and constraints**

[Scene performance and visual refinement spec](../specs/2026-12-11-scene-performance-visual-refinement.md)

## Task 0 — Establish the browser and baseline

**Files:** `docs/rendering-performance.md` (only if a fresh, meaningful,
reproducible baseline is obtained); temporary browser tooling under
`.scratch/` (remove before shipping).

1. Install headless Chromium 158 from `@sparticuz/chromium` and its matching
   Puppeteer CDP client into `.scratch/browser`. Do not use Playwright or add
   browser packages to the workspace manifests.
2. Record the local Node, pnpm, Chromium, OS, CPU architecture, and WebGL
   renderer. Try the public deployment only if accessible through the allowed
   network; otherwise use the repository build as the visual target.
3. Run the frozen workspace install and build the baseline. Serve it locally,
   set fixed chapter/view/progress inputs, and save screenshots outside tracked
   source for all five chapters at 1440x900. Check the alternate views and
   illustrated fallback. Include a 1280x800 and 1920x1080 layout review.
4. Capture scene readiness/load time and the existing renderer counters. Run
   steady frame samples only after warming. Record whether software rendering
   prevents meaningful performance comparisons. Compare the baseline with the
   dated RTX 3070 measurements in `docs/rendering-performance.md` only as
   separate machine cohorts.
5. Inspect every scene and shared camera/lighting path, then list measured
   issues and the smallest changes that address them.

**Gate:** Chromium launches, the built app renders, every 3D chapter/view and
fallback capture is nonblank, and the baseline records its hardware/backend and
limitations. Do not make visual/performance changes before recording it.

- [x] Install Chromium 158 and Puppeteer CDP in `.scratch/browser` only.
- [x] Run `pnpm install --frozen-lockfile` and build the unmodified production
      output. The public Vercel host is outside the permitted outbound hosts; use
      the local repository build as the visual target.
- [x] Capture all five chapters, all available views, and fallback at 1440 × 900. Inspect fallback at 1280 × 800 and 1920 × 1080 as well.
- [x] Record WebGL counters, canvas dimensions, software renderer, and the
      unusable SwiftShader frame-time sample in `docs/rendering-performance.md`.
- [x] Profile one production-mode `buildCell()` call and inspect its hottest
      path. The Golgi color callback recomputed intermediate nearer-cisterna
      planforms even though only the final nearest cisterna's result was used.

## Task 1 — Optimize the measured Golgi construction path

**Files:** `apps/vite/client/components/expression/scenes/cellParts.ts`,
`apps/vite/tests/sceneGeometry.test.mjs`, `docs/rendering-performance.md`, and
this plan.

1. Reduce the measured Golgi implicit voxel from 0.02 to 0.024. Its 0.046
   cisterna thickness still spans about two voxels, and the central raycast
   regression must retain six separate sacs. Do not change cell scene detail
   elsewhere.
2. In `buildGolgi()`'s color callback, identify the nearest cisterna by
   `dy` first, then call `planform()` once for that same cisterna. Strict
   `<` tie handling must keep the current first-match behavior.
3. Extend the existing scene geometry test with a GIVEN/WHEN/THEN-documented
   regression: the central vertical ray intersects all six cisternae (12
   membrane crossings), and the trans-side red channel remains brighter than
   the cis-side. Expectations come from the six-sac morphology and authored
   cis-to-trans palette, not implementation output.
4. Benchmark `buildGolgi()` and `buildCell()` in the same production-mode Vite
   SSR harness before and after. Compare the Golgi triangle count and CPU
   profile, report one-shot samples honestly, and retain the documented 7.99 s
   browser median as the comparable construction reference.
5. Capture the Cell chapter at the same 1440 × 900 pose to verify the stack's
   color gradient and silhouette. Check geometry audits and inspect the
   reduced-mesh surface at overview scale.

**Gate:** scene geometry tests, fresh CPU profile, matching Cell screenshot,
six layer crossings, expected triangle reduction, and `git diff --check` pass
before Task 2.

- [x] The scene geometry test confirms 12 crossings and the authored
      cis-to-trans color gradient. All four scene geometry tests pass.
- [x] Golgi triangles fall from 72,996 to 50,584; the same one-shot
      `buildCell()` sample falls from 10.23 s to 8.13 s. Keep both claims
      labeled as local SSR measurements, not GPU-browser medians.
- [x] The production Cell capture at 1440 × 900 retains the Golgi silhouette
      and color gradient at overview scale. The only browser console error is
      the sandbox-blocked external resource request recorded above.
- [x] The app suite passes all seven tests and app typecheck passes. Format
      check and `git diff --check` pass before committing.

## Task 2 — Refine scene composition, biology, and lighting

**Files:** owning scene/camera sources identified by Task 0, relevant existing
tests, `docs/rendering-performance.md`, `CHANGELOG.md`, and this plan.

1. Work scene-by-scene in journey order. Compare the scene with the spec and
   preserve authored feature colors and biology.
2. Prefer removing clutter, fixing silhouette/readability, and improving the
   existing light/material setup before adding new objects or effects.
3. Adjust camera presets and chapter timing only in their owning modules; keep
   fixed-progress state deterministic and use the existing timing/camera
   conventions.
4. Recheck labels, picking, visibility, both views, and phase captions for any
   touched scene.

**Gate:** inspect all five chapters at 1440x900 and affected scenes at
1280x800 and 1920x1080; check alternate views and fallback; test fixed progress,
forward/backward scrubbing, playback handoffs, selection/labels, focus/reset,
reduced motion, and console output. Run relevant tests and `git diff --check`
before Task 3.

- [x] Baseline review showed RNA processing and translation underfilled their
      desktop stages. Tighten only those camera fits; leave biology, palette,
      scene geometry, durations, and all other chapter presets unchanged.
- [x] Capture all five chapters at 1440 × 900 and both alternate-view scenes;
      inspect modified framing at 1280 × 800 and 1920 × 1080. The illustrated
      fallback remains visible at all three target desktop sizes.
- [x] The RNA-processing default camera fit is about 13% closer and translation
      about 15% closer at 1440 × 900. No clipping observed; frame counters stay
      29 calls / 120,749 triangles and 39 / 161,101 respectively.
- [x] Browser interaction check: Exon selection enables Focus; Reset restores
      the exact authored target; labels and Reveal toggle; Play followed by
      scrubs to 75% then 25% pauses; guided playback hands off from Cell to
      Transcription; reduced-motion preference is honored.
- [x] The only browser console errors are blocked external-resource requests
      (`ERR_CONNECTION_CLOSED`); no JavaScript page errors occurred. Focused
      tests, typecheck, format check, and diff check pass before Task 3.

## Task 3 — Full repository verification and handoff

1. Remove `.scratch/` and all temporary capture outputs from the repository.
2. Run `pnpm install --frozen-lockfile` and `pnpm verify` from the root, then
   `git diff --check`.
3. Inspect final screenshots and performance notes; ensure the README,
   changelog, plan/spec, and implementation tell a consistent story.
4. Review `git status`, `git diff --stat`, and each commit. Prepare the PR text
   using `.github/PULL_REQUEST_TEMPLATE.md` if PR creation is authorized.

**Gate:** all required commands exit successfully, no generated files or browser
packages are staged, each commit subject/body follows `AGENTS.md`, and the
working tree contains only intentional source/docs changes.

- [x] Removed `.scratch/`, including temporary Chromium tooling, profiles, and
      screenshots. No generated files or browser dependencies were added.
- [x] `pnpm install --frozen-lockfile` and full `pnpm verify` passed. The first
      verify invocation found no bare `pnpm` executable in PATH; a temporary
      Corepack shim supplied it to the manifest script and was removed.
- [x] Reviewed final screenshots and README, changelog, spec, plan, performance
      notes, and implementation for a consistent story. `git diff --check`
      passed.
- [x] Reviewed the Conventional Commit subjects and wrapped bodies. No PR or
      push was attempted without authorization.

## Task 4 — Audit every scene and reduce measured Cell cost

**Files:** scene owners and tests selected from the new browser/geometry audit,
`docs/rendering-performance.md`, and this plan. Do not edit other scenes merely
to make the diff look broad.

1. Keep the production preview available on port 4173. Use temporary Chromium
   158 + Puppeteer CDP under `.scratch/`; review every chapter and available view
   at 1440 × 900, plus all five chapters at 1280 × 800 and 1920 × 1080.
2. Record fixed-state renderer counters and console/audit output. In development,
   read the existing Cell geometry and collision audit by named mesh; identify
   the top contributors before choosing a target. Keep viewport/DPR/backend and
   cold build versus steady rendering distinct.
3. Research the installed Three.js 0.170.0 implementation and its r170
   instancing, geometry, material, and disposal guidance. Apply no rendering
   change that is unsupported by measurements or breaks the established visual
   and biology contract. Triangle count alone is not proof of a GPU bottleneck.
4. Iteratively test the smallest justified adjustment. Recheck the Cell cutaway
   and translucent view, organelle identity, collision/clearance diagnostics,
   label visibility, all other chapter scenes, and desktop layout. Do not add
   new shaders, textures, lights, or abstractions unless inspection shows a
   specific current failure they solve.
5. Compare matched before/after browser captures and counters. Keep a failing
   visual or geometry experiment out of the final patch; record the reason.

**Gate:** every chapter/view is reviewed; no instructional object is clipped or
obscured; geometry audits and scene tests pass; affected counters and cold-build
measurements are reported honestly; `pnpm verify` and `git diff --check` pass.
The port-4173 preview remains running after the gate.

- [x] Reviewed all five chapters and available views at 1440 × 900; reviewed
      all five chapter layouts at 1280 × 800 and 1920 × 1080. Temporary matching
      captures were inspected from `.scratch/captures/task4/baseline/` and
      removed before shipping.
- [x] Recursive inventory found 37 named geometry references totaling 326,447
      triangles. Largest named refs are smooth ER (52,700), rough ER (51,840),
      Golgi (50,584), nuclear envelope (38,568); the largest four comprise
      59.3% of this reference subtotal. Repeated instancing and compositor passes
      explain why this subtotal is not the 900,256 submitted Cell-frame count.
- [x] Fresh `buildCell()` SSR sample: 8.54 s, with zero non-finite/degenerate
      triangles in audited components; 26 pore channels and scaffold axes stay
      open; ER topology and membrane-extent checks pass; mitochondrial movement
      clearances remain nonnegative (minimum 0.200; membrane minimum 0).
- [x] Matched Cell cutaway captures with contact shading Global / Off showed no
      evident composition or legibility regression. Off/on frame counters are
      not directly comparable because the compositor adds scene passes.
- [x] No geometry or visual change was warranted: the audited surfaces preserve
      instructional detail and no user-visible GPU performance issue is
      established by SwiftShader. Three.js r170 instancing guidance supports
      reuse for genuinely repeated objects, but does not justify new changes to
      this already-instanced scene without measured benefit.
- [x] `pnpm verify` passed (7 app tests, typecheck, lint, format, client build,
      distribution check); existing >500 kB bundle warning remains. The diff
      whitespace check also passed. Preview remains running on `0.0.0.0:4173`.
