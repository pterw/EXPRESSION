import assert from "node:assert/strict"
import test from "node:test"
import {
  BoxGeometry,
  Color,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Raycaster,
  Vector3,
} from "three"
import { createServer } from "vite"

test("publishes moved instance matrices and invalidates stale raycast bounds", async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  t.after(() => server.close())

  const { publishInstanceMatrices } = await server.ssrLoadModule(
    "/client/components/expression/three/instanceMatrices.ts"
  )

  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshBasicMaterial({ side: DoubleSide })
  const mesh = new InstancedMesh(geometry, material, 2)
  t.after(() => {
    mesh.dispose()
    material.dispose()
    geometry.dispose()
  })

  const matrix = new Matrix4()
  const setInstanceX = (index, x) => {
    mesh.setMatrixAt(index, matrix.makeTranslation(x, 0, 0))
  }
  const hitIdsAt = (x) => {
    const ray = new Raycaster(new Vector3(x + 0.11, 0.17, 5), new Vector3(0, 0, -1))
    return [...new Set(ray.intersectObject(mesh).map(({ instanceId }) => instanceId))]
  }

  setInstanceX(0, 0)
  setInstanceX(1, 3)
  mesh.updateMatrixWorld()
  mesh.setColorAt(0, new Color("red"))

  assert.deepEqual(hitIdsAt(0), [0])
  assert.deepEqual(hitIdsAt(3), [1])
  for (const [from, to] of [
    [0, 10],
    [10, 0],
    [0, -10],
  ]) {
    setInstanceX(0, to)
    assert.deepEqual(hitIdsAt(to), [], `stale bounds at ${from} should miss ${to}`)

    const matrixVersion = mesh.instanceMatrix.version
    const colorVersion = mesh.instanceColor.version
    publishInstanceMatrices(mesh)

    assert.equal(mesh.instanceMatrix.version, matrixVersion + 1)
    assert.equal(mesh.instanceColor.version, colorVersion)
    assert.equal(mesh.boundingSphere, null)
    assert.deepEqual(hitIdsAt(to), [0])
    assert.notEqual(mesh.boundingSphere, null)
    assert.deepEqual(hitIdsAt(from), [])
    assert.deepEqual(hitIdsAt(3), [1])
  }
})
