# Rendering performance baseline

Measured on December 10, 2026 from production build `4e2f6b8408768e962856e6b646d7b60f80d9d65b`. The test machine used Windows 11 build 26100, Ryzen 7 3800X, 32 GB RAM, RTX 3070 driver 32.0.16.1088, the High performance power plan, and headed Chrome 158.0.8127.108. WebGL reported ANGLE on the RTX 3070 via Direct3D 11. The display refresh was approximately 144 Hz. The narrow viewport was emulated on this workstation. A physical lower-powered device remains unmeasured.

## Steady rendering

Each row reports three independent 10 s foreground trials at a fixed instructional state with ambient animation running and contact shading active. FPS is the median rAF callback rate with the trial range in brackets. Frame interval quantiles and JS heap are medians across the three trials. The canvas's measured CSS size was 1075 × 641 at the 1440 × 900 viewport, and 356 × 521 at the 390 × 844 viewport.

| Viewport and scene               | Playhead | Drawing buffer | rAF FPS [range]     | p50 / p95 ms | Draw calls | Triangles | Geometries / textures | JS heap MiB |
| -------------------------------- | -------: | -------------- | ------------------- | ------------ | ---------: | --------: | --------------------- | ----------: |
| Desktop · Cell Cutaway           |     0.50 | 1075 × 640     | 142.8 [141.7–144.0] | 6.9 / 7.1    |        117 |   945,080 | 48 / 17               |        62.3 |
| Desktop · Transcription Overview |     0.42 | 1075 × 640     | 143.2 [139.3–144.0] | 6.9 / 7.1    |         47 |   523,893 | 21 / 11               |        59.6 |
| Desktop · Translation Reveal     |     0.48 | 1075 × 640     | 144.0 [139.7–144.0] | 6.9 / 7.1    |         44 |   176,201 | 19 / 11               |        13.9 |
| Narrow · Cell Cutaway            |     0.50 | 534 × 781      | 144.0 [144.0–144.0] | 6.9 / 7.0    |        117 |   945,080 | 48 / 17               |        46.4 |
| Narrow · Transcription Overview  |     0.42 | 534 × 781      | 144.0 [142.5–144.0] | 6.9 / 7.1    |         45 |   519,893 | 20 / 11               |        58.4 |
| Narrow · Translation Reveal      |     0.48 | 534 × 781      | 144.0 [143.6–144.0] | 6.9 / 7.0    |         44 |   176,201 | 19 / 11               |        28.0 |

Each default trial had 1,393–1,440 callback intervals. Renderer counts stayed constant across the three trials of each row. The [capture bridge](../apps/vite/client/components/expression/three/capture.ts) samples Three.js counters over one callback interval. The default column includes the active compositor's work. The off samples below use the ordinary renderer. Chrome's CDP `Runtime.getHeapUsage.usedSize` supplies JS heap. The renderer reports resource counts, and GPU-memory bytes were unavailable.

### Matched samples with contact shading off

Each cell contains draw calls / triangles / rAF FPS in one additional trial at the same viewport and pose.

| Scene                  | Desktop              | Narrow               |
| ---------------------- | -------------------- | -------------------- |
| Cell Cutaway           | 59 / 503,211 / 144.0 | 59 / 503,211 / 144.0 |
| Transcription Overview | 21 / 261,944 / 143.4 | 20 / 259,944 / 144.0 |
| Translation Reveal     | 20 / 90,348 / 141.0  | 20 / 90,348 / 144.0  |

In a second desktop Cell trial with contact shading off, device scale increased from 1 to 1.5. The drawing buffer grew from 1075 × 640 to 1612 × 961, about 2.25 times as many pixels at the same CSS stage size and camera pose. Both samples recorded 59 draw calls, 503,211 triangles, and 144.0 rAF FPS. Both standard viewport sizes and this controlled pair stayed below the 3-million-pixel branch of the [DPR manager](../apps/vite/client/components/expression/StageCanvas.tsx).

Cell had the most draw calls and triangles of the sampled poses. Contact shading increased submitted work in each scene, while the observed callback rates stayed close to the display limit. These trials leave steady-state GPU headroom and the relative costs of geometry and pixel shading unresolved.

### Resources retained on a chapter revisit

