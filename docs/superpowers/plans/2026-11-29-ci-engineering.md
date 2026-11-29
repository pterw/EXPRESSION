# CI Engineering Implementation Plan

Execute the tasks in landing order. Each task ends with one local commit and an independently verifiable result.

**Goal**

Turn the placeholder CI into a fail-fast pipeline: cheap blocking checks first (format, lint, both typechecks,
unit tests including the phase contracts), then the build, then advisory checks (browser smoke, bundle size,
dependency audit) that report without ever failing a run. One local command, `pnpm verify`, runs exactly the
blocking tier in CI's order.

**Architecture**

`.github/workflows/ci.yml` gets three working jobs and one gate job. `checks` runs the cheap blocking steps.
`build` needs `checks` and uploads `expression-dist`. `browser-smoke` needs `build`, downloads that artifact and
is advisory. `build-and-typecheck`, the name the branch ruleset already requires, becomes a final job that needs
every blocking job, so the ruleset stays unchanged. A separate weekly workflow audits dependencies, and Dependabot
keeps the pinned actions current.

**Tech stack**

GitHub Actions on Ubuntu, Node.js 24, pnpm 9.15.0, Prettier 3, ESLint flat config with `typescript-eslint` and
`eslint-plugin-react-hooks`, Node's built-in test runner, Playwright with Chromium.

## Global constraints

- KISS for the CI itself: one OS (Ubuntu), one Node version (24), one browser (Chromium). No option, matrix, cache
  key or step that nothing needs now.
- Tiers. Blocking: format check, ESLint errors, both typechecks, `node --test` (with the phase test), the build
  and its `dist` checks. Advisory (never fail the run, always reported): browser smoke, dependency audit, bundle
  size. A check is promoted to blocking only on the owner's word after a run of greens on `main`.
- Keep `permissions: contents: read`, SHA-pinned actions and `persist-credentials: false`. Every job has
  `timeout-minutes`. Untrusted context values reach scripts through `env`, never inline in `run:`.
- Pin every new dependency to an exact version and record it in the commit body. Tasks that touch
  `package.json` or `pnpm-lock.yaml` run one at a time, never in parallel.
- Tests follow AGENTS.md "Design and test rules": intended behaviour, one test per behaviour, no snapshots, no
  pixel-exact assertions.

## Task 1: Repository format baseline

- **Wave:** 1. **Mode:** serial. **After:** none.
- **Owner gate:** starts only when the owner confirms no UI work is in flight, because it rewraps most source files.
- **Touches:** `.prettierrc`, `.prettierignore` (new), root `package.json` (scripts only), a small cross-platform
  Node script that lists tracked files (for example `scripts/format-check.mjs`), every tracked file Prettier
  rewrites, and the AGENTS.md "Tests" line that says `format:check` fails.

Behaviour: remove `prettier-plugin-tailwindcss` from `.prettierrc` (not installed; it would re-sort 258
`className` attributes on every UI change). Add `"endOfLine": "auto"`. `.prettierignore` lists `pnpm-lock.yaml`
and build output (`dist`, `.turbo`, coverage). `format` and `format:check` run Prettier over the output of
`git ls-files` only, with `--ignore-unknown`, so files that are not tracked never go red locally and no tracked
file names them. Then one repository-wide `format` run; this commit holds the config and that rewrite only, and
lands first so every later task builds on it. After it lands, its SHA goes into `.git-blame-ignore-revs`.

Line endings: `"endOfLine": "auto"` rather than a `.gitattributes` with `eol=lf`. Measured, CRLF accounts for
about 9 of 93 flagged files in a `core.autocrlf=true` clone; CI checks out LF already. `auto` changes nothing on
disk for anyone, while `eol=lf` would renormalise the index and every Windows checkout. Least invasive wins.

Frozen interfaces: script names `format` and `format:check` at the root. No source behaviour change.

Acceptance checks:

1. `pnpm format:check` exits 0 on the committed tree, in a clone with `core.autocrlf=true` and on Linux.
2. An untracked, badly formatted file in the checkout does not make `pnpm format:check` fail.
3. `pnpm-lock.yaml` is unchanged by the commit.
4. All existing gates (diff, install, test, both typechecks, build) pass on the rewritten tree.

## Task 2: Phase contract test

- **Wave:** 2. **Mode:** code. **After:** Task 1.
- **Touches:** `apps/vite/tests/phaseAudit.test.mjs` (new) only.

