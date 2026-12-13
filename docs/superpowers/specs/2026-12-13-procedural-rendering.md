# Procedural rendering and lesson readability

## What learners must see

EXPRESSION follows one illustrative message from DNA to a five-residue product.
The cell is a preview. Transcription, processing, export and translation then
show the mechanism. Faster navigation is useful only if the same position on
the timeline still explains the same event. Preserve all seven instructional
rules and the interaction rules in [AGENTS.md](../../../AGENTS.md). In particular
keep cap polarity, intron removal, receptor order, AUG scanning, the UAA stop,
release before separation, the terminal hold and the illustrated route.
Keep the timeline, captions, codon strip, camera cues and identity model intact.

- In the cutaway and translucent cell retain distinct membrane edges, open
  nuclear pores, ER folds and their attached ribosomes, six Golgi sacs,
  mitochondrial folds, cytoskeleton toggle and free message. Keep the small
  two-part ribosomes distinct from the featured pair.
- Preserve the open transcription bubble, clamp and exit channel in Reveal.
  Exons and intron must be distinguishable against the machinery. Keep the
  processing loop and cut ends readable and the export channel open through
  the basket from either side. In translation show separate subunits, three
  anticodon contacts and the peptide in the tunnel during Reveal.
- Give large machinery a sculpted appearance with darker recesses, broad lit
  shoulders and fine relief that stays fixed to the moving surface. Use the
  existing studio rig, surface finish and semantic palette. Keep the backdrop
  quiet enough to separate out thin teal strands, amber message and pale chain.
  Avoid extra rendering passes, clipped white surfaces, hard specular flicker
  or faceted near-field shapes.
- Distinguish the current event from camera instructions, improve projected
  label contrast and keep the legend readable. Keep the focus ring, full
  caption, accessible names and view controls on desktop and narrow screens.
  The model and overlays must fit together at 1440 × 900 and 390 × 844.
  Keep navigation and captions usable after WebGL failure.

## Cost and compatibility contract

Use Node.js 24 and pnpm 9.15.0. Move the app and shared UI to React and React
DOM 19.3.1 with compatible types, Fiber 9.8.2, drei 10.7.9 and Three.js r187
(0.187.0 with matching types). Preserve the client-only production build,
first-visit mounting, cumulative resource ownership and the DPR budget.
Keep local geometry generation deterministic. No remote assets, new service,
per-frame remeshing, new quality switch or reduction in instructional content.

Current CPU costs include repeated sparse lattice lookups and 27 field
evaluations per projected vertex on the ordinary three-iteration path.
Keep sampling local to the padded primitives, preserve smooth union order and
post-cuts, and limit a regular signed-distance sphere to the padded lattice
plus at most eight extra evaluations per emitted vertex. Retain smooth unit
normals and outward faces. For a radius 0.51 sphere at spacing 0.08 require
radial error below 0.001, including across negative grid coordinates.
Use indexed geometry for repeated small spheres, at most 200 faces each
with less than 3% inward deviation at face centers. Retain raycasting,
instance transforms and every sampling position on the message.

## How to compare

Use a production preview on the same host, browser, GPU and viewport. Take
three fresh page contexts per build. Record median navigation start to first
positive capture counters and elapsed time for the first setState call into
each subsequent chapter, including its five animation frames. These are
end-to-end proxies. Do not infer GPU time, steady FPS or download speed.
Use 1440 × 900, DPR 1, default contact shading active, labels on, cytoskeleton
off, still poses. Visit 0a at .50, 1a at .42, 2a and 3a at .50, 4a at .48,
then 1b and 4b at their matching positions, then 0a again. Check 0b separately.
Capture calls, triangles and retained resources after settling.

Against main 218805d, lower median Cell readiness and the sum of the four
first-switch medians by at least 25% each. Reduce submitted triangles at all
seven sampled poses, by at least 20% in Cell and Transcription, with no extra
draw calls. Investigate individual regressions. Keep the same viewport, AO,
DPR and subjects. Report actual timings and variation, including regressions.

## Evidence and references

- [React upgrade](https://react.dev/blog/2024/04/25/react-19-upgrade-guide)
  and [Fiber migration](https://r3f.docs.pmnd.rs/tutorials/v9-migration-guide)
  guide the paired runtime, ref and type changes.
- [Three.js migration notes](https://github.com/mrdoob/three.js/wiki/Migration-Guide)
  inform checks for shader, color and postprocessing compatibility.
- [Fiber performance guidance](https://r3f.docs.pmnd.rs/advanced/pitfalls)
  supports stable geometry and avoiding costly remounts.
- [Existing measurements](../../rendering-performance.md) distinguish scene
  construction, submission counts and actual display rate.