One desktop canvas visited Cell → Transcription → Translation → Cell with contact shading active. The corresponding sampled counts were 48 → 57 → 64 → 64 geometries, 17 textures at every stop, and 31 → 37 → 40 → 40 programs. The [stage](../apps/vite/client/components/expression/StageCanvas.tsx) keeps first-visited chapters mounted. These are retained renderer resources for one journey, without a byte or leak estimate.

### Cell geometry construction

The instrumented production build timed one synchronous construction per cold page. Desktop trials took 7.79, 8.24, and 7.99 s (median 7.99 s). Narrow trials on the same machine took 8.38, 8.85, and 7.58 s (median 8.38 s). The distributions overlap, as expected for the same scene builder. This startup interval is the largest measured cost. Steady callbacks describe a later part of the experience.

The measured interval starts at `buildCell()` entry and finishes immediately before its final return. It covers synchronous Cell construction after the module has loaded. ER path table initialization, lazy cytoskeleton construction, development-only diagnostics, and the first rendered frame each occur outside this interval.

## Reproduce the measurements

1. In a checkout of the pinned commit, run `pnpm install --frozen-lockfile` and `pnpm verify` on Node 24 with pnpm 9.15.0. Serve the build with `pnpm --filter @vibe/app-vite preview --host 127.0.0.1 --port 4185 --strictPort`.
2. Use a fresh foreground Chrome page for each trial. In DevTools device settings use 1440 × 900 at device scale 1, or 390 × 844 at device scale 3 with mobile emulation. Record browser/OS, physical renderer, power plan, display refresh, actual CSS stage and drawing-buffer dimensions. On the canvas's WebGL 2 context, `WEBGL_debug_renderer_info` provides `UNMASKED_RENDERER_WEBGL` when supported.
3. Use `/?xp-capture=1&xp-labels=1&xp-cyto=0` and append the scene query below. Leave playback paused. Confirm a visible 3D scene, a positive drawing buffer, matching chapter/view/playhead, and positive draw calls. Capture a screenshot and check for console errors. Run three fresh trials with the defaults and one with `&xp-ao=0`. Record the effective `rendering.aoMode` and `rendering.aoActive` from each metrics sample. Record fallback or inactive AO separately if observed.

   | Scene                  | Append to query                |
   | ---------------------- | ------------------------------ |
   | Cell Cutaway           | `&xp-ch=0&xp-view=a&xp-p=0.50` |
   | Transcription Overview | `&xp-ch=1&xp-view=a&xp-p=0.42` |
   | Translation Reveal     | `&xp-ch=4&xp-view=b&xp-p=0.48` |

4. After the WebGL frame is visible, run this in the browser console. Keep the tab foreground throughout. Capture JS heap outside the timed interval with CDP `Runtime.getHeapUsage` if available. Retain each sample's raw intervals and its metrics.

   ```js
   await document.fonts.ready
   await new Promise((resolve) => setTimeout(resolve, 3000))

   const timestamps = await new Promise((resolve) => {
     const frames = []
     const sampleFrame = (timestamp) => {
       frames.push(timestamp)
       if (timestamp - frames[0] >= 10000) resolve(frames)
       else requestAnimationFrame(sampleFrame)
     }
     requestAnimationFrame(sampleFrame)
   })

   const intervals = timestamps.slice(1).map((time, index) => time - timestamps[index])
   // The sample is bounded by the ten-second observation window.
   const sorted = intervals.toSorted((a, b) => a - b)
   const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1]
   console.log({
     visible: document.visibilityState,
     samples: intervals.length,
     fps: (1000 * intervals.length) / (timestamps.at(-1) - timestamps[0]),
     p50Ms: percentile(0.5),
     p95Ms: percentile(0.95),
     intervals,
     metrics: await window.__xpCapture.getMetrics(),
   })
   ```

5. For the matched pixel count, repeat desktop Cell with contact shading off at device scale 1.5. Compare the actual buffer, camera state, and draw counters with desktop device scale 1. For retained resources use one desktop page and capture metrics after navigating in order to Transcription, Translation, and back to Cell. The console capture API can set the chapter, view, and progress from the table before you sample each stage.
6. For CPU timing, in a disposable copy add `performance.mark("xp-cell-build-start")` as the first statement in [`buildCell()`](../apps/vite/client/components/expression/scenes/cellBuild.ts), then mark `xp-cell-build-end` immediately before its final return and call `performance.measure("xp-cell-build", "xp-cell-build-start", "xp-cell-build-end")`. Build and preview that copy. Load fresh Cell pages three times at each viewport and read `performance.getEntriesByName("xp-cell-build").map((entry) => entry.duration)`. Keep those measurements separate from the ordinary preview runs.

