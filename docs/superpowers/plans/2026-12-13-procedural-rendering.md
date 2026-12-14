# Procedural Rendering Implementation Plan

> Execute in order. Check each step against its acceptance result before proceeding.

**Goal** — Shorten the wait for the first cell and subsequent scenes while making molecular form and the current event easier to read.

**Architecture** — Keep procedural surfaces under the existing scene owners. Optimize the shared surface net and repeated meshes, then use geometry-local shading, the studio rig and measured DOM overlays for visual hierarchy.

**Tech Stack** — Strict TypeScript, React, Vite, Three.js WebGL, React Three Fiber and drei.

**Spec** — [Procedural rendering and lesson readability](../specs/2026-12-13-procedural-rendering.md)

## Global constraints

- Node.js 24 and pnpm 9.15.0. React and React DOM 19.3.1, Fiber 9.8.2, drei 10.7.9, Three.js and types 0.187.0.
- Preserve instructional, interaction, accessibility and client-only constraints in the spec. No changes to phase math, capture inputs, publishing or hosting.
- Paths below start at the root. `X` means `apps/vite/client/components/expression`. Use the nearest existing test and a Given / When / Then docstring for any new behavior. Keep evidence of failures and do not weaken existing checks.
- Commit each logical change separately with a wrapped explanation and verification. Keep the pull request in draft.

## Review focus

1. Shader or postprocessing incompatibility silently showing the illustrated view.
2. Negative coordinates, thin walls or a subtracted opening losing a face.
3. Repeated beads losing roundness, color or selection identity after a seek.
4. Labels and captions covering a contact or focus control on narrow screens.
5. First visit versus revisit, especially after orbiting and re-enabling Follow.

### Task 1 — Upgrade the renderer as a compatible set

**Files** — `package.json`, `apps/vite/package.json`, `packages/ui/package.json`, `pnpm-lock.yaml`, `AGENTS.md`. Update `X/scenes/TranslationScene.tsx` and `X/three/AOComposer.tsx`. Remove the React 18 compatibility casts in `apps/vite/client/lib/router.tsx` and use the router directly in `apps/vite/client/App.tsx`.

**Interfaces** — Preserve the public UI exports, canvas callbacks and Three.js object types. Ref attachments return void unless they own cleanup.

- [x] Check the old dependency tree against the target versions and remove the obsolete React 18 installation shortcut from both manifests.
- [x] Update manifests, regenerate the lock with pnpm and inspect peer resolution. Run both typechecks from `pnpm verify`, recording incompatibilities before changing source.
- [x] Correct diagnosed type and lifecycle issues. Run `pnpm verify` and load the built preview. Require positive WebGL counters, active contact shading and a working Reveal with no shader errors. Check that initial sizing failure releases the assembled compositor and leaves the direct renderer active.
- [x] Commit as `build(deps): upgrade the React and Three.js rendering stack`.

### Task 2 — Reduce implicit surface construction cost

**Files** — `X/three/implicit.ts`, `X/scenes/cellParts.ts`, `X/scenes/TranscriptionScene.tsx`, `apps/vite/tests/sceneGeometry.test.mjs`.

**Interfaces** — Keep `meshImplicit(prims: Prim[], o: ImplicitOptions): THREE.BufferGeometry` and the existing field and color callbacks. Preserve clipping, bounds and indexed output for all consumers.

- [x] Add “surface nets project a signed sphere within a bounded field budget”. Count calls to an independent distance field centered at the origin. Check every vertex and normal, require both hemispheres and verify outward winding and two faces per edge.

```js
assert.ok(Math.abs(point.length() - 0.51) < 0.001)
assert.ok(Math.abs(normal.length() - 1) < 1e-5)
assert.ok(point.normalize().dot(normal) > 0.999)
assert.ok(samples <= 19 ** 3 + 8 * position.count)
```

- [x] Run `pnpm --filter @vibe/app-vite test`. Expect the evaluation budget to fail with spacing 0.08, radius 0.51 and no blend.
- [x] Reuse a single central gradient for bounded projection and shading. Avoid redundant lattice work for uniform regions. Trim expensive field calculations outside relevant surfaces where doing so preserves the zero set. Keep retained data local to the build.
- [x] Repeat the suite. Require the sphere, Golgi ray, tRNA contacts, ER and phase checks to pass. Inspect the cut channel and folded surfaces in the browser.
- [x] Commit as `perf(geometry): reduce implicit surface sampling work`.

### Task 3 — Spend triangles on silhouettes

