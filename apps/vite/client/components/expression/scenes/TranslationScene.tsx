import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, smooth, tlArrive, tlMove, tlRelease, tlShift, tlTransfer } from "../timeline"
import { blobGeometry, fadeMaterial, hotspotHandlers, mat, noRaycast, sphereMatrix, useHighlight } from "../three/helpers"

const IDX = 4
const CW = 0.66 // codon width; A site at +CW, P at 0, E at -CW (ribosome frame)
const C0 = -6
const C1 = 11
const NT = 5 // tRNAs: initiator (0) + four elongation tRNAs
const ACC = new THREE.Vector3(0.3, 1.52, -0.2) // amino-acid end, tRNA local
const ARRIVE_OFF = new THREE.Vector3(1.5, 2.3, 2.4)
const EXIT_OFF = new THREE.Vector3(-1.4, 1.5, 1.9)
const TUNNEL = [new THREE.Vector3(0.45, 1.95, -0.3), new THREE.Vector3(0.3, 2.45, -0.5), new THREE.Vector3(0.05, 2.95, -0.6)]
const EXT = new THREE.Vector3(-0.3, 0.95, -0.1).normalize()
const RES_SP = 0.32

const ARM1 = [new THREE.Vector3(0, 0.14, 0.1), new THREE.Vector3(-0.1, 0.85, 0.38)] as const
const ARM2 = [new THREE.Vector3(-0.1, 0.85, 0.38), new THREE.Vector3(0.26, 1.38, -0.12)] as const

function armTransform(a: THREE.Vector3, b: THREE.Vector3) {
  const d = b.clone().sub(a)
  const len = d.length()
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())
  return { position: a.clone().add(b).multiplyScalar(0.5), quaternion: q, len }
}

function mrnaY(x: number) {
  const k = smooth(clamp01((Math.abs(x) - 2.2) / 1.2))
  return 0.16 * Math.sin(x * 0.9) * k
}

function trnaSigma(j: number, p: number) {
  if (j === 0) return 1 + tlMove(1, p) + tlMove(2, p)
  return tlMove(j, p) + tlMove(j + 1, p) + tlMove(j + 2, p)
}

