import type { Object3D } from "three"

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