## Local headless baseline on December 11, 2026

This is a second machine cohort, not a replacement for the RTX 3070 baseline
above. The app was built from the current branch with Node.js 22.22.3 and pnpm
9.15.0. Browser automation used headless Chromium 158.0.8127.0 with Puppeteer
26.1.0 at 1440 × 900, DPR 1. WebGL rendered through ANGLE's Vulkan SwiftShader
software device, not a physical GPU. The active cell canvas measured 1075 ×
640 CSS pixels and 1075 × 639 drawing-buffer pixels. Contact shading was Global
and active, as on the default route.

A single cold page took 12.65 s from the `DOMContentLoaded` return to the
capture API becoming available. This is one end-to-end harness observation,
not a median or an isolated `buildCell()` duration. The earlier 7.99 s median
for `buildCell()` remains the comparable browser construction measurement.
The build rendered all visited chapters and the illustrated fallback without
a blank WebGL canvas. Two or three requests logged `ERR_CONNECTION_CLOSED`;
the environment only permits outbound access to a limited set of hosts, so
external font or deployment fetches cannot be evaluated here.

| Chapter / view           | Progress | Calls | Triangles | Geometries\* | Textures\* | Programs\* |
| ------------------------ | -------: | ----: | --------: | -----------: | ---------: | ---------: |
| Cell · Cutaway           |     0.50 |   117 |   945,080 |           48 |         17 |         31 |
| Transcription · Overview |     0.42 |    47 |   523,893 |           57 |         17 |         37 |
| Transcription · Reveal   |     0.42 |    48 |   576,685 |           57 |         17 |         39 |
| RNA processing           |     0.50 |    29 |   120,749 |           62 |         17 |         39 |
| Nuclear export           |     0.50 |    47 |   244,557 |           76 |         17 |         50 |
| Translation · Overview   |     0.48 |    39 |   161,101 |           82 |         17 |         51 |
| Translation · Reveal     |     0.48 |    44 |   176,201 |           83 |         17 |         53 |

\* Renderer geometry, texture, and program counts came from one page visiting
chapters in order; they are cumulative retained resources, not isolated
per-chapter counts. The active view's call and triangle counts are per frame.
The pixel budget kept DPR at 1 for the sampled desktop.

Repeated foreground rAF samples on SwiftShader varied from 0.5 to 1.4 callbacks
per second, with long stalls. Those samples are not a valid steady-state target
for physical hardware and must not be compared to the Windows/RTX FPS values
above. The screenshots and WebGL counters are still useful for composition and
scene complexity; the existing GPU-backed trials remain the FPS reference.

A separate production-mode Vite SSR profiling run called `buildCell()` once on
the same checkout. It took 10.23 s and built 26 pores and 183 ribosomes. The
CPU profile attributed 2.77 s of self time to `planform()` in `cellParts.ts`,
1.43 s to `meshImplicit()` there, and 0.67 s to garbage collection. These are
single local CPU samples, not browser startup medians. Source inspection found
that the Golgi's implicit surface sampling dominated construction, and its
color pass calculated a planform whenever a nearer cisterna was found even
though only the final nearest cisterna's distance was used.

### Golgi mesh pass, same local harness

The measured target was the six stacked Golgi cisternae in `buildGolgi()`. The
voxel spacing moved from 0.020 to 0.024; the authored cisterna thickness is
0.046, so it still spans about two voxels. The color pass now selects the
nearest cisterna first and evaluates only its planform. A regression ray still
crosses all six separated sacs (12 membrane intersections), and cis-to-trans
color polarity remains intact.

