# CI Engineering Implementation Plan

Execute the tasks in landing order. Each task ends with one local commit (Task 1 with two) and an independently
verifiable result.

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
and build output (`dist`, `.turbo`). `format` and `format:check` run Prettier over the output of
`git ls-files` only, with `--ignore-unknown`, so files that are not tracked never go red locally and no tracked
file names them. Two commits: the first holds the config, the script, the `package.json` scripts and the AGENTS.md
line; the second holds one repository-wide `format` run, the rewrite only. The task lands first so every later
task builds on it. After it lands, only the second commit's SHA goes into `.git-blame-ignore-revs`.

Line endings: `"endOfLine": "auto"` rather than a `.gitattributes` with `eol=lf`. Measured, CRLF accounts for
about 9 of 93 flagged files in a `core.autocrlf=true` clone; CI checks out LF already. `auto` changes nothing on
disk for anyone, while `eol=lf` would renormalise the index and every Windows checkout. Least invasive wins.

Frozen interfaces: script names `format` and `format:check` at the root. No source behaviour change.

Acceptance checks:

1. Locally, `pnpm format:check` exits 0 on the committed tree in a clone with `core.autocrlf=true`. Hosted
   (after push), it also exits 0 on Linux.
2. An untracked, badly formatted file in the checkout does not make `pnpm format:check` fail.
3. `pnpm-lock.yaml` is unchanged by the commit.
4. All existing gates (diff, install, test, both typechecks, build) pass on the rewritten tree.

## Task 2: Phase contract test

- **Wave:** 2. **Mode:** code. **After:** Task 1.
- **Touches:** `apps/vite/tests/phaseAudit.test.mjs` (new) only.

Behaviour: one table-driven `node --test` file that loads `message.ts` the same way
`instanceMatrices.test.mjs` does (Vite `createServer` in middleware mode plus `ssrLoadModule`), runs
`runPhaseAudit()` and asserts it returns an empty list. Add boundary rows only where the `TX`, `PR` and `EXPORT`
tables define a boundary: just before, at and just after it, asserting the
documented phase on each side (for example `exportPhaseId` at the `exportEventP` events, `txPhase` at `TX.START`
and `TX.CLEAVE`). No snapshots, no copied numbers beyond the table values imported from the module.

Frozen interfaces: `runPhaseAudit(): string[]` and the exported tables and phase functions in `message.ts` are
read, never changed. The app `test` script glob already picks the file up.

Acceptance checks:

1. `pnpm --filter @vibe/app-vite test` runs both test files and exits 0.
2. The test fails, naming the row, when two adjacent boundaries swap order, or when a table value and a phase
   decision that should follow it disagree (`TX.CLEAVE` moved past the `0.78` switch, or `TX.ASSEMBLE_END` moved
   away from the `0.11` switch).
3. Every boundary row's before and after inputs differ, and the test asserts that.

## Task 3: ESLint preconfig

- **Wave:** 2. **Mode:** serial. **After:** Task 1.
- **Touches:** `eslint.config.mjs` (new, root; the root `package.json` has no `"type": "module"`), root
  `package.json` (devDependencies and a `lint` script), `pnpm-lock.yaml`, and the few source lines left with lint
  errors after the counting step below.

Behaviour: a flat config with `typescript-eslint` `recommended` (not type-checked, not strict) and
`eslint-plugin-react-hooks` recommended; the task states which rules the pinned react-hooks version enables. No
stylistic rules: Prettier owns style. A `complexity` rule at one threshold that the current code already meets,
chosen from the measured distribution, which the commit body records. Exceptions only for named outliers, each
with a reason in the config. Errors block; warnings are reported and do not fail. Ignores build output. The
`lint` script lints `apps` and `packages` only, so local-only files at the root never go red. Add `typescript` to
the root devDependencies at the apps' version so the parser and the app typecheck share a compiler.

First run the preset unconfigured and count errors per rule. Pin the react-hooks version whose `recommended`
preset enables only `rules-of-hooks` and `exhaustive-deps`, or turn off any added rule with a reason in the
config. A rule with more than a handful of hits (say 10) is set to `warn` in the config with a one-line reason
rather than rewriting source; fix only the remaining few lines, and record the counts in the commit body.

