import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { FrontSide, Vector3 } from "three"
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
 * Given open strands and a polymerase moving continuously along DNA,
 * when RNA is sampled between nucleotide steps,
 * then the hybrid stays on template rungs and the active site clears the protein.
 */
test("RNA hybrid tracks the DNA grid through fractional steps and clears Pol II", () => {
  const { TX_HYBRID_GRID: grid, RNA_HYBRID_STUB_DIR, buildPolExitChannelCut, rnaPath } = txPolData
  const cut = buildPolExitChannelCut()
  assert.ok(cut(-1, 0.34, -0.32, 0.026111) >= 0.26, "active site inside protein")
  assert.ok(cut(-1, 0.34, -0.32, 0.5) < 0, "retain the clamp wall")
  for (const [x, i] of [
    [grid.ex0, 26],
    [grid.ex1, 57],
  ]) {
    assert.ok(Math.abs((x - grid.x0) / grid.sp - i) < 1e-10)
  }
  assert.equal(grid.sOffX, 2 * grid.sp)
  const b = new Vector3(0, -0.56, -0.04)
  const a = new Vector3(0, 0.88, 0.24)
  const pairing = b.clone().lerp(a, (-0.22 - b.y) / (a.y - b.y))
  assert.ok(Math.abs(grid.sZ - pairing.z) < 1e-4)
  assert.ok(RNA_HYBRID_STUB_DIR.dot(b.sub(a).normalize()) > 0.9999)
  for (const step of [12.1, 12.8, 31]) {
    const start = new Vector3(grid.ex0 + step * grid.sp + grid.sOffX, -0.22, grid.sZ)
    const pos = rnaPath((step - Math.floor(step) + 1) * grid.sp, start, new Vector3())
    assert.ok(Math.abs(pos.x - (-7.055 + (27 + Math.floor(step)) * 0.17)) < 1e-8)
  }
})

/**
 * Given polClampWeight, polRevealAlpha, and fusedPolGeometry exported from pure transcriptionPolymeraseData.ts,
 * When sampling clamp weights across z and across low-front (y <= -1.04, z >= 0.52) vertices,
 * Then Reveal fade stays monotonically non-decreasing in z with zero y-band dropoff.
 */
test("Ch1 fusedPolGeometry aClamp follows pure z-only polClampWeight with zero y-band dropoff", () => {
  const { TX_REVEAL_CLAMP_ALPHA: alpha, polRevealConfig } = txPolData
  assert.equal(polRevealConfig.side, FrontSide)
  assert.equal(polRevealConfig.castNucleicShadows, false)
  assert.ok(alpha >= 0.24 && alpha <= 0.28)
  const zSamples = [-0.6, 0.0, 0.24, 0.32, 0.38, 0.45, 0.52, 0.85]
  let prevW = -1
  let prevAlpha = 2
  for (const z of zSamples) {
    const w = txPolData.polClampWeight(z)
    const a = txPolData.polRevealAlpha(z, alpha)
    assert.ok(
      z > 0.24 && z <= 0.52 ? w > prevW : w >= prevW,
      `polClampWeight(${z}) must be non-decreasing`
    )
    assert.ok(a <= prevAlpha, `polRevealAlpha(${z}, alpha) must be non-increasing`)
    prevW = w
    prevAlpha = a
  }
  assert.equal(txPolData.polClampWeight(0.24), 0)
  assert.equal(txPolData.polClampWeight(0.52), 1)
  assert.ok(txPolData.polRevealAlpha(0.52, alpha) <= 0.28)

  const geo = txPolData.fusedPolGeometry()
  try {
    const pos = geo.getAttribute("position")
    const aClamp = geo.getAttribute("aClamp")
    assert.ok(pos && aClamp, "fusedPolGeometry must provide position and aClamp attributes")
    assert.equal(aClamp.count, pos.count)

    // A solid join has no front-facing interior to see through the glass.
    const backing = geo.getAttribute("aBacking")
    assert.ok(backing, "missing density behind the clamp")
    const probes = [
      [0.4, 1.22, true],
      [0.04, -1.28, true],
      [0.25, -0.32, false],
    ]
    for (const [x, y, solid] of probes) {
      let hits = 0
      for (let i = 0; i < pos.count; i++) {
        if (pos.getZ(i) < 0.65 || Math.hypot(pos.getX(i) - x, pos.getY(i) - y) > 0.085) continue
        hits++
        const density = backing.getX(i)
        assert.ok(solid ? density > 0.8 : density < 0.1, "wrong backing at " + [x, y, density])
      }
      assert.ok(hits > 0, "missing shield at " + [x, y])
    }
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
          txPolData.polRevealAlpha(z, alpha) <= 0.28,
          `front reveal alpha must stay <= 0.28, got ${txPolData.polRevealAlpha(z, alpha)}`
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
