import * as THREE from "three"
import { capsulePrim, curvePrims, meshImplicit, spherePrim, type Prim } from "../three/implicit"
import { geoStats, isDev, logAudit } from "../three/geometryAudit"
import { smoothstep } from "../three/helpers"
import { getPalette } from "../three/visuals"
/** Position of the amino-acid attachment in tRNA local coordinates. Copy before transforming. */
export const ACC = new THREE.Vector3(0.3, 1.52, -0.2)

// One authoritative source for the tRNA body / anticodon (palette in three/visuals.ts); read when the
// geometry is built so the dev palette comparison can swap them.
const trnaBody = () => new THREE.Color(getPalette().molecular.trna)
const trnaAnticodon = () => new THREE.Color(getPalette().organelle.trnaAnticodon)
const PITCH = 0.3

/** A-form helical arm: rounded ends, two backbone ridges winding around major/minor grooves. */
function helixArm(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, phase: number) {
  const ax = b.clone().sub(a)
  const L = ax.length()
  const d = ax.clone().normalize()
  const u = new THREE.Vector3(0, 1, 0).cross(d)
  if (u.lengthSq() < 1e-6) u.set(1, 0, 0)
  u.normalize()
  const v = d.clone().cross(u)
  const R = Math.max(r0, r1)
  const ridge = (x: number, y: number, z: number) => {
    const px = x - a.x
    const py = y - a.y
    const pz = z - a.z
    const s = px * d.x + py * d.y + pz * d.z
    const qx = px - d.x * s
    const qy = py - d.y * s
    const qz = pz - d.z * s
    const ph =
      Math.atan2(qx * v.x + qy * v.y + qz * v.z, qx * u.x + qy * u.y + qz * u.z) -
      (Math.PI * 2 * s) / PITCH +
      phase
    const c1 = 0.5 + 0.5 * Math.cos(ph)
    const c2 = 0.5 + 0.5 * Math.cos(ph - 2.3)
    return {
      s,
      rho: Math.sqrt(qx * qx + qy * qy + qz * qz),
      ridge: Math.pow(Math.max(c1, c2), 1.5),
    }
  }
  const prim: Prim = {
    min: [Math.min(a.x, b.x) - R, Math.min(a.y, b.y) - R, Math.min(a.z, b.z) - R],
    max: [Math.max(a.x, b.x) + R, Math.max(a.y, b.y) + R, Math.max(a.z, b.z) + R],
    f: (x, y, z) => {
      const h = ridge(x, y, z)
      const tc = Math.min(L, Math.max(0, h.s))
      const rr = (r0 + ((r1 - r0) * tc) / L) * (0.82 + 0.18 * h.ridge)
      return Math.sqrt(h.rho * h.rho + (h.s - tc) ** 2) - rr
    },
  }
  const axisDist = (p: THREE.Vector3) => {
    const s = Math.min(L, Math.max(0, p.clone().sub(a).dot(d)))
    return p.distanceTo(a.clone().addScaledVector(d, s))
  }
  return { prim, ridge: (p: THREE.Vector3) => ridge(p.x, p.y, p.z).ridge, axisDist }
}

/**
 * tRNA as a sculpted folded-RNA surface (after the L-shaped tertiary fold, e.g. PDB 4TNA): the
 * anticodon stem-loop rises from the mRNA, the D-arm and the D/T-loop core pack into the elbow, and
 * the coaxial T-arm + acceptor stem runs on to the single-stranded CCA end that carries the amino acid.
 * Helical arms show their winding backbone and grooves; the anticodon loop presents three bases.
 * Built to the existing rig: anticodon bases over the codon at x = −0.2, 0, 0.2; CCA end at ACC.
 */
export function trnaGeometry() {
  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const antiArm = helixArm(P(0, 0.34, 0.09), P(-0.08, 0.75, 0.33), 0.1, 0.105, 0)
  const accArm = helixArm(P(-0.04, 0.96, 0.34), P(0.22, 1.33, -0.04), 0.105, 0.095, 1.1)
  const dArm = helixArm(P(-0.1, 0.6, 0.3), P(-0.28, 0.72, 0.45), 0.072, 0.07, 2.0)
  const accEnd = ACC.clone().addScaledVector(
    ACC.clone()
      .sub(P(0.22, 1.33, -0.04))
      .normalize(),
    -0.08
  )
  const prims: Prim[] = [
    antiArm.prim,
    accArm.prim,
    dArm.prim,
    // Anticodon loop: a rounded lobe presenting three bases seated cleanly above the codon bead tops (y = 0.10).
    capsulePrim(P(-0.19, 0.24, 0.08), P(0.19, 0.24, 0.08), 0.072),
    ...[-0.2, 0, 0.2].map((x) => capsulePrim(P(x, 0.22, 0.09), P(x, 0.145, 0.1), 0.038, 0.034)),
    // D-loop and the D/T-loop tertiary core at the elbow.
    spherePrim(P(-0.33, 0.76, 0.5), 0.088),
    spherePrim(P(-0.12, 0.9, 0.42), 0.135),
    spherePrim(P(-0.02, 0.97, 0.31), 0.118),
    // Single-stranded CCA tail ending inside the amino acid at ACC.
    ...curvePrims(
      new THREE.CatmullRomCurve3([P(0.22, 1.33, -0.04), P(0.27, 1.41, -0.11), accEnd]),
      (t) => 0.04 - 0.01 * t,
      0.025
    ),
  ]
  const arms = [antiArm, accArm, dArm]
  const TRNA_BODY = trnaBody()
  const TRNA_ANTICODON = trnaAnticodon()
  return meshImplicit(prims, {
    voxel: 0.018,
    k: 0.04,
    color: (p, out) => {
      // Backbone ridges slightly lighter than the grooves; anticodon end in the deeper green.
      let best = arms[0]
      let bd = Infinity
      for (const a of arms) {
        const dd = a.axisDist(p)
        if (dd < bd) {
          bd = dd
          best = a
        }
      }
      const shade = bd < 0.14 ? 0.8 + 0.2 * best.ridge(p) : 0.94
      out
        .copy(TRNA_BODY)
        .lerp(TRNA_ANTICODON, 1 - smoothstep(0.24, 0.38, p.y))
        .multiplyScalar(shade)
    },
  })
}

/** Dev-only rig check: the CCA end must sit inside the amino acid and the bases over the codon. */
export function auditTrna(geo: THREE.BufferGeometry) {
  if (!isDev()) return geo
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  let accGap = Infinity
  const low = [Infinity, Infinity, Infinity]
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    accGap = Math.min(accGap, v.distanceTo(ACC))
    ;[-0.2, 0, 0.2].forEach((x, k) => {
      if (Math.abs(v.x - x) < 0.03) low[k] = Math.min(low[k], v.y)
    })
  }
  logAudit(
    "tRNA",
    [{ ...geoStats("tRNA (shared by 5 instances)", geo) }],
    [
      `Nearest surface point to ACC: ${accGap.toFixed(3)} (amino-acid radius 0.17 → attached when < 0.17).`,
      `Lowest anticodon base under x = −0.2 / 0 / 0.2: ${low.map((y) => y.toFixed(3)).join(" / ")} (codon bead tops at y = 0.10).`,
    ]
  )
  return geo
}