Behaviour: one table-driven `node --test` file that loads `message.ts` the same way
`instanceMatrices.test.mjs` does (Vite `createServer` in middleware mode plus `ssrLoadModule`), runs
`runPhaseAudit()` and asserts it returns an empty list. Add boundary rows only where the `TX`, `PR` and `EXPORT`
tables define a boundary: just before, at and just after it, evaluated forward and backward, asserting the
documented phase on each side (for example `exportPhaseId` at the `exportEventP` events, `txPhase` at `TX.START`
and `TX.CLEAVE`). No snapshots, no copied numbers beyond the table values imported from the module.

Frozen interfaces: `runPhaseAudit(): string[]` and the exported tables and phase functions in `message.ts` are
read, never changed. The app `test` script glob already picks the file up.

Acceptance checks:

1. `pnpm --filter @vibe/app-vite test` runs both test files and exits 0.
2. Breaking one boundary in a scratch copy of `message.ts` (for example swapping two export events) makes the
   test fail with a message naming that boundary.
3. Every boundary row's before and after inputs differ, and the test asserts that.

## Task 3: ESLint preconfig

- **Wave:** 2. **Mode:** serial. **After:** Task 1.
- **Touches:** `eslint.config.js` (new, root), root `package.json` (devDependencies and a `lint` script),
  `pnpm-lock.yaml`, and only those source lines that raise lint errors.

Behaviour: a flat config with `typescript-eslint` `recommended` (not type-checked, not strict) and
`eslint-plugin-react-hooks` recommended; the task states which rules the pinned react-hooks version enables. No
stylistic rules: Prettier owns style. A `complexity` rule at one threshold that the current code already meets,
chosen from the measured distribution, which the commit body records. Exceptions only for named outliers, each
with a reason in the config. Errors block; warnings are reported and do not fail. Ignores build output.

Frozen interfaces: root script `lint` exits non-zero on errors only. No behaviour change in app code.

Acceptance checks:

1. `pnpm lint` exits 0 on the tree; a deliberate hook-rule error in a scratch file makes it exit non-zero.
2. The commit body lists the complexity distribution (max and the few highest functions) and the threshold.
3. `pnpm format:check` and all existing gates still pass.

## Task 4: Dependency hygiene

- **Wave:** 2. **Mode:** code. **After:** Task 1.
- **Touches:** `.github/dependabot.yml` (new), `.github/workflows/dependency-audit.yml` (new).

Behaviour: Dependabot updates the `github-actions` ecosystem only, monthly. The audit workflow runs weekly on a
schedule, on `workflow_dispatch`, and on pull requests and pushes whose paths include `pnpm-lock.yaml`. It runs
`pnpm audit` and is advisory: it reports findings in the job summary and never fails. Same hardening as CI:
`contents: read`, SHA pins, `persist-credentials: false`, `timeout-minutes`.

Frozen interfaces: no change to `ci.yml` or the ruleset.

Acceptance checks:

1. Both files parse (`actionlint` or a YAML parse) and use only SHA-pinned actions.
2. The audit job's result is `success` even when `pnpm audit` reports advisories.

## Task 5: Fail-fast CI, gate job and `pnpm verify`

- **Wave:** 3. **Mode:** serial. **After:** Tasks 2, 3.
- **Touches:** `.github/workflows/ci.yml`, root `package.json` (scripts only), `AGENTS.md` ("Done means",
  the maintenance matrix, the branch-ruleset line under "Conventions"), `README.md` (contributing line).

Behaviour:

- `checks` job, steps cheapest first: install, format check, lint, app typecheck, UI typecheck, unit tests. Every
  step after install uses `if: ${{ !cancelled() }}` so one run reports every failure.
- `build` needs `checks`: `build:client`, then the `dist` checks (non-empty `index.html` and at least one asset),
  then upload `expression-dist` (7 days). An advisory bundle-size step writes asset sizes to the job summary with
  `continue-on-error: true`.
- `build-and-typecheck` needs `checks` and `build`, runs `if: always()`, and fails unless every needed job's
  result is `success`. It is the only required check. Cite GitHub's documentation on required status checks and
  skipped jobs ("Troubleshooting required status checks", handling skipped but required checks): a skipped
  required job reports success, so the gate must run always and inspect `needs.*.result` itself.
- Concurrency group keyed on `github.ref` for pull requests and `github.run_id` otherwise; cancel in progress only
  on pull requests. `timeout-minutes` on every job.
- Root `verify` runs exactly the blocking tier in CI's order: format check, lint, app typecheck, UI typecheck,
  unit tests, build, `dist` checks; it stops at the first failure.