Frozen interfaces: root script `lint` exits non-zero on errors only. No behaviour change in app code.

Acceptance checks:

1. `pnpm lint` exits 0 on the tree; a deliberate hook-rule error in a scratch file makes it exit non-zero.
2. The commit body lists the complexity distribution (max and the few highest functions) and the threshold.
3. `pnpm format:check` and all existing gates still pass.

## Task 4: Dependency hygiene

- **Wave:** 2. **Mode:** code. **After:** Task 1.
- **Touches:** `.github/dependabot.yml` (new), `.github/workflows/dependency-audit.yml` (new).

Behaviour: Dependabot updates the `github-actions` ecosystem only, monthly. The audit workflow runs weekly on a
schedule, on `workflow_dispatch`, and on pull requests whose paths include `pnpm-lock.yaml`. It runs
`pnpm audit` and is advisory: it reports findings in the job summary and never fails. Same hardening as CI:
`contents: read`, SHA pins, `persist-credentials: false`, `timeout-minutes`.

Frozen interfaces: no change to `ci.yml` or the ruleset.

Acceptance checks:

1. Both files parse (`actionlint` or a YAML parse) and use only SHA-pinned actions.
2. Locally, the audit step carries `continue-on-error: true` (or `|| true`) so advisories cannot fail the job.
   Hosted (after push): the first run's log shows an audit report (or "no known vulnerabilities"), not an error;
   an error response is written to the job summary.

## Task 5a: `pnpm verify` and the dist check

- **Wave:** 3. **Mode:** serial. **After:** Tasks 2, 3.
- **Touches:** root `package.json` (scripts only), `scripts/check-dist.mjs` (new), `AGENTS.md` ("Done means"),
  `README.md` (the "Build and verify" commands block).

Behaviour:

- A small Node script `scripts/check-dist.mjs` holds the dist checks (non-empty `apps/vite/dist/index.html`);
  `verify` and the CI `build` job (Task 5b) both call it.
- Root `verify` runs exactly the blocking tier in CI's order: format check, lint, app typecheck, UI typecheck,
  unit tests, build, `dist` check; it stops at the first failure. It is a plain `&&` chain of existing script
  names, which works in sh and cmd.
- Docs in the same commit: "Done means" lists `pnpm verify`; the README "Build and verify" block names it.

Frozen interfaces: root script `verify`; `scripts/check-dist.mjs` exits non-zero when
`apps/vite/dist/index.html` is missing or empty.

Acceptance checks:

1. Locally, `pnpm verify` exits 0.
2. Locally, with a format error introduced in a scratch file, `pnpm verify` exits non-zero at the format step.

## Task 5b: Fail-fast CI and gate job

- **Wave:** 3. **Mode:** serial. **After:** Task 5a.
- **Touches:** `.github/workflows/ci.yml`, `AGENTS.md` (the maintenance matrix, the branch-ruleset line under
  "Conventions"), `README.md` (the line saying CI runs the same checks, and the contributing line).

Behaviour:

- `checks` job, steps cheapest first: install, format check, lint, app typecheck, UI typecheck, unit tests. The
  install step has no condition; every step after it uses `if: ${{ !cancelled() }}` so one run reports every
  failure. The `checks` job keeps the existing guard that fails when no `*.test.mjs` file exists.
- `build` needs `checks`: `build:client`, then `scripts/check-dist.mjs`, then upload `expression-dist` (7 days).
  An advisory bundle-size step writes asset sizes to the job summary with `continue-on-error: true`.
- `build-and-typecheck` needs `checks` and `build`, runs `if: always()`, and fails unless every needed job's
  result is `success`. It is the only required check. Cite GitHub's documentation on required status checks and
  skipped jobs ("Troubleshooting required status checks", handling skipped but required checks): a skipped
  required job reports success, so the gate must run always and inspect `needs.*.result` itself.
- Concurrency group keyed on `github.ref` for pull requests and `github.run_id` otherwise; cancel in progress only
  on pull requests. `timeout-minutes` on every job.
