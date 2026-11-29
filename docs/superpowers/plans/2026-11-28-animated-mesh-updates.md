# Animated Mesh Updates Implementation Plan

Execute the tasks in order using any editor, shell, and browser that can run the listed checks. Each task ends with one local commit and an independently verifiable result.

**Goal**

Publish matrix uploads and raycast bounds invalidation together for the 27 animated meshes that already perform both operations.

**Architecture**

A small Three.js module publishes one mesh's completed matrix batch. Scenes continue to own pose calculation, guards, and batch timing. A real Three.js raycast regression runs in Node and CI.

**Tech stack**

TypeScript, Three.js 0.170, React Three Fiber 8, Vite 6, Node.js 22+, pnpm 9.15.0.

**Design**

[Publish animated mesh updates together](../specs/2026-11-28-animated-mesh-updates-design.md)

## Start or resume

1. Read the design and [AGENTS.md](../../../AGENTS.md), especially the rendering, selection, and verification rules. Run `git --no-pager status --short --branch`. Preserve unrelated work and avoid staging it.
2. Work on a local topic branch. If starting from the original checkout with unrelated edits, use an isolated checkout from the commit containing this plan. The audited application baseline is `d6823983c890765e3932e49c9cc8bacc5825a820`. At Task 1, check `git --no-pager diff --exit-code d682398 -- apps/vite/client apps/vite/package.json pnpm-lock.yaml .github/workflows/ci.yml`. If it differs, inspect the new source and reconcile any changes to the inventory, engine, or test setup before editing.
3. Resume at the first incomplete task. Verify the previous task's commit and rerun the focused test before taking the next task. Check off completed steps in this plan, recording browser results in each task's commit body. Stage the updated plan with that task's files. Replace `EVIDENCE` in each commit command with the checks run and the observed browser outcomes. If a commit fails, clear its commit checkbox before retrying.

## Global constraints

- Use Node.js 22 or later and pnpm 9.15.0. Add no dependencies or changes to the lockfile.
- Publish once per mesh after its matrix batch. Keep every existing guard, pose calculation, color upload, visibility rule, culling flag, selection action, and playhead rule.
- Clear the mesh bounding sphere for lazy computation. Keep the operation allocation-free. Keep upload-only sites, static cell meshes, and geometry-level bounds outside the migration.
- Run commands from the workspace root unless the command itself selects the app workspace. Keep scratch and browser captures in one self-created directory and remove it after verification. Keep each commit local and stage only the named files.

## Review focus

Task 1's regression exercises each of these cases using a real `InstancedMesh`.

- Forward motion beyond the cached sphere reaches instance 0 at its new location.
- Backward motion returns a hit after a new sphere has already been computed.
- A vacated position misses and a stationary instance still returns its own ID.
- Publication clears bounds before the next raycast and the raycast repopulates them.
- Publication increments the matrix-buffer version once and leaves the color-buffer version unchanged.

## Files and ownership

| Path                                                                   | Responsibility                                                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `apps/vite/client/components/expression/three/instanceMatrices.ts`     | Exports the single-mesh operation. A type-only import from `three` keeps the module independent of the scene runtime.               |
| `apps/vite/tests/instanceMatrices.test.mjs`                            | Runs the focused regression with Node's built-in test runner. Loads the production TypeScript through the existing Vite dependency. |
| `.github/workflows/ci.yml`                                             | Runs the focused test after frozen install.                                                                                         |
| `apps/vite/client/components/expression/scenes/ExportScene.tsx`        | Adopts the operation for 4 meshes.                                                                                                  |
| `apps/vite/client/components/expression/scenes/TranscriptionScene.tsx` | Adopts the operation for 11 meshes.                                                                                                 |
| `apps/vite/client/components/expression/scenes/ProcessingScene.tsx`    | Adopts the operation for 7 meshes.                                                                                                  |
| `apps/vite/client/components/expression/scenes/TranslationScene.tsx`   | Adopts the operation for 5 meshes.                                                                                                  |

## Commands and browser checks

**Focused test**

```sh
pnpm --filter @vibe/app-vite exec node --test tests/instanceMatrices.test.mjs
```

**Workspace gates**

```sh
git --no-pager diff --check
pnpm install --frozen-lockfile
pnpm --filter @vibe/app-vite typecheck
pnpm --filter @vibe/ui exec tsc --noEmit
pnpm --filter @vibe/app-vite build:client
```

**Browser comparison**

Run `pnpm --filter @vibe/app-vite dev --host 127.0.0.1 --port 5173 --strictPort`. In a WebGL-capable browser, open `http://127.0.0.1:5173/?xp-capture=1&xp-still=1&xp-labels=0&xp-ch=<index>&xp-view=<view>&xp-p=<start>`. Use the same desktop viewport and browser before and after. Use the existing capture hook or the visible playhead to seek forward and back. For exact seeks, run `await window.__xpCapture.setState({ progress: 0.75 })` with the value in the table. Use `await window.__xpCapture.getMetrics()` to confirm the chapter, view, progress, and `live3d: true`.

