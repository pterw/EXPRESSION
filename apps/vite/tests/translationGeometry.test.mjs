import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let trnaGeo
let timeline

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  trnaGeo = await server.ssrLoadModule(`${expr}/scenes/translationTrnaGeometry.ts`)
  timeline = await server.ssrLoadModule(`${expr}/timeline.ts`)
})

after(() => server?.close())

/**
 * Given computePeptideFrame, PEPTIDE_BEAD_RADIUS, PEPTIDE_BOND_RADIUS, and releasedResiduePos from scenes/translationTrnaGeometry.ts,
 * When sampling Ch4 poses p=0.48, 0.68, 0.78, and 0.92 alongside CODONS from timeline.ts,
 * Then residue count/order (Met-Ala-Phe-Glu-Leu, UAA stop ignored), visible bead neck clearance, bond gating, and bond endpoints hold.
 */
test("Ch4 translationTrnaGeometry computePeptideFrame enforces peptide spacing, bond gating, and UAA stop across p=0.48, 0.68, 0.78, 0.92", () => {
  const {
    computePeptideFrame,
    PEPTIDE_BEAD_RADIUS,
    PEPTIDE_BOND_RADIUS,
    PRESENT_AT,
    PRESENT_DIR,
    PRESENT_SP,
    RES_SP,
    releasedResiduePos,
  } = trnaGeo
  const { CODONS } = timeline

  const aaOrder = CODONS.filter((c) => c.aa !== "Stop").map((c) => c.aa)
  assert.deepEqual(aaOrder, ["Met", "Ala", "Phe", "Glu", "Leu"])
  assert.equal(CODONS[CODONS.length - 1].codon, "UAA")
  assert.equal(CODONS[CODONS.length - 1].aa, "Stop")

  assert.equal(PEPTIDE_BEAD_RADIUS, 0.12)
  assert.equal(PEPTIDE_BOND_RADIUS, 0.038)
  assert.equal(RES_SP, 0.32)
  assert.ok(PEPTIDE_BOND_RADIUS < PEPTIDE_BEAD_RADIUS)

  const checkFrame = (p, minGap, expected) => {
    const frame = computePeptideFrame(p)
    assert.equal(frame.residues.length, aaOrder.length, `p=${p}: UAA must add no 6th residue`)
    assert.equal(frame.residuesCount, expected.residues)
    assert.deepEqual(frame.holder, expected.holder)
    if (expected.tau !== undefined) {
      assert.ok(Math.abs(frame.tau - expected.tau) <= 1e-4, `p=${p}: tau ${frame.tau}`)
    }
    if (expected.present !== undefined) {
      assert.ok(
        Math.abs(frame.present - expected.present) <= 0.01,
        `p=${p}: present ${frame.present}`
      )
    }

    const linkedCount = frame.bonds.filter((b) => b.linked).length
    assert.equal(linkedCount, expected.linkedBonds, `p=${p}: wrong linked bond count`)

    for (let r = 0; r < aaOrder.length; r++) {
      const res = frame.residues[r]
      assert.equal(res.radius, PEPTIDE_BEAD_RADIUS, `p=${p} res[${r}]: radius mismatch`)
      if (r < expected.residues) {
        assert.equal(res.visible, true, `p=${p} res[${r}]: expected visible`)
        assert.ok(
          Math.abs(res.scale - PEPTIDE_BEAD_RADIUS) <= 1e-6,
          `p=${p} res[${r}]: expected scale ${PEPTIDE_BEAD_RADIUS}, got ${res.scale}`
        )
      }
    }

    for (let r = 0; r < frame.bonds.length; r++) {
      const bond = frame.bonds[r]
      const shouldLink = r + 1 < expected.residues
      assert.equal(bond.linked, shouldLink, `p=${p} bond[${r}]: linked flag mismatch`)
      assert.equal(bond.radius, PEPTIDE_BOND_RADIUS)
      if (bond.linked) {
        const a = frame.residues[r].position
        const b = frame.residues[r + 1].position
        assert.ok(bond.a.distanceTo(a) <= 1e-4, `p=${p} bond[${r}].a endpoint drifted`)
        assert.ok(bond.b.distanceTo(b) <= 1e-4, `p=${p} bond[${r}].b endpoint drifted`)
        const neck = a.distanceTo(b) - 2 * PEPTIDE_BEAD_RADIUS
        assert.ok(
          neck >= minGap,
          `p=${p} bond[${r}] visible neck ${neck.toFixed(4)} below >= ${minGap}`
        )
      }
    }
    return frame
  }

  // 1. Tunnel bend & active transfer (p = 0.48)
  checkFrame(0.48, 0.06, {
    residues: 3,
    holder: { kind: "trna", codon: 3 },
    tau: 0.0625,
    linkedBonds: 2,
  })

  // 2. Pre-release (p = 0.68)
  checkFrame(0.68, 0.06, {
    residues: 5,
    holder: { kind: "trna", codon: 4 },
    linkedBonds: 4,
  })

  // 3. Drift (p = 0.78)
  checkFrame(0.78, 0.06, {
    residues: 5,
    holder: { kind: "released" },
    present: 0.315,
    linkedBonds: 4,
  })

  // 4. Settled release (p = 0.92) + alternating +/- 0.09 Y offset verification
  const settled = checkFrame(0.92, 0.08, {
    residues: 5,
    holder: { kind: "released" },
    present: 1,
    linkedBonds: 4,
  })
  const baseline = new THREE.Vector3()
  for (let r = 0; r < aaOrder.length; r++) {
    const expectedPos = releasedResiduePos(r)
    assert.ok(
      settled.residues[r].position.distanceTo(expectedPos) <= 1e-4,
      `p=0.92 res[${r}] settled position drifted from releasedResiduePos`
    )
    baseline.copy(PRESENT_AT).addScaledVector(PRESENT_DIR, (2 - r) * PRESENT_SP)
    const dy = settled.residues[r].position.y - baseline.y
    const expectedDy = r % 2 === 0 ? 0.09 : -0.09
    assert.ok(
      Math.abs(dy - expectedDy) <= 1e-4,
      `p=0.92 res[${r}] alternating Y offset expected ${expectedDy}, got ${dy}`
    )
  }
})

test("tRNA geometry provides three separate codon contacts and a peptide attachment", (t) => {
  const { trnaGeometry } = trnaGeo
  const geometry = trnaGeometry()
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  const mesh = new THREE.Mesh(geometry, material)
  t.after(() => {
    geometry.dispose()
    material.dispose()
  })

  // Probe just above the codon bead tops, below the connecting loop.
  const rays = [
    [-0.2, true],
    [-0.1, false],
    [0, true],
    [0.1, false],
    [0.2, true],
  ]
  const origin = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const ray = new THREE.Raycaster(origin, up, 0, 0.05)
  for (const [x, shouldHit] of rays) {
    ray.set(origin.set(x, 0.1, 0.1), up)
    assert.equal(ray.intersectObject(mesh, false).length > 0, shouldHit, `codon probe at x=${x}`)
  }

  // The attachment sphere is fixed in the rig's local coordinates.
  const aminoAcid = new THREE.Vector3(0.3, 1.52, -0.2)
  const point = new THREE.Vector3()
  const positions = geometry.getAttribute("position")
  let gapSquared = Infinity
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i)
    gapSquared = Math.min(gapSquared, point.distanceToSquared(aminoAcid))
  }
  assert.ok(gapSquared < 0.17 ** 2, "the CCA end must reach inside the attached amino-acid sphere")
})
