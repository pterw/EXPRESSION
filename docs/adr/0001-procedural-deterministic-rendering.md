# Procedural WebGL scenes driven by deterministic progress

Status: accepted

EXPRESSION generates all five molecular scenes procedurally from TypeScript geometry and `onBeforeCompile` shader extensions instead of bundled glTF assets, and evaluates every instructional pose, caption, and codon readout purely from a chapter's normalized `progress` in `[0, 1]`. Selective `PCFShadowMap` shadows highlight key biological forms, while post-processing ambient occlusion (`aoMode`) defaults to `off` to preserve frame-budget headroom on integrated and software GPUs.

## Considered Options

- **Bundled static glTF meshes and `AnimationMixer` timelines:** Simpler per-asset authoring, at the cost of large binary payloads, coarse topology tuning, and imperative playback state that drifts between forward play and backward scrubbing.
- **Always-on screen-space ambient occlusion:** Stronger crevice contrast by default, at the cost of extra geometry-buffer and blur passes exceeding the frame budget on software WebGL and mobile GPUs.

## Consequences

- Scene state remains identical at any `progress` reached forward or backward and stays parity-locked with the illustrated SVG fallback.
- Scene visual tuning lives directly in geometry builders and shader extensions (`surfaceFinish`, `softScatter`, Fresnel rims), keeping initial load client-only and small while relying on browser smoke and Node geometry checks instead of glTF inspectors.
