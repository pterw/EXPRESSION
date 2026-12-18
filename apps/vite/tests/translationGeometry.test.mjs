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
    // The codon bead tops are at y = 0.1 on the strand axis (z = 0 in the tRNA rig).
    ray.set(origin.set(x, 0.1, 0), up)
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

// Given the real tRNA mesh, sample its two arm axes and every vertex in moving 60S coordinates.
test("The tRNA elbow turns across the cleft without piercing the large subunit", (t) => {
  const { trnaGeometry, trnaPose, largeField, largeOffset } = trnaGeo
  const geo = trnaGeometry()
  t.after(() => geo.dispose())
  const pos = geo.attributes.position
  const v = new THREE.Vector3()
  const near = (x, y, z) => {
    const target = new THREE.Vector3(x, y, z)
    const center = new THREE.Vector3()
    let count = 0
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i)
      // Wider than the thickest arm radius (0.14 at the elbow), so surface vertices surround each axis point.
      if (v.distanceTo(target) < 0.2) {
        center.add(v)
        count++
      }
    }
    assert.ok(count > 0, `missing arm at ${target.toArray()}`)
    return center.divideScalar(count)
  }
  const elbow = near(-0.18, 1.22, 0.43)
  const angle = THREE.MathUtils.radToDeg(
    near(0, 0.32, 0)
      .sub(elbow)
      .angleTo(near(0.2, 1.46, -0.08).sub(elbow))
  )
  assert.ok(angle >= 75 && angle <= 110, `elbow ${angle}`)
  const base = new THREE.Vector3()
  for (const p of [0.2, 0.27, 0.32, 0.48, 0.61, 0.68, 0.85]) {
    const offset = largeOffset(p, new THREE.Vector3())
    let min = Infinity
    for (let j = 0; j < 5; j++) {
      const scale = trnaPose(j, p, base)
      if (!scale) continue
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).multiplyScalar(scale).add(base).sub(offset)
        min = Math.min(min, largeField(v.x, v.y, v.z))
      }
    }
    assert.ok(Number.isFinite(min) && min >= 0.025, `60S gap at ${p}: ${min}`)
  }
})

// Given the finished 60S mesh, the dorsal opening must be deeper and darker than its rim.
test("The exit vestibule has a recessed dark wall and a clear peptide path", (t) => {
  const geo = trnaGeo.largeGeometry().translate(0.25, 1.35, -0.4)
  t.after(() => geo.dispose())
  const { position, color } = geo.attributes
  let rim = -Infinity,
    floor = Infinity,
    outer = 0,
    inner = 0,
    n = 0,
    k = 0
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    const r = Math.hypot(position.getX(i) - 0.3, position.getZ(i) + 0.5)
    const lum = 0.2126 * color.getX(i) + 0.7152 * color.getY(i) + 0.0722 * color.getZ(i)
    if (y > 1.75 && r < 0.32) {
      floor = Math.min(floor, y)
      inner += lum
      n++
    }
    if (y > 2 && r > 0.58 && r < 0.95) {
      rim = Math.max(rim, y)
      outer += lum
      k++
    }
  }
  assert.ok(n > 0 && k > 0 && rim - floor >= 0.35, `vestibule depth ${rim - floor}`)
  assert.ok(inner / n < (0.5 * outer) / k, `wall ${inner / n} outside ${outer / k}`)
  const ray = new THREE.Raycaster(
    new THREE.Vector3(0.3, 3, -0.5),
    new THREE.Vector3(0, -1, 0),
    0,
    1.4
  )
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  t.after(() => material.dispose())
  assert.equal(ray.intersectObject(new THREE.Mesh(geo, material)).length, 0)
})

// Given UAA in the A site, eRF1 spans recognition, shoulder and catalytic sites without entering either subunit.
test("Stop recognition reaches UAA and the transfer pocket with one pivot", (t) => {
  const { erf1Geometry, smallGeometry, largeField } = trnaGeo
  const factor = erf1Geometry(),
    small = smallGeometry()
  t.after(() => {
    factor.dispose()
    small.dispose()
  })
  small.computeBoundingBox()
  const targets = [
    [0.66, 0.16, 0.16],
    [0.38, 1.48, -0.18],
    [0.96, 0.86, 0.28],
  ].map((a) => new THREE.Vector3(...a))
  const gaps = [Infinity, Infinity, Infinity]
  const v = new THREE.Vector3()
  let clearance = Infinity
  for (let i = 0; i < factor.attributes.position.count; i++) {
    v.fromBufferAttribute(factor.attributes.position, i)
    targets.forEach((p, j) => {
      gaps[j] = Math.min(gaps[j], p.distanceTo(v))
    })
    clearance = Math.min(
      clearance,
      largeField(v.x, v.y, v.z),
      v.y - (small.boundingBox.max.y - 0.65)
    )
  }
  assert.ok(
    gaps.every((gap, j) => gap < [0.055, 0.065, 0.18][j]),
    gaps.join(",")
  )
  assert.ok(clearance >= 0.025, `factor clearance ${clearance}`)
})

