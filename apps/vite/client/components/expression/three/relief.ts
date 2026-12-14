import { BufferGeometry, Vector3 } from "three"

/**
 * Bake a local light cue into an owned, indexed surface before upload.
 * Neighbours above the tangent plane shelter a recess. Average signed
 * slopes so a tilted flat patch stays neutral and sampling density does
 * not dominate. One bounded multiplier preserves the authored hue.
 */
export function bakeRelief(geometry: BufferGeometry) {
  const { position, normal, color } = geometry.attributes
  const index = geometry.getIndex()
  if (!index || !color) throw new Error("Surface relief requires indexed vertex colors")

  const slopes = new Float32Array(position.count)
  const weights = new Float32Array(position.count)
  const point = new Vector3()
  const direction = new Vector3()
  const axis = new Vector3()
  function edge(a: number, b: number) {
    point.fromBufferAttribute(position, a)
    direction.fromBufferAttribute(position, b).sub(point)
    const length = direction.length()
    slopes[a] += direction.dot(axis.fromBufferAttribute(normal, a))
    slopes[b] -= direction.dot(axis.fromBufferAttribute(normal, b))
    weights[a] += length
    weights[b] += length
  }

  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i)
    const b = index.getX(i + 1)
    const c = index.getX(i + 2)
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  for (let i = 0; i < position.count; i++) {
    if (!weights[i]) continue
    const shade = Math.max(0.62, Math.min(1.06, 1 - (1.6 * slopes[i]) / weights[i]))
    color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade)
  }
}
