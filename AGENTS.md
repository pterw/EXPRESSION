# EXPRESSION agent instructions

## What this is

EXPRESSION is an interactive, browser-based guide to gene expression. Each chapter pairs a procedural 3D scene with explanatory text and controls.

Use Node.js 24 LTS to match CI. Node.js 22 is the minimum for local development. Use the pnpm version pinned in the root [package.json](package.json). The workspace uses pnpm and Turborepo. The Vite app uses React 19, strict TypeScript, React Router, Tailwind CSS 4, Three.js r187, React Three Fiber 9, and drei 10. Check the manifests before changing dependency versions.

- [apps/vite](apps/vite) contains the app. [App.tsx](apps/vite/client/App.tsx) owns routing and [Index.tsx](apps/vite/client/pages/Index.tsx) composes the journey.
- [components/expression](apps/vite/client/components/expression) contains chapter data, playback, scene controls, and the context panel. Its [scenes](apps/vite/client/components/expression/scenes) directory owns chapter-specific geometry and animation. Its [three](apps/vite/client/components/expression/three) directory holds shared rendering and inspection utilities.
- [apps/vite/tests](apps/vite/tests) holds the app’s Node tests. Run them with `pnpm --filter @vibe/app-vite test`.
- [packages/ui](packages/ui) exports React UI primitives as `@vibe/ui`. [packages/config](packages/config) holds shared TypeScript settings. Declare imported packages in the consuming workspace package and update `pnpm-lock.yaml` with pnpm.

Run the app with `pnpm --filter @vibe/app-vite dev`; the live site is https://xpression-lab.vercel.app/.

## Tests

- For changes to build configuration, dependencies, or hosting, verify a clean checkout and check `apps/vite/dist/index.html` and its assets.
- For visible or interactive changes, run the app. Use `pnpm --filter @vibe/app-vite preview` to smoke-test build output. Check the affected interaction in a browser and inspect the console. For layout or routing changes, include desktop and mobile sizes or a direct URL reload as applicable.
- For scene changes, check the affected chapters in both views where available. Verify playback and scrubbing, selection and labels, and camera controls where relevant. Use `?xp-fallback=1` to exercise the illustrated view. Use [capture.ts](apps/vite/client/components/expression/three/capture.ts) for repeatable frame comparisons.
- Use the actual scripts in the manifests. `pnpm format:check` runs Prettier over tracked files only; run `pnpm format` to fix what it flags.

### Done means

Run the verification commands from the workspace root.

- `git diff --check` exits 0.
- `pnpm install --frozen-lockfile` exits 0.
- `pnpm verify` exits 0. It runs the format check, lint, both typechecks, the app tests, the build, and the `dist` check.

## Rules about the code

- Keep the app client-only. It builds and runs from a clean checkout without a database, API server, or environment variables. Keep credentials out of browser code and `VITE_*` values.
- Use React Router for internal links and register new routes in `App.tsx` above the catch-all. Preserve the Vite basename. Use [assetPath](apps/vite/client/lib/assetPath.ts) for URLs to public assets and verify any external assets render.
- Follow [DESIGN.md](apps/vite/design/DESIGN.md) and the existing semantic tokens. [global.css](apps/vite/client/global.css) contains the generated tokens and Tailwind source declaration for `packages/ui`. Keep app-specific layout and responsive rules in [expression.css](apps/vite/client/components/expression/expression.css). Preserve keyboard access, focus indicators, and accessible names and states.
- Use established TypeScript and React patterns in the files you touch. Keep shared UI code in `packages/ui` when multiple consumers need it.
- [Stage.tsx](apps/vite/client/components/expression/Stage.tsx) handles the fallback for WebGL errors and context loss. [StageCanvas.tsx](apps/vite/client/components/expression/StageCanvas.tsx) mounts chapters on first visit and manages the pixel budget. Keep the canvas container measurable on desktop and mobile.
- Coordinate changes to cameras, labels, and picking through [SceneDirector.tsx](apps/vite/client/components/expression/SceneDirector.tsx), [labels.ts](apps/vite/client/components/expression/labels.ts), and [LabelProjector.tsx](apps/vite/client/components/expression/LabelProjector.tsx). When moving instances, update the matrices and bounds that picking or culling depends on. Use `publishInstanceMatrices` after a matrix batch that needs both a GPU upload and lazy sphere recomputation. [Instance matrix helper](apps/vite/client/components/expression/three/instanceMatrices.ts)
- Reuse frame-loop scratch objects and keep expensive geometry or material creation outside the frame loop. Dispose owned GPU resources and clean up listeners, animation frames, and registrations when their owner unmounts.

