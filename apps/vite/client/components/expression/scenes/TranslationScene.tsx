import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import {
  clamp01,
  smooth,
  TL,
  tlArrive,
  tlFactorIn,
  tlFactorOut,
  tlInitArrive,
  tlJoin,
  tlMove,
  tlPhase,
  tlPresent,
  tlRelease,
  tlScan,
  tlShift,
  tlSplit,
  tlTerminalExit,
  tlTransfer,
} from "../timeline"
import { MESSAGE } from "../message"
import {
  blobGeometry,
  cylinderMatrix,
  disposeResources,
  hotspotHandlers,
  mat,
  noRaycast,
  roleMat,
  roleParams,
  smoothstep,
  sphereMatrix,
  useHighlight,
} from "../three/helpers"
import { capsulePrim, curvePrims, meshImplicit, spherePrim, type Prim } from "../three/implicit"
import { geoStats, isDev, logAudit } from "../three/geometryAudit"
import { MOLECULAR_COLORS as C, ORGANELLE_COLORS as O, PALETTE_FINISH } from "../three/visuals"
import {
  applySurfaceFinish,
  finishFor,
  RIBOSOME_FINISH,
  RIBOSOME_INNER_FINISH,
} from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"

const IDX = 4
const CW = 0.66 // codon width; A site at +CW, P at 0, E at -CW (ribosome frame)
/**
 * The journey's mature message, bead for bead as in export: 5′ cap · 26 exon beads (exon 1 + exon 2
 * spliced together) · poly(A) tail. In this close-up one bead is one nucleotide: a 6-nt 5′ UTR, the
 * 18-nt coding region AUG GCU UUC GAA CUG UAA, then a 2-nt 3′ UTR before the tail.
 */
const NBODY = MESSAGE.regions.reduce((s, r) => (r.kind === "exon" ? s + r.units : s), 0)
const U5 = 6
const NCODING = 18
const NT = 5 // tRNAs: initiator (0) + four elongation tRNAs
const ACC = new THREE.Vector3(0.3, 1.52, -0.2) // amino-acid end, tRNA local
const ARRIVE_OFF = new THREE.Vector3(1.5, 2.3, 2.4)
const EXIT_OFF = new THREE.Vector3(-1.4, 1.5, 1.9)
/** Departure of the deacylated tRNA left in the P site after release, and of the release factor. */
const DEPART = new THREE.Vector3(-0.4, 1.8, 2.4)
/** After release the chain clears the tunnel mouth, then settles in open space beside the ribosome. */
const RELEASE_TRAVEL = 0.9
const PRESENT_AT = new THREE.Vector3(-2.05, 3.0, 0.7)
const PRESENT_DIR = new THREE.Vector3(-1, 0.25, 0.1).normalize()
const PRESENT_SP = 0.38
const TUNNEL_DIR = new THREE.Vector3(-0.075, 0.99, -0.09).normalize()
const TUNNEL = [
  new THREE.Vector3(0.45, 1.95, -0.3),
  new THREE.Vector3(0.3, 2.45, -0.5),
  new THREE.Vector3(0.05, 2.95, -0.6),
]
const EXT = new THREE.Vector3(-0.3, 0.95, -0.1).normalize()
const RES_SP = 0.32
/** Spacing of the three nucleotides inside one codon (codons themselves are CW apart). */
const NT_SP = 0.2
/** Cap dome centre sits this far 5′ of the first nucleotide. */
const CAP_GAP = 0.19
/** Rest x of nucleotide q (0 = A of AUG) in the ribosome frame when AUG is in the P site. */
const ntX = (q: number) => {
  const c = Math.floor(q / 3)
  return c * CW + (q - 3 * c - 1) * NT_SP
}
/**
 * Loading region: the cap-proximal triplet of the 5′ UTR (nucleotides −U5 … −U5+2). The pre-initiation
 * complex docks with its P site (initiator anticodon) centred over it, so the cap sits immediately 5′ of
 * the complex, then scans to AUG. The scan displacement is derived from that geometry, not authored:
 * with U5 = 6 it is exactly two codons (1.32 units), ending with AUG's centre base (q = 1) at x = 0.
 */
const LOAD_Q = -U5 + 1
const SCAN_CODONS = (ntX(1) - ntX(LOAD_Q)) / CW
/** Cap position (ribosome frame) while the complex sits on the loading region. */
const CAP_AT_LOAD = ntX(-U5) - ntX(LOAD_Q) + ntX(1) - CAP_GAP
/** Large subunit pose offsets: waiting above / behind before it joins, and leaving after termination. */
const LARGE_AWAY = new THREE.Vector3(0.3, 2.0, -1.0)
const LARGE_SPLIT = new THREE.Vector3(0.45, 1.5, -1.5)
const SMALL_SPLIT = new THREE.Vector3(-0.1, -0.85, -0.75)
/**
 * Initiation: the small subunit arrives already carrying the initiator tRNA (the pre-initiation
 * complex) from below-front-left, and loads onto the free message at its 5′ cap.
 */
