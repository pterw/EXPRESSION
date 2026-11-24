import type { Object3D, Vector3 } from "three"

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
  focusRadius: number
}

type Resolver = (instanceKey: string | null) => Target | undefined
const resolvers = new Map<string, Resolver>()
const representatives = new Map<string, string | null>()

/** Registers how a structure type resolves instances; returns cleanup. */
export function registerResolver(id: string, resolve: Resolver, representative: string | null = null) {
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
function anchorTarget(o: Object3D): Target {
  let t = anchorTargets.get(o)
  if (!t) {
    t = {
      getWorldPosition: (out) => o.getWorldPosition(out),
      getLabelPosition: (out) => o.getWorldPosition(out),
      isVisible: () => worldVisible(o),
      focusRadius: 1.4,
    }
    anchorTargets.set(o, t)
  }
  return t
}

export function resolveTarget(id: string, instanceKey?: string | null): Target | undefined {
  const r = resolvers.get(id)
  if (r) return r(instanceKey ?? representatives.get(id) ?? null)
  const a = anchors.get(id)
  return a ? anchorTarget(a) : undefined
}

export function canFocus(id: string | null, instanceKey: string | null) {
  if (!id) return false
  const t = resolveTarget(id, instanceKey)
  return !!t && t.isVisible()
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
