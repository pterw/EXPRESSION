# Changelog

This file tracks changes to EXPRESSION.

## [Unreleased]

### Added

- An interactive five-chapter journey from gene to protein, with procedural 3D scenes, guided playback, and an illustrated fallback.
- Contributor guidance, a review agent, issue forms, and pull request checks for the workspace.
- A repository wordmark and MIT license.
- A README link and badge for the live site at https://xpression-lab.vercel.app/.
- A favicon set (`favicon.ico`, `icon.svg`, `apple-touch-icon.png`) and Open Graph social preview image (`og-image.png`) aligned with `DESIGN.md`.

### Changed

- Cell Cutaway now shows mitochondrial folds interlocking from both sides of the inner membrane, branching smooth ER, and a Golgi stack that grades from small cupped cis sacs to a flat, budding trans face. Switching to Translucent keeps the organelle shells visible.
- RNA aligns with its DNA template in Transcription, and each new nucleotide pairs with its template base as it arrives. U2 stays seated as the spliceosome turns, and export carriers follow the message around the pore without twisting.
- Translation shows compact L-shaped tRNAs whose anticodons sit on their codons, a peptide exit tunnel and a distinct release factor. Both views distinguish the 5′ untranslated region from AUG and highlight the three bases of each paired codon. The illustrated peptide moves clear of the large subunit on release.
- The guided journey's cell preview closes in further and settles on the ribosome sooner.
- The pore and filament labels in Nuclear export and the ribosome and chain labels in Translation can now appear together on small screens.
- Rebuilt the illustrated fallback view (`?xp-fallback=1`) with high-contrast, phase-reactive SVG schematics across all five chapters, driven by shared progress and semantic palettes.
- Grounded 3D scenes with selective `PCFShadowMap` shadows, biological material presets with Fresnel rim highlights, sculpted Pol II active-site and cutaway envelope geometry, unified Ch2 splicing kinematics, clean Ch4 60S Reveal interior shading, and legible copper-amber peptide bonds, while defaulting contact shading off outside review mode.
- Fixed context-panel scrolling for the Ch4 codon strip, mobile HUD edge spacing, and `#xp-progress` keyboard shortcuts (`Escape`, `[`, `]`).
- Refined `README.md`, added `docs/adr/0001-procedural-deterministic-rendering.md`, published an architecture review report, and recorded RTX 3070 WP1–WP5 performance metrics in `docs/rendering-performance.md`.
- Upgraded React Router from `react-router-dom` 6.30.6 to `react-router` 7.18.7 to resolve route-matching security advisories.
- Switching from Overview to Reveal in Translation now exposes the peptide through the ribosome, including after a backward seek.
- The cell and molecular chapters build faster and draw fewer triangles. Sculpted recesses and clearer edge lighting distinguish the machinery from the message.
- Stage labels, the color key and event captions are easier to distinguish from camera instructions.
- The 3D viewer now uses React 19, React Three Fiber 9 and Three.js r187.
- Tighter camera framing gives RNA processing and translation more room on stage.
- Static builds can run from a clean checkout.
- The README explains the lesson, its visual design, and how to run and verify the app.
- The README wordmark, CI status badge, and deployment documentation reflect the live Vercel deployment and `DESIGN.md` typography.
