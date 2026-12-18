import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let txPolData

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  txPolData = await server.ssrLoadModule(`${expr}/scenes/transcriptionPolymeraseData.ts`)
})

after(() => server?.close())

/**
 * Given polClampWeight, polRevealAlpha, and fusedPolGeometry exported from pure transcriptionPolymeraseData.ts,
 * When sampling clamp weights across z and across low-front (y <= -1.04, z >= 0.52) vertices,
 * Then Reveal fade stays monotonically non-decreasing in z with zero y-band dropoff.
 */
test("Ch1 fusedPolGeometry aClamp follows pure z-only polClampWeight with zero y-band dropoff", () => {
  const zSamples = [-0.6, 0.0, 0.24, 0.32, 0.38, 0.45, 0.52, 0.85]
  let prevW = -1
  let prevAlpha = 2
  for (const z of zSamples) {
    const w = txPolData.polClampWeight(z)
    const a = txPolData.polRevealAlpha(z, 0.08)
    assert.ok(w >= prevW, `polClampWeight(${z}) must be non-decreasing`)
    assert.ok(a <= prevAlpha, `polRevealAlpha(${z}, 0.08) must be non-increasing`)
    prevW = w
    prevAlpha = a
  }
  assert.equal(txPolData.polClampWeight(0.24), 0)
  assert.equal(txPolData.polClampWeight(0.52), 1)
  assert.ok(txPolData.polRevealAlpha(0.52, 0.08) <= 0.09)

  const geo = txPolData.fusedPolGeometry()
  try {
    const pos = geo.getAttribute("position")
    const aClamp = geo.getAttribute("aClamp")
    assert.ok(pos && aClamp, "fusedPolGeometry must provide position and aClamp attributes")
    assert.equal(aClamp.count, pos.count)

    let lowFrontCount = 0
    let yLe0FrontCount = 0
    const lowZSamples = []
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const c = aClamp.getX(i)
      const expected = txPolData.polClampWeight(z)
      assert.ok(
        Math.abs(c - expected) <= 1e-6,
        `vertex ${i} (y=${y.toFixed(3)}, z=${z.toFixed(3)}) aClamp=${c} drifted from polClampWeight(z)=${expected}`
      )
      if (y <= 0 && z >= 0.52) {
        yLe0FrontCount++
        assert.ok(
          c >= 0.99,
          `front vertex with y<=0 (${y.toFixed(3)}, z=${z.toFixed(3)}) dropped below 0.99: ${c}`
        )
        assert.ok(
          txPolData.polRevealAlpha(z, 0.08) <= 0.09,
          `front reveal alpha must stay <= 0.09, got ${txPolData.polRevealAlpha(z, 0.08)}`
        )
      }
      if (y <= -1.04 && z >= 0.52) lowFrontCount++
      if (y <= -1.04) lowZSamples.push({ z, c })
    }
    assert.ok(yLe0FrontCount > 0, "expected y <= 0, z >= 0.52 vertices in fusedPolGeometry")
    assert.ok(lowFrontCount > 0, "expected low-front y <= -1.04, z >= 0.52 vertices")

    // Verify z-monotonicity across sorted low-y vertices directly from production BufferAttribute
    lowZSamples.sort((a, b) => a.z - b.z)
    for (let i = 1; i < lowZSamples.length; i++) {
      assert.ok(
        lowZSamples[i].c >= lowZSamples[i - 1].c - 1e-6,
        `low-y aClamp decreased with z: (${lowZSamples[i - 1].z} -> ${lowZSamples[i - 1].c}) then (${lowZSamples[i].z} -> ${lowZSamples[i].c})`
      )
    }
  } finally {
    geo.dispose()
  }
})
