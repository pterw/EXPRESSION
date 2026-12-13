import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef, registerResolver, worldVisible, type Target } from "../labels"
import { store, useXState } from "../store"
import { seg } from "../timeline"
import { MESSAGE, PR, processingPhase } from "../message"
import {
  blobGeometry,
  cavityShade,
  cylinderMatrix,
  disposeResources,
  hotspotHandlers,
  mat,
  noise3,
  noRaycast,
  roleMat,
  smoothstep,
  sphereMatrix,
  useHighlight,
} from "../three/helpers"
import { meshImplicit, smax, type Prim } from "../three/implicit"
import { getPalette } from "../three/visuals"
import { applySurfaceFinish, finishFor } from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"

const IDX = 2
// The same logical pre-mRNA as in transcription (message.ts), sampled one bead per unit here.
const E1 = MESSAGE.regions[0].units
const NI = MESSAGE.regions[1].units
const E2 = MESSAGE.regions[2].units
const NT = MESSAGE.tailUnits
const N = E1 + NI + E2
const SPC = 0.21
const LOOP_FRAC = 0.8 // share of the intron that forms the lariat loop; the rest is its tail
const base = (i: number) => (i - (N - 1) / 2) * SPC
const LINK_R = 0.035

/** Splice signals inside the intron (bead indices): GU at the 5′ site, branch-point A, AG at the 3′ site. */
const SITE5 = [0, 1]
const BRANCH = 12
const SITE3 = [NI - 2, NI - 1]
const MARKERS = [...SITE5, BRANCH, ...SITE3]
const isMarker = (j: number) => MARKERS.includes(j)
const REC_BEADS = [3, 10, E1 + NI + 4]
/** Lariat + spliceosome departure direction. */
const AWAY = new THREE.Vector3(0, 1.8, -1.4)

/*
 * Choreography: see processingPhase() in message.ts (single source for scene, captions and camera).
 * Connectivity is explicit: exon1–intron–exon2 → (cut 1) intron 5′ end bonded to the branch A, intron
 * still joined to exon 2 → (cut 2) exon1–exon2 bond, lariat free. Beads and links share one position set.
 */
/** Soft volumetric radial-Fresnel catalytic pulse (replaces flat solid sphere on cut/ligation sites). */
function catalyticGlowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uInner: { value: new THREE.Color("#FFF6DC") },
      uOuter: { value: new THREE.Color("#F4C46A") },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uInner;
      uniform vec3 uOuter;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float facing = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float glow = pow(facing, 2.4);
        vec3 col = mix(uOuter, uInner, pow(facing, 1.4));
        gl_FragColor = vec4(col * glow * uOpacity, glow * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
}

/**
 * Sculpted SDF spliceosome body with a true concave front docking cradle (`smax` subtraction)
 * sized to seat U2 snRNP cleanly without interpenetration or floating gap.
 */
function buildSpliceosomeBody() {
  const sx = 1.06
  const sy = 0.84
  const sz = 0.46
  const ms = Math.min(sx, sy, sz)
  const ux = 0.05
  const uy = -0.52
  const uz = 0.65
  const usx = 0.39
  const usy = 0.33
  const usz = 0.35
  const ums = Math.min(usx, usy, usz)
  const prim: Prim = {
    min: [-sx * 1.2, -sy * 1.2, -sz * 1.2],
    max: [sx * 1.2, sy * 1.2, sz * 1.2],
    f: (x, y, z) => {
      const qx = x / sx
      const qy = y / sy
      const qz = z / sz
      const L = Math.hypot(qx, qy, qz)
      const nx = L > 1e-6 ? qx / L : 0
      const ny = L > 1e-6 ? qy / L : 1
      const nz = L > 1e-6 ? qz / L : 0
      const r = 1 + 0.1 * noise3(nx * 2, ny * 2, nz * 2, 53)
      const dBody = (L - r) * ms
      // Concave front socket cradling U2 snRNP cleanly.
      const dk = Math.hypot((x - ux) / usx, (y - uy) / usy, (z - uz) / usz)
      const dSock = (dk - 1) * ums
      return smax(dBody, -dSock, 0.12)
    },
  }
  return meshImplicit([prim], {
    voxel: 0.045,
    color: (p, out) => {
      const dk = Math.hypot((p.x - ux) / usx, (p.y - uy) / usy, (p.z - uz) / usz)
      const pocketShade = 1 - 0.18 * (1 - smoothstep(0.95, 1.35, dk))
      const cav = cavityShade(0.08 * noise3(p.x * 2, p.y * 2, p.z * 2, 53), 1.2) * pocketShade
      out.setRGB(cav, cav, cav)
    },
  })
}

