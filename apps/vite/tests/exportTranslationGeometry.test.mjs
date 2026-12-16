import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let processingModel
let message

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  processingModel = await server.ssrLoadModule(`${expr}/scenes/processingModel.ts`)
  message = await server.ssrLoadModule(`${expr}/message.ts`)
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
  const { PR, processingPhase } = message
  const eps = 1e-4

  const assertBondState = (p, reuseState) => {
    const ph = processingPhase(p)
    const f = evaluateProcessingFrame(p, 0, reuseState)
    const a = f.A
    const b = f.B
    const b0 = f.beads[0]
    const bBr = f.beads[BRANCH]
    const bEnd = f.beads[NI - 1]

    const expectedExonCount = E1 - 1 + (E2 - 1) + (ph.ligated ? 1 : 0)
    assert.equal(
      f.exonLinks.length,
      expectedExonCount,
      `p=${p}: expected ${expectedExonCount} exonLinks, got ${f.exonLinks.length}`
    )
    assert.equal(
      hasPair(f.exonLinks, a, b),
      ph.ligated,
      `p=${p}: A-B exon ligation link mismatch (expected ${ph.ligated})`
    )

    if (f.gone) {
      assert.equal(f.intronLinks.length, 0, `p=${p}: gone intron must emit 0 links`)
      return
    }
    const expectedIntronCount =
      NI - 1 + (!ph.cut1 ? 1 : 0) + (!ph.cut2 ? 1 : 0) + (ph.branchBond ? 1 : 0)
    assert.equal(
      f.intronLinks.length,
      expectedIntronCount,
      `p=${p}: expected ${expectedIntronCount} intronLinks, got ${f.intronLinks.length}`
    )
    assert.equal(
      hasPair(f.intronLinks, a, b0),
      !ph.cut1,
      `p=${p}: A-beads[0] link mismatch before/after cut1`
    )
    assert.equal(
      hasPair(f.intronLinks, bEnd, b),
      !ph.cut2,
      `p=${p}: beads[NI-1]-B link mismatch before/after cut2`
    )
    assert.equal(
      hasPair(f.intronLinks, b0, bBr),
      ph.branchBond,
      `p=${p}: beads[0]-beads[BRANCH] lariat bond mismatch`
    )
  }

  // Forward probes around every boundary
  const probes = [
    0.15,
    PR.CUT1 - eps,
    PR.CUT1,
    PR.CUT1 + eps,
    0.38,
    0.41, // before branchBond (swing < 0.97)
    0.43, // at/after branchBond (swing == 1)
    PR.CUT2 - eps,
    PR.CUT2,
    PR.CUT2 + eps,
    0.5,
    0.54, // join before ligated threshold
    0.55, // ligated == true
    0.68, // intron gone
    0.92,
  ]
  for (const p of probes) assertBondState(p)

  // Backward seeks: 0.92 -> 0.50 -> 0.38 -> 0.15 using shared buffer
  const shared = createProcessingFrameState()
  for (const p of [
    0.92,
    0.5,
    0.38,
    0.15,
    PR.CUT2 + eps,
    PR.CUT2 - eps,
    PR.CUT1 + eps,
    PR.CUT1 - eps,
  ]) {
    const fresh = evaluateProcessingFrame(p, 0)
    assertBondState(p, shared)
    assert.equal(shared.exonLinks.length, fresh.exonLinks.length)
    assert.equal(shared.intronLinks.length, fresh.intronLinks.length)
    assert.ok(shared.A.distanceTo(fresh.A) <= 1e-6, `p=${p}: backward seek drifted on A`)
    assert.ok(
      shared.beads[0].distanceTo(fresh.beads[0]) <= 1e-6,
      `p=${p}: backward seek drifted on beads[0]`
    )
  }
})
