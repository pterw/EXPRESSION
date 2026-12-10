import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createServer } from "vite"

const EPS = 1e-6

let server
let message
let timeline
let storeModule

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  message = await server.ssrLoadModule("/client/components/expression/message.ts")
  timeline = await server.ssrLoadModule("/client/components/expression/timeline.ts")
  storeModule = await server.ssrLoadModule("/client/components/expression/store.ts")
})

after(() => server?.close())

/** Contract rows: [name, boundary p, observe(p), expected before, at, and after]. */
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
    [
      "TX open start id",
      m.TX.ASSEMBLE_END - m.TX.OPEN_START_OFFSET,
      tx("id"),
      "assemble",
      "open",
      "open",
    ],
    ["TX open end id", m.TX.START + m.TX.OPEN_END_OFFSET, tx("id"), "open", "elongate", "elongate"],
    ["TX.START copying", m.TX.START, tx("copying"), false, false, true],
    ["TX.ELONG_END copying", m.TX.ELONG_END, tx("copying"), true, false, false],
    ["TX.CONT[0] copying", m.TX.CONT[0], tx("copying"), false, false, true],
    ["TX.CONT[1] copying", m.TX.CONT[1], tx("copying"), true, false, false],
    ["TX.CAP[0] id", m.TX.CAP[0], tx("id"), "elongate", "cap", "cap"],
    ["TX.CAP[1] id", m.TX.CAP[1], tx("id"), "cap", "elongate", "elongate"],
    ["TX.CLEAVE id", m.TX.CLEAVE, tx("id"), "elongate", "release", "release"],
    ["TX.CLEAVE cleaved", m.TX.CLEAVE, tx("cleaved"), false, true, true],
    ["TX.CONT[0] id", m.TX.CONT[0], tx("id"), "release", "terminate", "terminate"],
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

/**
 * Exercise progress through the playhead's scrub action, not just repeated direct phase calls.
 * Runs in O(n) time and space for n sampled progress values.
 */
function scrubSamples(points, observe) {
  const previousProgress = storeModule.store.getProgress()
  const samples = new Map()
  try {
    for (const p of points) {
      storeModule.actions.scrub(p)
      const progress = storeModule.store.getProgress()
      assert.equal(progress, p, `scrub should set progress to ${p}`)
      samples.set(p, observe(progress))
    }
    return samples
  } finally {
    storeModule.actions.scrub(previousProgress)
  }
}

test("the phase audit reports no failures", () => {
  assert.deepEqual(message.runPhaseAudit(), [])
})

test("each table boundary maps before, at, and after to its documented state", () => {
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

test("scrubbing across transcription boundaries gives the expected phase both ways", () => {
  for (const [name, b, observe, pre, at, post] of boundaryRows(message, timeline)) {
    if (!name.startsWith("TX ")) continue
    const forward = [b - EPS, b, b + EPS]
    const backward = [...forward].reverse()
    for (const [direction, points, expected] of [
      ["forward", forward, [pre, at, post]],
      ["backward", backward, [post, at, pre]],
    ]) {
      const samples = scrubSamples(points, observe)
      points.forEach((p, index) => {
        assert.equal(samples.get(p), expected[index], `${name} ${direction} at p=${p}`)
      })
    }
  }
})

test("transcription animation bounds follow TX anchors while scrubbing both ways", () => {
  const { TX } = message
  const checks = [
    {
      name: "DNA close",
      observe: (p) => message.txPhase(p).open,
      start: TX.LIFT[0],
      end: TX.LIFT[1] - TX.DNA_CLOSE_END_OFFSET,
      rising: false,
    },
    {
      name: "cap formation",
      observe: (p) => message.txPhase(p).cap,
      start: TX.CAP[0] + TX.CAP_FORM_START_OFFSET,
      end: TX.CAP[0] + TX.CAP_FORM_END_OFFSET,
      rising: true,
    },
  ]

  for (const { name, observe, start, end, rising } of checks) {
    const startSamples = [start - EPS, start, start + EPS]
    const endSamples = [end - EPS, end, end + EPS]
    for (const direction of [
      [...startSamples, ...endSamples],
      [...startSamples, ...endSamples].reverse(),
    ]) {
      const samples = scrubSamples(direction, observe)
      const [beforeStart, atStart, afterStart] = startSamples.map((p) => samples.get(p))
      const [beforeEnd, atEnd, afterEnd] = endSamples.map((p) => samples.get(p))
      assert.equal(beforeStart, atStart, `${name} starts at its lower bound`)
      assert.ok(
        rising ? afterStart > atStart : afterStart < atStart,
        `${name} begins changing just after its lower bound`
      )
      assert.ok(
        rising ? beforeEnd < atEnd : beforeEnd > atEnd,
        `${name} is still changing just before its upper bound`
      )
      assert.equal(atEnd, afterEnd, `${name} ends at its upper bound`)
    }
  }
})