/**
 * Sculpted SDF export adaptor with two smooth concave docking saddles (`smax` subtraction):
 * an underside cradle hugging the mRNA bead (r = 0.10) and an upper-outer socket seating the rose
 * export receptor flush with zero interpenetration.
 */
function buildProcessingAdaptor() {
  const sx = 0.22
  const sy = 0.165
  const sz = 0.175
  const ms = Math.min(sx, sy, sz)
  const prim: Prim = {
    min: [-sx * 1.25, -sy * 1.25, -sz * 1.25],
    max: [sx * 1.25, sy * 1.25, sz * 1.25],
    f: (x, y, z) => {
      const L = Math.hypot(x / sx, y / sy, z / sz)
      const n =
        L > 1e-6 ? noise3((x / sx / L) * 2.4, (y / sy / L) * 2.4, (z / sz / L) * 2.4, 47) : 0
      let d = (L - (1 + 0.08 * n)) * ms
      // Underside cradle for mRNA exon bead at local [0, -0.21, -0.05] (r = 0.10 + 0.018 clearance).
      const dRna = Math.hypot(x, y + 0.21, z + 0.05) - 0.118
      d = smax(d, -dRna, 0.035)
      // Upper-outer docking socket for export receptor at local [+0.04, +0.315, +0.13].
      const dRec =
        (Math.hypot((x - 0.04) / 0.265, (y - 0.315) / 0.215, (z - 0.13) / 0.235) - 1) * 0.215
      return smax(d, -dRec, 0.045)
    },
  }
  return meshImplicit([prim], { voxel: 0.015 })
}