### Core business logic

These rules define the instructional model and are the contract: a behavior they state is intended. Change the rule, the implementation, and the verification together. A behavior that looks like a defect may be one these rules require: check them before reporting it.

1. **Journey order.** The cell chapter gives an overview and previews a finished message reaching a ribosome. The detailed journey then follows transcription, RNA processing, nuclear export, and translation, in that order.
2. **Message continuity.** Use the single illustrative message defined in `message.ts`. Preserve polarity, feature colors, and the order of the regions that remain at each stage. The first copy starts with two exons separated by an intron. Export and translation use the joined, capped, tailed message. Bead counts represent different sampling at different scene scales.
3. **Transcription ends with a released, capped copy.** RNA elongates and acquires its 5′ cap before cleavage. The released RNA separates from polymerase. Polymerase continues briefly, then leaves as the DNA closes. The chapter ends with the capped copy ready for processing.
4. **Processing produces export-ready mRNA.** The first cut precedes the lariat branch bond. The second cut follows that bond, then the exons ligate. The excised lariat departs, the 3′ poly(A) tail grows, and adaptors and export receptors load onto the processed message.
5. **Export is governed by position.** The cap enters the pore first and emerges on the cytoplasmic side before receptor release begins. Each receptor lets go according to its position on the message. Classify the message as free only after the tail clears the pore and all receptors have released.
6. **Translation ends with a five-amino-acid chain.** Start with free mRNA in the cytoplasm. The small subunit with initiator tRNA scans from the cap to AUG before the large subunit joins. Initiation supplies methionine and four elongation cycles add four residues. UAA recruits a release factor and contributes no residue. The chain is released before the subunits separate.
7. **One progress value determines the instructional state.** The same chapter and normalized progress in `[0, 1]` must yield the same phase during playback and in either direction of scrubbing. Use that phase to align the scene, event caption, and any codon highlighting.

### Interaction rules

- **Chapter navigation.** Choosing a different chapter manually starts it paused at the beginning, clears selection, and resets camera control. Each chapter remembers its view choice. Guided playback advances automatically, with time to see the terminal state before the transition fade. Play at the end of the final chapter restarts the journey.
- **Playback state.** [store.ts](apps/vite/client/components/expression/store.ts) owns chapter, progress, playback, view, and selection state. Scrubbing pauses playback. Keep ambient motion separate from progress and honor reduced motion.
- **Selection and camera control.** Selection distinguishes a structure type from a specific instance. Picking the same instance again clears it. Picking another instance of the same type selects that instance. Selecting a structure pauses guided playback while preserving the chapter and playhead. Orbiting disengages Follow while playback continues. Focus moves the camera to a visible selection. Reset or Follow returns control to the guided camera when playback is active.
- **Illustrated fallback.** If WebGL is unavailable or fails, the illustrated view keeps chapter navigation, playback, captions, and explanations usable. Show camera and other 3D-only controls when their rendering path can support them.

## Design and test rules

These principles bind every contributor and coding agent; they keep the code readable, its branching shallow, and its cost of change low.

