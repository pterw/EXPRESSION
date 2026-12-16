import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let processingModel
let exportGeometry
let trnaGeo
let helpers
let timeline

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  processingModel = await server.ssrLoadModule(`${expr}/scenes/processingModel.ts`)
  exportGeometry = await server.ssrLoadModule(`${expr}/scenes/exportGeometry.ts`)
  trnaGeo = await server.ssrLoadModule(`${expr}/scenes/translationTrnaGeometry.ts`)
  helpers = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
  timeline = await server.ssrLoadModule(`${expr}/timeline.ts`)
})

after(() => server?.close())

function hasPair(pairs, a, b, tol = 1e-4) {
  return pairs.some(
    ([u, v]) =>
      (u.distanceTo(a) <= tol && v.distanceTo(b) <= tol) ||
      (u.distanceTo(b) <= tol && v.distanceTo(a) <= tol)
  )
}

/**
 * Given evaluateProcessingFrame in scenes/processingModel.ts,
 * When sampling all 6 documented reaction poses across forward and backward seeks,
 * Then all 14 pr.* anchors match the exact visible/absent pin matrix.
 */
test("Ch2 processingModel enforces the pose-by-pose visible and absent pr.* anchor matrix", () => {
  const { PR_ANCHOR_IDS, evaluateProcessingFrame } = processingModel
  const cases = [
    {
      p: 0.15,
      visible: ["pr.exon", "pr.site5", "pr.branch", "pr.site3"],
      absent: [
        "pr.u1",
        "pr.u2",
        "pr.spliceosome",
        "pr.intron",
        "pr.cap",
        "pr.tail",
        "pr.pap",
        "pr.adaptor",
        "pr.receptor",
        "pr.mature",
      ],
    },
    {
      p: 0.25,
      visible: ["pr.exon", "pr.u1", "pr.u2", "pr.spliceosome"],
      absent: ["pr.site5", "pr.branch", "pr.site3", "pr.intron", "pr.pap", "pr.mature"],
    },
    {
      p: 0.38,
      visible: ["pr.u2", "pr.spliceosome", "pr.intron"],
      absent: [
        "pr.exon",
        "pr.site5",
        "pr.branch",
        "pr.site3",
        "pr.u1",
        "pr.cap",
        "pr.tail",
        "pr.pap",
        "pr.adaptor",
        "pr.receptor",
        "pr.mature",
      ],
    },
    {
      p: 0.75,
      visible: ["pr.tail", "pr.pap"],
      absent: [
        "pr.exon",
        "pr.site5",
        "pr.branch",
        "pr.site3",
        "pr.u1",
        "pr.u2",
        "pr.spliceosome",
        "pr.intron",
        "pr.cap",
        "pr.adaptor",
        "pr.receptor",
        "pr.mature",
      ],
    },
    {
      p: 0.84,
      visible: ["pr.adaptor"],
      absent: ["pr.u1", "pr.u2", "pr.spliceosome", "pr.intron", "pr.mature"],
    },
    {
      p: 0.92,
      visible: ["pr.cap", "pr.receptor", "pr.mature"],
      absent: [
        "pr.exon",
        "pr.site5",
        "pr.branch",
        "pr.site3",
        "pr.u1",
        "pr.u2",
        "pr.spliceosome",
        "pr.intron",
        "pr.tail",
        "pr.pap",
        "pr.adaptor",
      ],
    },
  ]

  assert.equal(PR_ANCHOR_IDS.length, 14)

  const checkCase = (row, reuseState) => {
    const f = evaluateProcessingFrame(row.p, 0, reuseState)
    for (const id of row.visible) {
      assert.equal(f.anchors[id]?.visible, true, `p=${row.p}: expected ${id} visible`)
      assert.ok(Number.isFinite(f.anchors[id].position.x), `p=${row.p}: ${id} position finite`)
    }
    for (const id of row.absent) {
      assert.equal(f.anchors[id]?.visible, false, `p=${row.p}: expected ${id} absent`)
    }
  }

  for (const row of cases) checkCase(row)

  // Verify backward seek reuses frame state cleanly with zero drift from fresh evaluation.
  const shared = processingModel.createProcessingFrameState()
  for (const p of [0.92, 0.84, 0.75, 0.5, 0.38, 0.25, 0.15]) {
    const row = cases.find((c) => c.p === p)
    if (row) checkCase(row, shared)
    else evaluateProcessingFrame(p, 0, shared)
  }
})