export function ProcessingScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(
    () => ({
      bead: new THREE.SphereGeometry(1, 24, 18),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      // 5′ cap: a smooth dome at the front of the message.
      capDome: blobGeometry({
        detail: 5,
        scale: [0.13, 0.14, 0.14],
        amp: 0.04,
        freq: 2,
        seed: 44,
        shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1),
      }),
      receptor: blobGeometry({
        detail: 7,
        scale: [0.24, 0.18, 0.2],
        amp: 0.12,
        freq: 2.5,
        seed: 41,
      }),
      adaptor: buildProcessingAdaptor(),
      // Poly(A) polymerase: sculpted lower active-site cleft so the growing poly(A) tail emerges cleanly beneath it.
      pap: blobGeometry({
        detail: 8,
        scale: [0.3, 0.25, 0.26],
        amp: 0.13,
        freq: 2.4,
        seed: 49,
        shape: (n) =>
          1 - 0.28 * smoothstep(0.2, 0.85, -n.y) * (1 - smoothstep(0.35, 0.85, Math.abs(n.z))),
      }),
      // U1 and U2 snRNPs: sculpted front RNA-binding grooves so splice sites & branch point dock into a cleft without piercing.
      u1: blobGeometry({
        detail: 8,
        scale: [0.3, 0.26, 0.28],
        amp: 0.13,
        freq: 2.4,
        seed: 51,
        shape: (n) =>
          1 - 0.26 * smoothstep(0.2, 0.85, n.z) * (1 - smoothstep(0.2, 0.65, Math.abs(n.y))),
      }),
      u2: blobGeometry({
        detail: 8,
        scale: [0.34, 0.28, 0.3],
        amp: 0.13,
        freq: 2.4,
        seed: 52,
        shape: (n) =>
          1 - 0.26 * smoothstep(0.2, 0.85, n.z) * (1 - smoothstep(0.2, 0.65, Math.abs(n.y))),
      }),
      body: buildSpliceosomeBody(),
    }),
    []
  )

  const m = useMemo(() => {
    const { molecular: C } = getPalette()
    return {
      exon: roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 }),
      intron: roleMat("nucleic", C.intron, { roughness: 0.5, transparent: true, opacity: 1 }),
      intronAlt: roleMat("nucleic", "#8F74AE", { roughness: 0.55, transparent: true, opacity: 1 }),
      marker: mat("#EFE6FA", {
        roughness: 0.4,
        transparent: true,
        opacity: 1,
        emissive: "#C9B2E6",
      }),
      tail: roleMat("nucleic", MESSAGE.colors.tail, { roughness: 0.46, emissiveIntensity: 0.05 }),
      cap: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      // Bound proteins take the same uniform finish (measured from each geometry) + soft scattering.
      receptor: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.receptor, { roughness: 0.56 }),
          finishFor("processing: export receptor", g.receptor),
          { name: "pr-receptor" }
        ),
        SCATTER
      ),
      adaptor: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", MESSAGE.colors.adaptor, { roughness: 0.6 }),
          finishFor("processing: export adaptor", g.adaptor),
          { name: "pr-adaptor" }
        ),
        SCATTER
      ),
      pap: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", MESSAGE.colors.pap, { roughness: 0.6 }),
          finishFor("processing: poly(A) polymerase", g.pap),
          { name: "pr-pap" }
        ),
        SCATTER
      ),
      // U1 (5′ site) and U2 (branch point) in their own colours, distinct from the body and the intron.
      u1: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.u1, { roughness: 0.56, transparent: true, opacity: 0 }),
          finishFor("processing: U1 snRNP", g.u1),
          { name: "pr-u1" }
        ),
        SCATTER
      ),
      u2: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.u2, { roughness: 0.56, transparent: true, opacity: 0 }),
          finishFor("processing: U2 snRNP", g.u2),
          { name: "pr-u2" }
        ),
        SCATTER
      ),
      // Task 04: spliceosome body takes the machinery finish + cavity shading on its front pocket (alpha / depth policy untouched).
      splBody: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.machineryAlt, {
            roughness: 0.62,
            vertexColors: true,
            transparent: true,
            opacity: 0,
            depthWrite: false,
          }),
          finishFor("spliceosome body", g.body),
          { name: "spliceosome-body" }
        ),
        SCATTER
      ),
      flash: catalyticGlowMaterial(),
    }
  }, [g])
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("pr.exon", [m.exon], 0.42, 0.06)
  useHighlight("pr.intron", [m.intron, m.intronAlt], 0.5)
  useHighlight("pr.mature", [m.exon, m.cap, m.tail], 0.35, 0.06)
  useHighlight("pr.cap", [m.cap], 0.5)
  useHighlight("pr.tail", [m.tail], 0.5, 0.05)
  useHighlight("pr.pap", [m.pap], 0.5)
  useHighlight("pr.adaptor", [m.adaptor], 0.5)
  useHighlight("pr.spliceosome", [m.splBody], 0.4)
  useHighlight("pr.u1", [m.u1], 0.5)
  useHighlight("pr.u2", [m.u2], 0.5)
  useHighlight("pr.receptor", [m.receptor], 0.5)

  const recRefs = useRef<(THREE.Mesh | null)[]>([])
  const adRefs = useRef<(THREE.Mesh | null)[]>([])
  const exonRef = useRef<THREE.InstancedMesh>(null)
  const intronRef = useRef<THREE.InstancedMesh>(null)
  const intronAltRef = useRef<THREE.InstancedMesh>(null)
  const markerRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const exonLinkRef = useRef<THREE.InstancedMesh>(null)
  const intronLinkRef = useRef<THREE.InstancedMesh>(null)
  const tailLinkRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const capLinkRef = useRef<THREE.Mesh>(null)
  const papRef = useRef<THREE.Mesh>(null)
  const u1Ref = useRef<THREE.Mesh>(null)
  const u2Ref = useRef<THREE.Mesh>(null)
  const bodyRef = useRef<THREE.Mesh>(null)
  const flash1 = useRef<THREE.Mesh>(null)
  const flash2 = useRef<THREE.Mesh>(null)
  const flash3 = useRef<THREE.Mesh>(null)
  const an = {
    exon: useRef<THREE.Object3D>(null),
    intron: useRef<THREE.Object3D>(null),
    mature: useRef<THREE.Object3D>(null),
    spl: useRef<THREE.Object3D>(null),
    site5: useRef<THREE.Object3D>(null),
    branch: useRef<THREE.Object3D>(null),
    site3: useRef<THREE.Object3D>(null),
    u1: useRef<THREE.Object3D>(null),
    u2: useRef<THREE.Object3D>(null),
    rec: useRef<THREE.Object3D>(null),
    cap: useRef<THREE.Object3D>(null),
    tail: useRef<THREE.Object3D>(null),
    pap: useRef<THREE.Object3D>(null),
    adaptor: useRef<THREE.Object3D>(null),
  }

  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      A0: new THREE.Vector3(),
      B0: new THREE.Vector3(),
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
      S: new THREE.Vector3(),
      L: new THREE.Vector3(),
      C: new THREE.Vector3(),
      K: new THREE.Vector3(),
      first: new THREE.Vector3(),
      last: new THREE.Vector3(),
      ePos: Array.from({ length: E1 + E2 }, () => new THREE.Vector3()),
      beads: Array.from({ length: NI }, () => new THREE.Vector3()),
      tPos: Array.from({ length: NT }, () => new THREE.Vector3()),
      rp: REC_BEADS.map(() => new THREE.Vector3()),
      M: new THREE.Matrix4(),
      Z: new THREE.Matrix4().makeScale(0, 0, 0),
    }),
    []
  )

  const focusState = useRef({ tailPos: new THREE.Vector3(), tailOn: false })

  useEffect(() => {
    const labelOrActive = (
      id: string,
      pin: { current: THREE.Object3D | null },
      geomVisible: () => boolean
    ) => {
      if (!geomVisible()) return false
      if (pin.current && worldVisible(pin.current)) return true
      const s = store.get()
      return s.selected === id || s.hovered === id
    }
    const mk = (
      id: string,
      pin: { current: THREE.Object3D | null },
      focusRadius: number,
      getPos: (out: THREE.Vector3) => THREE.Vector3,
      geomVisible: () => boolean
    ): Target => ({
      focusRadius,
      getWorldPosition: getPos,
      getLabelPosition: (out) => (pin.current ? pin.current.getWorldPosition(out) : getPos(out)),
      isVisible: () => labelOrActive(id, pin, geomVisible),
      canFocus: geomVisible,
    })
    const capT = mk(
      "pr.cap",
      an.cap,
      0.38,
      (out) => (capRef.current ? capRef.current.getWorldPosition(out) : out.set(0, -999, 0)),
      () => !!capRef.current && worldVisible(capRef.current)
    )
    const exonT = mk(
      "pr.exon",
      an.exon,
      0.95,
      (out) => out.copy(t.ePos[5]),
      () => !!exonRef.current && worldVisible(exonRef.current)
    )
    const tailT = mk(
      "pr.tail",
      an.tail,
      0.7,
      (out) => out.copy(focusState.current.tailPos),
      () => !!tailRef.current && worldVisible(tailRef.current) && focusState.current.tailOn
    )
    const adT = mk(
      "pr.adaptor",
      an.adaptor,
      0.4,
      (out) => (adRefs.current[1] ? adRefs.current[1].getWorldPosition(out) : out.set(0, -999, 0)),
      () => !!adRefs.current[1] && worldVisible(adRefs.current[1])
    )
    const offs = [
      registerResolver("pr.cap", () => capT),
      registerResolver("pr.exon", () => exonT),
      registerResolver("pr.tail", () => tailT),
      registerResolver("pr.adaptor", () => adT),
    ]
    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  // eslint-disable-next-line complexity -- per-frame processing animation; split each phase into a helper before adding one
  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ex = exonRef.current,
      it = intronRef.current,
      it2 = intronAltRef.current,
      tl = tailRef.current,
      mk = markerRef.current
    const el = exonLinkRef.current,
      il = intronLinkRef.current,
      tll = tailLinkRef.current
    if (!ex || !it || !it2 || !tl || !mk || !el || !il || !tll) return
    const { P, A0, B0, A, B, S, L, C: Cc, K, first, last, ePos, beads, tPos, M, Z, rp } = t
    const p = store.getProgress()
    const ph = processingPhase(p)
    // One coherent low-amplitude waveform shared by every strand component (ambient only).
    const amb = s.reducedMotion || isCaptureStill() ? 0 : state.clock.elapsedTime * 0.6
    const wave = (x: number) => 0.1 * Math.sin(x * 1.4 + amb)
    const shift = (ph.join * ((NI + 1) * SPC - SPC)) / 2
    const lift = (o: THREE.Vector3, k: number) => o.addScaledVector(AWAY, k)

    // Exons hold position until cut 2, then slide together and meet one bead-spacing apart.
    for (let i = 0; i < E1; i++) {
      const x = base(i) + shift
      ePos[i].set(x, wave(x), 0)
    }
    for (let i = 0; i < E2; i++) {
      const x = base(E1 + NI + i) - shift
      ePos[E1 + i].set(x, wave(x), 0)
    }
    first.copy(ePos[0])
    last.copy(ePos[E1 + E2 - 1])
    A.copy(ePos[E1 - 1])
    B.copy(ePos[E1])
    REC_BEADS.forEach((b, n) => rp[n].copy(b < E1 ? ePos[b] : ePos[b - NI]))
    ePos.forEach((q, k) => ex.setMatrixAt(k, sphereMatrix(q, 0.1, M)))
    publishInstanceMatrices(ex)

    // Intron: geometry from the UNshifted junctions, so the lariat keeps its own shape while the exons
    // close up after cut 2 (it is frozen, then leaves; it is never shrunk in place).
    const xa = base(E1 - 1)
    const xb = base(E1 + NI)
    A0.set(xa, wave(xa), 0)
    // Lift the freed 3′ intron tail up-and-back out of the exon plane as Cut 2 ligates the exons (zero exon-tail overlap).
    B0.set(xb, wave(xb) + 0.3 * ph.join, -0.24 * ph.join)
    const Rl = (LOOP_FRAC * (NI + 1) * SPC) / (2 * Math.PI)
    Cc.addVectors(A0, B0)
      .multiplyScalar(0.5)
      .add(L.set(0, Rl + 0.16, 0.24 - 0.12 * ph.join))
    K.copy(Cc).add(L.set(0, -Rl, 0))
    const gone = ph.depart >= 0.999
    for (let j = 0; j < NI; j++) {
      const f = (j + 1) / (NI + 1)
      S.lerpVectors(A0, B0, f)
      if (f <= LOOP_FRAC) {
        const th = -Math.PI / 2 - 2 * Math.PI * (f / LOOP_FRAC)
        L.set(Cc.x + Rl * Math.cos(th), Cc.y + Rl * Math.sin(th), Cc.z)
      } else {
        L.lerpVectors(K, B0, (f - LOOP_FRAC) / (1 - LOOP_FRAC))
      }
      P.copy(S).lerp(L, ph.swing)
      lift(P, ph.depart)
      beads[j].copy(P)
      const sc = isMarker(j) || gone ? 0 : j % 2 === 0 ? 0.088 : 0.07
      ;(j % 2 === 0 ? it : it2).setMatrixAt(j >> 1, sc > 0 ? sphereMatrix(P, sc, M) : Z)
    }
    publishInstanceMatrices(it)
    publishInstanceMatrices(it2)
    const fadeI = 1 - ph.depart * 0.75
    m.intron.opacity = m.intronAlt.opacity = fadeI
    m.intron.depthWrite = m.intronAlt.depthWrite = fadeI > 0.9

    // Splice signals: slightly larger pale beads that pulse while they are being recognised.
    MARKERS.forEach((j, n) =>
      mk.setMatrixAt(n, gone ? Z : sphereMatrix(beads[j], 0.07 + 0.03 * ph.signals, M))
    )
    mk.instanceMatrix.needsUpdate = true
    m.marker.opacity = fadeI
    m.marker.emissiveIntensity = 0.55 * Math.sin(Math.PI * seg(p, 0.07, 0.24))

    // Links: exon backbone + junction bonds that exist in the current reaction state.
    let e = 0
    const linkE = (a: THREE.Vector3, b: THREE.Vector3) =>
      el.setMatrixAt(e++, cylinderMatrix(a, b, LINK_R, M))
    for (let i = 0; i < E1 - 1; i++) linkE(ePos[i], ePos[i + 1])
    for (let i = E1; i < E1 + E2 - 1; i++) linkE(ePos[i], ePos[i + 1])
    if (ph.ligated) linkE(A, B)
    while (e < el.count) el.setMatrixAt(e++, Z)
    publishInstanceMatrices(el)
    let q = 0
    const linkI = (a: THREE.Vector3, b: THREE.Vector3) =>
      il.setMatrixAt(q++, cylinderMatrix(a, b, LINK_R * 0.9, M))
    if (!gone) {
      for (let j = 0; j < NI - 1; j++) linkI(beads[j], beads[j + 1])
      if (!ph.cut1) linkI(A, beads[0])
      if (!ph.cut2) linkI(beads[NI - 1], B)
      if (ph.branchBond) linkI(beads[0], beads[BRANCH])
    }
    while (q < il.count) il.setMatrixAt(q++, Z)
    publishInstanceMatrices(il)

    // Spliceosome: U1 on the 5′ site, U2 on the branch point, the assembled machine behind the loop.
    // Activation: U1 leaves and the machine rearranges BEFORE catalysis; U1 is never part of the active state.
    const u1 = u1Ref.current
    if (u1) {
      // U1 lets go of the 5′ site only once the full machine has assembled (activation, before cut 1):
      // it stays solid while it clearly drifts away, fading only at the end of its exit.
      u1.position
        .copy(beads[0])
        .add(L.set(-0.05, 0.05, -0.37))
        .add(P.set(-0.9, 1.5, 0.9).multiplyScalar(ph.u1Out))
      u1.scale.setScalar(Math.max(0.001, ph.u1In))
      m.u1.opacity = ph.u1In * (1 - seg(ph.u1Out, 0.55, 1))
      m.u1.depthWrite = m.u1.opacity > 0.9
      u1.visible = m.u1.opacity > 0.01
    }
    const u2 = u2Ref.current
    if (u2) {
      u2.position.copy(beads[BRANCH]).add(L.set(0.05, -0.04, -0.39))
      u2.scale.setScalar(Math.max(0.001, ph.u2))
      const u2Op = ph.u2 * (1 - 0.85 * ph.depart)
      m.u2.opacity = u2Op
      const trU2 = u2Op < 0.999
      if (m.u2.transparent !== trU2) {
        m.u2.transparent = trU2
        m.u2.needsUpdate = true
      }
      m.u2.depthWrite = u2Op > 0.9
      u2.visible = ph.u2 > 0.01 && !gone
    }
    const body = bodyRef.current
    if (body) {
      // Cradle U2 inside the SDF-carved front socket of an opaque spliceosome body (depthWrite=true when solid,
      // preventing any U2 transparency bleed-through) while smoothly aligning X with U2 before lariat swing.
      const bx = THREE.MathUtils.lerp(beads[BRANCH].x - 0.05, Cc.x, ph.swing)
      body.position.set(bx, Cc.y - 0.06 - Rl * 0.4 * (1 - ph.swing), 0.2 * ph.swing - 1.04)
      lift(body.position, ph.depart)
      body.scale.setScalar(Math.max(0.001, ph.body * (1 + 0.08 * ph.activate)))
      body.rotation.set(0, 0, 0.12 * seg(p, 0.24, 0.31))
      const bodyOp = ph.body * (1 - 0.85 * ph.depart)
      m.splBody.opacity = bodyOp
      const trB = bodyOp < 0.999
      if (m.splBody.transparent !== trB) {
        m.splBody.transparent = trB
        m.splBody.needsUpdate = true
      }
      m.splBody.depthWrite = bodyOp > 0.9
      body.visible = ph.body > 0.01 && !gone
    }

    // Reaction flashes: cut 1 at the 5′ splice site, cut 2 at the 3′ site, then the new exon junction.
    const fl = (o: THREE.Mesh | null, at: THREE.Vector3, f: number) => {
      if (!o) return
      o.position.copy(at).add(L.set(0, 0, 0.12))
      o.scale.setScalar(0.06 + 0.2 * f)
      o.visible = f > 0.01
    }
    fl(flash1.current, P.copy(A0).add(L.set(0.1, 0, 0)), ph.flash1)
    fl(flash2.current, S.copy(B0).add(L.set(-0.1, 0, 0)), ph.flash2)
    fl(flash3.current, K.copy(A).lerp(B, 0.5), ph.flashLig)
    m.flash.uniforms.uOpacity.value = Math.max(ph.flash1, ph.flash2, ph.flashLig) * 0.92

    // 5′ cap (added during transcription) leads the message, covalently bridged to exon bead 0.
    if (capRef.current) {
      const cx = first.x - 0.2
      capRef.current.position.set(cx, wave(cx), first.z)
      if (capLinkRef.current) {
        cylinderMatrix(capRef.current.position, first, LINK_R * 0.95, M)
        M.decompose(
          capLinkRef.current.position,
          capLinkRef.current.quaternion,
          capLinkRef.current.scale
        )
      }
    }

    // Poly(A) polymerase sits on the 3′ end and adds A letters one at a time.
    let newest = -1
    for (let j = 0; j < NT; j++) {
      const gr = ph.tail(j)
      const x = last.x + (j + 1) * 0.17
      tPos[j].set(x, wave(x) - 0.015 * Math.pow(j + 1, 1.5), 0)
      tl.setMatrixAt(j, gr > 0.001 ? sphereMatrix(tPos[j], 0.075 * gr, M) : Z)
      if (gr > 0.5) newest = j
    }
    publishInstanceMatrices(tl)
    for (let j = 0; j < NT; j++) {
      const a = j === 0 ? last : tPos[j - 1]
      tll.setMatrixAt(j, ph.tail(j) > 0.5 ? cylinderMatrix(a, tPos[j], LINK_R * 0.85, M) : Z)
    }
    publishInstanceMatrices(tll)
    const pap = papRef.current
    if (pap) {
      pap.visible = ph.pap > 0.01
      pap.position
        .copy(newest >= 0 ? tPos[newest] : last)
        .add(L.set(0.18, 0.32, -0.04))
        .add(P.set(0.4, 0.9, 0.6).multiplyScalar(1 - ph.pap))
      pap.scale.setScalar(Math.max(0.001, 0.5 + 0.5 * ph.pap))
    }

    // Export: adaptors cradle mRNA exon beads in their sculpted bottom saddle; rose export receptors dock flush into each adaptor's sculpted upper socket.
    REC_BEADS.forEach((_, n) => {
      const ad = adRefs.current[n]
      if (ad) {
        const a = ph.adaptor(n)
        ad.visible = a > 0.01
        ad.position
          .copy(rp[n])
          .add(L.set(0, 0.21, 0.05))
          .add(P.set(-0.3 * (1 - a), 1.0 * (1 - a), 0.7 * (1 - a)))
        ad.scale.setScalar(Math.max(0.001, 0.5 + 0.5 * a))
      }
      const rm = recRefs.current[n]
      if (rm) {
        const b = ph.receptor(n)
        rm.visible = b > 0.01
        rm.position
          .copy(rp[n])
          .add(L.set(0.04, 0.525, 0.18))
          .add(P.set((n - 1) * 0.5 * (1 - b), 1.3 * (1 - b), 0.9 * (1 - b)))
        rm.scale.setScalar(Math.max(0.001, 0.45 + 0.55 * b))
        rm.rotation.set(0.06 * Math.sin(amb * 0.4 + n), 0.16 * (n - 1), 0)
      }
    })

    // Labels: every pin sits ON its structure, and only while that structure is part of the action.
    const place = (o: THREE.Object3D | null, v: THREE.Vector3, on: boolean, dy = 0.1) => {
      if (!o) return
      o.visible = on
      o.position.copy(v)
      o.position.y += dy
    }
    const sigOn = p > PR.RECOGNITION && p < 0.2
    place(an.exon.current, ePos[5], p < PR.REACTION1 || (p >= PR.REACTION2 && p < PR.POLYA))
    place(an.site5.current, beads[0], sigOn)
    place(an.branch.current, beads[BRANCH], sigOn)
    place(an.site3.current, beads[NI - 1], sigOn)
    if (u1) place(an.u1.current, u1.position, ph.u1In > 0.5 && ph.u1Out < 0.3 && !sigOn, 0.25)
    if (u2) place(an.u2.current, u2.position, ph.u2 > 0.5 && p < PR.REACTION2 && !sigOn, 0.27)
    if (body)
      place(
        an.spl.current,
        P.copy(body.position).add(L.set(-0.3, 0.64, 0.05)),
        ph.body > 0.5 && ph.depart < 0.5 && p >= PR.ACTIVATION,
        0
      )
    place(an.intron.current, beads[5], p >= PR.REACTION1 && ph.depart < 0.6, 0.085)
    if (capRef.current)
      place(an.cap.current, capRef.current.position, p < PR.RECOGNITION || p >= PR.MATURE, 0.16)
    focusState.current.tailOn = newest >= 0
    if (newest >= 0) focusState.current.tailPos.copy(tPos[Math.floor(newest / 2)])
    place(an.tail.current, tPos[Math.max(0, newest)], newest >= 3 && p < PR.RECRUIT, 0.12)
    if (pap) place(an.pap.current, pap.position, ph.pap > 0.6, 0.26)
    const ad1 = adRefs.current[1]
    if (ad1) place(an.adaptor.current, ad1.position, ph.adaptor(1) > 0.6 && p < 0.86, 0.17)
    const rc1 = recRefs.current[1]
    if (rc1) place(an.rec.current, rc1.position, ph.receptor(1) > 0.6, 0.22)
    place(an.mature.current, P.copy(last).add(L.set(0.6, 0.2, 0)), p >= PR.MATURE, 0)
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const pin = (id: string, r: { current: THREE.Object3D | null }) => (o: THREE.Object3D | null) => {
    r.current = o
    anchorRef(id)(o)
  }

  return (
    <group visible={visible}>
      <pointLight color="#ffc777" intensity={1.1} distance={4} decay={2} position={[0, 1.2, 1.2]} />
      <group {...h("pr.exon")}>
        <instancedMesh ref={exonRef} args={[g.bead, m.exon, E1 + E2]} frustumCulled={false} />
        <instancedMesh
          ref={exonLinkRef}
          args={[g.link, m.exon, E1 + E2 - 1]}
          frustumCulled={false}
        />
      </group>
      <group {...h("pr.intron")}>
        <instancedMesh ref={intronRef} args={[g.bead, m.intron, NI / 2]} frustumCulled={false} />
        <instancedMesh
          ref={intronAltRef}
          args={[g.bead, m.intronAlt, NI / 2]}
          frustumCulled={false}
        />
        <instancedMesh
          ref={markerRef}
          args={[g.bead, m.marker, MARKERS.length]}
          frustumCulled={false}
        />
        <instancedMesh
          ref={intronLinkRef}
          args={[g.link, m.intron, NI + 2]}
          frustumCulled={false}
        />
      </group>
      <group {...h("pr.tail")}>
        <instancedMesh ref={tailRef} args={[g.bead, m.tail, NT]} frustumCulled={false} />
        <instancedMesh ref={tailLinkRef} args={[g.link, m.tail, NT]} frustumCulled={false} />
      </group>
      <group ref={capRef} {...h("pr.cap")}>
        <mesh geometry={g.capDome} material={m.cap} rotation={[0, Math.PI, 0]} />
      </group>
      <mesh ref={capLinkRef} geometry={g.link} material={m.cap} {...h("pr.cap")} />
      <mesh ref={papRef} geometry={g.pap} material={m.pap} visible={false} {...h("pr.pap")} />
      <group {...h("pr.adaptor")}>
        {REC_BEADS.map((_, n) => (
          <mesh
            key={n}
            ref={(el) => {
              adRefs.current[n] = el
            }}
            geometry={g.adaptor}
            material={m.adaptor}
            visible={false}
          />
        ))}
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
      <mesh
        ref={bodyRef}
        geometry={g.body}
        material={m.splBody}
        visible={false}
        renderOrder={1}
        {...h("pr.spliceosome")}
      />
      <mesh
        ref={flash1}
        userData={{ noAO: true }}
        geometry={g.bead}
        material={m.flash}
        visible={false}
        raycast={noRaycast}
        renderOrder={5}
      />
      <mesh
        ref={flash2}
        userData={{ noAO: true }}
        geometry={g.bead}
        material={m.flash}
        visible={false}
        raycast={noRaycast}
        renderOrder={5}
      />
      <mesh
        ref={flash3}
        userData={{ noAO: true }}
        geometry={g.bead}
        material={m.flash}
        visible={false}
        raycast={noRaycast}
        renderOrder={5}
      />

      <object3D ref={pin("pr.exon", an.exon)} />
      <object3D ref={pin("pr.intron", an.intron)} />
      <object3D ref={pin("pr.mature", an.mature)} />
      <object3D ref={pin("pr.receptor", an.rec)} />
      <object3D ref={pin("pr.spliceosome", an.spl)} />
      <object3D ref={pin("pr.site5", an.site5)} />
      <object3D ref={pin("pr.branch", an.branch)} />
      <object3D ref={pin("pr.site3", an.site3)} />
      <object3D ref={pin("pr.u1", an.u1)} />
      <object3D ref={pin("pr.u2", an.u2)} />
      <object3D ref={pin("pr.cap", an.cap)} />
      <object3D ref={pin("pr.tail", an.tail)} />
      <object3D ref={pin("pr.pap", an.pap)} />
      <object3D ref={pin("pr.adaptor", an.adaptor)} />
    </group>
  )
}
