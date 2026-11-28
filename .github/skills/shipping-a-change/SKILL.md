---
name: shipping-a-change
description: Register or change a chapter, adjust phase timing, wire a selectable structure, or verify a cross-file change before opening an EXPRESSION pull request.
---

# Shipping a change

Read the [core business logic](../../../AGENTS.md#core-business-logic) and [maintenance matrix](../../../AGENTS.md#maintenance-matrix).

## Register or change a chapter

1. Under `apps/vite/client/components/expression/`, define the chapter metadata, duration, views, and hotspot IDs in `chapters.ts`.
2. Implement the scene in `scenes/` and mount it at the matching index in `StageCanvas.tsx`. Keep `SceneDirector.tsx` presets, `three/visuals.ts` looks, and `IllustratedView.tsx` in chapter order.
3. Register the caption case in `sceneEvents.ts` and the guided camera shot in `message.ts`. Check index-based consumers in the maintenance matrix when reordering the journey.
4. For a new or changed hotspot, register its resolver in the owning scene. Use the same ID in `chapters.ts` and verify picking, labels, and Focus for separate instances of that type.
5. Open the chapter through the dock and mobile selector. Play through the handoff, then seek across a changed boundary in both directions. Use `?xp-fallback=1` to check the illustrated view.

## Check changes that cross modules

Use the maintenance matrix in `AGENTS.md` to find the other consumers to check. For timing work, run `pnpm --filter @vibe/app-vite dev`, open the app, and check the browser console for `[EXPRESSION] phase audit: all checks passed`. Compare the scene and caption at fixed progress values. For routing or hosting work, use the production preview and reload the affected URL directly.

## Done

Follow [Done means](../../../AGENTS.md#done-means) for the current commands. Include the observed result and reproduction details in the pull request.