- Docs in the same commit: a maintenance-matrix row for `.github/workflows/` and `pnpm verify` (keep the two
  aligned, keep the `build-and-typecheck` name); the README line saying CI runs the same checks and the
  contributing line name `pnpm verify`. Drop the note that `format:check` fails, if Task 1 left any.

Frozen interfaces: required check name `build-and-typecheck`; artifact name `expression-dist`; job names
`checks`, `build`.

Acceptance checks:

1. Locally, the workflow parses (`actionlint` or a YAML parse) and uses only SHA-pinned actions.
2. Hosted (after push): on the pull request, a deliberately failing `checks` step makes `build` skip and
   `build-and-typecheck` fail.
3. Hosted (after push): the green run shows all three jobs succeeded and the bundle-size summary.

## Task 6: Advisory browser smoke

- **Wave:** 4. **Mode:** serial. **After:** Task 5b.
- **Touches:** app `package.json` (Playwright devDependency, a `smoke` script), `pnpm-lock.yaml`, one smoke script
  under `apps/vite/tests/` outside the `*.test.mjs` glob (for example `smoke.browser.mjs`), `.github/workflows/ci.yml`.

Behaviour: job `browser-smoke` needs `build`, sets up the workspace as `checks` does, installs Chromium with
`pnpm --filter @vibe/app-vite exec playwright install --with-deps chromium` (Playwright is an app
devDependency, so a root `pnpm exec` cannot see it), downloads `expression-dist` into `apps/vite/dist`, and
runs the smoke script. The script starts the server with `preview()` from `vite` on a free port, drives
headless Chromium through Playwright, and closes the server in a `finally`. The step has `timeout-minutes: 10`.
It asserts: the canvas is not blank (screenshot the canvas element and measure pixel variance above a small
floor inside the page, never pixel equality); no uncaught page errors and no console errors other than failed
network loads; `?xp-fallback=1` renders the illustrated view (an element with role `img` whose name starts
with "Illustrated view"). It does not assert the phase-audit message: that message logs only in dev builds,
and Task 2, in the blocking tier, covers the phase contracts. No app code or build mode is added. Screenshots
upload for 14 days with `if-no-files-found: ignore`. The job and the smoke step both have
`continue-on-error: true`, so a setup failure cannot fail the run either; the smoke step writes its findings to
the job summary, and the job is not in the gate job's `needs`. The job runs on every pull request: as an
advisory job it needs no Markdown-only skip.

The commit lands with the canvas assertion. Chromium launches with `--use-gl=angle --use-angle=swiftshader-webgl`
from the first run, because Chromium has deprecated its automatic SwiftShader fallback for WebGL (Playwright
already passes `--enable-unsafe-swiftshader`). The first hosted run is the WebGL proof; when no WebGL context
exists the script reports "WebGL unavailable" in the summary. Only if WebGL stays unavailable there does a
follow-up commit drop the canvas assertion and record why in its body.

If the first run exceeds the task budget, split the task in two: the smoke script and dependency, then the
`browser-smoke` job.

Frozen interfaces: artifact `expression-dist`; `build-and-typecheck` unchanged; the `test` glob does not pick up
the smoke script.

Acceptance checks:

1. Locally, against a fresh `build:client` output, the smoke script exits 0; pointed at a scratch page that
   throws on load, it exits non-zero.
2. Locally, the screenshots are written and the canvas variance is printed.
3. Hosted, checked by whoever pushes the branch: a green run uploads screenshots, and a failing smoke step leaves
   the run and `build-and-typecheck` green.

## Dispatch

| Wave | Tasks                 | Mode                             |
| ---- | --------------------- | -------------------------------- |
| 1    | Task 1                | serial (owner gate)              |
| 2    | Task 2, Task 4        | code, in parallel                |
| 2    | Task 3                | serial, alongside the code phase |
| 3    | Task 5a, then Task 5b | serial                           |
| 4    | Task 6                | serial                           |

Peak agents: three, in wave 2 (two code phases and one serial task). Tasks 1, 3, 5a and 6 touch `package.json`;
they are in different waves or run one after another, and are never parallel.

Landing order: Task 1, Task 3, Task 2, Task 4, Task 5a, Task 5b, Task 6. Gates as each lands: `format` from
Task 1, `lint` from Task 3, `verify` from Task 5a.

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
