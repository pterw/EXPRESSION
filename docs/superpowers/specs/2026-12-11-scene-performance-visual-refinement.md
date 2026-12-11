# Scene Performance and Visual Refinement

## Purpose

Refine EXPRESSION's desktop 3D journey so each chapter reads as a clean,
well-lit, biologically credible exhibit without breaking instructional
continuity, camera controls, playback, scrubbing, selection, or fallback
behavior. Establish a reproducible local browser baseline first and use it
to direct only measured performance work.

## Constraints and design intent

- Follow `AGENTS.md`, the maintenance matrix, and `apps/vite/design/DESIGN.md`.
- Preserve the five-chapter order, the single illustrative mRNA, shared phase
  decisions, both available scene views, and the illustrated fallback.
- Keep the dark science-museum stage and existing semantic molecule colors:
  cool blues for DNA, amber for RNA, muted violet for machinery, cream-gold
  for peptide, and restrained teal for UI accents.
- Improve shape readability, depth, lighting, camera composition, and timing
  only where visual inspection and the underlying biology support the change.
  Avoid adding decorative complexity that competes with the learning target.
- Prioritize desktop layouts at 1280x800, 1440x900, and 1920x1080. Mobile
  is not a design target for this task; preserve existing layout behavior.
- Use an installed headless Chromium build with Puppeteer CDP, not Playwright.
  Browser tooling stays temporary and is not added to application dependencies.
- Treat FPS, triangles, draw calls, memory counts, and construction/load
  timings as separate measurements. Do not infer GPU bottlenecks from triangle
  counts alone or compare software-rendered Chromium results with the
  documented RTX 3070 results as if the hardware were equivalent.

## Baseline and measurement protocol

1. Record the repository revision, Node/pnpm versions, browser revision,
   operating system, architecture, rendering backend, viewport, and DPR.
2. Build and serve the unmodified app. At fixed chapter/view/progress states,
   inspect and capture all five chapters at 1440x900, then check the alternate
   view wherever available. Include the `?xp-fallback=1` illustrated path.
3. Record initial page load, time to first visible scene, synchronous scene
   construction where instrumentable, steady frame intervals, draw calls,
   triangles, geometries, textures, programs, canvas dimensions, and console
   errors. Keep cold construction separate from warmed steady-state samples.
4. Use the existing `three/capture.ts` metrics bridge where usable. If headless
   Chromium's software WebGL cannot expose a reliable metric, record that limit
   rather than inventing a value. Keep capture inputs identical for before/after
   comparisons.
5. Inspect source using the documented architecture and maintenance matrix.
   Start with the largest measured cold-start and render costs; map any
   simplification to its owning scene or shared rendering component.

## Acceptance criteria

- All five chapters remain legible and visually cohesive in the existing
  palette at the target desktop viewports. No scene loses the intended
  instructional focal point to atmosphere, labels, or ornament.
- The cell cutaway clearly distinguishes the plasma membrane, cytoplasm,
  nucleus/double envelope and pores, nucleolus, ER (rough and smooth), Golgi,
  mitochondria, and representative cytoskeletal structure at overview scale.
  The ER's continuity with the outer nuclear membrane and ribosome placement
  on rough ER remain credible; scenes remain explicitly illustrative, not to
  scale.
- Each chapter's camera frames its action without clipping the message or
  primary machinery. Guided transitions and authored durations leave enough
  viewing time for meaningful events; scrubbing remains deterministic.
- Lighting increases form separation and material readability without washing
  out molecular feature colors or introducing expensive per-frame work.
- Measured improvements are reported against the same baseline. No speculative
  optimization is accepted solely because it lowers triangle count.
- Existing tests and `pnpm verify` pass; browser checks cover the affected
  chapters, both views where available, fixed progress, playback/scrubbing,
  selection/labels, camera behavior, fallback, and browser console.

## Explicit non-goals

- Reordering chapters or revising gene-expression instructional rules.
- Adding runtime services, remote assets, dependencies, or configuration
  switches without a demonstrated current need.
- Replacing the renderer, redesigning mobile, or introducing a new color system.
- Replacing authored procedural biology with opaque imported models.
- Claiming device-independent FPS from a software-rendered browser.