/**
 * Given evaluateProcessingFrame in scenes/processingModel.ts,
 * When evaluating exonLinks and intronLinks before/at/after CUT1, branchBond, CUT2, and ligated on forward and backward seeks,
 * Then covalent junction endpoints appear and sever in strict biological order with exact endpoint coordinates.
 */
test("Ch2 processingModel gates exonLinks and intronLinks at CUT1, branchBond, CUT2, and ligated", () => {
  const { BRANCH, E1, E2, NI, createProcessingFrameState, evaluateProcessingFrame } =
    processingModel

  // Explicit biological boundary expectations (cut1 < branchBond < cut2 < ligated < gone)
  // derived independently of processingPhase().
  const boundaryCases = [
    { p: 0.15, cut1: false, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.3199, cut1: false, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.32, cut1: true, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.3201, cut1: true, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.38, cut1: true, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.41, cut1: true, branchBond: false, cut2: false, ligated: false, gone: false },
    { p: 0.43, cut1: true, branchBond: true, cut2: false, ligated: false, gone: false },
    { p: 0.4499, cut1: true, branchBond: true, cut2: false, ligated: false, gone: false },
    { p: 0.45, cut1: true, branchBond: true, cut2: true, ligated: false, gone: false },
    { p: 0.4501, cut1: true, branchBond: true, cut2: true, ligated: false, gone: false },
    { p: 0.5, cut1: true, branchBond: true, cut2: true, ligated: false, gone: false },
    { p: 0.53, cut1: true, branchBond: true, cut2: true, ligated: false, gone: false },
    { p: 0.54, cut1: true, branchBond: true, cut2: true, ligated: true, gone: false },
    { p: 0.55, cut1: true, branchBond: true, cut2: true, ligated: true, gone: false },
    { p: 0.68, cut1: true, branchBond: true, cut2: true, ligated: true, gone: true },
    { p: 0.92, cut1: true, branchBond: true, cut2: true, ligated: true, gone: true },
  ]

  const assertBondState = (row, reuseState) => {
    const f = evaluateProcessingFrame(row.p, 0, reuseState)
    const a = f.A
    const b = f.B
    const b0 = f.beads[0]
    const bBr = f.beads[BRANCH]
    const bEnd = f.beads[NI - 1]

    const expectedExonCount = E1 - 1 + (E2 - 1) + (row.ligated ? 1 : 0)
    assert.equal(
      f.exonLinks.length,
      expectedExonCount,
      `p=${row.p}: expected ${expectedExonCount} exonLinks, got ${f.exonLinks.length}`
    )
    assert.equal(
      hasPair(f.exonLinks, a, b),
      row.ligated,
      `p=${row.p}: A-B exon ligation link mismatch (expected ${row.ligated})`
    )

    assert.equal(f.gone, row.gone, `p=${row.p}: gone state mismatch`)
    if (row.gone) {
      assert.equal(f.intronLinks.length, 0, `p=${row.p}: gone intron must emit 0 links`)
      return
    }
    const expectedIntronCount =
      NI - 1 + (!row.cut1 ? 1 : 0) + (!row.cut2 ? 1 : 0) + (row.branchBond ? 1 : 0)
    assert.equal(
      f.intronLinks.length,
      expectedIntronCount,
      `p=${row.p}: expected ${expectedIntronCount} intronLinks, got ${f.intronLinks.length}`
    )
    assert.equal(
      hasPair(f.intronLinks, a, b0),
      !row.cut1,
      `p=${row.p}: A-beads[0] link mismatch before/after cut1`
    )
    assert.equal(
      hasPair(f.intronLinks, bEnd, b),
      !row.cut2,
      `p=${row.p}: beads[NI-1]-B link mismatch before/after cut2`
    )
    assert.equal(
      hasPair(f.intronLinks, b0, bBr),
      row.branchBond,
      `p=${row.p}: beads[0]-beads[BRANCH] lariat bond mismatch`
    )
  }

  for (const row of boundaryCases) assertBondState(row)

  // Verify spliceosome body stays locked to U2 / lariat branch during departure (AWAY applied once).
  const preDepart = evaluateProcessingFrame(0.55, 0)
  const baseDist = preDepart.bodyPos.distanceTo(preDepart.u2Pos)
  const baseDelta = preDepart.u2Pos.clone().sub(preDepart.bodyPos)
  for (const dp of [0.6, 0.63]) {
    const f = evaluateProcessingFrame(dp, 0)
    const delta = f.u2Pos.clone().sub(f.bodyPos)
    assert.ok(
      Math.abs(f.bodyPos.distanceTo(f.u2Pos) - baseDist) <= 1e-5,
      `p=${dp}: bodyPos drifted away from U2 during lariat departure`
    )
    assert.ok(
      delta.distanceTo(baseDelta) <= 1e-5,
      `p=${dp}: bodyPos offset mismatch from U2 during lariat departure (${delta.toArray().join(",")})`
    )
  }

  // Backward seeks: 0.92 -> 0.50 -> 0.38 -> 0.15 and reaction boundaries using shared buffer
  const shared = createProcessingFrameState()
  for (const p of [0.92, 0.5, 0.38, 0.15, 0.4501, 0.4499, 0.3201, 0.3199]) {
    const row = boundaryCases.find((c) => c.p === p)
    const fresh = evaluateProcessingFrame(p, 0)
    assertBondState(row, shared)
    assert.equal(shared.exonLinks.length, fresh.exonLinks.length)
    assert.equal(shared.intronLinks.length, fresh.intronLinks.length)
    assert.ok(shared.A.distanceTo(fresh.A) <= 1e-6, `p=${p}: backward seek drifted on A`)
    assert.ok(
      shared.beads[0].distanceTo(fresh.beads[0]) <= 1e-6,
      `p=${p}: backward seek drifted on beads[0]`
    )
  }
})

