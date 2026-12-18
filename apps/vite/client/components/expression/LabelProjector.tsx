import { useMemo, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"
import { CHAPTERS, chapterLabels, type StageLabel } from "./chapters"
import { labelEls, occluders, representative, resolveTarget, worldVisible } from "./labels"
import { store } from "./store"

const SIDE = 16
const PAD_X = 6
const PAD_TOP = 6
const PAD_BOTTOM = 2

/** Pure rectangle overlap test used for greedy label collision rejection. */
export function rectsOverlap(a: number[], b: number[]) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
}

/** Allocation-free check for whether `id` appears in a `|`-delimited occluder owner string. */
function ownerIncludes(owner: string, id: string): boolean {
  if (owner === id) return true
  let start = 0
  while (start <= owner.length) {
    const sep = owner.indexOf("|", start)
    const end = sep === -1 ? owner.length : sep
    if (end - start === id.length && owner.startsWith(id, start)) return true
    if (sep === -1) break
    start = sep + 1
  }
  return false
}

interface Candidate {
  l: StageLabel
  el: HTMLElement
  rank: number
  instance: string | null
}

/**
 * Projects selected / hovered / curated default labels onto live object transforms.
 * Order: selected > hovered > default priority. Rejects offscreen, behind-camera, hidden,
 * chrome-band, colliding and (sampled) occluded labels. Reads all sizes before writing.
 */
