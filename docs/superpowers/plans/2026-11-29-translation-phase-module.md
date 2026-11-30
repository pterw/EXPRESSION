# Translation Phase Module Implementation Plan

Execute the tasks in order, test first. Each of Tasks 1 to 4 ends with one local commit that passes every
verification command; Task 5 opens the pull request. Every decision is made here. Where something does not
fit, follow "When something does not fit" below; do not choose a side.

**Goal**

Make one pure function decide translation's instructional state (AGENTS.md "Core business logic" rule 7). Today
three places decide it. The caption classifies cycle substeps (`sceneEvents.ts` lines 60-82). The codon strip
derives the A and P sites through `pSiteCodon` / `readingCodon` (`timeline.ts` lines 58-67). The scene works out
which tRNA holds the chain from transfer progress (`scenes/TranslationScene.tsx` lines 857-881). Boundaries are
inline literals (`timeline.ts` lines 24 and 44-56: 0.645, 0.655, 0.69, 0.72, 0.75, 0.765, 0.81, 0.82, 0.88,
0.89, plus the cycle fractions 0.4, 0.6, 0.9 on lines 33-38). `runPhaseAudit()` (`message.ts` lines 396-498)
does not check translation. The change is a behaviour-preserving refactor: every learner-visible output stays
identical for every `p` in [0, 1].

**Architecture**

Transcription already has the target shape: a table `TX` and one phase function `txPhase` (`message.ts` lines
44-54 and 77-105). Translation gets the same shape in `timeline.ts`, which already owns translation timing. It
must not go in `message.ts`: `message.ts` imports `timeline.ts`, so the reverse import would be a cycle. One
exported table `TL` holds every translation boundary as named data. One exported pure function `tlPhase(p)`
returns the instructional state. The caption, the codon strip and the scene read that object instead of
re-deriving it. Pose maths that only eases between boundaries keeps using the timing helpers (`tlJoin`,
`tlMove`, `tlPresent` and the rest). The helpers read their boundaries from `TL`.

**Tech stack**

TypeScript in the Vite app (`apps/vite`), Node's built-in test runner with Vite `ssrLoadModule`
(`apps/vite/tests/phaseAudit.test.mjs`), Playwright (already a devDependency) for the uncommitted captures. No
new dependency.

## Global constraints

