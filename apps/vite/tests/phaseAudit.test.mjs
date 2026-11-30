import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createServer } from "vite"

const EPS = 1e-6

let server
let message

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  message = await server.ssrLoadModule("/client/components/expression/message.ts")
})

after(() => server?.close())

/** Boundary rows: [name, boundary p, observe(p), expected pre, at, post]. */
function boundaryRows(m) {
  const tx = (k) => (p) => m.txPhase(p)[k]
  const pr = (k) => (p) => m.processingPhase(p)[k]
  const ex = m.exportPhaseId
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
  ]
}

test("the phase audit reports no failures", () => {
  assert.deepEqual(message.runPhaseAudit(), [])
})

test("each table boundary switches to the documented phase", () => {
  for (const [name, b, observe, pre, at, post] of boundaryRows(message)) {
    const cases = [
      [b - EPS, pre],
      [b, at],
      [b + EPS, post],
    ]
    assert.notDeepEqual(pre, post, `${name}: the row must describe a change`)
    for (const [p, expected] of cases) {
      assert.deepEqual(observe(p), expected, `${name} at p=${p}`)
    }
  }
})