| Scene          | Index | Views       | Suggested progress sequence | Pick directly in the canvas                                      |
| -------------- | ----- | ----------- | --------------------------- | ---------------------------------------------------------------- |
| Nuclear export | 3     | `a`         | `0.12 → 0.78 → 0.12`        | Exposed mRNA bead or link. The selected card reads **mRNA**.     |
| Transcription  | 1     | `a` and `b` | `0.45 → 0.78 → 0.45`        | Exposed RNA bead or link. The selected card reads **RNA**.       |
| RNA processing | 2     | `a`         | `0.18 → 0.60 → 0.18`        | Exposed intron bead or link. The selected card reads **Intron**. |
| Translation    | 4     | `a` and `b` | `0.12 → 0.58 → 0.12`        | Exposed mRNA bead or link. The selected card reads **mRNA**.     |

Before changing a scene, record the progress, view, selected card, and canvas click location for each pose. If a suggested pose is occluded or ambiguous, find an exposed point on that structure or adjust the pose on the baseline and record what worked. Use identical values for the comparison. Clear selection between picks. After editing, refresh the app, repeat those actions, and confirm the same card opens, the playhead remains at the requested value, and no new console errors appear. Direct canvas picks are required for this check because the catalogue and label buttons bypass raycasting.

## Task 1 — Establish the publication operation in nuclear export

**Files**

- Create `apps/vite/client/components/expression/three/instanceMatrices.ts` and `apps/vite/tests/instanceMatrices.test.mjs`.
- Modify `apps/vite/client/components/expression/scenes/ExportScene.tsx` at the baseline update groups around 682–698.
- Modify `.github/workflows/ci.yml` after the frozen-install step.

**Interface**

Export `publishInstanceMatrices(mesh: InstancedMesh): void` from `three/instanceMatrices.ts`. The caller passes a non-null mesh after finishing its current matrix writes. The function sets `mesh.instanceMatrix.needsUpdate = true` and `mesh.boundingSphere = null`. Later tasks import this same function.

- [x] Record the nuclear export browser baseline using the table above before modifying the scene.
- [x] Create `tests/instanceMatrices.test.mjs` in the app. Use `node:test` and `node:assert/strict`. Load `/client/components/expression/three/instanceMatrices.ts` with Vite's `createServer` and `ssrLoadModule`. Use `configFile: false`, `server: { middlewareMode: true, hmr: false, watch: null, ws: false }`, and `optimizeDeps: { noDiscovery: true, include: [] }`. Close the server in test cleanup, including when the import or assertions fail.
- [x] Add the test `publishes moved instance matrices and invalidates stale raycast bounds`. Use `new InstancedMesh(new BoxGeometry(1, 1, 1), material, 2)` and a `MeshBasicMaterial` with `side: DoubleSide`. Set instance 0 at X=0 and instance 1 at X=3 and update the world matrix once. Set an instance color once before measuring its version. Move only instance 0. Cast a fresh ray from `(x + 0.11, 0.17, 5)` toward `(0, 0, -1)` and deduplicate its hit instance IDs. Dispose the mesh, material, and geometry after the test. Assert these outcomes with the production helper and real raycaster:

```js
assert.deepEqual(hitIdsAt(0), [0])
assert.deepEqual(hitIdsAt(3), [1])
for (const [from, to] of [
  [0, 10],
  [10, 0],
  [0, -10],
]) {
  setInstanceX(0, to)
  assert.deepEqual(hitIdsAt(to), [])
  const matrixVersion = mesh.instanceMatrix.version
  const colorVersion = mesh.instanceColor.version
  publishInstanceMatrices(mesh)
  assert.equal(mesh.instanceMatrix.version, matrixVersion + 1)
  assert.equal(mesh.instanceColor.version, colorVersion)
  assert.equal(mesh.boundingSphere, null)
  assert.deepEqual(hitIdsAt(to), [0])
  assert.notEqual(mesh.boundingSphere, null)
  assert.deepEqual(hitIdsAt(from), [])
  assert.deepEqual(hitIdsAt(3), [1])
}
```