| Local production-mode sample   |  Before |  After | Change |
| ------------------------------ | ------: | -----: | -----: |
| `buildGolgi()` elapsed         |  5.94 s | 4.01 s | −32.6% |
| Golgi vertices                 |  42,423 | 30,136 | −29.0% |
| Golgi triangles                |  72,996 | 50,584 | −30.7% |
| `buildCell()` elapsed          | 10.23 s | 8.13 s | −20.5% |
| `planform()` CPU self time     |  2.77 s | 1.89 s | −32.0% |
| `meshImplicit()` CPU self time |  1.43 s | 1.21 s | −15.5% |

These are one-shot Node.js 22.22.3 production-mode Vite SSR CPU samples on the
same checkout, not a repeated benchmark or a browser FPS claim. The existing
RTX 3070 construction median remains the hardware reference. At the matched
1440 × 900 Cell capture, the Golgi stack silhouette and cis-to-trans shading
show no perceptible change at overview scale; close-up inspection and the
six-crossing geometry test preserve the distinct cisternae. In the matched
1440 × 900 browser frame, the full Cell scene now reports 117 draw calls and
900,256 triangles, down 44,824 triangles (4.7%) from the baseline capture.
SwiftShader is still the renderer; this is a geometry count, not an FPS claim.

### Camera composition pass

Baseline screenshots showed the RNA-processing model and translating ribosome
underfilling the desktop stage. Only their owning camera preset fit extents
changed: RNA processing from `[4.6, 1.9]` to `[4.0, 1.9]`, and translation
from `[3.5, 2.7]` to `[3.5, 2.3]`. At the matched 1440 × 900 view and 36° FOV,
the fitted camera distances decrease from 10.55 to 9.18 units (13.0%) and
12.22 to 10.41 units (14.8%) respectively. These remain inside the authored
safe frame; scene geometry, palette, and chapter durations are unchanged.

The matched headless browser frames retained 29 calls / 120,749 triangles for
RNA processing and 39 / 161,101 for translation. The five chapters and all
available views were reviewed at 1440 × 900; the two reframed chapters were
also reviewed at 1280 × 800 and 1920 × 1080. The illustrated fallback remained
visible at those desktop sizes. A browser interaction pass verified selection,
focus/reset returning to the authored camera target, labels and view switches,
forward/backward scrubbing, a guided Cell-to-Transcription handoff, and the
reduced-motion preference. The only console errors were sandbox-blocked
external requests; there were no JavaScript page errors. Browser samples use
SwiftShader and do not support GPU frame-time claims.

At 1280 × 800, 1440 × 900, and 1920 × 1080, the illustrated fallback stage
measured 952 × 550, 1075 × 640, and 1437 × 788 respectively. The fallback SVG
and primary desktop layout remained present at all three sizes. Captures were
made in `.scratch/captures/baseline/` and are intentionally untracked.

### Cell named-geometry inventory and visual review, December 11, 2026

A fresh production-mode Vite SSR run recursively inventoried 37 named Cell
geometry references. Their individual triangle counts sum to 326,447. The
largest are smooth ER (52,700), rough ER (51,840), Golgi (50,584), and the
nuclear envelope (38,568). Those four account for 193,692 triangles (59.3% of
the named-reference total); three distinct mitochondrial inner membranes add
57,779. This is an inventory of geometry references, not the frame's submitted
triangle total: shared geometry is rendered repeatedly (including 183 ribosome
instances), and the browser's active contact-shading compositor adds passes.
Thus it does not reconcile one-to-one with the 900,256 Cell frame counter.

The largest surfaces have intentional construction detail: the ER sheets use
540 × 24 sampling, the Golgi was already reduced to 50,584 triangles by the
measured Task 1 change, and the nuclear envelope uses a 96 × 64 shell grid
with openings and joined pore rims. A fresh `buildCell()` sample took 8.54 s,
within the scale of the earlier one-shot 8.13 s SSR sample; this does not
indicate a new cold-build regression. The named-mesh geometry audit reported
zero non-finite values and degenerate triangles for each audited component.
It also retained the 26 open pore channels and scaffold axes, the continuous
ER topology, zero membrane-extent breaches, and nonnegative mitochondrial
movement-envelope clearances (minimum 0.200; membrane clearance minimum 0).