const SMALL_AWAY = new THREE.Vector3(-1.0, -0.15, 2.6)
/**
 * Control point of the approach curve: the complex sweeps in from the 5′ (cap) side and front, and its
 * last stretch closes onto the loading region next to the cap rather than arriving head-on.
 */
const SMALL_APPROACH = new THREE.Vector3(-0.6, -0.1, 1.2)
/**
 * Pre-initiation complex pose at arrival a (0 far → 1 docked on the loading region). Writes the small
 * subunit group's offset and returns its scale. The initiator tRNA is placed rigidly in this same frame
 * (offset + scale × its docked local pose), so it stays seated on the subunit for the whole approach.
 */
function picPose(a: number, out: THREE.Vector3) {
  const u = 1 - a
  out
    .copy(SMALL_AWAY)
    .multiplyScalar(u * u)
    .addScaledVector(SMALL_APPROACH, 2 * u * a)
  return 0.6 + 0.4 * a
}
const _pic = new THREE.Vector3()
/** Poly(A) tail beads after the last codon (same tail colour as processing / export). */
const TAIL_N = MESSAGE.tailUnits
/** Amino-acid tints in chain order: Met (gold), Ala (peach), Phe (pale olive), Glu (rose), Leu (cream). */
const AA_COLORS = ["#F0CF8E", "#F2B79A", "#D6D59A", "#E8A9B4", "#F3E3BE"]
/** Smooth surface bump towards unit direction d (for lobes fused into a subunit surface). */
const lobe = (n: THREE.Vector3, d: THREE.Vector3, amp: number, w: number) =>
  amp * Math.exp(-(1 - n.dot(d)) / w)
const LOBE_CP = new THREE.Vector3(0.28, 0.88, -0.41).normalize()
const LOBE_L = new THREE.Vector3(-0.97, 0.22, -0.1).normalize()
const LOBE_P = new THREE.Vector3(0.99, 0.16, 0.04).normalize()
const LOBE_HEAD = new THREE.Vector3(-0.97, -0.03, 0.23).normalize()
const LOBE_PLAT = new THREE.Vector3(0.89, -0.23, -0.39).normalize()
/** Reveal fades the front of the large subunit back behind the polypeptide exit tunnel (z ∈ [-0.6, -0.3]). */
const CUT_Z = -0.52
/** Reveal: opacity of the front of the large subunit, and the soft band over which it fades. */
const REVEAL_FRONT = 0.2
/** Reveal: the interior wall fades smoothly out across the cut band (no hard clipping rim). */
const INNER_PICK_Z = CUT_Z + 0.18

/**
 * Large-subunit material with a soft Reveal gradient: alpha fades from opaque (back) to REVEAL_FRONT
 * (front) across a band around CUT_Z in world z, exposing both the tRNA cleft and exit tunnel bore.
 */
function revealMaterial(color: string, o: THREE.MeshPhysicalMaterialParameters = {}) {
  const m = mat(color, { transparent: true, ...o })
  const u = { uFront: { value: 1 }, uCut: { value: CUT_Z } }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vRevZ;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvRevZ = (modelMatrix * vec4(transformed, 1.0)).z;"
      )
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uFront;\nuniform float uCut;\nvarying float vRevZ;"
      )
      .replace(
        "#include <alphamap_fragment>",
        "#include <alphamap_fragment>\ndiffuseColor.a *= mix(1.0, uFront, smoothstep(uCut - 0.24, uCut + 0.32, vRevZ));"
      )
  }
  m.customProgramCacheKey = () => "reveal-v2"
  return { m, u }
}

/**
 * Interior wall material for Reveal: shares the world-Z fade transition so the interior wall dissolves
 * seamlessly into the outer shell instead of ending on a hard clipping-plane rim.
 */
function revealInnerMaterial(
  color: string,
  u: { uFront: { value: number }; uCut: { value: number } },
  o: THREE.MeshPhysicalMaterialParameters = {}
) {
  const m = mat(color, { transparent: true, depthWrite: false, ...o })
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r)
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vRevZ;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvRevZ = (modelMatrix * vec4(transformed, 1.0)).z;"
      )
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uFront;\nuniform float uCut;\nvarying float vRevZ;"
      )
      .replace(
        "#include <alphamap_fragment>",
        `#include <alphamap_fragment>\nfloat revK = clamp((1.0 - uFront) / ${(1 - REVEAL_FRONT).toFixed(4)}, 0.0, 1.0);\ndiffuseColor.a *= revK * (1.0 - smoothstep(uCut - 0.24, uCut + 0.22, vRevZ));`
      )
  }
  m.customProgramCacheKey = () => "reveal-inner-v2"
  return m
}

/**
 * Sculpted interior polypeptide exit tunnel bore (large-subunit frame): an open-ended curved sleeve
 * staying strictly inside the 60S shell (from the PTC vestibule up to the dorsal crater mouth), with
 * outward normals so BackSide renders only the concave rear channel behind the nascent peptide, and
 * UV-driven axial fade at both ends so it blends organically into the interior wall.
 */
