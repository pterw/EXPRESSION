import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, smooth, tlArrive, tlFactorIn, tlFactorOut, tlMove, tlRelease, tlShift, tlTerminalExit, tlTransfer } from "../timeline"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { blobGeometry, fadeMaterial, hotspotHandlers, mat, noRaycast, smoothstep, sphereMatrix, sweep, useHighlight } from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"

const IDX = 4
const CW = 0.66 // codon width; A site at +CW, P at 0, E at -CW (ribosome frame)
const C0 = -6
const C1 = 11
const NT = 5 // tRNAs: initiator (0) + four elongation tRNAs
const ACC = new THREE.Vector3(0.3, 1.52, -0.2) // amino-acid end, tRNA local
const ARRIVE_OFF = new THREE.Vector3(1.5, 2.3, 2.4)
const EXIT_OFF = new THREE.Vector3(-1.4, 1.5, 1.9)
/** Departure of the deacylated tRNA left in the P site after release, and of the release factor. */
const DEPART = new THREE.Vector3(-0.4, 1.8, 2.4)
const RELEASE_TRAVEL = 2.2
const TUNNEL_DIR = new THREE.Vector3(-0.075, 0.99, -0.09).normalize()
const TUNNEL = [new THREE.Vector3(0.45, 1.95, -0.3), new THREE.Vector3(0.3, 2.45, -0.5), new THREE.Vector3(0.05, 2.95, -0.6)]
const EXT = new THREE.Vector3(-0.3, 0.95, -0.1).normalize()
const RES_SP = 0.32
/**
 * Reveal cut through the large subunit (world z). Clipping planes give a per-pixel, perfectly
 * smooth cut edge instead of the zig-zag left by removing whole triangles.
 */
const CUT_Z = -0.05
const BACK_CLIP = [new THREE.Plane(new THREE.Vector3(0, 0, -1), CUT_Z)]
const FRONT_CLIP = [new THREE.Plane(new THREE.Vector3(0, 0, 1), -CUT_Z)]

const ELBOW = new THREE.Vector3(-0.1, 0.85, 0.38)
const TRNA_BODY = "#87B5A0"
const TRNA_ANTICODON = "#5F8A76"

function tint(geo: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex)
  const a = new Float32Array(geo.attributes.position.count * 3)
  for (let i = 0; i < a.length; i += 3) {
    a[i] = c.r
    a[i + 1] = c.g
    a[i + 2] = c.b
  }
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3))
  if (geo.attributes.uv) geo.deleteAttribute("uv")
  return geo
}

/**
 * tRNA as one continuous, smoothly swept L: the anticodon arm rises from the mRNA, bends through a
 * thickened elbow (the D/T loops) and runs on as the acceptor arm, tapering to the CCA end that holds
 * the amino acid. The anticodon loop is a short rounded bar with three base "teeth" that pair with the
 * codon — no balls on sticks.
 */
