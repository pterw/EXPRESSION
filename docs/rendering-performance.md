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
