// Shared by the SVG and WebGL views. Keep the illustrated path independent of Three.js.
import {
  CODONS,
  seg,
  smooth,
  tlArrive,
  tlInitArrive,
  tlMove,
  tlPhase,
  tlTerminalExit,
} from "./timeline"

export const NT = CODONS.filter((c) => c.aa !== "Stop").length
export const NCODING = CODONS.length * 3
export const BASE_HIGHLIGHT_COLORS = {
  A: "#56B4E9",
  U: "#D55E00",
  C: "#009E73",
  G: "#CC79A7",
} as const

/** A triplet moves with its tRNA. Fade the outgoing P pair as it moves to E.
 * Release factor recognition never lights a triplet. */
export function codingBaseHighlightWeights(
  p: number,
  out: Float32Array = new Float32Array(NCODING)
) {
  out.fill(0)
  const phase = tlPhase(p)
  if (phase.pSite < 0) return out
  for (let j = 0; j < NT; j++) {
    const arrived = j === 0 ? tlInitArrive(p) : tlArrive(j, p)
    const leaving = Math.max(tlMove(j + 1, p), tlTerminalExit(j, p))
    out.fill(smooth(seg(arrived, 0.85, 1)) * (1 - leaving), 3 * j, 3 * j + 3)
  }
  return out
}
