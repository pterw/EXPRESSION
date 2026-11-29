import type { InstancedMesh } from "three"

export function publishInstanceMatrices(mesh: InstancedMesh): void {
  mesh.instanceMatrix.needsUpdate = true
  mesh.boundingSphere = null
}