- **KISS.** Keep each change focused, and write the plainest code that meets the rule. When a function would need another flag, mode or nested branch, reshape it first: split it, or turn the branch into data (a table or lookup), before adding the branch. Use no algorithm worse than linear in a growing input (instances, beads, frames) unless a comment says why.
- **YAGNI.** Add no option, prop, flag, parameter, config key, mode or abstraction that no current caller uses, and add an abstraction only when it simplifies a current use.
- **Separation of concerns.** In new or changed code, a function that decides, such as a phase calculation, takes facts and returns a result: it does not read the DOM, the renderer, the store or the clock. Effects (rendering, store writes, timers, listeners) stay with the component or hook that owns them.
- **DRY.** Each decision is made in one place, and every consumer calls that place; never copy a threshold or a check into a second module. Never merge two things only because they look alike.
- **When these principles conflict,** the plainest reading of the decision wins, and the commit body says which principle gave way.
- **Fix by subtraction first.** A fix that deletes or merges code that serves the same purpose, or extends the closest existing test instead of creating a new one, beats one that adds a branch, a module or a test.
- Keep decisions in their owning modules. [chapters.ts](apps/vite/client/components/expression/chapters.ts) owns chapter copy, hotspots, and legends. [message.ts](apps/vite/client/components/expression/message.ts) and [timeline.ts](apps/vite/client/components/expression/timeline.ts) own deterministic phases and timing. [sceneEvents.ts](apps/vite/client/components/expression/sceneEvents.ts) derives captions from those phases. Review the scene, caption, codon strip, and camera cue together when timing changes.
- **Intended behavior.** A test asserts what a rule in this file, or the documented contract of the code, intends, with expectations derived independently of the code under test, never the code as written. A false green is worse than a true red.
- **Boundaries.** Check just before, at, and after changed phase boundaries, including backward seeks.
- **Distinct inputs.** Use distinguishable cases, such as two instances of the same structure type, so a swapped input or collapsed identity causes a failure, and assert inside the test that the cases differ.
- **One test per behavior.** Cases that exercise the same rule with different data are one table-driven test. A rule with edge cases is not tested by its happy path alone. Remove a test that only pins wording or a constant, repeats another test, or is vacuous (cannot fail).
- For timing changes, use `runPhaseAudit()` in `message.ts` alongside checks of the actual scene and caption. Use deterministic captures for visual comparisons at the same chapter, view, and progress.
- When working from a task brief, change only the files it names.
- When a brief and a rule here disagree, stop and ask; do not pick one.
- Search before reporting that behavior is missing, then run the tests the change touches.

### Anti-patterns

- Letting scenes, captions, or overlays maintain separate phase thresholds for the same event. This can make playback and scrubbing show different stories.
- Driving instructional state from frame count, elapsed time, or previous poses. Those inputs make playback speed and seek history affect what the learner sees.
- Treating an instance pick as a type-only toggle, or moving the playhead as a side effect of camera focus. Keep structure identity, camera state, and playback separate.
- Rebuilding geometry on every frame, mounting every chapter at startup, or swallowing a renderer failure and leaving a blank stage. Preserve first-visit mounting and the fallback.
- Depending on an untracked source file to build, or treating a successful render as proof that a phase boundary or interaction works.
- A helper that only forwards to another, a field or flag that carries two meanings, or a function that grows a branch for each new caller. These raise complexity without adding behavior.

### Maintenance matrix

Scene paths in the first three rows are relative to [apps/vite/client/components/expression](apps/vite/client/components/expression/).

