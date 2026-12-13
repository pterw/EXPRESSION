# Shader Extension Composition & Cell Material Consolidation Plan

Execute each task in order on branch `refactor/shader-extension-composition` (`C:/ssw/xp-shaders`). Each implementation task is test-driven and ends with one atomic Conventional Commit (every line <= 72 characters, no attribution trailer) verified with `git --no-pager diff --check`, `pnpm --filter @vibe/app-vite typecheck`, `pnpm lint`, `pnpm --filter @vibe/app-vite test`, and `pnpm format:check`.

## Goal

Consolidate all material `onBeforeCompile` and `customProgramCacheKey` patching behind one deep shader-extension module (`three/shaderExtension.ts`) and unify Cell material construction (`scenes/cellMaterials.ts`) so:

1. No material hook silently overwrites an earlier hook or program cache key.
2. Shader slot ordering is enforced by the pipeline (`fragmentColorBase` -> `fragmentColorTint` -> `fragmentAlpha` -> `fragmentRoughness` -> `fragmentNormal` -> `fragmentLight`) rather than fragile caller comments or special-case flags like `tintAfterLumen`.
3. `scenes/cellParts.ts` becomes 100% pure geometry (no `nearFade` or dead `erCutMaterial`), `scenes/cellMaterials.ts` loses its reverse dependency on `cellBuild.ts`, and `CellScene.tsx` delegates material construction cleanly.
4. Dead exports (`FINISH`, `GOLGI_SCATTER`, `ER_CUT`, `erCutY`, `erCutMaterial`) are removed.

## Architecture

- **New deep module:** `apps/vite/client/components/expression/three/shaderExtension.ts` owns a module-private `WeakMap<THREE.Material, ExtensionState>` tracking base hooks, base cache keys, and ordered `ShaderExtension` registrations.
- **Shared hooks migrated:** `lumenMaterial` (`three/helpers.ts`), `applySurfaceFinish` (`three/surfaceFinish.ts`), and `applySoftScatter` (`three/softScatter.ts`) delegate to `extendMaterialShader`.
- **Cell materials consolidated:** `createMembraneTextures`, `nearFade`, `translucentShellMaterial`, `cytoGrowthMaterial`, `translucentPeroxiMaterial`, and `createCellMaterials` live in `scenes/cellMaterials.ts`, removing `nearFade` and dead ER-cut code from `scenes/cellParts.ts`.
- **Scene hooks migrated:** `polRevealMaterial` (`TranscriptionScene.tsx`), `radialFade` (`ExportScene.tsx`), and `revealMaterial` / `revealInnerMaterial` / `tunnelBoreMaterial` (`TranslationScene.tsx`) delegate to `extendMaterialShader`.

## Frozen Interfaces

In `apps/vite/client/components/expression/three/shaderExtension.ts`:

- `ShaderSlot`: `"vertexCommon" | "vertexUv" | "vertexBegin" | "vertexProject" | "vertexWorldPos" | "fragmentCommon" | "fragmentClip" | "fragmentColorBase" | "fragmentColorTint" | "fragmentAlpha" | "fragmentRoughness" | "fragmentNormal" | "fragmentLight"`
- `SHADER_SLOTS`: read-only mapping from `ShaderSlot` to `{ stage, anchor, pos }`.
- `ShaderExtension`: `{ id: string; key: string; uniforms?: Record<string, THREE.IUniform>; slots: Partial<Record<ShaderSlot, string>>; requireFragment?: string[]; onApplied?: (material: THREE.Material) => void }`
- `extendMaterialShader<T extends THREE.Material>(material: T, ext: ShaderExtension): T`

In `apps/vite/client/components/expression/scenes/cellMaterials.ts`:

- `WHOLE_OPACITY`
- `createMembraneTextures(seed, anisotropy?, size?)`
- `nearFade<T extends THREE.Material>(m: T, near?, far?, min?): T`
- `translucentShellMaterial(color, uViewMix, wedge)`
- `cytoGrowthMaterial<T extends THREE.MeshPhysicalMaterial>(material, uCytoGrow, opts): T`
- `translucentPeroxiMaterial(color)`
- `createCellMaterials(params)`

## Atomic Commit Sequence

1. `docs(plans): record architecture review and shader extension plan`
2. `refactor(three): add composable shader extension module` (with `tests/shaderExtension.test.mjs`)
3. `refactor(three): migrate shared material hooks to shader extension`
4. `refactor(cell): consolidate cell materials behind shader extension`
5. `refactor(scenes): migrate scene reveal and fade hooks to shader extension`

## Test Strategy

All new tests in `apps/vite/tests/shaderExtension.test.mjs` include Given / When / Then (GWT) docstrings and test real Three.js `ShaderLib.physical` shader compilation:

- Pipeline slot ordering independent of attachment order.
- Cache key composition, distinction across stacks, and idempotent re-attachment.
- Preservation of pre-existing raw `onBeforeCompile` hooks and keys.
- Failure paths when required anchors or `requireFragment` substrings are missing (warns, skips only the incompatible extension, preserves sibling extensions).
- Real composition of `lumenMaterial` + `applySurfaceFinish` + `applySoftScatter` and order-independent composition of `nearFade` + `applySurfaceFinish`.
- All `SHADER_SLOTS` anchors verified against `THREE.ShaderLib.physical`.

## Adoption

Acceptance checks required before requesting merge:

1. `git --no-pager diff --check` exits 0.
2. `pnpm install --frozen-lockfile` exits 0.
3. `pnpm verify` exits 0 with zero ESLint warnings.
4. `pnpm --filter @vibe/app-vite smoke` exits 0.
5. Multi-chapter Playwright preview check renders all 5 chapters (`cell` Cutaway/Translucent/Cytoskeleton, `transcription` Overview/Reveal, `processing`, `export`, `translation` Overview/Reveal) with 0 `pageerror`s, 0 `console.error`s, and 0 skipped-shader warnings.
6. Pull request opened against `main` using `.github/PULL_REQUEST_TEMPLATE.md` with hosted `build-and-typecheck` CI green and review comments addressed.