function tunnelBoreGeometry() {
  // Align bore centerline tightly with TUNNEL ([0.45, 1.95, -0.3] → [0.30, 2.45, -0.5] → [0.05, 2.95, -0.6])
  // and widen mid-bore radius to 0.295 so every nascent amino-acid bead (r = 0.17) clears the wall cleanly.
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.45, 1.66, -0.24),
    new THREE.Vector3(0.42, 1.95, -0.32),
    new THREE.Vector3(0.35, 2.18, -0.43),
    new THREE.Vector3(0.27, 2.34, -0.51),
  ])
  const steps = 20
  const radSegs = 20
  const frames = curve.computeFrenetFrames(steps, false)
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const deepCol = new THREE.Color("#211b32")
  const rimCol = new THREE.Color("#4d4667")
  const c = new THREE.Color()
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()

  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    curve.getPointAt(t, p)
    const N = frames.normals[i]
    const B = frames.binormals[i]
    // Gentle hourglass flare at the PTC vestibule (t=0) and dorsal exit mouth (t=1); 0.295 mid-bore clears r=0.17 beads.
    const flare = 0.08 * Math.pow(1 - t, 3) + 0.065 * Math.pow(t, 3)
    const r = 0.295 + flare
    const edgeShade = Math.max(Math.pow(1 - t, 2), Math.pow(t, 2))
    c.copy(deepCol).lerp(rimCol, edgeShade)
    for (let j = 0; j <= radSegs; j++) {
      const a = (j / radSegs) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      n.set(0, 0, 0).addScaledVector(N, ca).addScaledVector(B, sa).normalize()
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r)
      normals.push(n.x, n.y, n.z)
      colors.push(c.r, c.g, c.b)
      uvs.push(j / radSegs, t)
    }
  }
  const stride = radSegs + 1
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * stride + j
      const b = (i + 1) * stride + j
      const d = (i + 1) * stride + j + 1
      const e = i * stride + j + 1
      // Outward-facing CCW winding so side: THREE.BackSide renders strictly the concave back wall behind the peptide.
      indices.push(a, e, b, b, e, d)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3))
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return geo
}

function tunnelBoreMaterial() {
  const m = mat("#ffffff", {
    roughness: 0.85,
    metalness: 0,
    side: THREE.BackSide,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  })
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vTunT;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvTunT = uv.y;")
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vTunT;")
      .replace(
        "#include <alphamap_fragment>",
        "#include <alphamap_fragment>\ndiffuseColor.a *= smoothstep(0.0, 0.24, vTunT) * (1.0 - smoothstep(0.76, 1.0, vTunT));"
      )
  }
  m.customProgramCacheKey = () => "tunnel-bore-v1"
  return m
}