- Docs in the same commit: "Done means" lists `pnpm verify`; a maintenance-matrix row for `.github/workflows/`
  and `pnpm verify` (keep the two aligned, keep the `build-and-typecheck` name); the README contributing line
  names `pnpm verify`. Drop the note that `format:check` fails, if Task 1 left any.

Frozen interfaces: required check name `build-and-typecheck`; artifact name `expression-dist`; job names
`checks`, `build`.

Acceptance checks:

1. `pnpm verify` exits 0 locally; with a format error introduced in a scratch copy it exits non-zero at the format
   step.
2. On the pull request, a deliberately failing `checks` step makes `build` skip and `build-and-typecheck` fail.
3. The green run shows all three jobs succeeded and the bundle-size summary.

## Task 6: Advisory browser smoke

- **Wave:** 4. **Mode:** serial. **After:** Task 5.
- **Touches:** app `package.json` (Playwright devDependency, a `smoke` script), `pnpm-lock.yaml`, one smoke script
  under `apps/vite/tests/` outside the `*.test.mjs` glob (for example `smoke.browser.mjs`), `.github/workflows/ci.yml`.

Behaviour: job `browser-smoke` needs `build`, downloads `expression-dist`, serves it with `vite preview`, and
drives headless Chromium through Playwright with a step timeout of 10 minutes. It asserts: the canvas is not
blank (pixel variance above a small floor, never pixel equality); no console errors; the console shows "phase
audit: all checks passed"; `?xp-fallback=1` renders the illustrated view. Screenshots upload for 14 days with
`if-no-files-found: ignore`. The job is advisory (`continue-on-error: true`) and is not in the gate job's
`needs`. A first step skips the browser work when a pull request changes only Markdown, and runs it when the
detection itself fails. The preview server is stopped at the end of the step.

If the phase-audit message only logs in dev builds, the smoke either serves a mode that logs it or drops that
assertion and says so; it does not change app code to suit the test.

The first run on the hosted runner is the WebGL proof. If WebGL is unavailable there, drop the canvas assertion
and keep the rest, recorded in the commit body.

Frozen interfaces: artifact `expression-dist`; `build-and-typecheck` unchanged; the `test` glob does not pick up
the smoke script.

Acceptance checks:

1. A run with an app that throws on load reports the job red while `build-and-typecheck` stays green.
2. A Markdown-only pull request skips the browser steps.
3. The green run uploads screenshots and shows the canvas variance in the log.

## Dispatch

| Wave | Tasks | Mode |
| --- | --- | --- |
| 1 | Task 1 | serial (owner gate) |
| 2 | Task 2, Task 4 | code, in parallel |
| 2 | Task 3 | serial, alongside the code phase |
| 3 | Task 5 | serial |
| 4 | Task 6 | serial |

Peak agents: three, in wave 2 (two code phases and one serial task). Tasks 3 and 6 both touch `package.json` and
`pnpm-lock.yaml` and are never parallel.

Landing order: Task 1, Task 3, Task 2, Task 4, Task 5, Task 6. Gates as each lands: `format` from Task 1, `lint`
from Task 3, `verify` from Task 5.

```gates
- name: diff
  run: cd "<REPO>" && git --no-pager diff --check <BASE> HEAD
  pass: exit 0
  quote: first line
- name: install
  run: cd "<REPO>" && timeout 600 pnpm install --frozen-lockfile --offline
  pass: exit 0
  quote: last line
- name: format
  run: cd "<REPO>" && timeout 300 pnpm format:check
  pass: exit 0
  quote: last line
- name: lint
  run: cd "<REPO>" && timeout 300 pnpm lint
  pass: exit 0
  quote: last line
- name: test
  run: cd "<REPO>" && timeout 300 pnpm --filter @vibe/app-vite test
  pass: exit 0
  quote: last line
- name: typecheck
  run: cd "<REPO>" && timeout 300 pnpm --filter @vibe/app-vite typecheck
  pass: exit 0
  quote: last line
- name: ui-typecheck
  run: cd "<REPO>" && timeout 300 pnpm --filter @vibe/ui exec tsc --noEmit
  pass: exit 0
  quote: last line
- name: build
  run: cd "<REPO>" && timeout 300 pnpm --filter @vibe/app-vite build:client && test -s apps/vite/dist/index.html
  pass: exit 0
  quote: last line
- name: verify
  run: cd "<REPO>" && timeout 600 pnpm verify
  pass: exit 0
  quote: last line
```
