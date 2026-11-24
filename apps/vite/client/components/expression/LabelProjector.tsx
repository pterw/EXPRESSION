import { useMemo } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { CHAPTERS, chapterLabels } from "./chapters"
import { anchors, labelEls } from "./labels"
import { store } from "./store"

// Stage-local reserved bands for chrome (toolbar/legend on top, hint/reset at bottom).
const TOP_RESERVE = 76
const BOTTOM_RESERVE = 60
const SIDE = 14

function worldVisible(o: THREE.Object3D) {
  let x: THREE.Object3D | null = o
  while (x) {
    if (!x.visible) return false
    x = x.parent
  }
  return true
}

/** Projects curated anchors into DOM labels; greedy collision rejection by priority. */
export function LabelProjector() {
  const v = useMemo(() => new THREE.Vector3(), [])
  const lists = useMemo(() => CHAPTERS.map(chapterLabels), [])
  const boxes = useMemo<number[][]>(() => [], [])

  useFrame(({ camera, size }) => {
    const s = store.get()
    const rank = (id: string, pr: number) => (id === s.selected ? -20 : id === s.hovered ? -10 : pr)
    const order = [...lists[s.chapter]].sort((a, b) => rank(a.id, a.priority) - rank(b.id, b.priority))
    const max = size.width < 560 ? 1 : 3
    boxes.length = 0
    let shown = 0
    for (const l of order) {
      const el = labelEls.get(l.id)
      if (!el) continue
      let on = false
      const a = anchors.get(l.id)
      if (s.labels && shown < max && a && worldVisible(a)) {
        a.getWorldPosition(v).project(camera)
        if (v.z > -1 && v.z < 1) {
          const x = (v.x * 0.5 + 0.5) * size.width
          const y = (-v.y * 0.5 + 0.5) * size.height
          const w = el.offsetWidth
          const h = el.offsetHeight
          const b = [x - w / 2 - 6, y - h - 6, x + w / 2 + 6, y + 2]
          const inside = b[0] >= SIDE && b[2] <= size.width - SIDE && b[1] >= TOP_RESERVE && b[3] <= size.height - BOTTOM_RESERVE
          const hit = boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])
          if (inside && !hit) {
            boxes.push(b)
            shown++
            on = true
            el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
          }
        }
      }
      const val = on ? "true" : "false"
      if (el.dataset.on !== val) el.dataset.on = val
    }
  })
  return null
}