Matched 1440 × 900 Cell captures with contact shading Global active and Off
showed no evident composition, clipping, label, or focal-readability defect.
Their counters (117 calls / 900,256 triangles active versus 59 / 480,799 Off)
are not a geometry-only comparison: the active state runs the compositor and
extra scene passes. The run uses SwiftShader and sampled no steady-state frame
times, so it establishes neither device GPU cost nor FPS. No further mesh
simplification, lighting, or shader change was justified by this
evidence; keeping the existing detail avoids trading away biological shape
without a demonstrated user-visible performance gain.

## Procedural rendering on Three.js r187 · 2026-12-13

Compared with `218805d`, the median wait for the first Cell frame fell
**49.7%**. The sum of the four first-switch medians fell **58.3%**,
from 6,799 to 2,832 ms. These results for `97a96d5` meet the
[specified budgets](superpowers/specs/2026-12-13-procedural-rendering.md).
The first run still took nearly 12 seconds to show Cell.

### What changed

Each sign-changing grid edge now contributes to the four cells that share
it. One gradient supplies both a bounded surface projection and a normal.
Repeated message beads use 180 indexed faces. The large machinery keeps
its grooves and channels, with local relief baked into existing colors.
The contact pass combines masking and blending in one draw. These timings
include the runtime upgrade and rendering changes together.

### Timing in milliseconds

| Visit                |  Main median (range) | Revised median (range) |
| -------------------- | -------------------: | ---------------------: |
| Cell ready           | 9,049 (8,354–18,913) |   4,551 (4,111–11,779) |
| Transcription        |  4,341 (4,028–5,552) |    1,461 (1,459–2,734) |
| RNA processing       |        504 (426–562) |          266 (207–301) |
| Nuclear export       |  1,429 (1,152–4,851) |        831 (692–3,267) |
| Translation          |        525 (442–916) |          274 (231–666) |
| Transcription Reveal |          77 (60–956) |            61 (61–855) |
| Translation Reveal   |          62 (60–721) |            83 (67–948) |
| Cell revisit         |           40 (40–41) |             39 (33–40) |

Translation Reveal took 21 ms longer at the median. In the original
Overview → Reveal sequence the shell stayed opaque, hiding the peptide.
Three compiles opacity into the shader. Invalidating the material on blend
mode changes exposes the peptide and adds a program on first use. Before
this correction the upgraded version also hid the chain and took 53 ms
at the median. The ranges overlap, so the individual cost of compilation
is uncertain.

### Submitted work with contact shading active

| Chapter and view       | Progress | Main triangles | Revised triangles | Reduction | Calls before → after |
| ---------------------- | -------: | -------------: | ----------------: | --------: | -------------------: |
| Cell Cutaway           |     0.50 |        900,256 |           714,759 |     20.6% |            117 → 116 |
| Transcription Overview |     0.42 |        523,893 |           245,868 |     53.1% |              47 → 46 |
| RNA processing         |     0.50 |        120,749 |            50,788 |     57.9% |              29 → 28 |
| Nuclear export         |     0.50 |        244,557 |           211,916 |     13.3% |              47 → 46 |
| Translation Overview   |     0.48 |        161,101 |           112,764 |     30.0% |              39 → 38 |
| Transcription Reveal   |     0.42 |        576,685 |           279,708 |     51.5% |              48 → 47 |
| Translation Reveal     |     0.48 |        176,201 |           127,864 |     27.4% |              44 → 43 |

On first Cell, programs / geometries / textures changed from 31 / 48 / 17
to 32 / 38 / 18. After all visits they changed from 53 / 83 / 17 to
55 / 73 / 18. Previously visited chapters stay mounted. These are resource
counts, with no estimate of GPU bytes. The combined gzip estimate for the
entry and stage scripts rose from 380.54 to 433.60 kB. Vite still warns
about the main chunk size. Fiber 9.8.2 creates a deprecated Three.js
`Clock`, which emits a warning.

### How to reproduce

1. Use Node 24.16.0, pnpm 9.15.0, a frozen install and the Vite 6.4.6
   production preview on localhost. Use headless Chrome 158.0.8127.108
   with GPU acceleration. These runs used Windows, ANGLE Direct3D 11 and
   an NVIDIA GeForce RTX 3070, 1440 × 900 at DPR 1 with a 1075 × 640 buffer.
2. Start a browser per build. In each of three new page contexts visit
   `/?xp-capture=1&xp-p=0.5&xp-labels=1&xp-cyto=0`. Wait for a canvas
   wider than 350 buffer pixels and `window.__xpCapture`. Repeat
   `waitSettled(1)` and `getMetrics()` until `glInfo.calls` is positive.
   Read `performance.now()` relative to navigation start.