/** Writes the tRNA base position; returns scale (0 = hidden). */
function trnaPose(j: number, p: number, out: THREE.Vector3) {
  const sig = trnaSigma(j, p)
  const a = j === 0 ? 1 : tlArrive(j, p)
  if ((j > 0 && a <= 0) || sig >= 2.98) {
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
      if (n.z > 0.05 && n.y < 0.4) {
        return 1 - 0.32 * smooth(clamp01((n.z - 0.05) / 0.6)) * smooth(clamp01((0.4 - n.y) / 0.8))
      }
      return 1
    }
    const largeOpts = { detail: 4, scale: [1.75, 1.05, 1.45] as [number, number, number], amp: 0.14, freq: 1.9, seed: 21, shape: largeShape }
    const a1 = armTransform(ARM1[0], ARM1[1])
    const a2 = armTransform(ARM2[0], ARM2[1])
    return {
      largeBack: blobGeometry({ ...largeOpts, keep: (c) => c.z < 0.35 }),
      largeFront: blobGeometry({ ...largeOpts, keep: (c) => c.z >= 0.35 }),
      small: blobGeometry({
        detail: 4,
        scale: [1.45, 0.55, 1.15],
        amp: 0.13,
        freq: 2.1,
        seed: 22,
        shape: (n) => 1 - 0.12 * smooth(clamp01((n.y - 0.5) / 0.3)) * smooth(clamp01((0.35 - Math.abs(n.z)) / 0.2)),
      }),
      bead: new THREE.SphereGeometry(1, 14, 10),
      arm1: new THREE.CapsuleGeometry(0.11, Math.max(0.05, a1.len - 0.1), 6, 12),
      arm2: new THREE.CapsuleGeometry(0.11, Math.max(0.05, a2.len - 0.1), 6, 12),
      a1,
      a2,
    }
  }, [])

  const m = useMemo(
    () => ({
      small: mat("#8580ad", { roughness: 0.66 }),
      largeBack: mat("#a29ac4", { roughness: 0.6, side: THREE.DoubleSide }),
      largeFront: mat("#a29ac4", { roughness: 0.6, transparent: true, opacity: 1 }),
      coding: mat("#F0B65B", { roughness: 0.4, emissiveIntensity: 0.3 }),
      utr: mat("#c4955a", { roughness: 0.5, emissiveIntensity: 0.15 }),
      trna: mat("#93b39a", { roughness: 0.55 }),
      anticodon: mat("#6f8f76", { roughness: 0.6 }),
      peptide: mat("#EAD9AD", { roughness: 0.45, emissiveIntensity: 0.12 }),
    }),
    [],
  )

  useHighlight("tl.ribosome", [m.small, m.largeBack, m.largeFront], 0.3)
  useHighlight("tl.trna", [m.trna, m.anticodon], 0.45)
  useHighlight("tl.mrna", [m.coding, m.utr], 0.5, 0.25)

  const codingRef = useRef<THREE.InstancedMesh>(null)
  const utrRef = useRef<THREE.InstancedMesh>(null)
  const trnaRefs = useRef<(THREE.Group | null)[]>([])
  const resRefs = useRef<(THREE.Mesh | null)[]>([])
  const trnaAnchor = useRef<THREE.Object3D>(null)
  const pepAnchor = useRef<THREE.Object3D>(null)
  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      B: new THREE.Vector3(),
      M: new THREE.Matrix4(),
      pose: Array.from({ length: NT }, () => new THREE.Vector3()),
      acc: Array.from({ length: NT }, () => new THREE.Vector3()),
      sc: new Array<number>(NT).fill(0),
    }),
    [],
  )

  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const cod = codingRef.current, utr = utrRef.current
    if (!cod || !utr) return
    const { P, B, M, pose, acc, sc } = t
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
    if (h === 0) B.copy(acc[0])
    else B.copy(acc[h - 1]).lerp(acc[h], tau)
    for (let r = 0; r < NT; r++) {
      const mesh = resRefs.current[r]
      if (!mesh) continue
      if (r < h) {
        chainPoint(B, (h - 1 - r + tau) * RES_SP + rel * 2.6, mesh.position)
        mesh.visible = true
      } else if (r === h) {
        if (tau >= 1) chainPoint(acc[h], rel * 2.6, mesh.position)
        else mesh.position.copy(acc[h])
        mesh.visible = true
      } else {
        mesh.position.copy(acc[r])
        mesh.visible = sc[r] > 0.001
      }
      mesh.scale.setScalar(0.17 * (r > h ? Math.max(0.001, sc[r]) : 1))
    }

    fadeMaterial(m.largeFront, s.views[IDX] === "b" ? 0.1 : 1, dt, s.reducedMotion)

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
      <pointLight color="#ffc070" intensity={3} distance={3.2} decay={2} position={[0.6, 1.3, 0.9]} />

      {/* Ribosome: small subunit below the mRNA, larger subunit above with a carved front groove */}
      <group {...h("tl.ribosome")}>
        <mesh geometry={g.small} material={m.small} position={[0.1, -0.65, 0.05]} />
        <mesh geometry={g.largeBack} material={m.largeBack} position={[0.25, 1.35, -0.4]} />
        <mesh geometry={g.largeFront} material={m.largeFront} position={[0.25, 1.35, -0.4]} renderOrder={3} />
      </group>

      <group {...h("tl.mrna")}>
        <instancedMesh ref={codingRef} args={[g.bead, m.coding, 18]} frustumCulled={false} />
        <instancedMesh ref={utrRef} args={[g.bead, m.utr, (C1 - C0 + 1 - 6) * 3]} frustumCulled={false} />
      </group>

      {trnas.map((j) => (
        <group key={j} ref={(el) => (trnaRefs.current[j] = el)} visible={false} {...h("tl.trna")}>
          <mesh geometry={g.arm1} material={m.trna} position={g.a1.position} quaternion={g.a1.quaternion} />
          <mesh geometry={g.arm2} material={m.trna} position={g.a2.position} quaternion={g.a2.quaternion} />
          <mesh geometry={g.bead} material={m.trna} position={ARM1[1]} scale={0.13} />
          <mesh geometry={g.bead} material={m.anticodon} position={[-0.2, 0.16, 0.05]} scale={0.065} />
          <mesh geometry={g.bead} material={m.anticodon} position={[0, 0.16, 0.05]} scale={0.065} />
          <mesh geometry={g.bead} material={m.anticodon} position={[0.2, 0.16, 0.05]} scale={0.065} />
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
