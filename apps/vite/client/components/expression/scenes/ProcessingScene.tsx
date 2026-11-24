import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { ease, easeOut, seg } from "../timeline"
import { blobGeometry, hotspotHandlers, mat, noRaycast, sphereMatrix, useHighlight } from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"

const IDX = 2
const E1 = 14
const NI = 16
const E2 = 12
const NT = 8
const N = E1 + NI + E2
const SPC = 0.21
const LOOP_FRAC = 0.8 // share of the intron that forms the lariat loop; the rest is its tail
const base = (i: number) => (i - (N - 1) / 2) * SPC

/** Splice signals inside the intron (bead indices): GU at the 5′ site, branch-point A, AG at the 3′ site. */
const SITE5 = [0, 1]
const BRANCH = 12
const SITE3 = [NI - 2, NI - 1]
const MARKERS = [...SITE5, BRANCH, ...SITE3]
const isMarker = (j: number) => MARKERS.includes(j)

/*
 * Choreography (p = chapter progress):
 * 0.00–0.06  full RNA copy: exon · intron · exon (cap already present)
 * 0.06–0.20  splice signals light up; U1 binds the 5′ site, U2 the branch point, spliceosome assembles
 * 0.20–0.36  cut 1: the intron's 5′ end is cut and joined to the branch A → lariat loop
 * 0.38–0.52  cut 2: the 3′ site is cut and the two exons are joined
 * 0.54–0.68  lariat intron and spliceosome are released
 * 0.70–0.86  poly(A) tail is added at the 3′ end → mature mRNA
 * 0.86–0.95  export receptors bind the finished message (they escort it through the pore next)
 */
const REC_BEADS = [3, 10, E1 + NI + 4]
const recBind = (p: number, k: number) => easeOut(seg(p, 0.86 + k * 0.025, 0.92 + k * 0.025))
const T = {
  signals: (p: number) => easeOut(seg(p, 0.06, 0.12)),
  u1: (p: number) => easeOut(seg(p, 0.07, 0.13)),
  u2: (p: number) => easeOut(seg(p, 0.1, 0.16)),
  body: (p: number) => easeOut(seg(p, 0.13, 0.2)),
  loop: (p: number) => ease(seg(p, 0.2, 0.36)),
  join: (p: number) => ease(seg(p, 0.38, 0.52)),
  detach: (p: number) => ease(seg(p, 0.54, 0.68)),
}
const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))