3. Visit the seven rows above in order, then return to Cell Cutaway.
   Time each awaited `setState` with chapter, view, progress, labels and
   still mode, including its five frame waits. Wait 20 more frames outside
   that interval before recording counters. Save screenshots on run one.
   The last three rows of the timing table are revisits. Cache state
   outside each context can carry across runs. This measures local waits,
   without isolating network transfer, GPU time or steady frame rate.

### Interaction and failure checks

In Chrome, we inspected the table poses, Cell Translucent and oblique angles.
At 48% in Translation, changing views twice and returning from 91% showed
the chain on each Reveal visit. At 91% the five residues were free.
We checked distinct lysosome picks, repeated selection, Focus, Reset, orbit
during playback, Follow, automatic chapter handoff and backward seeks.
The desktop keyboard check covered the range control and visible focus.
At 390 × 844 with reduced motion emulated, the chapter selector and
captions fit. The illustrated view indicator now sits in the heading,
clear of the current event. Both sizes used the illustrated route.
These are desktop browser checks with a narrow viewport, without a
physical phone or a second GPU.

Simulated WebGL context loss removed the canvas. Three warned about
`WEBGL_lose_context` during teardown. Separately, injecting
a failure at initial contact-pass sizing in development left 59 direct
draws and disabled contact shading. Six observed resources emitted
disposal events after the fix, compared with zero before it.

## Visual overhaul benchmark (WP1–WP5) · 2026-12-17