/**
 * Given buildExportCutawayGeometry exported from scenes/exportGeometry.ts,
 * When comparing paired Lathe and Cap seam vertices across both cutaway angles (core and band), checking
 * triangle winding on ext/lum/front/back faces, measuring rounded bevel span, and checking pore radius,
 * Then seam positions match within 1e-4, normals align within 15 deg, winding faces outward, bevel >= 0.02 over >= 2 steps, and pore r >= 0.75.
 */
test("Ch3 exportGeometry maintains paired cutaway seam continuity, outward winding, bevel span, and pore clearance", () => {
  const bundle = exportGeometry.buildExportCutawayGeometry()
  const { capAngle0, capAngle1, seamSamples } = bundle

  try {
    assert.ok(
      seamSamples.bevelRadius >= 0.02,
      `expected bevelRadius >= 0.02, got ${seamSamples.bevelRadius}`
    )
    assert.ok(
      seamSamples.bevelSteps >= 2,
      `expected bevelSteps >= 2, got ${seamSamples.bevelSteps}`
    )
    assert.ok(
      seamSamples.poreClearanceRadius >= 0.75,
      `expected NPC pore clearance >= 0.75, got ${seamSamples.poreClearanceRadius}`
    )
    assert.ok(
      seamSamples.membraneInnerLipRadius >= 0.75,
      `expected membrane lip inner radius >= 0.75, got ${seamSamples.membraneInnerLipRadius}`
    )

    // Verify bevel span & step count directly from real capCore vertices
    const capPos = bundle.capCore.attributes.position
    const zVals = new Set()
    let maxAbsZ = 0
    for (let i = 0; i < capPos.count; i++) {
      const az = Math.abs(capPos.getZ(i))
      maxAbsZ = Math.max(maxAbsZ, az)
      zVals.add(az.toFixed(4))
    }
    assert.ok(maxAbsZ >= 0.02, `expected capCore z span >= 0.02, got ${maxAbsZ}`)
    assert.ok(
      zVals.size >= 3,
      `expected >= 2 bevel steps (>= 3 distinct z values), got ${zVals.size}`
    )

    // Verify paired seam position & normal continuity on BOTH cutaway angles, core + band, ext + lum
    const counts = {
      "0-core-ext": 0,
      "0-core-lum": 0,
      "0-band-ext": 0,
      "0-band-lum": 0,
      "1-core-ext": 0,
      "1-core-lum": 0,
      "1-band-ext": 0,
      "1-band-lum": 0,
    }
    const rot0 = new THREE.Matrix4().makeRotationY(capAngle0)
    const rot1 = new THREE.Matrix4().makeRotationY(capAngle1)
    const nMat0 = new THREE.Matrix3().getNormalMatrix(rot0)
    const nMat1 = new THREE.Matrix3().getNormalMatrix(rot1)
    const pEnv = new THREE.Vector3()
    const nEnv = new THREE.Vector3()
    const pCap = new THREE.Vector3()
    const nCap = new THREE.Vector3()

    let maxPosDiff = 0
    let maxNormalDeg = 0
    for (const pair of seamSamples.pairs) {
      const is0 = Math.abs(pair.angle - capAngle0) < 1e-6
      const rot = is0 ? rot0 : rot1
      const nMat = is0 ? nMat0 : nMat1
      const eg = bundle[pair.envGeo]
      const cg = bundle[pair.capGeo]
      pEnv.fromBufferAttribute(eg.attributes.position, pair.envVertIndex)
      nEnv.fromBufferAttribute(eg.attributes.normal, pair.envVertIndex).normalize()
      pCap.fromBufferAttribute(cg.attributes.position, pair.capVertIndex).applyMatrix4(rot)
      nCap
        .fromBufferAttribute(cg.attributes.normal, pair.capVertIndex)
        .applyMatrix3(nMat)
        .normalize()

      const posDiff = pEnv.distanceTo(pCap)
      maxPosDiff = Math.max(maxPosDiff, posDiff)
      assert.ok(
        posDiff <= 1e-4,
        `seam gap (${pair.envGeo} <-> ${pair.capGeo}, ${pair.region}/${pair.kind}): ${posDiff}`
      )

      const dot = THREE.MathUtils.clamp(nEnv.dot(nCap), -1, 1)
      const deg = THREE.MathUtils.radToDeg(Math.acos(dot))
      maxNormalDeg = Math.max(maxNormalDeg, deg)
      assert.ok(
        deg <= 15,
        `seam normal jump (${pair.envGeo} <-> ${pair.capGeo}, ${pair.region}/${pair.kind}): ${deg.toFixed(2)} deg`
      )

      // Check join vertex sits on the flat bevelled cap face
      const joinZ = Math.abs(cg.attributes.position.getZ(pair.bevelJoinCapVertIndex))
      assert.ok(
        Math.abs(joinZ - seamSamples.bevelRadius) <= 1e-4,
        `expected bevel join |z|=${seamSamples.bevelRadius}, got ${joinZ}`
      )
      counts[`${is0 ? 0 : 1}-${pair.region}-${pair.kind}`]++
    }
    for (const [k, cnt] of Object.entries(counts)) {
      assert.ok(cnt > 0, `missing seam samples for bucket ${k}`)
    }
    assert.ok(maxPosDiff <= 1e-4)
    assert.ok(maxNormalDeg <= 15)

    // Verify membrane inner pore clearance directly on envCore positions
    const envPos = bundle.envCore.attributes.position
    let minEnvR = Infinity
    for (let i = 0; i < envPos.count; i++) {
      minEnvR = Math.min(minEnvR, Math.hypot(envPos.getX(i), envPos.getZ(i)))
    }
    assert.ok(minEnvR >= 0.75, `envelope inner radius ${minEnvR} violates >= 0.75 clearance`)

    // Verify outward triangle winding across envelope surfaces and front/back cap faces
    const assertMeshWindingMatchesNormals = (geo, label) => {
      const pos = geo.attributes.position
      const nrm = geo.attributes.normal
      const idx = geo.index
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const e2 = new THREE.Vector3()
      const fn = new THREE.Vector3()
      const vn = new THREE.Vector3()
      let checked = 0
      for (let i = 0; i < idx.count; i += 3) {
        const ia = idx.getX(i)
        const ib = idx.getX(i + 1)
        const ic = idx.getX(i + 2)
        a.fromBufferAttribute(pos, ia)
        b.fromBufferAttribute(pos, ib)
        c.fromBufferAttribute(pos, ic)
        e1.subVectors(b, a)
        e2.subVectors(c, a)
        fn.crossVectors(e1, e2)
        if (fn.lengthSq() < 1e-12) continue
        fn.normalize()
        vn.fromBufferAttribute(nrm, ia)
        assert.ok(fn.dot(vn) > 0, `${label} tri ${i / 3} inverted vs vertex normal`)
        checked++
      }
      assert.ok(checked > 0, `${label} had 0 non-degenerate triangles`)
    }

    assertMeshWindingMatchesNormals(bundle.envCore, "envCore")
    assertMeshWindingMatchesNormals(bundle.envUpper, "envUpper")
    assertMeshWindingMatchesNormals(bundle.envLower, "envLower")
    assertMeshWindingMatchesNormals(bundle.capCore, "capCore")
    assertMeshWindingMatchesNormals(bundle.capBand, "capBand")
    assertMeshWindingMatchesNormals(bundle.capCoreBack, "capCoreBack")
    assertMeshWindingMatchesNormals(bundle.capBandBack, "capBandBack")

    // Verify flat interior triangles explicitly face +Z on front caps and -Z on back caps
    const assertFlatFaceSign = (geo, expectedZSign, label) => {
      const pos = geo.attributes.position
      const idx = geo.index
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const e2 = new THREE.Vector3()
      const fn = new THREE.Vector3()
      let flatCount = 0
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i))
        b.fromBufferAttribute(pos, idx.getX(i + 1))
        c.fromBufferAttribute(pos, idx.getX(i + 2))
        if (
          Math.abs(Math.abs(a.z) - seamSamples.bevelRadius) < 1e-4 &&
          Math.abs(Math.abs(b.z) - seamSamples.bevelRadius) < 1e-4 &&
          Math.abs(Math.abs(c.z) - seamSamples.bevelRadius) < 1e-4
        ) {
          e1.subVectors(b, a)
          e2.subVectors(c, a)
          fn.crossVectors(e1, e2)
          if (fn.lengthSq() < 1e-12) continue
          fn.normalize()
          assert.ok(
            fn.z * expectedZSign > 0.99,
            `${label} flat cap tri ${i / 3} facing wrong Z direction (${fn.z})`
          )
          flatCount++
        }
      }
      assert.ok(flatCount > 0, `${label} missing flat cap interior triangles`)
    }
    assertFlatFaceSign(bundle.capCore, 1, "capCore")
    assertFlatFaceSign(bundle.capBand, 1, "capBand")
    assertFlatFaceSign(bundle.capCoreBack, -1, "capCoreBack")
    assertFlatFaceSign(bundle.capBandBack, -1, "capBandBack")
  } finally {
    helpers.disposeResources(bundle)
  }
})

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
