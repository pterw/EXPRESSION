import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import * as THREE from "three"
import { createServer } from "vite"

const expr = "/client/components/expression"

let server
let aoMod

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  aoMod = await server.ssrLoadModule(`${expr}/three/AOComposer.tsx`)
})

after(() => server?.close())

/**
 * Given: meshes spanning opaque PBR, transparent surfaces, back-side halos,
 *        unlit basic materials, userData.noAO opt-outs, and active clipping planes.
 * When: excludedFromGBuffer evaluates each object.
 * Then: opaque unclipped physical surfaces stay included (false) while translucent,
 *       back-side, basic, clipped, or opted-out meshes are excluded (true).
 */
test("excludedFromGBuffer filters transparent, basic, back-side, clipped, and noAO meshes", (t) => {
  const geo = new THREE.BoxGeometry(1, 1, 1)
  const opaqueMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff })
  const transMat = new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.45 })
  const backMat = new THREE.MeshPhysicalMaterial({ side: THREE.BackSide })
  const basicMat = new THREE.MeshBasicMaterial({ color: 0xff0000 })
  const clippedMat = new THREE.MeshPhysicalMaterial({
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)],
  })
  const noColorMat = new THREE.MeshPhysicalMaterial({ colorWrite: false })

  t.after(() => {
    geo.dispose()
    opaqueMat.dispose()
    transMat.dispose()
    backMat.dispose()
    basicMat.dispose()
    clippedMat.dispose()
    noColorMat.dispose()
  })

  const makeMesh = (mat, noAO = false) => {
    const m = new THREE.Mesh(geo, mat)
    if (noAO) m.userData.noAO = true
    return m
  }

  const cases = [
    {
      name: "opaque MeshPhysicalMaterial stays in G-buffer",
      obj: makeMesh(opaqueMat),
      expected: false,
    },
    { name: "transparent material is excluded", obj: makeMesh(transMat), expected: true },
    { name: "BackSide material is excluded", obj: makeMesh(backMat), expected: true },
    { name: "MeshBasicMaterial is excluded", obj: makeMesh(basicMat), expected: true },
    { name: "userData.noAO is excluded", obj: makeMesh(opaqueMat, true), expected: true },
    { name: "clipped material is excluded", obj: makeMesh(clippedMat), expected: true },
    { name: "colorWrite=false material is excluded", obj: makeMesh(noColorMat), expected: true },
    { name: "material-less Object3D is not excluded", obj: new THREE.Group(), expected: false },
  ]

  for (const c of cases) {
    assert.equal(aoMod.excludedFromGBuffer(c.obj), c.expected, c.name)
  }
})
