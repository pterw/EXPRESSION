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

- Upgraded React Router from `react-router-dom` 6.30.6 to `react-router` 7.18.7 to resolve route-matching security advisories.
- Switching from Overview to Reveal in Translation now exposes the peptide through the ribosome, including after a backward seek.
- The cell and molecular chapters build faster and draw fewer triangles. Sculpted recesses and clearer edge lighting distinguish the machinery from the message.
- Stage labels, the color key and event captions are easier to distinguish from camera instructions.
- The 3D viewer now uses React 19, React Three Fiber 9 and Three.js r187.
- Tighter camera framing gives RNA processing and translation more room on stage.
- Static builds can run from a clean checkout.
- The README explains the lesson, its visual design, and how to run and verify the app.
- The README wordmark, CI status badge, and deployment documentation reflect the live Vercel deployment and `DESIGN.md` typography.