function trnaGeometry() {
  const body = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0, 0.2, 0.08),
      new THREE.Vector3(-0.05, 0.5, 0.24),
      ELBOW,
      new THREE.Vector3(0.08, 1.1, 0.16),
      new THREE.Vector3(0.24, 1.36, -0.1),
      ACC.clone(),
    ],
    false,
    "centripetal",
  )
  const bodyCol = new THREE.Color(TRNA_BODY)
  const antiCol = new THREE.Color(TRNA_ANTICODON)
  const parts: THREE.BufferGeometry[] = [
    sweep(
      body,
      (t) => 0.1 + 0.045 * Math.exp(-(((t - 0.42) / 0.12) ** 2)) - 0.045 * smoothstep(0.82, 1, t),
      72,
      14,
      true,
      (t, out) => out.copy(bodyCol).lerp(antiCol, 1 - smoothstep(0.04, 0.12, t)),
    ),
    // Anticodon loop: a rounded bar across the bottom of the arm.
    sweep(
      new THREE.CatmullRomCurve3([new THREE.Vector3(-0.25, 0.18, 0.06), new THREE.Vector3(0, 0.15, 0.08), new THREE.Vector3(0.25, 0.18, 0.06)]),
      () => 0.062,
      24,
      12,
      true,
      (_, out) => out.copy(antiCol),
    ),
    // D/T loops packed at the elbow give it its compact 3D L shape.
    tint(blobGeometry({ detail: 4, scale: [0.16, 0.13, 0.12], amp: 0.1, freq: 2.2, seed: 29 }).translate(ELBOW.x - 0.06, ELBOW.y + 0.03, ELBOW.z + 0.05), TRNA_BODY),
  ]
  // Three anticodon bases reaching down to pair with the codon.
  for (const x of [-0.2, 0, 0.2]) {
    parts.push(
      sweep(new THREE.LineCurve3(new THREE.Vector3(x, 0.16, 0.07), new THREE.Vector3(x, 0.035, 0.1)), () => 0.032, 8, 10, true, (_, out) => out.copy(antiCol)),
    )
  }
  return mergeGeometries(parts)!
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
  const a = j === 0 ? 1 : tlArrive(j, p)
  const x = terminal ? tlTerminalExit(j, p) : 0
  if ((j > 0 && a <= 0) || sig >= 2.98 || x >= 0.98) {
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
  if (j > 0 && a < 1) {
    out.addScaledVector(ARRIVE_OFF, 1 - a)
    sc *= 0.45 + 0.55 * a
  }
  if (x > 0) {
    // E-site tRNA leaves like earlier ones; the last P-site tRNA departs after the chain is freed.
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

export function TranslationScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    const largeShape = (n: THREE.Vector3) => {
      // Front groove for tRNA sites + a shallow crater at the exit tunnel mouth.
      let r = 1 - 0.07 * smoothstep(0.93, 0.995, n.dot(TUNNEL_DIR))
      if (n.z > 0.05 && n.y < 0.4) {
        r *= 1 - 0.32 * smooth(clamp01((n.z - 0.05) / 0.6)) * smooth(clamp01((0.4 - n.y) / 0.8))
      }
      return r
    }
    const largeOpts = { detail: 14, scale: [1.75, 1.05, 1.45] as [number, number, number], amp: 0.12, freq: 1.9, seed: 21, shape: largeShape, cavity: 1.8 }
    return {
      large: blobGeometry(largeOpts),
      // Distinct lobes: central protuberance + stalks on the large subunit; head + platform on the small.
      cp: blobGeometry({ detail: 10, scale: [0.5, 0.45, 0.45], amp: 0.14, freq: 2.2, seed: 23, cavity: 1.6 }),
      stalkL: blobGeometry({ detail: 8, scale: [0.32, 0.55, 0.3], amp: 0.15, freq: 2.4, seed: 24, cavity: 1.6 }),
      stalkP: blobGeometry({ detail: 8, scale: [0.28, 0.45, 0.28], amp: 0.15, freq: 2.4, seed: 25, cavity: 1.6 }),
      head: blobGeometry({ detail: 10, scale: [0.58, 0.46, 0.62], amp: 0.13, freq: 2.2, seed: 26, cavity: 1.6 }),
      platform: blobGeometry({ detail: 8, scale: [0.48, 0.34, 0.5], amp: 0.14, freq: 2.3, seed: 27, cavity: 1.6 }),
      factor: blobGeometry({ detail: 8, scale: [0.24, 0.72, 0.24], amp: 0.12, freq: 2.2, seed: 28 }),
      small: blobGeometry({
        detail: 12,
        scale: [1.45, 0.55, 1.15],
        amp: 0.13,
        freq: 2.1,
        seed: 22,
        cavity: 1.8,
        shape: (n) => 1 - 0.12 * smooth(clamp01((n.y - 0.5) / 0.3)) * smooth(clamp01((0.35 - Math.abs(n.z)) / 0.2)),
      }),
      bead: new THREE.SphereGeometry(1, 24, 18),
      trna: trnaGeometry(),
    }
  }, [])

  const m = useMemo(
    () => ({
      // Ribosome subunits: baked cavity shading defines the tRNA groove, lobes and tunnel mouth.
      small: mat(C.machinery, { roughness: 0.54, vertexColors: true }),
      largeBack: mat(C.machineryAlt, { roughness: 0.5, clippingPlanes: BACK_CLIP, vertexColors: true }),
      // Interior seen through the cut: a slightly deeper tone so the section reads as a clean face.
      largeInner: mat("#77749E", { roughness: 0.75, side: THREE.BackSide, clippingPlanes: BACK_CLIP, vertexColors: true }),
      largeFront: mat(C.machineryAlt, { roughness: 0.5, transparent: true, opacity: 1, clippingPlanes: FRONT_CLIP, vertexColors: true }),
      coding: mat(C.rna, { roughness: 0.42, emissiveIntensity: 0.06 }),
      utr: mat("#B98E5C", { roughness: 0.52, emissiveIntensity: 0.03 }),
      trna: mat("#ffffff", { roughness: 0.48, clearcoat: 0.35, vertexColors: true, emissive: C.trna }),
      peptide: mat(C.peptide, { roughness: 0.42, emissiveIntensity: 0.04 }),
      factor: mat("#C9B6DD", { roughness: 0.55 }),
    }),
    [],
  )

  useHighlight("tl.ribosome", [m.small, m.largeBack, m.largeInner, m.largeFront], 0.3)
  useHighlight("tl.trna", [m.trna], 0.45)
  useHighlight("tl.mrna", [m.coding, m.utr], 0.5, 0.05)

  const codingRef = useRef<THREE.InstancedMesh>(null)
  const utrRef = useRef<THREE.InstancedMesh>(null)
  const trnaRefs = useRef<(THREE.Group | null)[]>([])
  const resRefs = useRef<(THREE.Mesh | null)[]>([])
  const trnaAnchor = useRef<THREE.Object3D>(null)
  const pepAnchor = useRef<THREE.Object3D>(null)
  const factorRef = useRef<THREE.Group>(null)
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
    }),
    [],
  )

  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const cod = codingRef.current, utr = utrRef.current
    if (!cod || !utr) return
    const { P, B, M, pose, acc, dock, accDock, sc } = t
    const p = store.getProgress()
    const shift = tlShift(p)

    // mRNA slides 5′→3′ through the ribosome one codon per translocation.
    let ci = 0
    let ui = 0
    for (let c = C0; c <= C1; c++) {
      for (let k = 0; k < 3; k++) {
        const x = (c - shift) * CW + (k - 1) * 0.2
        P.set(x, mrnaY(x), 0.18 + mrnaY(x * 1.3) * 0.6)
        if (c >= 0 && c <= 5) cod.setMatrixAt(ci++, sphereMatrix(P, 0.1, M))
        else utr.setMatrixAt(ui++, sphereMatrix(P, 0.09, M))
      }
    }
    cod.instanceMatrix.needsUpdate = true
    utr.instanceMatrix.needsUpdate = true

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
      }
      if (sc[j] > 0.6 && trnaSigma(j, p) < 2) newest = j
    }

    // Peptide chain: hops onto the newest amino acid, grows out of the exit tunnel, released at stop.
    let h = 0
    for (let k = 1; k <= 4; k++) if (tlTransfer(k, p) > 0) h = k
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
        mesh.visible = true
      } else {
        mesh.position.copy(acc[r])
        mesh.visible = sc[r] > 0.001
      }
      mesh.scale.setScalar(0.17 * (r > h ? Math.max(0.001, sc[r]) : 1))
    }

    // Release factor: a distinct protein (no amino acid) binds the stop codon in the A site, then leaves.
    const rf = factorRef.current
    if (rf) {
      const fin = tlFactorIn(p)
      const fout = tlFactorOut(p)
      rf.visible = fin > 0.001 && fout < 0.98
      rf.position.set(CW, 0, 0.18).addScaledVector(ARRIVE_OFF, 1 - fin).addScaledVector(DEPART, fout)
      rf.scale.setScalar(Math.max(0.001, (0.45 + 0.55 * fin) * (1 - 0.85 * fout)))
    }

    fadeMaterial(m.largeFront, s.views[IDX] === "b" ? 0.12 : 1, dt, s.reducedMotion)

    const ta = trnaAnchor.current
    if (ta) {
      ta.visible = newest >= 0
      if (newest >= 0) ta.position.copy(pose[newest]).add(P.set(-0.1, 1.15, 0.4))
    }
    const pa = pepAnchor.current
    if (pa) {
      pa.visible = (h >= 1 && tau > 0.5) || rel > 0
      const r0 = resRefs.current[0]
      if (r0) pa.position.copy(r0.position).add(P.set(0, 0.25, 0))
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const trnas = [0, 1, 2, 3, 4]

  return (
    <group visible={visible}>
      {/* Warm local key on the peptide exit */}
      <pointLight color="#ffd59a" intensity={1.3} distance={3.4} decay={2} position={[0.4, 2.6, 0.9]} />

      {/* Ribosome: small subunit below the mRNA, larger subunit above with a carved front groove */}
      <group {...h("tl.ribosome")}>
        <mesh geometry={g.small} material={m.small} position={[0.1, -0.65, 0.05]} />
        <mesh geometry={g.large} material={m.largeBack} position={[0.25, 1.35, -0.4]} />
        <mesh geometry={g.large} material={m.largeInner} position={[0.25, 1.35, -0.4]} />
        <mesh geometry={g.large} material={m.largeFront} position={[0.25, 1.35, -0.4]} renderOrder={3} />
        <mesh geometry={g.cp} material={m.largeBack} position={[0.7, 2.2, -0.95]} />
        <mesh geometry={g.stalkL} material={m.largeBack} position={[-1.55, 1.6, -0.55]} rotation={[0, 0, 0.5]} />
        <mesh geometry={g.stalkP} material={m.largeBack} position={[1.8, 1.5, -0.35]} rotation={[0, 0, -0.5]} />
        <mesh geometry={g.head} material={m.small} position={[-0.95, -0.66, 0.25]} />
        <mesh geometry={g.platform} material={m.small} position={[1.1, -0.75, -0.3]} />
      </group>

      <group ref={factorRef} visible={false}>
        <mesh geometry={g.factor} material={m.factor} position={[0.05, 0.85, 0.05]} rotation={[0, 0, -0.15]} raycast={noRaycast} />
      </group>

      <group {...h("tl.mrna")}>
        <instancedMesh ref={codingRef} args={[g.bead, m.coding, 18]} frustumCulled={false} />
        <instancedMesh ref={utrRef} args={[g.bead, m.utr, (C1 - C0 + 1 - 6) * 3]} frustumCulled={false} />
      </group>

      {trnas.map((j) => (
        <group key={j} ref={(el) => (trnaRefs.current[j] = el)} visible={false} {...h("tl.trna")}>
          <mesh geometry={g.trna} material={m.trna} />
        </group>
      ))}

      {trnas.map((r) => (
        <mesh key={r} ref={(el) => (resRefs.current[r] = el)} geometry={g.bead} material={m.peptide} visible={false} raycast={noRaycast} />
      ))}

      <object3D ref={anchorRef("tl.ribosome")} position={[0.3, 2.5, -0.4]} />
      <object3D ref={anchorRef("tl.mrna")} position={[2.7, 0.15, 0.18]} />
      <object3D ref={(o: THREE.Object3D | null) => { trnaAnchor.current = o; anchorRef("tl.trna")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { pepAnchor.current = o; anchorRef("tl.peptide")(o) }} />
    </group>
  )
}