export function LabelProjector() {
  const gl = useThree((s) => s.gl)
  const v = useMemo(() => new THREE.Vector3(), [])
  const c = useMemo(() => new THREE.Vector3(), [])
  const ray = useMemo(() => new THREE.Raycaster(), [])
  const hits = useMemo<THREE.Intersection[]>(() => [], [])
  const lists = useMemo(() => CHAPTERS.map(chapterLabels), [])
  const cands = useMemo<Candidate[]>(() => [], [])
  const widths = useMemo<number[]>(() => [], [])
  const heights = useMemo<number[]>(() => [], [])
  const boxPool = useMemo<number[][]>(() => Array.from({ length: 6 }, () => [0, 0, 0, 0]), [])
  const boxes = useMemo<number[][]>(() => [], [])
  const occluded = useRef(new Map<string, boolean>())
  const dimCache = useRef(new Map<HTMLElement, { w: number; h: number }>())
  const lastSize = useRef({ w: 0, h: 0 })
  const lastLayoutKey = useRef("")
  const reserve = useRef({ top: 76, bottom: 60, frame: 0 })

  // eslint-disable-next-line complexity -- per-frame label layout; move each placement step into a helper before adding one
  useFrame(({ camera, size }) => {
    const s = store.get()
    const r = reserve.current
    const layoutKey = `${s.chapter}|${s.views[s.chapter]}|${s.cytoskeleton}|${s.guided}|${s.live3d}`
    const layoutChanged = lastLayoutKey.current !== layoutKey
    const resized = lastSize.current.w !== size.width || lastSize.current.h !== size.height
    if (resized || layoutChanged) {
      lastSize.current.w = size.width
      lastSize.current.h = size.height
      lastLayoutKey.current = layoutKey
      dimCache.current.clear()
    }
    // Re-measure the stage chrome bands on resize/layout switch or every 30 frames.
    if (resized || layoutChanged || r.frame++ % 30 === 0) {
      const stage = gl.domElement.closest(".xp-stage")
      if (stage) {
        const sr = stage.getBoundingClientRect()
        let top = 0
        let bottom = 0
        stage.querySelectorAll<HTMLElement>("[data-reserve=top]").forEach((n) => {
          top = Math.max(top, n.getBoundingClientRect().bottom - sr.top)
        })
        stage.querySelectorAll<HTMLElement>("[data-reserve=bottom]").forEach((n) => {
          bottom = Math.max(bottom, sr.bottom - n.getBoundingClientRect().top)
        })
        r.top = Math.ceil(top) + 10
        r.bottom = Math.ceil(bottom) + 10
      }
    }
    const sampleOcclusion = r.frame % 4 === 0
    camera.updateMatrixWorld()

    cands.length = 0
    for (const l of lists[s.chapter]) {
      const el = labelEls.get(l.id)
      if (!el) continue
      const isSel = s.selected === l.id
      const isHov = s.hovered === l.id
      if (!s.labels || !(l.defaultLabel || isSel || isHov)) {
        if (el.dataset.on !== "false") el.dataset.on = "false"
        continue
      }
      const instance = isSel ? s.selectedInstance : isHov ? s.hoveredInstance : representative(l.id)
      cands.push({ l, el, instance, rank: isSel ? -20 : isHov ? -10 : l.priority })
    }
    cands.sort((a, b) => a.rank - b.rank)

    // Read phase: measure the transformed painted child (`> div`) so subpixel pill/stem bounds stay exact.
    const refreshDims = r.frame % 60 === 1
    widths.length = cands.length
    heights.length = cands.length
    for (let i = 0; i < cands.length; i++) {
      const el = cands[i].el
      let d = dimCache.current.get(el)
      if (!d || refreshDims || d.w === 0) {
        const target = (el.firstElementChild as HTMLElement | null) ?? el
        const rect = target.getBoundingClientRect()
        d = {
          w: Math.ceil(rect.width || target.offsetWidth || el.offsetWidth),
          h: Math.ceil(rect.height || target.offsetHeight || el.offsetHeight),
        }
        dimCache.current.set(el, d)
      }
      widths[i] = d.w
      heights[i] = d.h
    }

    // Wide stages have room for more simultaneous labels (collisions are still rejected below).
    // A companion ranked ahead of the second hotspot can share a narrow stage
    // with the primary pin. Both still have to clear the chrome and each other.
    const narrowLimit = lists[s.chapter][1]?.priority < 1 ? 2 : 1
    const max = size.width < 560 ? narrowLimit : size.width < 1100 ? 3 : 5
    boxes.length = 0
    let shown = 0
    for (let i = 0; i < cands.length; i++) {
      const { l, el, instance } = cands[i]
      let on = false
      const t = resolveTarget(l.id, instance)
      if (shown < max && t && t.isVisible()) {
        if (t.getLabelPosition) t.getLabelPosition(v)
        else t.getWorldPosition(v)
        // Occlusion: one ray against registered opaque occluders, sampled every 4th frame. Cached per
        // (chapter, label, instance), and computed at once for a key not seen yet, so a new selection or
        // chapter never inherits another instance's occlusion.
        const key = `${s.chapter}|${l.id}|${instance ?? ""}`
        if (sampleOcclusion || !occluded.current.has(key)) {
          let hidden = false
          const dist = v.distanceTo(camera.position)
          c.copy(v).sub(camera.position).normalize()
          ray.set(camera.position, c)
          ray.far = Math.max(0, dist - 0.2)
          for (const [o, owner] of occluders) {
            if (ownerIncludes(owner, l.id) || !worldVisible(o)) continue
            hits.length = 0
            if (o.raycast !== undefined) o.raycast(ray, hits)
            if (hits.some((h) => h.distance < ray.far)) {
              hidden = true
              break
            }
          }
          occluded.current.set(key, hidden)
        }
        if (!occluded.current.get(key)) {
          v.project(camera)
          if (v.z > -1 && v.z < 1) {
            const rawX = (v.x * 0.5 + 0.5) * size.width
            const rawY = (-v.y * 0.5 + 0.5) * size.height
            const halfW = widths[i] / 2
            const minX = Math.ceil(SIDE + halfW + PAD_X)
            const maxX = Math.floor(size.width - SIDE - halfW - PAD_X)
            const minY = Math.ceil(r.top + heights[i] + PAD_TOP)
            // On narrow stages reserve the primary pin's height when its
            // companion sits above it. The same near-frame limit still applies.
            const bottomEdge =
              max === 2 && shown === 1 && rawY < boxes[0][3] ? boxes[0][1] : size.height - r.bottom
            const maxY = Math.floor(bottomEdge - PAD_BOTTOM)
            const canClamp = minX <= maxX && minY <= maxY
            // Softly clamp labels that drift just across an edge/chrome band on narrow viewports while rejecting far-off anchors.
            const x = canClamp ? Math.round(Math.min(maxX, Math.max(minX, rawX))) : rawX
            const y = canClamp ? Math.round(Math.min(maxY, Math.max(minY, rawY))) : rawY
            const nearFrame = canClamp && Math.abs(x - rawX) <= 36 && Math.abs(y - rawY) <= 44
            const b = boxPool[shown]
            b[0] = x - halfW - PAD_X
            b[1] = y - heights[i] - PAD_TOP
            b[2] = x + halfW + PAD_X
            b[3] = y + PAD_BOTTOM
            const inside =
              nearFrame &&
              b[0] >= SIDE &&
              b[2] <= size.width - SIDE &&
              b[1] >= r.top &&
              b[3] <= size.height - r.bottom
            const hit = boxes.some((o) => rectsOverlap(b, o))
            if (inside && !hit) {
              boxes.push(b)
              shown++
              on = true
              el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`
            }
          }
        }
      }
      const val = on ? "true" : "false"
      if (el.dataset.on !== val) el.dataset.on = val
    }
  })
  return null
}
