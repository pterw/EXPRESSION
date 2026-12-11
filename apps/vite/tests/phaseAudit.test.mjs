import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createServer } from "vite"

const EPS = 1e-6

let server
let message
let timeline

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  message = await server.ssrLoadModule("/client/components/expression/message.ts")
  timeline = await server.ssrLoadModule("/client/components/expression/timeline.ts")
})

after(() => server?.close())

/**
 * Boundary rows: [name, boundary p, observe(p), expected pre, at, post].
 * Each row is a first-principles contract: the boundary is derived from the
 * TX/PR/export/TL table (the source of truth), not from the implementation,
 * so a retuned table value moves the expected switch with it. The test
 * asserts observable behavior just before, at, and just after the boundary
 * (both scrub directions). A row is vacuous if pre === post.
 */
function boundaryRows(m, t) {
  const tx = (k) => (p) => m.txPhase(p)[k]
  const pr = (k) => (p) => m.processingPhase(p)[k]
  const ex = m.exportPhaseId
  const tl = (k) => (p) => t.tlPhase(p)[k]
  const { TL } = t
  const cycles = Array.from({ length: TL.CYCLES }, (_, i) => i + 1)
  const transferMidpoint = (TL.CYCLE_LEN * (TL.TRANSFER[0] + TL.TRANSFER[1])) / 2
  return [
    // These two pin the phase id to the bounds of the open animation.
    ["TX open start id", m.TX.ASSEMBLE_END - 0.01, tx("id"), "assemble", "open", "open"],
    ["TX open end id", m.TX.START + 0.02, tx("id"), "open", "elongate", "elongate"],
    ["TX.START copying", m.TX.START, tx("copying"), false, false, true],
    ["TX.ELONG_END copying", m.TX.ELONG_END, tx("copying"), true, false, false],
    ["TX.CONT[0] copying", m.TX.CONT[0], tx("copying"), false, false, true],
    ["TX.CONT[1] copying", m.TX.CONT[1], tx("copying"), true, false, false],
    ["TX.CAP[0] id", m.TX.CAP[0], tx("id"), "elongate", "cap", "cap"],
    ["TX.CAP[1] id", m.TX.CAP[1], tx("id"), "cap", "elongate", "elongate"],
    ["TX.CLEAVE id", m.TX.CLEAVE, tx("id"), "elongate", "release", "release"],
    ["TX.CLEAVE cleaved", m.TX.CLEAVE, tx("cleaved"), false, true, true],
    // Rule 3: terminate = "polymerase runs on briefly..." so the id hands
    // off at continuation onset (TX.CONT[0]), not at release-motion end.
    ["TX.CONT[0] id", m.TX.CONT[0], tx("id"), "release", "terminate", "terminate"],
    // Rule 3: DNA re-anneals during Pol II lift and is fully closed just
    // before hold (close starts at lift, ends at HOLD - 0.01).
    ["TX.LIFT[0] DNA fully open", m.TX.LIFT[0], (p) => m.txPhase(p).open === 1, true, true, false],
    [
      "TX.HOLD-0.01 DNA fully closed",
      m.TX.HOLD - 0.01,
      (p) => m.txPhase(p).open === 0,
      false,
      true,
      true,
    ],
    ["TX.HOLD id", m.TX.HOLD, tx("id"), "terminate", "hold", "hold"],
    ["PR.RECOGNITION id", m.PR.RECOGNITION, pr("id"), "intact", "recognition", "recognition"],
    ["PR.ACTIVATION id", m.PR.ACTIVATION, pr("id"), "recognition", "activation", "activation"],
    ["PR.REACTION1 id", m.PR.REACTION1, pr("id"), "activation", "reaction1", "reaction1"],
    ["PR.CUT1 cut1", m.PR.CUT1, pr("cut1"), false, true, true],
    ["PR.REACTION2 id", m.PR.REACTION2, pr("id"), "reaction1", "reaction2", "reaction2"],
    ["PR.CUT2 cut2", m.PR.CUT2, pr("cut2"), false, true, true],
    ["PR.DEPARTURE id", m.PR.DEPARTURE, pr("id"), "reaction2", "departure", "departure"],
    ["PR.POLYA id", m.PR.POLYA, pr("id"), "departure", "polyA", "polyA"],
    ["PR.RECRUIT id", m.PR.RECRUIT, pr("id"), "polyA", "recruitment", "recruitment"],
    ["PR.MATURE id", m.PR.MATURE, pr("id"), "recruitment", "mature", "mature"],
    ["EXPORT enter", m.exportEventP("enter"), ex, "basket", "channel", "channel"],
    ["EXPORT emerge", m.exportEventP("emerge"), ex, "channel", "emerge", "emerge"],
    ["EXPORT release", m.exportEventP("release"), ex, "emerge", "release", "release"],
    ["EXPORT free", m.exportEventP("free"), ex, "release", "free", "free"],
    ["TL free message", TL.LOAD[0], tl("id"), "free", "load", "load"],
    ["TL Met arrives", TL.LOAD[0], tl("residues"), 0, 0, 1],
    ["TL scan starts", TL.SCAN[0], tl("id"), "load", "scan", "scan"],
    ["TL AUG in P site", TL.SCAN[1], tl("pSite"), -1, 0, 0],
    ["TL large subunit joins", TL.JOIN[0], tl("id"), "scan", "join", "join"],
    ["TL A site forms", TL.JOIN[1], tl("aSite"), -1, 1, 1],
    ["TL first cycle starts", TL.CYCLE_START, tl("id"), "join", "arrive", "arrive"],
    // Rounding through seg/ease decides the exact cycle boundary and unseat midpoint samples.
    ...cycles.flatMap((k) => {
      const start = TL.CYCLE_START + (k - 1) * TL.CYCLE_LEN
      return [
        [
          `TL cycle ${k} bond starts`,
          start + TL.ARRIVE[1] * TL.CYCLE_LEN,
          tl("id"),
          "arrive",
          undefined,
          "bond",
        ],
        [`TL transfer ${k} bonds`, start + transferMidpoint, tl("residues"), k, undefined, k + 1],
        [
          `TL cycle ${k} move starts`,
          start + TL.TRANSFER[1] * TL.CYCLE_LEN,
          tl("id"),
          "bond",
          undefined,
          "move",
        ],
      ]
    }),
    ["TL stop codon", TL.CYCLE_START + TL.CYCLES * TL.CYCLE_LEN, tl("id"), "move", "stop", "stop"],
    ["TL chain release starts", TL.RELEASE[0], tl("id"), "stop", "release", "release"],
    [
      "TL chain released",
      TL.RELEASE[0],
      tl("holder"),
      { kind: "trna", codon: 4 },
      { kind: "released" },
      { kind: "released" },
    ],
    ["TL release factor leaves", TL.PRESENT[0], tl("id"), "release", "release", "drift"],
    ["TL subunits separate", TL.SPLIT[0], tl("id"), "drift", "separate", "separate"],
    ["TL ribosome leaves codons", (TL.SPLIT[0] + TL.SPLIT[1]) / 2, tl("pSite"), 4, undefined, -1],
    ["TL final state", TL.SPLIT[1], tl("id"), "separate", "done", "done"],
  ]
}

test("the phase audit reports no failures", () => {
  assert.deepEqual(message.runPhaseAudit(), [])
})

test("each table boundary switches to the documented phase", () => {
  for (const [name, b, observe, pre, at, post] of boundaryRows(message, timeline)) {
    const cases = [
      [b - EPS, pre],
      [b, at],
      [b + EPS, post],
    ]
    assert.notDeepEqual(pre, post, `${name}: the row must describe a change`)
    for (const [p, expected] of cases) {
      if (expected === undefined) continue
      assert.deepEqual(observe(p), expected, `${name} at p=${p}`)
    }
  }
})
