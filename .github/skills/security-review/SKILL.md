---
name: security-review
description: Review changes to EXPRESSION's Vite development host or its URL-controlled capture and rendering settings.
---

# Security review

- Start normal Vite development and verification on loopback. Use an explicit trusted-host allowlist when exposing the dev server to a network.
- `apps/vite/client/components/expression/three/capture.ts` and `lookPreview.ts` parse untrusted URL parameters into viewer state. Keep capture chapter and progress values bounded, require finite coordinates in camera vectors, and restrict options to their supported values. Keep these parameters confined to local rendering state.
- After editing either parser, exercise a normal URL and malformed capture values such as `?xp-p=invalid&xp-cam=1,2` in the browser. Check that invalid fields fall back safely and that a valid capture still selects the requested frame.
