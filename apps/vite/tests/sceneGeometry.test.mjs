import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createServer } from "vite"

const scenes = "/client/components/expression/scenes"

let server
let er

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  er = await server.ssrLoadModule(`${scenes}/cellEr.ts`)
})

after(() => server?.close())

test("the ER track clamps to distinct inner and outer cisternae", () => {
  // These local-space anchors are the two authored ends of the track.
  // Copy scalars immediately because erPath reuses its sample object.
  const cases = [
    { u: -0.2, radius: 1.56, angle: 1.75 },
    { u: 0, radius: 1.56, angle: 1.75 },
    { u: 1, radius: 2.16, angle: 1.95 },
    { u: 1.2, radius: 2.16, angle: 1.95 },
  ]
  const radii = []
  for (const { u, radius, angle } of cases) {
    const { R, a } = er.erPath(u)
    assert.ok(Math.abs(R - radius) < 1e-6, `radius at u=${u}: ${R}`)
    assert.ok(Math.abs(a - angle) < 1e-6, `angle at u=${u}: ${a}`)
    radii.push(R)
  }
  assert.ok(radii[0] < radii.at(-1), "inner and outer track ends must differ")
})

test("the ER sheet tapers at the longitudinal tip and both side edges", () => {
  const nearTip = 0.995
  assert.ok(er.erProfile(nearTip, 0.5) > 0, "the center still has thickness before the tip")
  for (const [u, v] of [
    [nearTip, 0],
    [nearTip, 1],
    [1, 0],
    [1, 0.5],
    [1, 1],
  ]) {
    const thickness = er.erProfile(u, v)
    assert.ok(Math.abs(thickness) < 1e-6, `expected a closed edge at (${u}, ${v}): ${thickness}`)
  }
})
