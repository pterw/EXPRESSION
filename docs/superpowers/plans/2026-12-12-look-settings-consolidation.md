# Look Settings & Palette Consolidation Plan

Execute each task in order on branch `refactor/look-settings-consolidation` (`C:/ssw/xp-look`). Each implementation task is test-driven and ends with one atomic Conventional Commit (every line <= 72 characters, no attribution trailer) verified with `git --no-pager diff --check`, `pnpm --filter @vibe/app-vite typecheck`, `pnpm lint`, `pnpm --filter @vibe/app-vite test`, and `pnpm format:check`.

## Goal

Collapse `three/lookPreview.ts`'s five parallel `Set` micro-stores, `RENDER_FLAGS` in `three/visuals.ts`, and mutable module-level `Object.assign` palette globals into:

1. One deep settings store (`three/lookSettings.ts`) owning URL flag parsing (`?xp-light`, `?xp-env`, `?xp-palette`, `?xp-finish`, `?xp-scatter`, `?xp-ao`, `?xp-mat`), atomic state updates, AO support fallback, AO chapter eligibility (`AO_TRANSLATION_CHAPTER`, `isAOEligible`, `effectiveAOMode`), and React `useLookSettings` selector subscription.
2. Frozen immutable palette bundles (`PALETTE_TASK02`, `PALETTE_PREVIOUS`) exposed via `getPalette(mode?)` and `swatchVars(mode?)` in `three/visuals.ts`, deleting `MOLECULAR_COLORS`, `ORGANELLE_COLORS`, `DISPLAY_COLORS`, `PALETTE_FINISH`, `RENDER_FLAGS`, and `readFlags()`.

## Architecture

- **New deep module:** `apps/vite/client/components/expression/three/lookSettings.ts` replaces `three/lookPreview.ts` and `RENDER_FLAGS`. Pure helpers (`parseLookSettings`, `applyLookPatch`, `disableUnsupportedAO`, `isAOEligible`, `effectiveAOMode`) contain all branching and threshold rules; `createLookStore` wraps a single immutable state reference with one listener set.
- **Consumers migrated:** `Header.tsx`, `Stage.tsx`, `StageCanvas.tsx`, `AOComposer.tsx`, `surfaceFinish.ts`, `softScatter.ts`, `capture.ts`, and `helpers.ts` (`roleMaterials`) read from `lookSettings` / `useLookSettings`.
- **Immutable palettes:** `visuals.ts` freezes `PALETTE_TASK02` and `PALETTE_PREVIOUS`; `Stage.tsx`, `IllustratedView.tsx`, `cellBuild.ts`, `cellMaterials.ts`, `TranscriptionScene.tsx`, `ProcessingScene.tsx`, `ExportScene.tsx`, `TranslationScene.tsx`, and `translationTrnaGeometry.ts` read `getPalette()` inside component `useMemo` or builder calls instead of reading mutated module globals.

## Frozen Interfaces

In `apps/vite/client/components/expression/three/lookSettings.ts`:

- `REVIEW_TOOLS = true`
- `AO_TRANSLATION_CHAPTER = 4`
- `LightingMode = "previous" | "studio"`
- `SurfaceFinishLevel = "off" | "on" | "x3"`
- `AOMode = "off" | "translation" | "global"`
- `PaletteMode = "previous" | "task02"`
- `LookSettings = { lighting: LightingMode; legacyBaseline: boolean; palette: PaletteMode; finish: SurfaceFinishLevel; scatter: boolean; aoMode: AOMode; aoSupported: boolean; aoActive: boolean; readonly roleMaterials: boolean }`
- `LookSettingsPatch = Partial<Omit<LookSettings, "legacyBaseline" | "aoSupported" | "roleMaterials">>`
- `parseLookSettings(search?: string): LookSettings`
- `applyLookPatch(state: LookSettings, patch: LookSettingsPatch): LookSettings`
- `disableUnsupportedAO(state: LookSettings): LookSettings`
- `isAOEligible(chapter: number, view: "a" | "b"): boolean`
- `effectiveAOMode(state: LookSettings): AOMode`
- `createLookStore(initial: LookSettings): LookStore` (`get`, `subscribe`, `set`, `markAOUnsupported`)
- `lookSettings: LookStore`
- `useLookSettings(): LookSettings` and `useLookSettings<T>(selector: (state: LookSettings) => T): T`

In `apps/vite/client/components/expression/three/visuals.ts`:

- `PALETTE_TASK02` and `PALETTE_PREVIOUS` (`Object.freeze` bundles with `{ molecular, organelle, display, finish }`)
- `PaletteBundle = typeof PALETTE_TASK02`
- `getPalette(mode?: PaletteMode): PaletteBundle`
- `swatchVars(mode?: PaletteMode): Record<string, string>`

## Atomic Commit Sequence

1. `docs(plans): add look settings consolidation plan`
2. `refactor(three): add unified lookSettings module and tests`
3. `refactor(three): replace lookPreview micro-stores with lookSettings`
4. `refactor(three): replace mutable palette globals with getPalette`

## Test Strategy

New tests in `apps/vite/tests/lookSettings.test.mjs` include Given / When / Then (GWT) docstrings and cover:

- URL parameter parsing precedence (`xp-env` over `xp-light=baseline`, `xp-palette`, `xp-finish`, `xp-scatter`, `xp-ao`, `xp-mat`).
- `applyLookPatch` / `createLookStore` transitions (`legacyBaseline` clearing on `lighting` patch, reference stability on no-op patches, listener notification count).
- `markAOUnsupported` failure path (warns once, forces `aoMode: "off"`, rejects subsequent `aoMode`/`aoActive` patches, stays idempotent on repeat calls).
- `isAOEligible` and `effectiveAOMode` boundaries across chapter indices and `"a"` / `"b"` views.
- `PALETTE_TASK02` / `PALETTE_PREVIOUS` immutability (`Object.isFrozen`), distinctness, and `getPalette` / `swatchVars` non-mutating switches.

## Adoption

Acceptance checks required before requesting merge:

1. `git --no-pager diff --check` exits 0.
2. `pnpm install --frozen-lockfile` exits 0.
3. `pnpm verify` exits 0 with zero ESLint warnings.
4. `pnpm --filter @vibe/app-vite smoke` exits 0.
5. Playwright preview check toggles About look controls and verifies URL flags render cleanly with 0 `pageerror`s and 0 `console.error`s.
6. Pull request opened against `main` using `.github/PULL_REQUEST_TEMPLATE.md` with hosted `build-and-typecheck` CI green and review comments addressed.