- [x] Run the focused test while the helper is absent. Expect failure because Vite cannot load `three/instanceMatrices.ts`. Fix unrelated runner or fixture errors before proceeding.
- [x] Implement `publishInstanceMatrices` in the specified module. Use a type-only `InstancedMesh` import and the two assignments in the interface. Use no array, callback, loop, iteration, or eager `computeBoundingSphere()` in this operation.
- [x] Run the focused test. Expect one passing test and exit 0. A test that fails before publication because the new position already hits has failed to reproduce the intended cached-bounds setup.
- [x] Migrate `rn` and `tl` at the main mRNA write group. Migrate `lk` and `tk` inside the existing `if (lk && tk)` branch. Import the helper from `../three/instanceMatrices`. Keep one call per mesh and preserve the enclosing guards and matrix loops. Leave `geo.computeBoundingSphere()` alone.
- [x] Add a CI step named **Test animated instance picking** after **Install workspace dependencies**, using the focused command exactly. Run the focused test and app typecheck locally. Expect exit 0 for both.
- [x] Repeat nuclear export browser checks and inspect the diff. Expect 4 calls, no remaining direct `boundingSphere = null` in this scene, and no changes to matrix calculations, guards, or the selected-card outcome.
- [x] Record browser results, update this task's checkboxes, and commit only its files and this plan.

```sh
git --no-pager add -- apps/vite/client/components/expression/three/instanceMatrices.ts apps/vite/tests/instanceMatrices.test.mjs apps/vite/client/components/expression/scenes/ExportScene.tsx .github/workflows/ci.yml docs/superpowers/plans/2026-11-28-animated-mesh-updates.md
git --no-pager diff --cached --check
git --no-pager commit -m "refactor(rendering): publish export instance updates together" -m "EVIDENCE"
```

## Task 2 — Migrate transcription and RNA processing

**Files**

Modify `apps/vite/client/components/expression/scenes/TranscriptionScene.tsx` around baseline lines 905–912 and 974–979, and `apps/vite/client/components/expression/scenes/ProcessingScene.tsx` around 367–399, 417–429, and 508–515.

**Interface**

Consume `publishInstanceMatrices(mesh: InstancedMesh): void` from `../three/instanceMatrices`. Scene exports and props retain their existing contracts.

- [x] Record browser baselines for transcription and processing using the table above. Run the focused test before editing and confirm it passes.
- [x] In transcription, replace the 6 DNA publications for `ba`, `bb`, `sa`, `sb`, `ra`, `rb` and the 5 RNA publications for `rn`, `ri`, `st`, `lk`, `lki`. Keep upload-only `rs` and `nu`, geometry-level bounds, and every `instanceColor` upload as-is.
- [x] In processing, replace the 7 publications for `ex`, `it`, `it2`, `el`, `il`, `tl`, `tll`. Keep upload-only `mk` and preserve the clearing of spare link matrices before the existing publish points.
- [x] Run the focused test and `pnpm --filter @vibe/app-vite typecheck`. Expect exit 0. Compare each edit to its baseline and confirm 11 and 7 calls respectively, no remaining scene-level `boundingSphere = null` assignments, and no changed guards or phase logic.
- [x] Repeat both browser comparisons. Expect the same selected structure after forward and backward scrubbing, including both transcription views.
- [x] Record browser results, update this task's checkboxes, and commit only its files and this plan.

```sh
git --no-pager add -- apps/vite/client/components/expression/scenes/TranscriptionScene.tsx apps/vite/client/components/expression/scenes/ProcessingScene.tsx docs/superpowers/plans/2026-11-28-animated-mesh-updates.md
git --no-pager diff --cached --check
git --no-pager commit -m "refactor(rendering): publish transcription and processing instance updates together" -m "EVIDENCE"
```

## Task 3 — Migrate translation and verify the whole change

**Files**

Modify `apps/vite/client/components/expression/scenes/TranslationScene.tsx` around baseline lines 638–655 and 684–686.

**Interface**

Consume `publishInstanceMatrices(mesh: InstancedMesh): void` from `../three/instanceMatrices`. Scene exports and props retain their existing contracts.

- [x] Record the translation browser baseline in both views using the table above. Run the focused test before editing and confirm it passes.
- [x] Replace the 5 publications for `lk`, `tb`, `tlk`, `cod`, and `utr`. Keep `lk` under `if (lk)` and `tb` and `tlk` under `if (tb && tlk)`. Keep the upload-only `bonds` site and existing geometry bounds unchanged.
- [x] Repeat both translation browser comparisons. Expect the same selected mRNA card at matched poses, including the backward seek, and no new console errors.
- [x] Run the focused test and all workspace gates. Expect exit 0. Review `git --no-pager diff d682398 -- apps/vite .github/workflows/ci.yml pnpm-lock.yaml`. Confirm the implementation and test are confined to the file map above, the lockfile matches the baseline, and the four scenes contain exactly 4, 11, 7, and 5 helper calls. The direct upload-only sites and Cell scene's eager initialization remain in their original form.
- [x] Record browser results and gate evidence, update this task's checkboxes, and commit only its files and this plan.

```sh
git --no-pager add -- apps/vite/client/components/expression/scenes/TranslationScene.tsx docs/superpowers/plans/2026-11-28-animated-mesh-updates.md
git --no-pager diff --cached --check
git --no-pager commit -m "refactor(rendering): publish translation instance updates together" -m "EVIDENCE"
```