// Given a rotated cap, only the six upstream nucleotides compress before AUG.
test("Loading leaves a bridged cap gap and preserves coding and downstream spacing", async (t) => {
  const { ntX, CAP_AT_LOAD, SCAN_CODONS, CAP_GAP, UTR_BEAD_R } = trnaGeo
  for (const [q, x] of [
    [-6, -1.105],
    [-5, -0.96],
    [-1, -0.38],
    [0, -0.2],
    [1, 0],
    [2, 0.2],
    [3, 0.46],
    [17, 3.5],
    [18, 3.76],
    [19, 3.96],
  ])
    assert.ok(Math.abs(ntX(q) - x) < 1e-6, `base ${q}`)
  assert.ok(Math.abs(CAP_AT_LOAD + 0.3) < 1e-6 && Math.abs(SCAN_CODONS * 0.66 - 0.96) < 1e-6)
  const { capDomeGeometry } = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
  const cap = capDomeGeometry()
  t.after(() => cap.dispose())
  cap.computeBoundingBox()
  const gap = CAP_GAP + cap.boundingBox.min.x - UTR_BEAD_R
  assert.ok(gap >= 0.002 && gap <= 0.025, `gap ${gap}`)
})

// Given either RNA palette, highlighted bases stay distinct while links retain RNA colour.
test("Base cues are distinct from the backbone in both palettes", async (t) => {
  const { BASE_HIGHLIGHT_COLORS: colors, codingMaterials } = trnaGeo
  const { PALETTE_TASK02, PALETTE_PREVIOUS } = await server.ssrLoadModule(
    `${expr}/three/visuals.ts`
  )
  assert.equal(colors.U, "#D55E00")
  for (const {
    molecular: { rna },
  } of [PALETTE_TASK02, PALETTE_PREVIOUS]) {
    const { coding, codingLink } = codingMaterials(rna)
    t.after(() => {
      coding.dispose()
      codingLink.dispose()
    })
    const base = new THREE.Color(rna)
    assert.ok(
      coding.emissive.equals(base) && coding.sheen === 0 && coding.color.getHex() === 0xffffff
    )
    assert.ok(codingLink.color.equals(base) && codingLink !== coding)
    const rgb = (c) => new THREE.Vector3().fromArray(c.clone().convertLinearToSRGB().toArray())
    for (const key of "AUCG") {
      const col = new THREE.Color(colors[key])
      assert.ok(rgb(col).distanceTo(rgb(base)) >= 0.38)
      assert.ok(rgb(col.multiplyScalar(1.16)).clampScalar(0, 1).distanceTo(rgb(base)) >= 0.35)
    }
  }
})

// Given reused instance colours, seek across pairing, movement and unseating in both directions.
test("Only paired sense codons light, and UAA stays dark through release", () => {
  const weights = trnaGeo.codingBaseHighlightWeights
  const out = new Float32Array(18).fill(1)
  const cases = [
    [0.1, []],
    [0.1699, []],
    [0.17, [0]],
    [0.1701, [0]],
    [0.28, [0, 1]],
    [0.33, [1]],
    [0.48, [2, 3]],
    [0.69, [4]],
    [0.8549, [4]],
    [0.8551, []],
    [0.88, []],
    [0.92, []],
  ]
  for (const [p, active] of [...cases, ...cases.toReversed()]) {
    const w = weights(p, out)
    assert.equal(w.length, 18)
    assert.deepEqual(w, weights(p))
    for (let i = 0; i < 18; i++) {
      assert.ok(w[i] >= 0 && w[i] <= 1)
      assert.equal(w[i] > 0, active.includes(Math.floor(i / 3)), `p=${p} base=${i}`)
    }
  }
  assert.ok(weights(0.31)[0] > 0 && weights(0.31)[0] < 1)
  assert.ok(weights(0.85)[12] > 0 && weights(0.85)[12] < 1)
})

test("Ribosome focus stays central while its pin clears the emerging chain", async () => {
  const { FOCUS_SPECS } = await server.ssrLoadModule(`${expr}/labels.ts`)
  const pin = new THREE.Vector3(...trnaGeo.TL_RIBOSOME_ANCHOR)
  const { labelPosition } = trnaGeo.computePeptideFrame(0.48)
  assert.ok(pin.distanceTo(labelPosition) >= 1.2)
  const released = trnaGeo.computePeptideFrame(0.92)
  const middle = released.residues[2].position
  assert.ok(released.labelPosition.distanceTo(middle) < 0.3)
  assert.ok(released.labelPosition.y > middle.y)
  const focus = pin.add(new THREE.Vector3(...FOCUS_SPECS["tl.ribosome"].offset))
  assert.ok(focus.distanceTo(new THREE.Vector3(0.15, 0.8, -0.1)) < 1e-6)
  assert.ok(focus.distanceTo(new THREE.Vector3(...trnaGeo.TL_RIBOSOME_FOCUS_CENTER)) < 1e-6)
})