// One authoritative source for the tRNA body / anticodon (palette in three/visuals.ts); read when the
// geometry is built so the dev palette comparison can swap them.
const trnaBody = () => new THREE.Color(C.trna)
const trnaAnticodon = () => new THREE.Color(O.trnaAnticodon)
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
function trnaGeometry() {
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
function auditTrna(geo: THREE.BufferGeometry) {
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

function mrnaY(x: number) {
  const k = smooth(clamp01((Math.abs(x) - 2.2) / 1.2))
  return 0.16 * Math.sin(x * 0.9) * k
}

function trnaSigma(j: number, p: number) {
  if (j === 0) return 1 + tlMove(1, p) + tlMove(2, p)
  return tlMove(j, p) + tlMove(j + 1, p) + tlMove(j + 2, p)
}

/**
 * Writes the tRNA base position; returns scale (0 = hidden). Pure in (j, p).
 * terminal=false gives the docked pose (used to hold the chain's attachment point during release).
 */
export function trnaPose(j: number, p: number, out: THREE.Vector3, terminal = true) {
  const sig = trnaSigma(j, p)
  // No tRNA (and no ribosome) on the message at p = 0. The initiator tRNA rides in on the small subunit
  // (same path, same scale-in), so it is never seen floating on its own.
  const a = j === 0 ? tlInitArrive(p) : tlArrive(j, p)
  const x = terminal ? tlTerminalExit(j, p) : 0
  if (a <= 0 || sig >= 2.98 || x >= 0.98) {
    out.set(0, -50, 0)
    return 0
  }
  out.set(CW - CW * Math.min(sig, 2), 0, 0.18)
  let sc = 1
  if (sig > 2) {
    const e = sig - 2
    out.addScaledVector(EXIT_OFF, e)
    sc = 1 - 0.85 * e
  }
  if (a < 1) {
    if (j === 0) {
      // Rigidly carried by the small subunit (same offset, same scale about the subunit origin).
      const s = picPose(a, _pic)
      out.multiplyScalar(s).add(_pic)
      sc *= s
    } else {
      out.addScaledVector(ARRIVE_OFF, 1 - a)
      sc *= 0.25 + 0.75 * a
    }
  }
  if (x > 0) {
    // E-site tRNA leaves like earlier ones; the last P-site tRNA is released as the subunits separate.
    out.addScaledVector(j === 3 ? EXIT_OFF : DEPART, x)
    sc *= 1 - 0.85 * x
  }
  return sc
}

const _seg = new THREE.Vector3()
/** Point at distance d along the chain path: from B through the exit tunnel and beyond. */
function chainPoint(B: THREE.Vector3, d: number, out: THREE.Vector3) {
  let prev = B
  let rest = d
  for (const pt of TUNNEL) {
    const len = _seg.subVectors(pt, prev).length()
    if (rest <= len) return out.copy(prev).addScaledVector(_seg.normalize(), rest)
    rest -= len
    prev = pt
  }
  return out.copy(prev).addScaledVector(EXT, rest)
}

if (isDev()) {
  console.info(
    `[EXPRESSION] initiation: 5′ UTR ${U5} nt, loading P site over nt ${LOAD_Q} (cap-proximal triplet), ` +
      `scan ${SCAN_CODONS.toFixed(3)} codons = ${(SCAN_CODONS * CW).toFixed(3)} units, cap at x = ${CAP_AT_LOAD.toFixed(3)} on loading ` +
      `(E site at ${(-CW).toFixed(2)}, anticodon 5′ base at ${(-NT_SP).toFixed(2)}).`
  )
  if (U5 < 3 || Math.abs(SCAN_CODONS - Math.round(SCAN_CODONS)) > 1e-9)
    console.warn("[EXPRESSION] initiation: loading region is not a whole triplet upstream of AUG")
}

export function TranslationScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    const largeShape = (n: THREE.Vector3) => {
      // Front groove for tRNA sites + a sculpted exit-tunnel vestibule crater with a subtle raised collar.
      const dTun = n.dot(TUNNEL_DIR)
      const collar = 0.04 * Math.exp(-Math.pow((dTun - 0.88) / 0.045, 2))
      let r = 1 - 0.15 * smoothstep(0.89, 0.992, dTun) + collar
      // Central protuberance and the two stalks grow out of the same surface (no separate, intersecting lobes).
      r *=
        1 +
        lobe(n, LOBE_CP, 0.3, 0.06) +
        lobe(n, LOBE_L, 0.24, 0.035) +
        lobe(n, LOBE_P, 0.18, 0.035)
      if (n.z > 0.05 && n.y < 0.4) {
        r *= 1 - 0.32 * smooth(clamp01((n.z - 0.05) / 0.6)) * smooth(clamp01((0.4 - n.y) / 0.8))
      }
      return r
    }
    const largeOpts = {
      detail: 14,
      scale: [1.75, 1.05, 1.45] as [number, number, number],
      amp: 0.12,
      freq: 1.9,
      seed: 21,
      shape: largeShape,
      cavity: 1.8,
    }
    return {
      large: blobGeometry(largeOpts),
      tunnelBore: tunnelBoreGeometry(),
      factor: blobGeometry({
        detail: 8,
        scale: [0.24, 0.72, 0.24],
        amp: 0.12,
        freq: 2.2,
        seed: 28,
      }),
      small: blobGeometry({
        detail: 12,
        scale: [1.45, 0.55, 1.15],
        amp: 0.13,
        freq: 2.1,
        seed: 22,
        cavity: 1.8,
        // Head and platform are part of the same small-subunit surface.
        shape: (n) =>
          (1 -
            0.12 *
              smooth(clamp01((n.y - 0.5) / 0.3)) *
              smooth(clamp01((0.35 - Math.abs(n.z)) / 0.2))) *
          (1 + lobe(n, LOBE_HEAD, 0.16, 0.06) + lobe(n, LOBE_PLAT, 0.12, 0.05)),
      }),
      bead: new THREE.SphereGeometry(1, 24, 18),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      trna: auditTrna(trnaGeometry()),
      capDome: blobGeometry({
        detail: 5,
        scale: [0.13, 0.14, 0.14],
        amp: 0.04,
        freq: 2,
        seed: 44,
        shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1),
      }),
    }
  }, [])

  const reveal = useMemo(() => {
    const r = revealMaterial(
      C.machineryAlt,
      roleParams("protein", C.machineryAlt, { roughness: 0.56, vertexColors: true })
    )
    // Task 03 pilot: chained after the Reveal hook (its uFront / uCut / vRevZ and key are retained).
    applySurfaceFinish(r.m, RIBOSOME_FINISH, { name: "ribosome-large-reveal" })
    return r
  }, [])
  const m = useMemo(
    () => ({
      // Ribosome subunits: baked cavity shading defines the tRNA groove, lobes and tunnel mouth.
      // Small subunit: a cooler slate-blue of the machinery family, so it reads apart from the lavender
      // large subunit at a glance.
      small: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", O.ribosomeSmall, { roughness: 0.58, vertexColors: true }),
          RIBOSOME_FINISH,
          { name: "ribosome-small" }
        ),
        SCATTER
      ),
      // Large subunit: one material whose front fades softly in Reveal (no hard slice).
      large: reveal.m,
      // Interior wall seen through the faded front: harmonized soft world-Z fade (no hard clipping rim).
      largeInner: applySurfaceFinish(
        revealInnerMaterial(
          O.ribosomeInner,
          reveal.u,
          roleParams("protein", O.ribosomeInner, {
            roughness: 0.75,
            clearcoat: 0,
            side: THREE.BackSide,
            vertexColors: true,
          })
        ),
        RIBOSOME_INNER_FINISH,
        { name: "ribosome-large-inner" }
      ),
      // Concave polypeptide exit tunnel bore (BackSide so it cradles the peptide from behind without occluding it).
      tunnel: tunnelBoreMaterial(),
      // Reveal depth pre-pass: writes only the NEAREST shell depth (after all opaque parts), so the
      // transparent front blends exactly one layer per pixel; concave groove / crater faces no longer
      // stack on top of each other in arbitrary triangle order. A small polygon offset pushes the
      // pre-pass depth fractionally back so the colour pass (LessEqual) always passes on that layer.
      largeDepth: new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: true,
        transparent: true,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      bond: roleMat("protein", C.peptide, { roughness: 0.55, emissiveIntensity: 0.03 }),
      coding: roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 }),
      // Non-coding UTRs: slightly softer amber so the 18-nt coding window reads subtly distinct while preserving continuity.
      utr: roleMat("nucleic", "#C99A58", { roughness: 0.5, emissiveIntensity: 0.03 }),
      // 5′ cap and poly(A) tail: identical colours to processing and export (one logical message).
      capM: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      tail: roleMat("nucleic", MESSAGE.colors.tail, { roughness: 0.46, emissiveIntensity: 0.04 }),
      // One material per tRNA so each can fade in as it arrives and out as it leaves (no pop-in).
      trnas: Array.from({ length: NT }, () =>
        roleMat("nucleic", "#ffffff", {
          roughness: 0.5,
          clearcoat: PALETTE_FINISH.trnaCoat,
          vertexColors: true,
          emissive: C.trna,
        })
      ),
      peptide: roleMat("protein", C.peptide, { roughness: 0.5, emissiveIntensity: 0.04 }),
      // One warm, light tint per amino acid (Met, Ala, Phe, Glu, Leu): same peptide family, each unique.
      peptides: AA_COLORS.map((c) =>
        roleMat("protein", c, { roughness: 0.5, emissiveIntensity: 0.04 })
      ),
      // Release factor: coral with matching protein surface finish + soft scatter.
      factor: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", O.releaseFactor, { roughness: 0.6 }),
          finishFor("translation: release factor", g.factor),
          { name: "tl-release-factor" }
        ),
        SCATTER
      ),
    }),
    [reveal, g]
  )
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("tl.ribosome", [m.small, m.large, m.largeInner], 0.3)
  useHighlight("tl.trna", m.trnas, 0.45)
  useHighlight("tl.mrna", [m.coding, m.utr, m.capM, m.tail], 0.5, 0.05)

  const codingRef = useRef<THREE.InstancedMesh>(null)
  const utrRef = useRef<THREE.InstancedMesh>(null)
  const trnaRefs = useRef<(THREE.Group | null)[]>([])
  const resRefs = useRef<(THREE.Mesh | null)[]>([])
  const trnaAnchor = useRef<THREE.Object3D | null>(null)
  const pepAnchor = useRef<THREE.Object3D | null>(null)
  const factorRef = useRef<THREE.Group>(null)
  const factorAnchor = useRef<THREE.Object3D | null>(null)
  const innerRef = useRef<THREE.Mesh>(null)
  const tunnelRef = useRef<THREE.Mesh>(null)
  const depthRef = useRef<THREE.Mesh>(null)
  const shellRef = useRef<THREE.Mesh>(null)
  const linkRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const tailLinkRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Mesh>(null)
  const capLinkRef = useRef<THREE.Mesh>(null)
  const capAnchor = useRef<THREE.Object3D | null>(null)
  const largeRef = useRef<THREE.Group>(null)
  const smallRef = useRef<THREE.Group>(null)
  // Picking follows what is visible: in Reveal, hits on the faded front (world z beyond the cut band)
  // pass through to the tRNAs / mRNA inside; the opaque back and the interior wall stay selectable.
  const pick = useMemo(() => {
    const tmp: THREE.Intersection[] = []
    return {
      shell: (rc: THREE.Raycaster, hits: THREE.Intersection[]) => {
        const o = shellRef.current
        if (!o) return
        tmp.length = 0
        THREE.Mesh.prototype.raycast.call(o, rc, tmp)
        const see = reveal.u.uFront.value < 0.6
        for (const hit of tmp) if (!see || hit.point.z < reveal.u.uCut.value) hits.push(hit)
      },
      inner: (rc: THREE.Raycaster, hits: THREE.Intersection[]) => {
        const o = innerRef.current
        if (!o || !o.visible) return
        tmp.length = 0
        THREE.Mesh.prototype.raycast.call(o, rc, tmp)
        // Drop hits on the faded-out front lip of the interior wall (tracking largeRef.position.z).
        const pickZ = reveal.u.uCut.value + (INNER_PICK_Z - CUT_Z)
        for (const hit of tmp) if (hit.point.z < pickZ) hits.push(hit)
      },
    }
  }, [reveal])
  const bondRef = useRef<THREE.InstancedMesh>(null)
  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      B: new THREE.Vector3(),
      M: new THREE.Matrix4(),
      pose: Array.from({ length: NT }, () => new THREE.Vector3()),
      acc: Array.from({ length: NT }, () => new THREE.Vector3()),
      dock: Array.from({ length: NT }, () => new THREE.Vector3()),
      accDock: Array.from({ length: NT }, () => new THREE.Vector3()),
      sc: new Array<number>(NT).fill(0),
      Q: new THREE.Vector3(),
      Z: new THREE.Matrix4().makeScale(0, 0, 0),
    }),
    []
  )

  // eslint-disable-next-line complexity -- per-frame translation animation; split each phase into a helper before adding one
  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const cod = codingRef.current,
      utr = utrRef.current
    if (!cod || !utr) return
    const { P, B, M, pose, acc, dock, accDock, sc, Q, Z } = t
    const p = store.getProgress()
    const phase = tlPhase(p)
    // Before elongation the mRNA is displaced upstream: the cap starts at the small subunit and the
    // complex scans to AUG (tlShift itself stays 0 → 4 for the codon strip).
    const shift = tlShift(p) - SCAN_CODONS * (1 - tlScan(p))

    // mRNA slides 5′→3′ through the ribosome one codon per translocation.
    let ci = 0
    let ui = 0
    let li = 0
    const lk = linkRef.current
    for (let i = 0; i < NBODY; i++) {
      const q = i - U5 // nucleotide index from the A of AUG
      {
        const x = ntX(q) - shift * CW
        P.set(x, mrnaY(x), 0.18 + mrnaY(x * 1.3) * 0.6)
        if (q >= 0 && q < NCODING) cod.setMatrixAt(ci++, sphereMatrix(P, 0.1, M))
        else utr.setMatrixAt(ui++, sphereMatrix(P, 0.1, M))
        // Continuous backbone, as in the earlier chapters' strands.
        if (lk && i > 0) lk.setMatrixAt(li++, cylinderMatrix(B, P, 0.035, M))
        if (i === 0) {
          const cap = capRef.current
          if (cap) {
            cap.position.set(P.x - CAP_GAP, P.y, P.z)
            const cl = capLinkRef.current
            if (cl) {
              cylinderMatrix(cap.position, P, 0.034, M)
              M.decompose(cl.position, cl.quaternion, cl.scale)
            }
          }
        }
        B.copy(P)
      }
    }
    if (lk) {
      publishInstanceMatrices(lk)
    }
    // Poly(A) tail trailing the 3′ end, continuous with the last bead.
    const tb = tailRef.current
    const tlk = tailLinkRef.current
    if (tb && tlk) {
      for (let j = 0; j < TAIL_N; j++) {
        const x = B.x + 0.18
        P.set(x, mrnaY(x), 0.18 + mrnaY(x * 1.3) * 0.6)
        tb.setMatrixAt(j, sphereMatrix(P, 0.08, M))
        tlk.setMatrixAt(j, cylinderMatrix(B, P, 0.03, M))
        B.copy(P)
      }
      publishInstanceMatrices(tb)
      publishInstanceMatrices(tlk)
    }
    const ca = capAnchor.current
    if (ca && capRef.current) ca.position.copy(capRef.current.position).add(P.set(0, 0.28, 0))

    // Subunits: the large one waits above / behind until the initiator tRNA is at AUG, then joins;
    // after termination both let go of the message.
    const join = tlJoin(p)
    const split = tlSplit(p)
    const lg = largeRef.current
    if (lg) {
      lg.position
        .copy(LARGE_AWAY)
        .multiplyScalar(1 - join)
        .addScaledVector(LARGE_SPLIT, split)
      // Keep the soft Reveal cut plane anchored to the 60S subunit during initiation join and termination split.
      reveal.u.uCut.value = CUT_Z + lg.position.z
    }
    const sm = smallRef.current
    if (sm) {
      const arr = tlInitArrive(p)
      sm.visible = arr > 0
      const ss = picPose(arr, sm.position)
      sm.position.addScaledVector(SMALL_SPLIT, split)
      sm.scale.setScalar(Math.max(0.001, ss))
      // The pre-initiation complex fades in as it approaches (same ramp as the initiator tRNA).
      const op = smoothstep(0, 0.45, arr)
      m.small.opacity = op
      const tr = op < 0.999
      if (m.small.transparent !== tr) m.small.transparent = tr
      m.small.depthWrite = op > 0.9
    }
    publishInstanceMatrices(cod)
    publishInstanceMatrices(utr)

    // tRNAs: arrive at A, shift to P and E, then leave.
    let newest = -1
    for (let j = 0; j < NT; j++) {
      sc[j] = trnaPose(j, p, pose[j])
      acc[j].copy(ACC).multiplyScalar(sc[j]).add(pose[j])
      const scDock = trnaPose(j, p, dock[j], false)
      accDock[j].copy(ACC).multiplyScalar(scDock).add(dock[j])
      const grp = trnaRefs.current[j]
      if (grp) {
        grp.visible = sc[j] > 0.001
        grp.position.copy(pose[j])
        grp.scale.setScalar(Math.max(0.001, sc[j]))
        // Fade in while arriving, out while leaving (E-site exit or final release).
        const arr = j === 0 ? tlInitArrive(p) : tlArrive(j, p)
        const leave = Math.max(clamp01(trnaSigma(j, p) - 2), tlTerminalExit(j, p))
        const op = smoothstep(0, 0.45, arr) * (1 - smoothstep(0.45, 1, leave))
        const tm = m.trnas[j]
        tm.opacity = op
        const tr = op < 0.999
        if (tm.transparent !== tr) tm.transparent = tr
        tm.depthWrite = op > 0.9
      }
      if (sc[j] > 0.6 && trnaSigma(j, p) < 2) newest = j
    }

    // Peptide chain: hops onto the newest amino acid, grows out of the exit tunnel, released at stop.
    const { holder } = phase
    const h = holder.kind === "trna" ? holder.codon : holder.kind === "released" ? TL.CYCLES : 0
    const tau = h > 0 ? tlTransfer(h, p) : 1
    const rel = tlRelease(p)
    // The chain hangs from the docked attachment point, so departing tRNAs never drag it away.
    if (h === 0) B.copy(accDock[0])
    else B.copy(accDock[h - 1]).lerp(accDock[h], tau)
    for (let r = 0; r < NT; r++) {
      const mesh = resRefs.current[r]
      if (!mesh) continue
      if (r < h) {
        chainPoint(B, (h - 1 - r + tau) * RES_SP + rel * RELEASE_TRAVEL, mesh.position)
        mesh.visible = true
      } else if (r === h) {
        if (tau >= 1) chainPoint(accDock[h], rel * RELEASE_TRAVEL, mesh.position)
        else mesh.position.copy(acc[h])
        // Met rides in on the initiator tRNA: hidden until it arrives.
        mesh.visible = h > 0 || sc[0] > 0.001
      } else {
        mesh.position.copy(acc[r])
        mesh.visible = sc[r] > 0.001
      }
      mesh.scale.setScalar(0.17 * (r > h || h === 0 ? Math.max(0.001, sc[r]) : 1))
    }
    // Released chain: eases from its tunnel-exit pose to an unobstructed presentation beside the ribosome
    // (N-terminus Met leading). A five-residue schematic chain: no folded protein is implied.
    const pres = tlPresent(p)
    if (pres > 0) {
      for (let r = 0; r < NT; r++) {
        const mesh = resRefs.current[r]
        if (!mesh) continue
        Q.copy(PRESENT_AT).addScaledVector(PRESENT_DIR, (2 - r) * PRESENT_SP)
        Q.y += r % 2 === 0 ? 0.09 : -0.09
        mesh.position.lerp(Q, pres)
      }
    }
    // Peptide bonds only between residues that are actually linked (never between free charged tRNAs).
    const bonds = bondRef.current
    if (bonds) {
      for (let r = 0; r < NT - 1; r++) {
        const a = resRefs.current[r]
        const b = resRefs.current[r + 1]
        const linked = r + 1 < phase.residues
        bonds.setMatrixAt(r, linked && a && b ? cylinderMatrix(a.position, b.position, 0.05, M) : Z)
      }
      bonds.instanceMatrix.needsUpdate = true
    }

    // Release factor: a distinct protein (no amino acid) binds the stop codon in the A site, then leaves.
    const rf = factorRef.current
    if (rf) {
      const fin = tlFactorIn(p)
      const fout = tlFactorOut(p)
      rf.visible = fin > 0.001 && fout < 0.98
      rf.position
        .set(CW, 0, 0.18)
        .addScaledVector(ARRIVE_OFF, 1 - fin)
        .addScaledVector(DEPART, fout)
      rf.scale.setScalar(Math.max(0.001, (0.45 + 0.55 * fin) * (1 - 0.85 * fout)))
      const fop = smoothstep(0, 0.45, fin) * (1 - smoothstep(0.45, 1, fout))
      m.factor.opacity = fop
      const ftr = fop < 0.999
      if (m.factor.transparent !== ftr) m.factor.transparent = ftr
      m.factor.depthWrite = fop > 0.9
      const fa = factorAnchor.current
      if (fa) {
        fa.visible = rf.visible && fin > 0.6 && fout < 0.3
        fa.position.copy(rf.position).add(P.set(0.05, 1.75 * rf.scale.x, 0.05))
      }
    }

    // Overview: the large subunit is a plain opaque surface. Reveal: a soft transparent front (no depth
    // write, drawn after all opaque parts) over an opaque interior wall, so nothing self-occludes.
    const front = reveal.u.uFront
    const target = s.views[IDX] === "b" ? REVEAL_FRONT : 1
    front.value =
      s.reducedMotion || isCaptureStill()
        ? target
        : front.value + (target - front.value) * Math.min(1, dt * 7)
    if (Math.abs(front.value - target) < 0.002) front.value = target
    const seeThrough = front.value < 0.999
    if (m.large.transparent !== seeThrough || m.large.depthWrite === seeThrough) {
      m.large.transparent = seeThrough
      m.large.depthWrite = !seeThrough
    }
    if (innerRef.current) innerRef.current.visible = seeThrough
    if (tunnelRef.current) {
      const revK = clamp01((1 - front.value) / (1 - REVEAL_FRONT))
      m.tunnel.opacity = 0.88 * revK
      tunnelRef.current.visible = revK > 0.01
    }
    if (depthRef.current) depthRef.current.visible = seeThrough

    const ta = trnaAnchor.current
    if (ta) {
      ta.visible = newest >= 0
      if (newest >= 0) ta.position.copy(pose[newest]).add(P.set(-0.1, 1.15, 0.4))
    }
    const pa = pepAnchor.current
    if (pa) {
      pa.visible = (h >= 1 && phase.residues > h) || rel > 0
      const rr = resRefs.current[pres > 0.5 ? 2 : 0]
      if (rr) pa.position.copy(rr.position).add(P.set(0, 0.27, 0))
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const trnas = [0, 1, 2, 3, 4]

  return (
    <group visible={visible}>
      {/* Warm local key on the peptide exit */}
      <pointLight
        color="#ffd59a"
        intensity={1.3}
        distance={3.4}
        decay={2}
        position={[0.4, 2.6, 0.9]}
      />

      {/* Ribosome: small subunit below the mRNA, larger subunit above with a carved front groove */}
      <group {...h("tl.ribosome")}>
        <group ref={smallRef}>
          <mesh geometry={g.small} material={m.small} position={[0.1, -0.65, 0.05]} />
        </group>
        <group ref={largeRef}>
          {/* Order: opaque parts (small subunit, tRNAs, mRNA, peptide) → soft-faded interior wall (1) →
            concave exit tunnel bore (2) → shell depth pre-pass (3) → transparent shell colour (4). */}
          <mesh
            ref={innerRef}
            geometry={g.large}
            material={m.largeInner}
            position={[0.25, 1.35, -0.4]}
            scale={0.985}
            renderOrder={1}
            raycast={pick.inner}
          />
          <mesh
            ref={tunnelRef}
            geometry={g.tunnelBore}
            material={m.tunnel}
            renderOrder={2}
            visible={false}
            raycast={noRaycast}
          />
          <mesh
            ref={depthRef}
            geometry={g.large}
            material={m.largeDepth}
            position={[0.25, 1.35, -0.4]}
            renderOrder={3}
            raycast={noRaycast}
          />
          <mesh
            ref={shellRef}
            geometry={g.large}
            material={m.large}
            position={[0.25, 1.35, -0.4]}
            renderOrder={4}
            raycast={pick.shell}
          />
          <object3D ref={anchorRef("tl.ribosome")} position={[0.3, 2.5, -0.4]} />
        </group>
      </group>

      <group ref={factorRef} visible={false}>
        <mesh
          geometry={g.factor}
          material={m.factor}
          position={[0.05, 0.85, 0.05]}
          rotation={[0, 0, -0.15]}
          raycast={noRaycast}
        />
      </group>

      <group {...h("tl.mrna")}>
        <instancedMesh ref={codingRef} args={[g.bead, m.coding, NCODING]} frustumCulled={false} />
        <instancedMesh ref={utrRef} args={[g.bead, m.utr, NBODY - NCODING]} frustumCulled={false} />
        <instancedMesh ref={linkRef} args={[g.link, m.coding, NBODY - 1]} frustumCulled={false} />
        <instancedMesh ref={tailRef} args={[g.bead, m.tail, TAIL_N]} frustumCulled={false} />
        <instancedMesh ref={tailLinkRef} args={[g.link, m.tail, TAIL_N]} frustumCulled={false} />
        {/* 5′ cap: same smooth dome + covalent bridge as in transcription / processing / export. */}
        <mesh ref={capRef} geometry={g.capDome} material={m.capM} rotation={[0, Math.PI, 0]} />
        <mesh ref={capLinkRef} geometry={g.link} material={m.capM} />
      </group>

      {trnas.map((j) => (
        <group key={j} ref={(el) => (trnaRefs.current[j] = el)} visible={false} {...h("tl.trna")}>
          <mesh geometry={g.trna} material={m.trnas[j]} />
        </group>
      ))}

      {trnas.map((r) => (
        <mesh
          key={r}
          ref={(el) => (resRefs.current[r] = el)}
          geometry={g.bead}
          material={m.peptides[r]}
          visible={false}
          raycast={noRaycast}
        />
      ))}
      <instancedMesh
        ref={bondRef}
        args={[g.link, m.bond, NT - 1]}
        frustumCulled={false}
        raycast={noRaycast}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          factorAnchor.current = o
          anchorRef("tl.factor")(o)
        }}
      />

      <object3D
        ref={(o: THREE.Object3D | null) => {
          capAnchor.current = o
          anchorRef("tl.cap")(o)
        }}
      />
      <object3D ref={anchorRef("tl.mrna")} position={[2.7, 0.15, 0.18]} />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          trnaAnchor.current = o
          anchorRef("tl.trna")(o)
        }}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          pepAnchor.current = o
          anchorRef("tl.peptide")(o)
        }}
      />
    </group>
  )
}
