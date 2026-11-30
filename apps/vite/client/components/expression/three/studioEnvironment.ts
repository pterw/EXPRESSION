// Authored studio light field for PMREM capture (no network, no textures).
//
// A dark neutral-cool enclosure plus three broad inward-facing luminous panels aligned with the
// direct rig (key front-left-high, fill front-right-low, long rim behind). Colours are sRGB hex
// converted to the linear working space, then scaled to linear radiance (> 1 where needed);
// toneMapped is off so the capture stores raw radiance. Values are artistic starting points.
import * as THREE from "three"
import { STUDIO_ENV } from "./visuals"

export function createStudioEnvironment(): { scene: THREE.Scene; dispose: () => void } {
  const scene = new THREE.Scene()
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const radiance = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k)

  // Enclosure: slightly lighter overhead than below, so the unlit side still turns gently.
  const shell = new THREE.SphereGeometry(STUDIO_ENV.radius, 48, 24)
  const top = radiance(STUDIO_ENV.enclosureColor, STUDIO_ENV.enclosureTop)
  const bottom = radiance(STUDIO_ENV.enclosureColor, STUDIO_ENV.enclosureBottom)
  const pos = shell.attributes.position as THREE.BufferAttribute
  const cols = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.smoothstep(pos.getY(i) / STUDIO_ENV.radius, -0.6, 0.8)
    c.copy(bottom).lerp(top, t)
    cols[i * 3] = c.r
    cols[i * 3 + 1] = c.g
    cols[i * 3 + 2] = c.b
  }
  shell.setAttribute("color", new THREE.BufferAttribute(cols, 3))
  const shellMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    toneMapped: false,
  })
  scene.add(new THREE.Mesh(shell, shellMat))
  geometries.push(shell)
  materials.push(shellMat)

  for (const p of STUDIO_ENV.panels) {
    const geo = new THREE.PlaneGeometry(p.size[0], p.size[1])
    const m = new THREE.MeshBasicMaterial({
      color: radiance(p.color, p.radiance),
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geo, m)
    mesh.position.set(...p.position)
    mesh.lookAt(0, 0, 0)
    scene.add(mesh)
    geometries.push(geo)
    materials.push(m)
  }

  return {
    scene,
    dispose: () => {
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      scene.clear()
    },
  }
}
