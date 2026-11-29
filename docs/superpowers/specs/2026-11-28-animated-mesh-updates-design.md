# Publish animated mesh updates together

## Intent

Make it harder to reintroduce stale picking bounds when changing animated instance matrices. The four molecular chapters already request a GPU upload and invalidate the cached bounding sphere after selected matrix batches. Keep their behavior and put both operations behind one shared call.

## Approaches

- **Selected: publish each changed mesh once per batch.** A shared operation replaces the existing upload-and-invalidate pairs. Each scene retains its pose calculations, scratch objects, and batching.
- **Audit and change additional pickable meshes.** This could address missed invalidation on other animated geometry. The transcription pairing stubs and processing splice markers are candidates for a separate investigation. A missed click on those meshes has not been reproduced.
- **Wrap every matrix write.** This would move ownership of the matrix loops and scratch objects into a new interface. It would increase the frame-loop footprint for a refactor whose invariant can be enforced once after each existing batch.

## Behavior and scope

- Add `publishInstanceMatrices(mesh: InstancedMesh): void` in `apps/vite/client/components/expression/three/instanceMatrices.ts`.
- After the scene finishes an existing matrix batch, the operation marks `mesh.instanceMatrix.needsUpdate` and clears `mesh.boundingSphere`. Three.js recomputes the sphere when it next needs it. The operation accepts one already-resolved mesh, allocates no objects, and performs no eager bounds computation.
- Replace the existing paired updates for 27 meshes across transcription (11), RNA processing (7), nuclear export (4), and translation (5). Keep each call inside the existing guards and at the same point relative to matrix writes and other work.
- Preserve poses, colors and their upload timing, visibility, culling flags, selection, progress, and both view modes. Leave upload-only sites, static cell meshes, and geometry-level bounds alone.

## Verification

- Use the installed Three.js and the existing Vite tooling. The focused regression test must prove that a ray hits the correct instance after forward and backward motion beyond cached bounds, misses the vacated position, and preserves the identity of a second instance on the same mesh. Verify the matrix upload is marked and bounds are left for lazy recomputation. Run the test locally and from CI.
- Check that each migrated scene still responds to a direct pick on the same animated structure at matched playhead positions. Compare to the baseline in a real browser. Check both views where available, backward seeking, and console errors.
- Run the workspace verification commands in `AGENTS.md`. Add no dependencies.

## Implementation handoff

The implementation plan will group changes into independently reviewable commits. Each task will list its files, checks, and commit command. The execution agent can use any tools that satisfy the checks. Preserve unrelated working-tree files. Implementation is reserved for a fresh session.