- Scope: translation (chapter index 4) only. Out of scope: `txPhase` and its hard-coded literals (issue #5), the
  other chapters, mesh positions and visual easing (they stay in the scene), camera values (the
  `guidedShot` case 4 literals, `message.ts` lines 383-389, stay as they are), chapter copy. No new dependency.
- Pure and stateless: `tlPhase` reads only `p` and `TL`. It has no module-level mutable state, no cache, no
  clock, no frame count and no previous pose (AGENTS.md anti-patterns). Backward seeks therefore give the same
  state by construction. Do not add a reversed-order test or audit pass for it: for a pure function that would
  be vacuous.
- Exact parity: inside `tlPhase`, keep each consumer's current comparison and helper expression unchanged and
  replace only the literal numbers with `TL` fields. Floating-point results at boundaries depend on the exact
  expression. Rounding decides `u` at a boundary and differs between cycles: at the transfer midpoint cycle 4
  rounds above 0.5, cycle 3 below, and cycles 1 and 2 land exactly on 0.5. `tlPresent(p) <= 0` is inclusive at 0.75 while the other caption tests are strict.
  Rewriting any of them as `p < TL.x` changes some samples. Keep the expressions as they are.
- Disagreements between today's pieces are kept, never fixed. Each consumer keeps its current output, reads
  what it needs from the phase object, and every disagreement goes in the pull request under "Open questions"
  (see that section below).
- Tests follow AGENTS.md "Design and test rules": intended behaviour, expectations from rule 6 and the table
  (never copied from the function's output), one test per behaviour, distinct inputs asserted distinct, no
  snapshots, no pixel-exact assertions in committed tests. Extend the existing test file, not a new one.
- Parity scripts and captures are throwaway. They live in one scratch directory outside the repository and are
  never committed. Delete it when the pull request is open.
- Done means (AGENTS.md "Done means"): `git diff --check`, `pnpm install --frozen-lockfile` and `pnpm verify`
  exit 0 before the push, and `pnpm lint` prints no warning (it prints none at the start).
- Commits: AGENTS.md conventions. Conventional Commit subject, lowercase after the scope, imperative; a body
  saying what, why and how verified; every line at most 72 characters; no attribution trailer.
- Maintenance matrix row "Phase or codon timing in `message.ts` or `timeline.ts`" (AGENTS.md line 96) asks to
  check the consumers in `scenes/`, `sceneEvents.ts` and `ContextPanel.tsx`, the guided shots in `message.ts`,
  the terminal hold before `store.ts` advances, and the phase audit. Each task says which of these it checks.
  The table values do not change, so the terminal hold stays as it is: translation ends at `TL.SPLIT[1]` =
  0.89, before 1 - (1.5 s + 1 s) / 40 s = 0.9375 (`store.ts` comment above `FADE_OUT_SECONDS`).

## Frozen interfaces (fixed by Task 1, unchanged by later tasks)

In `apps/vite/client/components/expression/timeline.ts`:

- `export const TL` (`as const`), the translation table, with these fields. Values are today's literals.
  - `LOAD: [0.035, 0.1]`: small subunit with the initiator tRNA arriving at the cap (today `TL_INIT_TRNA`).
  - `SCAN: [0.1, 0.17]` and `JOIN: [0.17, 0.225]`: today `TL_SCAN` and `TL_JOIN`.
  - `CYCLE_START: 0.235`, `CYCLE_LEN: 0.1`, `CYCLES: 4`.
  - The parts of a cycle, as fractions `u` of that cycle: `ARRIVE: [0, 0.4]`, `TRANSFER: [0.4, 0.6]`,
    `MOVE: [0.6, 0.9]`.
  - `BOND: 0.5`: the eased transfer fraction past which the new peptide bond exists (the scene's `tau > 0.5`).
  - `FACTOR_IN: [0.645, 0.69]`, `E_EXIT: [0.655, 0.72]`, `RELEASE: [0.69, 0.75]`, `PRESENT: [0.75, 0.82]`,
    `FACTOR_OUT: [0.765, 0.81]`, `SPLIT: [0.82, 0.89]`, `P_EXIT: [0.82, 0.88]`.
  - `UNSEAT: 0.5`: the eased split fraction past which no codon is in a site.
- `export type TlPhaseId = "free" | "load" | "scan" | "join" | "arrive" | "bond" | "move" | "stop" | "release"
| "drift" | "separate" | "done"`. Each id names one of today's chapter 4 captions, in caption order.
- `export type ChainHolder = { kind: "none" } | { kind: "trna"; codon: number } | { kind: "released" }`.
- `export interface TlPhase { id: TlPhaseId; cycle: number; pSite: number; aSite: number; residues: number;
holder: ChainHolder }`.
- `export function tlPhase(p: number): TlPhase`. Its fields:
  - `id`: the caption decision of `sceneEvents.ts` lines 61-81, with the same expressions.
  - `cycle`: the elongation cycle 1 to 4 while `id` is `arrive`, `bond` or `move`; otherwise 0. It uses the
    expression on line 68.
  - `pSite` and `aSite`: exactly today's `pSiteCodon(p)` and `readingCodon(p)`, `-1` where they return `-1`.
  - `residues`: amino acids in the chain. It is 0 until `tlInitArrive(p) > 0`, when Met arrives with the
    initiator tRNA. After that it is 1 plus the number of cycles `k` with `tlTransfer(k, p) > TL.BOND`, the
    rule the scene uses to draw a bond.
  - `holder`: `released` once `p >= TL.RELEASE[0]`, the caption's switch. Otherwise it is `none` while
    `residues` is 0, else `trna` with `codon` = the last cycle `k` with `tlTransfer(k, p) > 0`, or 0 when no
    transfer has started. This is the scene's `h`.
- The timing helpers keep their names and signatures: `tlInitArrive`, `tlScan`, `tlJoin`, `tlSplit`, `tlArrive`,
  `tlTransfer`, `tlMove`, `tlShift`, `tlRelease`, `tlFactorIn`, `tlFactorOut`, `tlPresent`, `tlTerminalExit`,
  and also `CODONS`.
- Consumers keep their exported names and props: `eventCaption(chapter, p)`, `CodonStrip` (no props), and
  `trnaPose` in the scene.

## Task 1: Translation table, phase function, audit and boundary rows

- **Wave:** 1. **Mode:** serial. **After:** none.
- **Touches:** `apps/vite/client/components/expression/timeline.ts`,
  `apps/vite/client/components/expression/message.ts` (`runPhaseAudit` only),
  `apps/vite/tests/phaseAudit.test.mjs`.
- **Commit subject:** `refactor(timeline): add the translation phase table and tlPhase`

Before any edit, take the "before" captures (see "Captures" below) and copy the start versions of `timeline.ts`,
`message.ts` and `sceneEvents.ts` into the scratch directory for the parity scripts. `sceneEvents.ts` imports
`./message` and `./timeline`, and `message.ts` imports `./timeline`, so copy all three side by side.

Test first: extend `phaseAudit.test.mjs`, then the audit, then implement.

1. In the `before` hook, also load `/client/components/expression/timeline.ts` with `ssrLoadModule` on the same
   server. Do not re-export it from `message.ts`. Pass it to `boundaryRows` as a second argument.
2. Add translation rows. Two kinds of row:
   - Where a phase changes by a direct comparison of `p` with a table value, the row asserts all three
     samples: before, at and after.
   - Where the change goes through `seg`/`ease` arithmetic (the cycle-internal transfer and the codon unseat),
     rounding decides the "at" sample and differs between cycles: at the transfer midpoint cycle 4 rounds
     above, cycle 3 below, and cycles 1 and 2 land exactly on 0.5. The unseat row's "at" is a rounding
     instant, not a rule. Such a row leaves its "at" expectation `undefined`, and the loop skips an `undefined`
     expectation. A one-line comment on the rows says why. Do not re-add these "at" samples.

   Compute every boundary from `TL` fields. Rows:

   | row                     | boundary                                                                | observe    | before      | at           | after        |
   | ----------------------- | ----------------------------------------------------------------------- | ---------- | ----------- | ------------ | ------------ |
   | free message            | `LOAD[0]`                                                               | `id`       | `free`      | `load`       | `load`       |
   | Met arrives             | `LOAD[0]`                                                               | `residues` | 0           | 0            | 1            |
   | scan starts             | `SCAN[0]`                                                               | `id`       | `load`      | `scan`       | `scan`       |
   | AUG in P site           | `SCAN[1]`                                                               | `pSite`    | -1          | 0            | 0            |
   | large subunit joins     | `JOIN[0]`                                                               | `id`       | `scan`      | `join`       | `join`       |
   | A site forms            | `JOIN[1]`                                                               | `aSite`    | -1          | 1            | 1            |
   | first cycle starts      | `CYCLE_START`                                                           | `id`       | `join`      | `arrive`     | `arrive`     |
   | transfer k = 1..4 bonds | `CYCLE_START + (k-1)·CYCLE_LEN + CYCLE_LEN·(TRANSFER[0]+TRANSFER[1])/2` | `residues` | k           | (skip)       | k + 1        |
   | stop codon              | `CYCLE_START + CYCLES·CYCLE_LEN`                                        | `id`       | `move`      | `stop`       | `stop`       |
   | chain released          | `RELEASE[0]`                                                            | `holder`   | `{trna, 4}` | `{released}` | `{released}` |
   | subunits separate       | `SPLIT[0]`                                                              | `id`       | `drift`     | `separate`   | `separate`   |
   | ribosome leaves codons  | `(SPLIT[0]+SPLIT[1])/2`                                                 | `pSite`    | 4           | (skip)       | -1           |
   | final state             | `SPLIT[1]`                                                              | `id`       | `separate`  | `done`       | `done`       |

   The transfer row is one row per `k`, four in all. Its boundary is the transfer midpoint, because `ease` maps
   0.5 to 0.5: rule 6 says each cycle adds one residue, and the bond exists past the middle of the transfer.

3. Extend `runPhaseAudit()` with checks derived from rule 6, each pushing a named failure. Sample `p = i / 400`
   as the existing checks do, and add the table boundaries.
   - Free message first: `tlPhase(0)` has `id` `free`, `residues` 0, `holder` `none`, `pSite` and `aSite` -1.
   - Met at AUG before the large subunit joins: `TL.SCAN[1] <= TL.JOIN[0]`. At `TL.JOIN[0]`, `pSite` is 0,
     `aSite` is -1 and `residues` is 1. Scanning ends at the moment joining starts (both 0.17), so this check
     means "at or before".
   - Large subunit joined before the first cycle: `TL.JOIN[1] <= TL.CYCLE_START`, else the failure
     `"translation: large subunit joins after the first cycle starts"`.
   - Four cycles, one residue each: at each cycle's start `residues` is `k`, at its end `k + 1`. Across the
     sweep `residues` never decreases and never rises by more than one between neighbouring samples.
   - Cycle and chain agree: while `id` is `arrive`, `residues` equals `cycle`; while `id` is `move`,
     `residues` equals `cycle + 1`; while `id` is `bond`, `residues` is `cycle` or `cycle + 1` (the residue
     joins at the transfer midpoint, inside the bond step).
   - Stop adds nothing and a factor binds: while `id` is `stop`, `aSite` is 5 (`CODONS[5]` is the stop codon)
     and `residues` stays 5. `tlFactorIn(TL.RELEASE[0])` is 1: the factor is bound by the time the chain is
     released.
   - Release before separation: `TL.RELEASE[1] <= TL.SPLIT[0]`.
   - Final chain of five: `tlPhase(1)` has `residues` 5, `holder` `released`, `id` `done`, `pSite` and `aSite`
     -1.
   - Phases in order: rank each sample as `(cycle, substep)` within elongation and by id elsewhere. The order
     is `free < load < scan < join < (cycle 1: arrive < bond < move) < … < (cycle 4) < stop < release < drift <
separate < done`. The rank never decreases and every id is seen. The cycle ids repeat four times, so an
     id-only rank would fail at cycle 2 or could never fail.
4. Run the test and record the RED: the new rows fail because `tlPhase` is not a function. Then implement `TL`
   and `tlPhase`. Rewrite the helpers and `pSiteCodon` / `readingCodon` to read `TL`, with no inline translation
   literal left (the `CODONS` index caps 4 and 5 become `CODONS.length - 2` and `- 1`). Keep the old exported
   names `TL_INIT_TRNA`, `TL_SCAN`, `TL_JOIN`, `CYCLE_START`, `CYCLE_LEN`, `TL_CYCLES_END` and `TL_RELEASE_START`
   for now, as values derived from `TL`; Tasks 2 and 3 delete them with their last caller. Record the GREEN.
5. Parity, before commit: compare the new module with the start copies over `p = i / 10000` for `i` = 0 to
   10000, plus every `TL` boundary and every cycle boundary at -1e-6, 0 and +1e-6. Compare:
   - every exported helper, and `pSiteCodon` / `readingCodon`;
   - `tlPhase(p).pSite` and `aSite` against the start `pSiteCodon` / `readingCodon`;
   - `holder` and `residues` against the scene's start rules, written out from the start helpers (`h` = last
     `k` with `tlTransfer(k, p) > 0`; bond `r` linked when `r + 1 < h` or (`r + 1 === h` and `tau > 0.5`)).

   Every sample must be identical.

Matrix row: the phase audit (new checks) and the terminal hold (table values unchanged). Consumers are not
touched yet.

Acceptance checks:

1. `pnpm --filter @vibe/app-vite test` passes. With a planted drift, a named translation row or audit check
   fails: `TL.RELEASE[0]` moved past `TL.SPLIT[0]` (the "subunits separate" row sees `stop`, and the phase
   order never sees `release`), `TL.BOND` set to 0.6 (the transfer rows' "after" sample still has `k`
   residues), or `TL.JOIN[1]` moved past `TL.CYCLE_START` (the audit failure "translation: large subunit joins
   after the first cycle starts"). Undo each plant with an edit before the commit.
2. Every new row's before and after expectations differ; the existing `notDeepEqual` assertion covers it.
3. The parity script reports zero differences. `timeline.ts` has no translation literal outside `TL` and
   `CODONS`.

## Task 2: Caption reads the phase

- **Wave:** 2. **Mode:** serial. **After:** Task 1.
- **Touches:** `apps/vite/client/components/expression/sceneEvents.ts`,
  `apps/vite/client/components/expression/timeline.ts` (delete names left without a caller).
- **Commit subject:** `refactor(captions): read translation captions from tlPhase`

Behaviour: the chapter 4 branch of `eventCaption` (lines 60-82) becomes a lookup keyed by `tlPhase(p).id`,
like `TX_CAPTION[txPhase(p).id]`. The table is typed by `TlPhaseId` so a missing id fails the typecheck. The
`arrive` and `bond` entries take the cycle's codon from `CODONS[phase.cycle]`. The strings stay byte for byte
the same. Remove the imports the branch no longer uses. Delete `TL_INIT_TRNA`, `TL_SCAN`, `TL_JOIN`,
`CYCLE_START`, `CYCLE_LEN`, `TL_CYCLES_END` and `TL_RELEASE_START` once a repository search finds no caller.
`tlU` stays as a non-exported helper of `tlPhase`.

Test first: run the caption parity script (start `eventCaption(4, p)` against the new one, same sweep as Task 1)
before the edit; it must pass, which shows the harness runs. Run it again after the edit; it must still pass.

Matrix row: consumer `sceneEvents.ts`; the phase audit still passes.

Acceptance checks:

1. The caption parity script reports zero differences over the sweep and the boundaries.
2. `sceneEvents.ts` has no numeric literal or timing import in the chapter 4 branch.
3. All verification commands pass.

## Task 3: Codon strip reads the phase

- **Wave:** 3. **Mode:** serial. **After:** Task 2.
- **Touches:** `apps/vite/client/components/expression/ContextPanel.tsx` (`CodonStrip`, lines 8-40),
  `apps/vite/client/components/expression/timeline.ts`.
- **Commit subject:** `refactor(codons): read the codon strip sites from tlPhase`

Behaviour: `CodonStrip` selects `useProgress((p) => tlPhase(p).aSite)` and `useProgress((p) => tlPhase(p).pSite)`.
Each selector returns the number, never the phase object. `useProgress` is `useSyncExternalStore` with the
selector as its snapshot (`store.ts` lines 277-283), so a fresh object on every call would make React re-render
without end. Delete `pSiteCodon` and `readingCodon` from `timeline.ts` once a search finds no caller.
`tlPhase` keeps their logic inline. The markup and `data-active` / `data-site` attributes are unchanged.

Test first: parity script for `aSite` / `pSite` against the start `readingCodon` / `pSiteCodon`, run before and
after the edit.

Matrix row: consumer `ContextPanel.tsx`; the phase audit still passes.

Acceptance checks:

1. Parity reports zero differences.
2. In the dev app, chapter 4 with "Show codons" open shows the same A and P marks when scrubbing forward and
   back across `p` = 0.17, 0.225, 0.31 and 0.86 as the start build. The browser console shows no React
   warning.
3. All verification commands pass.

## Task 4: Scene reads the chain holder from the phase

- **Wave:** 4. **Mode:** serial. **After:** Task 3.
- **Touches:** `apps/vite/client/components/expression/scenes/TranslationScene.tsx` (imports lines 6-22,
  `useFrame` lines 741-962).
- **Commit subject:** `refactor(translation): read the chain holder from tlPhase`

Behaviour: in `useFrame`, call `tlPhase(p)` once per frame.

- The loop at line 859 that finds `h` is replaced by `holder`: `trna` gives `codon`, `none` gives 0, and
  `released` gives `TL.CYCLES` (all four transfers are done before release).
- `tau` stays `tlTransfer(h, p)`: pose easing.
- The bond decision on line 900 becomes `r + 1 < phase.residues`.
- The peptide label's `tau > 0.5` on line 958 reads `TL.BOND`, and the label keeps its current shape (see Open
  questions).

Subunit, tRNA, factor and chain poses keep their timing helpers, which now read `TL`. Visual visibility
cut-offs on poses (for example `sc > 0.001`, `fout < 0.98`) stay. If ESLint then reports the
`eslint-disable-next-line complexity` directive on line 741 as unused, delete that line. ESLint 9 reports
unused directives as warnings, and lint must print none.

Test first: the scene parity script (start rules for `h`, bond linkage and the label condition, against the
new expressions as written in the scene, same sweep) runs before and after the edit. Then take the "after"
captures.

Matrix row: consumer in `scenes/`; guided shots in `message.ts` unchanged (no diff in `guidedShot`); the phase
audit still passes; terminal hold unchanged.

Acceptance checks:

1. Scene parity reports zero differences.
2. Every "after" capture equals its "before" capture (see "Captures").
3. All verification commands pass and lint prints no warning.

## Task 5: Pull request

- **Wave:** 5. **Mode:** serial. **After:** Task 4.
- **Touches:** no file. The owner has authorized pushing this branch and opening a pull request for it. The
  owner has not authorized merging: do not merge.

Behaviour: run the verification commands, push `refactor/translation-phase`, and open a pull request into
`main` with `.github/PULL_REQUEST_TEMPLATE.md`. Fill it in as follows:

- Summary: the lane is a behaviour-preserving refactor of the translation phase maths.
- Verification: the commands and their results, the parity results per task, and the capture comparison (the
  `p` values, both views, equal or not).
- Open questions: every confirmed disagreement (see below).
- Checklist: the maintenance matrix row and what each task checked. `CHANGELOG.md` is not applicable: nothing
  the learner sees changes.

Delete the scratch directory.

Acceptance checks:

1. The pull request exists, targets `main`, is not merged, and its body has the three template sections plus
   "Open questions".
2. The hosted `build-and-typecheck` job is green on the pushed head.

## Captures

These are throwaway and never committed. Write a small Node script modelled on `apps/vite/tests/smoke.browser.mjs`:

- serve the build with Vite's `preview`;
- launch Chromium with the same SwiftShader flags;
- open `?xp-still=1&xp-ch=4&xp-p=<p>&xp-view=<a|b>`;
- wait for `.xp-canvas[data-ready="true"]`;
- save a page screenshot clipped to the canvas box.

Take the captures at `p` = 0.03, 0.04, 0.165, 0.23, 0.29, 0.38, 0.63, 0.685, 0.695, 0.815, 0.86 and 0.895, in
views `a` and `b`.

"Before" is the start build, taken before Task 1, twice. If the two "before" runs are not byte-equal, the
harness is not deterministic on this machine. Then record that and compare by eye side by side, and list it
under Open questions. "After" is taken after Task 4 on the same machine.

## Open questions (disagreements to confirm, keep and list)

Each consumer keeps its current output. Confirm each candidate below with the parity sweep. In the pull request,
list the measured `p` range and both behaviours, plus any further disagreement the sweeps find. The ranges
here are derived from the formulas; `s` is the start of cycle `k` (0.235, 0.335, 0.435, 0.535).

1. Codon strip against the separation caption: the strip shows no sites once `tlSplit(p) > 0.5`, that is
   `p` in (0.855, 0.89), while the caption still says the subunits are separating, until `tlSplit(p) < 1`
   fails at 0.89.
2. Codon strip against the move caption: "moves one codon" starts at `u` = 0.6, while the P and A marks flip
   when `Math.round(tlShift(p))` changes, at `u` = 0.75. The window is `p` in about [s + 0.06, s + 0.075) per
   cycle, and in cycle 4 the A mark reaches UAA before the stop caption.
3. Move caption past the move: `tlMove` ends at `u` = 0.9, while the caption says "moves" until the cycle
   ends, that is `p` in about [s + 0.09, s + 0.1).
4. Bond caption against the drawn bond and `residues`: "A peptide bond adds …" starts at `u` = 0.4 (the
   holder flips just after), while the bond is drawn and counted only past `TL.BOND`, at `u` > 0.5. The window
   is `p` in about [s + 0.04, s + 0.05].
5. Peptide label at the start of transfers 2 to 4: the label hides while `tau <= TL.BOND` for the newest
   transfer, though the chain already has two or more residues. The window is `p` in about (s + 0.04, s + 0.05]
   for k = 2, 3 and 4.
6. Stop caption against the factor: "a release factor binds" starts at 0.635, while `tlFactorIn` starts at
   0.645.
7. Factor-leaves caption against the factor: "The release factor leaves" starts once `tlPresent(p) > 0`,
   after 0.75, while `tlFactorOut` starts at 0.765.
8. Join caption against the A site: "The large subunit locks on" runs until `CYCLE_START`, `p` in about
   [0.225, 0.2349], while `tlJoin` is already 1 and the A site already holds codon 1.
9. Boundary instants decided by floating point: rounding decides them and differs between cycles (at the
   transfer midpoint cycle 4 rounds above, cycle 3 below, cycles 1 and 2 land exactly on 0.5). The unseat
   instant is a rounding instant, not a rule. The test rows skip those "at" samples; do not re-add them.

## When something does not fit

Stop the task if any of these happens:

- a rule in this plan conflicts with AGENTS.md;
- parity cannot be reached;
- a frozen interface above must change.

Commit nothing that breaks parity. Keep the commits that are green, push them, open the pull request as a
draft, and describe the conflict and the options in its body. Do not pick one side.

## Dispatch

One agent runs every task in order, inline, test first, with no parallel phase.

Landing order: Task 1, Task 2, Task 3, Task 4, each one commit on `refactor/translation-phase` and each green;
then Task 5 pushes and opens the pull request.

Verification commands, run from the repository root before each commit and before the push:

- `git diff --check`
- `pnpm install --frozen-lockfile`
- `pnpm verify` (format check, lint, both typechecks, app tests, build and `dist` check)
- `pnpm lint`, which must print no warning