**Files** — `X/three/helpers.ts`, `X/scenes/{cellBuild.ts,TranscriptionScene.tsx,ProcessingScene.tsx,ExportScene.tsx,TranslationScene.tsx}`, `apps/vite/tests/sceneGeometry.test.mjs`.

**Interfaces** — Introduce `beadGeometry(): THREE.BufferGeometry` in helpers. Each chapter owns its own indexed unit sphere. Keep all instance counts, placement, matrix publication and hit handlers.

- [x] Add “message beads keep a round silhouette within the repeated mesh budget”. Import via the existing Vite test server. Check the indexed mesh against the spec, measuring triangle centers and opposite ray hits.

```js
assert.ok(index.count / 3 <= 200)
assert.ok(center.length() > 0.97 && center.length() <= 1.000001)
assert.ok(Math.abs(hit.distance - 1) < 0.03)
```

- [x] Run the app tests and observe failure before implementing the factory.
- [x] Use a smooth welded detail-2 icosahedron for repeated beads. Reduce the incidental ribosome lobes to detail 2 and the rough ER grid to 360 × 20. Retain featured geometry, open pores and continuous folds. Reduce distant histone subdivisions where visible detail permits.
- [x] Run the app tests and compare captures with the spec budgets. Inspect picks on separate instances, selection clearing and the same pose after a backward seek.
- [x] Commit as `perf(scenes): simplify repeated molecules and folded sheets`.

### Task 4 — Sculpt surfaces and improve instructional hierarchy

**Files** — `X/three/{helpers.ts,implicit.ts,visuals.ts,surfaceFinish.ts,relief.ts}`, `X/scenes/{cellMaterials.ts,TranslationScene.tsx}`, `X/Stage.tsx`, `X/IllustratedView.tsx`, `X/expression.css`, `apps/vite/tests/sceneGeometry.test.mjs`, `apps/vite/tests/shaderExtension.test.mjs`, `CHANGELOG.md`.

**Interfaces** — Preserve geometry positions for shading, semantic colors, finish controls, generated tokens, measured label bands and the existing event caption source.

- [x] Inspect baseline overview and Reveal frames for weak contour separation, flat machinery, crowded legend and competing caption and camera text.
- [x] Check a uniform amber shell at radii 0.6 and 1.0. Require the inner wall to average at least 5% darker with the same 8:4:1 channel ratio. Expect equal brightness before shading.
- [x] Bake local concavity into existing vertex colors using adjacent indexed faces in linear time. Retain hue and bound the effect. Strengthen grazing light, refine the procedural finish and reduce background contrast. Inspect reverse and oblique angles for seams and clipped highlights.
- [x] Give the event a distinctive primary accent, improve label separation and reflow legend and hints without dropping information. Check desktop and narrow layouts, keyboard focus and reduced motion. Record visible changes under Unreleased.
- [x] Run the app tests and production build, check all views and the illustrated route, then commit as `feat(stage): bring out molecular relief and the active event`.
- [x] Recheck Translation at .48 after Overview → Reveal → Overview. The shell must expose the peptide on every Reveal visit. Cover shader invalidation on both transitions and share the existing opacity and depth policy with Processing.

### Task 5 — Measure and verify the complete journey

**Files** — `docs/rendering-performance.md` and this plan. Reopen the owning step for defects found in review.

**Interfaces** — Use the existing `window.__xpCapture.setState`, `waitSettled` and `getMetrics` on the built preview without changing their inputs.

- [x] Repeat the spec protocol. Record the baseline, results, method, environment, limitations and retained resources in the performance document.
- [x] Exercise guided handoff, manual navigation, play, scrubbing both ways, picking, labels, orbit, Focus, Reset, Follow, both view choices, narrow navigation and fallback. Inspect the console and compare multiple angles.
- [x] Review the branch against the spec. Commit the evidence as `docs(performance): record rendering and transition measurements`.

**Post-commit verification** — Record results against the final head in the draft pull request. Verify the committed tree in a fresh checkout. Push the validated branch, check hosted results and fill the original draft template with the evidence.

## Definition of done

- All spec budgets met at matched poses with positive WebGL counters and contact shading active. No new rendering errors, missing chapter content or broken interaction in the stated checks.
- The three root commands `git diff --check`, `pnpm install --frozen-lockfile` and `pnpm verify` exit zero. A clean build contains a working index and assets. The browser smoke test and manual checks pass.
- A draft into main contains atomic commits, measurements, viewports and verification results. Verify the hosted gate on its final head. Leave merge and production publication to the maintainer.