export function ProcessingScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(
    () => ({
      bead: new THREE.SphereGeometry(1, 24, 18),
      // 5′ cap: a smooth dome at the front of the message.
      capDome: blobGeometry({ detail: 5, scale: [0.13, 0.14, 0.14], amp: 0.04, freq: 2, seed: 44, shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1) }),
      receptor: blobGeometry({ detail: 6, scale: [0.25, 0.19, 0.22], amp: 0.16, freq: 2.6, seed: 41 }),
      u1: blobGeometry({ detail: 8, scale: [0.3, 0.26, 0.28], amp: 0.14, freq: 2.4, seed: 51 }),
      u2: blobGeometry({ detail: 8, scale: [0.34, 0.28, 0.3], amp: 0.14, freq: 2.4, seed: 52 }),
      body: blobGeometry({ detail: 10, scale: [0.95, 0.7, 0.45], amp: 0.13, freq: 2, seed: 53 }),
    }),
    [],
  )

  const m = useMemo(
    () => ({
      exon: mat(C.rna, { roughness: 0.42, emissiveIntensity: 0.06 }),
      intron: mat(C.intron, { roughness: 0.5, transparent: true, opacity: 1 }),
      intronAlt: mat("#8F74AE", { roughness: 0.55, transparent: true, opacity: 1 }),
      marker: mat("#EFE6FA", { roughness: 0.4, transparent: true, opacity: 1, emissive: "#C9B2E6" }),
      tail: mat("#F1C88A", { roughness: 0.45, emissiveIntensity: 0.05 }),
      cap: mat("#E8F0EC", { roughness: 0.4 }),
      receptor: mat(C.receptor, { roughness: 0.5, clearcoat: 0.4 }),
      // U1 (5′ site) and U2 (branch point) in their own colours, distinct from the body and the intron.
      u1: mat(C.u1, { roughness: 0.52, clearcoat: 0.3, transparent: true, opacity: 0 }),
      u2: mat(C.u2, { roughness: 0.52, clearcoat: 0.3, transparent: true, opacity: 0 }),
      splBody: mat(C.machineryAlt, { roughness: 0.6, transparent: true, opacity: 0 }),
      flash: new THREE.MeshBasicMaterial({ color: "#FFF1C9", transparent: true, opacity: 0, depthWrite: false }),
    }),
    [],
  )

  useHighlight("pr.exon", [m.exon], 0.42, 0.06)
  useHighlight("pr.intron", [m.intron, m.intronAlt], 0.5)
  useHighlight("pr.mature", [m.cap, m.tail], 0.5)
  useHighlight("pr.spliceosome", [m.splBody], 0.4)
  useHighlight("pr.u1", [m.u1], 0.5)
  useHighlight("pr.u2", [m.u2], 0.5)
  useHighlight("pr.receptor", [m.receptor], 0.5)

  const recRefs = useRef<(THREE.Mesh | null)[]>([])
  const recAnchor = useRef<THREE.Object3D>(null)

  const exonRef = useRef<THREE.InstancedMesh>(null)
  const intronRef = useRef<THREE.InstancedMesh>(null)
  const intronAltRef = useRef<THREE.InstancedMesh>(null)
  const markerRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const u1Ref = useRef<THREE.Mesh>(null)
  const u2Ref = useRef<THREE.Mesh>(null)
  const bodyRef = useRef<THREE.Mesh>(null)
  const flash1 = useRef<THREE.Mesh>(null)
  const flash2 = useRef<THREE.Mesh>(null)
  const exonAnchor = useRef<THREE.Object3D>(null)
  const intronAnchor = useRef<THREE.Object3D>(null)
  const matureAnchor = useRef<THREE.Object3D>(null)
  const splAnchor = useRef<THREE.Object3D>(null)
  const site5Anchor = useRef<THREE.Object3D>(null)
  const branchAnchor = useRef<THREE.Object3D>(null)
  const site3Anchor = useRef<THREE.Object3D>(null)
  const u1Anchor = useRef<THREE.Object3D>(null)
  const u2Anchor = useRef<THREE.Object3D>(null)

  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
      S: new THREE.Vector3(),
      L: new THREE.Vector3(),
      C: new THREE.Vector3(),
      K: new THREE.Vector3(),
      first: new THREE.Vector3(),
      last: new THREE.Vector3(),
      beads: Array.from({ length: NI }, () => new THREE.Vector3()),
      rp: REC_BEADS.map(() => new THREE.Vector3()),
      M: new THREE.Matrix4(),
    }),
    [],
  )

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ex = exonRef.current, it = intronRef.current, it2 = intronAltRef.current, tl = tailRef.current, mk = markerRef.current
    if (!ex || !it || !it2 || !tl || !mk) return
    const { P, A, B, S, L, C: Cc, K, first, last, beads, M, rp } = t
    const p = store.getProgress()
    // One coherent low-amplitude waveform shared by every strand component (ambient only).
    const amb = s.reducedMotion ? 0 : state.clock.elapsedTime * 0.6
    const wave = (x: number) => 0.1 * Math.sin(x * 1.4 + amb)

    const loop = T.loop(p)
    const join = T.join(p)
    const detach = T.detach(p)
    const shift = (join * ((NI + 1) * SPC - SPC)) / 2

    // Exons hold position until cut 2, then slide together and meet with no gap.
    let k = 0
    for (let i = 0; i < E1; i++) {
      const x = base(i) + shift
      P.set(x, wave(x), 0)
      if (i === 0) first.copy(P)
      if (i === E1 - 1) A.copy(P)
      REC_BEADS.forEach((b, n) => b === i && rp[n].copy(P))
      ex.setMatrixAt(k++, sphereMatrix(P, 0.1, M))
    }
    for (let i = E1 + NI; i < N; i++) {
      const x = base(i) - shift
      P.set(x, wave(x), 0)
      if (i === E1 + NI) B.copy(P)
      if (i === N - 1) last.copy(P)
      REC_BEADS.forEach((b, n) => b === i && rp[n].copy(P))
      ex.setMatrixAt(k++, sphereMatrix(P, 0.1, M))
    }
    ex.instanceMatrix.needsUpdate = true

    // Intron: straight → lariat (its 5′ end joins the branch A at K) with a tail to the 3′ site → released.
    const Rl = (LOOP_FRAC * (NI + 1) * SPC) / (2 * Math.PI)
    Cc.addVectors(A, B).multiplyScalar(0.5).add(L.set(0, Rl + 0.08, 0.2))
    K.copy(Cc).add(L.set(0, -Rl, 0))
    for (let j = 0; j < NI; j++) {
      const f = (j + 1) / (NI + 1)
      S.lerpVectors(A, B, f)
      if (f <= LOOP_FRAC) {
        const th = -Math.PI / 2 - 2 * Math.PI * (f / LOOP_FRAC)
        L.set(Cc.x + Rl * Math.cos(th), Cc.y + Rl * Math.sin(th), Cc.z)
      } else {
        L.lerpVectors(K, B, (f - LOOP_FRAC) / (1 - LOOP_FRAC))
      }
      P.copy(S).lerp(L, loop)
      P.y += detach * 1.8
      P.z -= detach * 1.4
      beads[j].copy(P)
      const sc = isMarker(j) ? 0 : (j % 2 === 0 ? 0.088 : 0.07) * (1 - detach)
      ;(j % 2 === 0 ? it : it2).setMatrixAt(j >> 1, sphereMatrix(P, sc, M))
    }
    it.instanceMatrix.needsUpdate = true
    it2.instanceMatrix.needsUpdate = true
    m.intron.opacity = m.intronAlt.opacity = 1 - detach * 0.6

    // Splice signals: slightly larger pale beads that pulse while they are being recognised.
    const sig = T.signals(p)
    MARKERS.forEach((j, n) => mk.setMatrixAt(n, sphereMatrix(beads[j], (0.07 + 0.03 * sig) * (1 - detach), M)))
    mk.instanceMatrix.needsUpdate = true
    m.marker.opacity = 1 - detach * 0.6
    m.marker.emissiveIntensity = 0.55 * bell(p, 0.05, 0.22)

    // Spliceosome: U1 on the 5′ site, U2 on the branch point, then the full machine behind the loop.
    const u1 = T.u1(p), u2 = T.u2(p), body = T.body(p)
    const out = 1 - detach
    const lift = (o: THREE.Vector3) => {
      o.y += detach * 1.8
      o.z -= detach * 1.4
    }
    if (u1Ref.current) {
      u1Ref.current.position.copy(beads[0]).add(L.set(-0.05, 0.05, -0.24))
      u1Ref.current.scale.setScalar(Math.max(0.001, u1 * out))
      u1Ref.current.visible = u1 * out > 0.01
    }
    if (u2Ref.current) {
      u2Ref.current.position.copy(beads[BRANCH]).add(L.set(0.05, -0.05, -0.26))
      u2Ref.current.scale.setScalar(Math.max(0.001, u2 * out))
      u2Ref.current.visible = u2 * out > 0.01
    }
    if (bodyRef.current) {
      bodyRef.current.position.copy(Cc).add(L.set(0, -0.05 - Rl * 0.4 * (1 - loop), -0.62))
      lift(bodyRef.current.position)
      bodyRef.current.scale.setScalar(Math.max(0.001, body * out))
      bodyRef.current.visible = body * out > 0.01
    }
    const fadeOut = 1 - seg(p, 0.6, 0.68)
    m.u1.opacity = u1 * fadeOut
    m.u1.depthWrite = m.u1.opacity > 0.9
    m.u2.opacity = u2 * fadeOut
    m.u2.depthWrite = m.u2.opacity > 0.9
    m.splBody.opacity = body * 0.92 * (1 - seg(p, 0.6, 0.68))
    m.splBody.depthWrite = false

    // Cut flashes: cut 1 at the 5′ splice site, cut 2 + ligation where the exons meet.
    const f1 = bell(p, 0.2, 0.28)
    const f2 = bell(p, 0.48, 0.56)
    if (flash1.current) {
      flash1.current.position.copy(A).add(L.set(0.1, 0, 0.12))
      flash1.current.scale.setScalar(0.06 + 0.2 * f1)
      flash1.current.visible = f1 > 0.01
    }
    if (flash2.current) {
      flash2.current.position.copy(A).lerp(B, 0.5).add(L.set(0, 0, 0.12))
      flash2.current.scale.setScalar(0.06 + 0.2 * f2)
      flash2.current.visible = f2 > 0.01
    }
    m.flash.opacity = Math.max(f1, f2) * 0.85

    // 5′ cap present from the start (added early in cells); poly(A) tail grows at the 3′ end.
    if (capRef.current) {
      const cx = first.x - 0.27
      capRef.current.position.set(cx, wave(cx), first.z)
    }
    for (let j = 0; j < NT; j++) {
      const grow = easeOut(seg(p, 0.7 + j * 0.02, 0.74 + j * 0.02))
      const x = last.x + (j + 1) * 0.17
      P.set(x, wave(x) - 0.015 * Math.pow(j + 1, 1.5), 0)
      tl.setMatrixAt(j, sphereMatrix(P, 0.075 * grow, M))
    }
    tl.instanceMatrix.needsUpdate = true

    // Export receptors (rose) arrive and clamp onto the finished message.
    REC_BEADS.forEach((_, n) => {
      const rm = recRefs.current[n]
      if (!rm) return
      const b = recBind(p, n)
      rm.visible = b > 0.01
      rm.position.copy(rp[n]).add(L.set(0.02, 0.06, 0.2)).add(P.set((n - 1) * 0.5 * (1 - b), 1.3 * (1 - b), 0.9 * (1 - b)))
      rm.scale.setScalar(Math.max(0.001, 0.45 + 0.55 * b))
      rm.rotation.set(n * 1.3 + amb * 0.15, n * 0.7, 0)
    })
    const ra = recAnchor.current
    if (ra) {
      ra.visible = recBind(p, 1) > 0.6
      ra.position.copy(rp[1]).add(L.set(0, 0.42, 0.2))
    }

    // Labels: every pin sits ON its structure's surface (no free-floating offsets), so it stays attached
    // while orbiting or panning. Splice signals first, then U1 / U2 and the spliceosome, then the result.
    exonAnchor.current?.position.set(base(5) + shift, wave(base(5) + shift) + 0.1, 0)
    const sigOn = p > 0.05 && p < 0.14
    const partsOn = p >= 0.14 && p < 0.52 && detach < 0.3
    const place = (o: THREE.Object3D | null, v: THREE.Vector3, on: boolean, dy = 0.1) => {
      if (!o) return
      o.visible = on
      o.position.copy(v)
      o.position.y += dy
    }
    place(site5Anchor.current, beads[0], sigOn)
    place(branchAnchor.current, beads[BRANCH], sigOn)
    place(site3Anchor.current, beads[NI - 1], sigOn)
    if (u1Ref.current) place(u1Anchor.current, u1Ref.current.position, partsOn && u1 > 0.5, 0.25 * u1)
    if (u2Ref.current) place(u2Anchor.current, u2Ref.current.position, partsOn && u2 > 0.5, 0.27 * u2)
    const sa = splAnchor.current
    if (sa && bodyRef.current) {
      sa.visible = body > 0.5 && detach < 0.5
      sa.position.copy(bodyRef.current.position).add(L.set(-0.3, 0.64 * body, 0.05))
    }
    // Intron pin on an actual intron bead at the top of the (forming) lariat.
    place(intronAnchor.current, beads[5], !sigOn && detach < 0.6, 0.085 * (1 - detach))
    const ma = matureAnchor.current
    if (ma) {
      ma.visible = p > 0.86
      ma.position.set(last.x + 0.6, last.y + 0.3, 0)
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})

  return (
    <group visible={visible}>
      <pointLight color="#ffc777" intensity={1.1} distance={4} decay={2} position={[0, 1.2, 1.2]} />
      <instancedMesh ref={exonRef} args={[g.bead, m.exon, E1 + E2]} frustumCulled={false} {...h("pr.exon")} />
      <group {...h("pr.intron")}>
        <instancedMesh ref={intronRef} args={[g.bead, m.intron, NI / 2]} frustumCulled={false} />
        <instancedMesh ref={intronAltRef} args={[g.bead, m.intronAlt, NI / 2]} frustumCulled={false} />
        <instancedMesh ref={markerRef} args={[g.bead, m.marker, MARKERS.length]} frustumCulled={false} />
      </group>
      <instancedMesh ref={tailRef} args={[g.bead, m.tail, NT]} frustumCulled={false} {...h("pr.mature")} />
      <group ref={capRef} {...h("pr.mature")}>
        <mesh geometry={g.capDome} material={m.cap} rotation={[0, Math.PI, 0]} />
      </group>
      <group {...h("pr.receptor")}>
        {REC_BEADS.map((_, n) => (
          <mesh
            key={n}
            ref={(el) => {
              recRefs.current[n] = el
            }}
            geometry={g.receptor}
            material={m.receptor}
            visible={false}
          />
        ))}
      </group>

      {/* Spliceosome (stylized): U1 (indigo) and U2 (moss) parts, then the assembled machine behind the loop */}
      <mesh ref={u1Ref} geometry={g.u1} material={m.u1} visible={false} {...h("pr.u1")} />
      <mesh ref={u2Ref} geometry={g.u2} material={m.u2} visible={false} {...h("pr.u2")} />
      <mesh ref={bodyRef} geometry={g.body} material={m.splBody} visible={false} renderOrder={1} {...h("pr.spliceosome")} />
      <mesh ref={flash1} geometry={g.bead} material={m.flash} visible={false} raycast={noRaycast} renderOrder={5} />
      <mesh ref={flash2} geometry={g.bead} material={m.flash} visible={false} raycast={noRaycast} renderOrder={5} />

      <object3D ref={(o: THREE.Object3D | null) => { exonAnchor.current = o; anchorRef("pr.exon")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { intronAnchor.current = o; anchorRef("pr.intron")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { matureAnchor.current = o; anchorRef("pr.mature")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { recAnchor.current = o; anchorRef("pr.receptor")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { splAnchor.current = o; anchorRef("pr.spliceosome")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { site5Anchor.current = o; anchorRef("pr.site5")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { branchAnchor.current = o; anchorRef("pr.branch")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { site3Anchor.current = o; anchorRef("pr.site3")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { u1Anchor.current = o; anchorRef("pr.u1")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { u2Anchor.current = o; anchorRef("pr.u2")(o) }} />
    </group>
  )
}