| When changing                                                         | Review or update together                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chapter registration or order in `chapters.ts`                        | `StageCanvas.tsx` mounts scenes by index. Match the camera presets in `SceneDirector.tsx`, looks in `three/visuals.ts`, art in `IllustratedView.tsx`, caption cases in `sceneEvents.ts`, and guided shots in `message.ts`. Check chapter indices in `scenes/`, `SceneAtmosphere.tsx`, `ContextPanel.tsx`, and chapter links in `chapters.ts`. |
| Phase or codon timing in `message.ts` or `timeline.ts`                | Check consumers in `scenes/`, `sceneEvents.ts`, and `ContextPanel.tsx`. Confirm guided shots in `message.ts`, the terminal hold before `store.ts` advances, and the phase audit for any affected handoff.                                                                                                                                     |
| Hotspot or instance identity in `scenes/` or `chapters.ts`            | Keep hotspot IDs, scene resolver registration, and `labels.ts` aligned. Check `LabelProjector.tsx`, the `ContextPanel.tsx` selection, and camera focus in `SceneDirector.tsx`.                                                                                                                                                                |
| Shared UI exports or types under `packages/ui/` or `packages/config/` | Check `packages/ui/src/index.ts` and `packages/ui/package.json` for export changes. For shared compiler changes, check `apps/vite/tsconfig.json` and `packages/ui/tsconfig.json`. If source moves, update Tailwind scanning in `apps/vite/client/global.css`.                                                                                 |
| Dependency manifests, Vite config, or `vercel.json`                   | Update `pnpm-lock.yaml` for dependency changes. Keep `.github/workflows/ci.yml`, `README.md`, and the build and routing settings aligned. Record user-visible changes in `CHANGELOG.md`.                                                                                                                                                      |
| `.github/workflows/` or the root `verify` script                      | Keep the `checks` and `build` job steps in the order of `pnpm verify`. Keep the `build-and-typecheck` gate job name, and its `needs` list covering every blocking job; advisory jobs such as `browser-smoke` stay outside it.                                                                                                                 |

For the registration and verification procedure, see [Shipping a change](.github/skills/shipping-a-change/SKILL.md). For changes to the Vite dev host or capture inputs, see [Security review](.github/skills/security-review/SKILL.md).

## Conventions

- Start with `git status --short --branch`. Read the task brief and the relevant source before editing. Preserve existing changes and untracked work. Treat attached examples as references unless the user adopts their rules.
- Keep scratch files under one directory you create and remove it when finished.
- Before proposing an irreversible action, ask whether the rule or requirement calling for it has the right scope. Offer the option that preserves data first.
- For skills that track issues or consult domain docs, see [issue tracker](docs/agents/issue-tracker.md), [triage labels](docs/agents/triage-labels.md), and [domain docs](docs/agents/domain.md).
- Work on a topic branch and open a pull request into `main`. Before merging, verify that the `build-and-typecheck` job passed on the PR and address any review feedback. That job is the gate over the `checks` and `build` jobs; keep its name stable when editing CI because the branch ruleset requires it. [CI workflow](.github/workflows/ci.yml)
- For changes that affect responsiveness, design, or accessibility, include the desktop and mobile viewports and the relevant keyboard, focus, or reduced-motion checks in the PR. [Pull request template](.github/PULL_REQUEST_TEMPLATE.md)
- Keep one logical change per commit. Use a Conventional Commit subject in the imperative mood, lowercase after the scope, such as `ci(workflow): verify pull requests`. Leave a blank line before the body. The body is required: say what changed and why, and how you verified it where that applies (a docs-only change may say what was checked by hand). Keep every line, the subject included, at most 72 characters. Omit attribution trailers. Keep generated build output, local tooling files, Vercel state, and secrets out of Git.
- Vercel's Git integration deploys the site, with merges to `main` publishing it and pull requests receiving preview deployments. The root [vercel.json](vercel.json) defines a static build to `apps/vite/dist`. Preserve its single-page app fallback when changing routing. [Setup and hosting](README.md)
- Get explicit authorization before pushing to a remote, changing Vercel project settings, or running manual deployments. Local preparation and verification are sufficient for work scoped to repository readiness.
- Keep contributor instructions in the README and design tokens in [DESIGN.md](apps/vite/design/DESIGN.md). Record user-visible changes under Unreleased in [CHANGELOG.md](CHANGELOG.md). These repository-local Markdown files cover the app's documentation.

### Code discovery

- Prefer codebase-memory-mcp for structural discovery. Confirm the project and index generation with `list_projects` or `index_status`. Index the current checkout if needed. Use Scout for provisional lookups, Verify by default, and Auditor for exhaustive claims.
- Use `search_graph` for symbols, `trace_path` for relationships, and `get_code_snippet` for exact definitions. Check every evidence path with `check_index_coverage`, including related scopes for negative or exhaustive claims. Read current source for stale or incomplete results and inspect the reported missed ranges. Use `rg` for literals, configs, documentation, and source fallback.
