import { Quaternion, Vector3, type Object3D } from "three"

// Curated 3D anchors and their DOM label elements, keyed by hotspot / label id.
export const anchors = new Map<string, Object3D>()
export const labelEls = new Map<string, HTMLElement>()

const anchorCbs = new Map<string, (o: Object3D | null) => void>()
export function anchorRef(id: string) {
  let cb = anchorCbs.get(id)
  if (!cb) {
    cb = (o) => {
      if (o) anchors.set(id, o)
      else anchors.delete(id)
    }
    anchorCbs.set(id, cb)
  }
  return cb
}

const elCbs = new Map<string, (el: HTMLElement | null) => void>()
export function labelElRef(id: string) {
  let cb = elCbs.get(id)
  if (!cb) {
    cb = (el) => {
      if (el) labelEls.set(id, el)
      else labelEls.delete(id)
    }
    elCbs.set(id, cb)
  }
  return cb
}

export function worldVisible(o: Object3D) {
  let x: Object3D | null = o
  while (x) {
    if (!x.visible) return false
    x = x.parent
  }
  return true
}

/* ---------- selectable targets (type id + optional instance key) ---------- */

export interface Target {
  /** Centre of the structure in world space (read from live transforms). */
  getWorldPosition(out: Vector3): Vector3
  /** Point where the label pin sits. */
  getLabelPosition?(out: Vector3): Vector3
  isVisible(): boolean
  /** Optional geometry visibility for Focus structure when a label pin is hidden to avoid clutter. */
  canFocus?(): boolean
  focusRadius: number
}

interface AnchorFocusSpec {
  radius: number
  /** Offset from the label pin anchor to the structure's true 3D centre (in the anchor's world orientation). */
  offset?: [number, number, number]
}

/**
 * Per-structure focus framing specs for anchor-based targets in Chapters 02–05.
 * Separates true geometry centre & tight focus radius from lifted label-pin placement.
 */
export const FOCUS_SPECS: Readonly<Record<string, AnchorFocusSpec>> = {
  // Chapter 02 — Transcription
  "tx.pol": { radius: 1.35, offset: [-0.3, -1.7, 0.6] },
  "tx.dna": { radius: 1.15, offset: [0, -0.65, -0.1] },
  "tx.rna": { radius: 0.85, offset: [0, -0.15, 0] },
  "tx.cap": { radius: 0.38, offset: [0, -0.2, 0] },
  // Chapter 03 — RNA processing
  "pr.exon": { radius: 0.95, offset: [0, -0.1, 0] },
  "pr.spliceosome": { radius: 1.05, offset: [0.3, -0.64, -0.05] },
  "pr.u1": { radius: 0.45, offset: [0, -0.25, 0] },
  "pr.u2": { radius: 0.48, offset: [0, -0.27, 0] },
  "pr.intron": { radius: 0.85, offset: [0, -0.085, 0] },
  "pr.mature": { radius: 1.35, offset: [-1.4, -0.2, 0] },
  "pr.cap": { radius: 0.38, offset: [0, -0.16, 0] },
  "pr.tail": { radius: 0.7, offset: [0, -0.12, 0] },
  "pr.pap": { radius: 0.55, offset: [0, -0.26, 0] },
  "pr.adaptor": { radius: 0.4, offset: [0, -0.17, 0] },
  "pr.receptor": { radius: 0.46, offset: [0, -0.22, 0] },
  // Chapter 04 — Nuclear export
  "ex.pore": { radius: 1.45, offset: [-1.196, -0.4, 0.242] },
  "ex.envelope": { radius: 1.9 },
  "ex.mrna": { radius: 1.1, offset: [0, -0.24, 0] },
  "ex.adaptor": { radius: 0.38, offset: [0, -0.24, 0] },
  "ex.receptor": { radius: 0.44, offset: [0, -0.28, 0] },
  "ex.cap": { radius: 0.38, offset: [0, -0.26, 0] },
  // Chapter 05 — Translation
  "tl.ribosome": { radius: 1.45, offset: [-1.4, -0.95, 0.15] },
  "tl.trna": { radius: 0.62, offset: [0.1, -0.55, -0.4] },
  "tl.mrna": { radius: 1.1, offset: [-2.5, -0.1, -0.13] },
  "tl.peptide": { radius: 0.55, offset: [0, -0.27, 0] },
  "tl.factor": { radius: 0.62, offset: [0, -0.25, 0] },
  "tl.cap": { radius: 0.38, offset: [0, -0.28, 0] },
}

const _focusOff = new Vector3()
const _focusQ = new Quaternion()

type Resolver = (instanceKey: string | null) => Target | undefined
const resolvers = new Map<string, Resolver>()
const representatives = new Map<string, string | null>()

/** Registers how a structure type resolves instances; returns cleanup. */
export function registerResolver(
  id: string,
  resolve: Resolver,
  representative: string | null = null
) {
  resolvers.set(id, resolve)
  representatives.set(id, representative)
  return () => {
    if (resolvers.get(id) === resolve) {
      resolvers.delete(id)
      representatives.delete(id)
    }
  }
}

export function representative(id: string): string | null {
  return representatives.get(id) ?? null
}

const anchorTargets = new Map<Object3D, Target>()
function anchorTarget(id: string, o: Object3D): Target {
  let t = anchorTargets.get(o)
  if (!t) {
    const spec = FOCUS_SPECS[id]
    const off = spec?.offset
    t = {
      getWorldPosition: (out) => {
        o.getWorldPosition(out)
        if (off) {
          _focusOff.set(off[0], off[1], off[2]).applyQuaternion(o.getWorldQuaternion(_focusQ))
          out.add(_focusOff)
        }
        return out
      },
      getLabelPosition: (out) => o.getWorldPosition(out),
      isVisible: () => worldVisible(o),
      focusRadius: spec?.radius ?? 1.4,
    }
    anchorTargets.set(o, t)
  }
  return t
}

export function resolveTarget(id: string, instanceKey?: string | null): Target | undefined {
  const r = resolvers.get(id)
  if (r) return r(instanceKey ?? representatives.get(id) ?? null)
  const a = anchors.get(id)
  return a ? anchorTarget(id, a) : undefined
}

export function canFocus(id: string | null, instanceKey: string | null) {
  if (!id) return false
  const t = resolveTarget(id, instanceKey)
  return !!t && (t.canFocus ? t.canFocus() : t.isVisible())
}

/* ---------- opaque occluders used to hide labels behind foreground geometry ---------- */
/** owner: "|"-separated label ids that this occluder must not hide (its own structures). */
export const occluders = new Map<Object3D, string>()
export function occluderRef(owner: string) {
  let last: Object3D | null = null
  return (o: Object3D | null) => {
    if (last) occluders.delete(last)
    last = o
    if (o) occluders.set(o, owner)
  }
}
