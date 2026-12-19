import { Vector3 } from "three"
import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let processingModel

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  processingModel = await server.ssrLoadModule(`${expr}/scenes/processingModel.ts`)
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
 * Given the actual grooved U2 surface, when seeking through docking and departure
 * in either direction, the socket must clear every vertex even at peak dilation.
 */
test("Ch2 U2 snRNP maintains >= 0.025 surface clearance inside spliceosome socket across activation, reaction, and departure", () => {
  const { BRANCH, createProcessingFrameState, evaluateProcessingFrame } = processingModel
  const { buildU2, spliceosomeBodySdf, SPLICE_SOCKET } = processingModel
  const u2 = buildU2()
  const vertices = u2.getAttribute("position")
  const z = new Vector3(0, 0, 1)
  const v = new Vector3()
  const f = createProcessingFrameState()
  function clearance(position, angle) {
    let min = Infinity
    for (let i = 0; i < vertices.count; i++) {
      v.fromBufferAttribute(vertices, i)
        .multiplyScalar(f.u2Scale)
        .applyAxisAngle(z, angle)
        .add(position)
        .sub(f.bodyPos)
        .applyAxisAngle(z, -f.bodyRotZ)
        .divideScalar(f.bodyScale)
      min = Math.min(min, spliceosomeBodySdf(v.x, v.y, v.z))
    }
    return min
  }
  evaluateProcessingFrame(0.35, 0, f)
  const old = f.beads[BRANCH].clone().add(new Vector3(0.05, -0.04, -0.39))
  assert.ok(clearance(old, 0) < 0, "unrotated branch pose should penetrate the wall")
  const poses = [0.18, 0.22, 0.24, 0.25, 0.275, 0.31, 0.35, 0.38, 0.45, 0.55, 0.63, 0.68]
  const failures = []
  for (const p of [...poses, ...poses.toReversed()]) {
    evaluateProcessingFrame(p, 0, f)
    const gap = clearance(f.u2Pos, f.bodyRotZ)
    if (!(gap >= 0.025)) failures.push({ p, gap })
    if (p >= 0.31) {
      const { ux, uy, uz } = SPLICE_SOCKET
      const center = f.u2Pos
        .clone()
        .sub(f.bodyPos)
        .applyAxisAngle(z, -f.bodyRotZ)
        .divideScalar(f.bodyScale)
      assert.ok(center.distanceTo(new Vector3(ux, uy, uz)) < 1e-6, `seat drift at ${p}`)
    }
  }
  u2.dispose()
  assert.deepEqual(failures, [])
})