Measured on Windows HeadlessChrome `159.0.8154.6` using ANGLE Direct3D 11 on `NVIDIA GeForce RTX 3070 (0x00002484)` against local `vite preview` of integrated build `bf61729ff701273abe6f9fe888faa46790db49e7` (WP1–WP4 + Task 5.1) compared with baseline `a9a4d5e920fd8054d516bc3ee3d94fecd337a5fe` (PR #19). Desktop ran at `1440 × 900` (`dpr: 1`, buffer `1046 × 640`) and mobile emulation at `390 × 844` (`deviceScaleFactor: 3` clamped to `dpr: 1.5`, buffer `534 × 781`), with `shadows.enabled = true`, `keyCastShadow = true`, and `live3d = true`.

### Steady-state GPU comparison by `aoMode` cohort

Each WP5 row records a 3 s steady-state foreground `requestAnimationFrame` sample (`180–181` intervals) plus `glInfo` and CDP heap on a fresh page for each cohort (`off`, `global`, and `translation`), matching baseline `aoMode` cohorts cleanly. RNA processing (`Ch2`) provides new steady-state rAF coverage absent from `a9a4d5e`.

| Pose and `aoMode` cohort             | Baseline FPS / p95 (`a9a4d5e`) | Revised FPS / p95 (`bf61729`) | Calls before → after | Triangles before → after | Heap MiB (`bf61729`) |
| ------------------------------------ | ------------------------------ | ----------------------------- | -------------------: | -----------------------: | -------------------: |
| Desktop Ch0 Cutaway (`off`, default) | 60.0 / 16.8 ms                 | 60.0 / 16.8 ms (max 16.8)     |              59 → 71 |        387,119 → 634,259 |                73.12 |
| Desktop Ch0 Cutaway (`global`)       | 60.0 / 16.7 ms                 | 60.0 / 16.8 ms (max 16.8)     |            116 → 140 |      714,759 → 1,209,039 |                52.94 |
| Desktop Ch1 Reveal (`off`)           | —                              | 60.0 / 16.8 ms (p50 16.7)     |               — → 37 |              — → 230,488 |                29.85 |
| Desktop Ch1 Reveal (`global`)        | 59.67 / 16.8 ms                | 60.0 / 16.8 ms (p50 16.7)     |              47 → 77 |        279,708 → 427,288 |                20.83 |
| Desktop Ch2 Lariat (`off`, new)      | —                              | 60.0 / 16.8 ms (p50 16.7)     |               — → 24 |               — → 50,784 |                26.56 |
| Desktop Ch2 Lariat (`global`, new)   | —                              | 60.0 / 16.8 ms (max 16.8)     |               — → 52 |              — → 101,572 |                31.17 |
| Desktop Ch3 Emerge (`off`)           | —                              | 60.0 / 16.8 ms (p50 16.7)     |               — → 37 |              — → 198,248 |                48.63 |
| Desktop Ch3 Emerge (`global`)        | 60.0 / 16.8 ms                 | 60.0 / 16.8 ms (p50 16.7)     |              46 → 78 |        211,916 → 396,500 |                61.06 |
| Desktop Ch4 Reveal (`off`)           | —                              | 60.0 / 16.8 ms (max 16.8)     |               — → 36 |              — → 118,220 |                73.61 |
| Desktop Ch4 Reveal (`global`)        | 60.0 / 16.8 ms                 | 60.0 / 16.8 ms (max 16.8)     |              43 → 75 |        127,864 → 231,944 |                32.01 |
| Desktop Ch4 Overview (`translation`) | 60.0 / 16.7 ms                 | 60.0 / 16.8 ms (max 16.8)     |              38 → 72 |        112,764 → 225,524 |                47.41 |
| Mobile Ch0 Cutaway (`off`)           | —                              | 60.0 / 16.8 ms (p50 16.7)     |               — → 70 |              — → 632,879 |                32.59 |
| Mobile Ch0 Cutaway (`global`)        | 60.0 / 16.8 ms                 | 60.0 / 16.8 ms (max 16.8)     |            116 → 138 |      714,759 → 1,206,279 |                43.77 |

Selective `PCFShadowMap` casting (`shadow=true`, `keyCastShadow=true`) adds caster draw calls and shadow-pass triangles in `off` and `global` modes while keeping all 13 desktop and mobile cohorts pinned at **60.0 fps** and **p95 <= 16.8 ms** (`58 fps` / `16.8 ms` gates met across all five chapters). Warm chapter revisits at `aoMode="off"` across `Cell → Transcription → Processing → Export → Translation → Cell` settled at `71` calls / `634,259` triangles / `52` programs / `72` geometries / `11` textures on return to `Cell`.

### Warm two-direction AO toggle

On a desktop `Cell Cutaway` canvas (`1440 × 900`) booted with `?xp-ao=off`:

- First-ever `off → global` enable (initial GTAO composer mount and shader compile inside `setState` 5-frame wait): `416.4 ms` (`aoActive: true`, `140` calls; isolated pre-warm run `6,014.1 ms`).
- Warm `global → off`: **`81.3–86.0 ms`** (`aoActive: false`, `70–71` calls).
- Warm `off → global`: **`83.4 ms`** (`aoActive: true`, `138` calls).

Warm toggles in both directions match the 5-frame (~`83.3 ms`) `waitSettled` harness budget (`<= 300 ms`).

### 39-view cohort-pinned baseline comparison & negative controls

All 39 captures matching `.superpowers/sdd/2026-12-15-visual-overhaul/baseline/README.md` passed pre-comparison `rendering.*` cohort assertions on `getMetrics()`:

- Baseline-global 3D poses (19 desktop, 3 UI, 5 mobile 3D): pinned `?xp-ao=global` (`lighting: "studio"`, `legacyBaseline: false`, `palette: "task02"`, `aoMode: "global"`).
- `desktop-cmp-ch0-ao-off.png`, `desktop-cmp-ch4-ao-off.png`: pinned `?xp-ao=off` (`aoMode: "off"`, `aoActive: false`).
- `desktop-cmp-ch0-light-prev.png`: pinned `?xp-env=previous&xp-ao=global` (`lighting: "previous"`, `legacyBaseline: false`, `aoMode: "global"`).
- `desktop-cmp-ch0-pal-prev.png`, `desktop-cmp-ch4-pal-prev.png`: pinned `?xp-palette=previous&xp-ao=global` (`palette: "previous"`, `aoMode: "global"`).
- `desktop-fallback-ch0..ch4.png`, `mobile-fallback-ch0.png`: `?xp-fallback=1&xp-still=1` (no AO path).
- **Pre-comparison negative controls:** Running `desktop-ch0-cutaway-p50` at `?xp-ao=off` failed the `aoMode: "global"` check; running `desktop-cmp-ch0-light-prev` with `?xp-light=baseline` (`legacyBaseline: true`) or default `studio` lighting failed the `lighting === "previous"` / `legacyBaseline === false` check; running `pal-prev` with default `task02` failed the `palette === "previous"` check prior to screenshot capture.

Side-by-side inspection confirmed shadows inside the cell cutaway, sculpted Pol II clamp/groove relief in Transcription, clear Ch2 label separation (`Spliceosome` / `U2 snRNP` / `Intron`), smooth beveled nuclear envelope seams in Ch3, elimination of the Ch4 60S rectangular silhouette artifact with legible copper-amber peptide bonds, unclipped `CodonStrip` + `About` dev-tool gating, and phase-reactive high-contrast SVG fallback diagrams across all 5 chapters.

### Live interaction sequence & retained limitations

Running `Start journey` → canvas drag orbit (`Follow` disengaged, `aria-pressed="false"`) → select `Nucleus` → `Focus structure` (`camera: [-4.157, 1.458, 12.851]`) → `#xp-progress` scrub (`350`) → `ArrowRight` (`351`) → `Escape` (selection cleared) → `]` (Ch2) → `[` (Ch1) → `/lesson/missing/chapter/` entry + reload (`HTTP 200`, `Page not found` visible) completed with **0 console errors** and **0 page errors**. React Three Fiber `9.8.2` continues to emit the upstream `THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.` console warning once per WebGL mount, and narrow mobile emulation remains workstation-based rather than physical handset hardware.

## Overhaul benchmark · 2026-12-18

All seven poses met the 58 fps and 16.8 ms p95 targets on the RTX 3070.
Cell Cutaway stayed below 75 calls and 650,000 triangles at both widths.
The earlier December 17 table records the comparison cohort for the version
on main at `f361d7c`.

| Scene                | Progress |  FPS | p95 ms | Calls | Triangles | Geometries / textures / programs |
| -------------------- | -------: | ---: | -----: | ----: | --------: | -------------------------------: |
| Cell Cutaway         |     0.50 | 60.0 |   16.7 |    66 |   470,473 |                      40 / 9 / 25 |
| Transcription Reveal |     0.58 | 60.0 |   16.7 |    24 |   137,040 |                       9 / 5 / 11 |
| RNA processing       |     0.35 | 60.0 |   16.7 |    24 |    50,776 |                       6 / 5 / 11 |
| Nuclear export       |     0.52 | 60.0 |   16.7 |    21 |   108,004 |                      15 / 3 / 11 |
| Translation Overview |     0.48 | 60.0 |   16.7 |    34 |   119,240 |                       7 / 5 / 15 |
| Translation Reveal   |     0.48 | 60.0 |   16.7 |    36 |   140,900 |                       8 / 5 / 18 |
| Mobile Cell Cutaway  |     0.50 | 60.0 |   16.7 |    66 |   470,473 |                      40 / 9 / 25 |

With key-light shadows off in Cell and Nuclear export, the desktop samples
used 5 and 16 fewer calls respectively than the earlier default cohorts.
These totals include the geometry changes. Translation Reveal submitted
22,680 more triangles for the revised anatomy at the same 36 calls.
The comparison uses the playheads listed here. Differences across poses
cannot isolate the cost of a single effect.

To reproduce, serve the production build with Vite preview. Use a fresh
foreground page for each row in headless Chromium 159.0.8154.6 on Windows,
with ANGLE Direct3D 11 on the NVIDIA GeForce RTX 3070. Desktop used
1440 × 900 at DPR 1 (1046 × 640 buffer). Mobile used an emulated
390 × 844 at device scale 3, capped to DPR 1.5 (534 × 781 buffer).
Open `/?xp-capture=1&xp-ao=off&xp-labels=1&xp-cyto=0` with `xp-ch`,
`xp-p` and `xp-view` set to the row (`b` for Reveal, `a` otherwise).

Leave playback paused with ambient motion enabled. After canvas readiness
and a three-second warmup, sample foreground animation callbacks for three
seconds (180–181 intervals), using the percentile calculation above.
Read `window.__xpCapture.getMetrics()` and confirm live 3D, inactive AO,
the requested pose and shadow flags. Each row is a single sample.
Callback intervals do not measure GPU execution time or physical phone
performance. The SwiftShader smoke run checks rendering separately.
