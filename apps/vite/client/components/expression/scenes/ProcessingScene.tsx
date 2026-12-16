import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef, registerResolver, worldVisible, type Target } from "../labels"
import { store, useXState } from "../store"
import { seg } from "../timeline"
import { MESSAGE } from "../message"
import {
  beadGeometry,
  setFadeOpacity,
  blobGeometry,
  capDomeGeometry,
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
import {
  applyBiologicalPreset,
  applySurfaceFinish,
  BIOLOGICAL_PRESETS,
  finishFor,
} from "../three/surfaceFinish"
import { applyFresnelRim, applySoftScatter, SCATTER, updateFresnelRim } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"
import {
  createProcessingFrameState,
  E1,
  E2,
  evaluateProcessingFrame,
  isMarker,
  LINK_R,
  MARKERS,
  NI,
  NT,
  PR_ANCHOR_IDS,
  REC_BEADS,
  type PrAnchorId,
} from "./processingModel"

const IDX = 2

/*
 * Choreography: see processingPhase() in message.ts (single source for scene, captions and camera)
 * and evaluateProcessingFrame() in processingModel.ts (shared kinematics/links/anchors seam).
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
      const pocketShade = 1 - 0.3 * (1 - smoothstep(0.95, 1.45, dk))
      const cav = cavityShade(0.11 * noise3(p.x * 2, p.y * 2, p.z * 2, 53), 1.6) * pocketShade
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
      bead: beadGeometry(),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      // 5′ cap: a smooth dome at the front of the message.
      capDome: capDomeGeometry(),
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
    const enzymeFresnel = BIOLOGICAL_PRESETS.enzymeGlobular.fresnel!
    const enzymeRough = 0.38
    const enzymeCoat = 0.1
    const enzymeMat = (name: string, color: string, geo: THREE.BufferGeometry, fade = false) =>
      applyFresnelRim(
        applySoftScatter(
          applySurfaceFinish(
            roleMat("protein", color, {
              roughness: enzymeRough,
              clearcoat: enzymeCoat,
              clearcoatRoughness: 0.28,
              ...(fade ? { transparent: true, opacity: 0 } : {}),
            }),
            finishFor(name, geo),
            { name }
          ),
          SCATTER
        ),
        enzymeFresnel
      )
    const splBody = applyBiologicalPreset(
      roleMat("protein", C.machineryAlt, {
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
      "enzymeGlobular",
      { name: "spliceosome-body" }
    )
    updateFresnelRim(splBody, { color: "#B8DCFA", power: 2.3, strength: 0.3 })
    return {
      exon: roleMat("nucleic", C.rna, { roughness: 0.56, emissiveIntensity: 0.06 }),
      intron: roleMat("nucleic", C.intron, { roughness: 0.62, transparent: true, opacity: 1 }),
      intronAlt: roleMat("nucleic", "#8F74AE", { roughness: 0.64, transparent: true, opacity: 1 }),
      marker: mat("#EFE6FA", {
        roughness: 0.42,
        transparent: true,
        opacity: 1,
        emissive: "#C9B2E6",
      }),
      tail: roleMat("nucleic", MESSAGE.colors.tail, { roughness: 0.56, emissiveIntensity: 0.05 }),
      cap: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      receptor: enzymeMat("pr-receptor", C.receptor, g.receptor),
      adaptor: enzymeMat("pr-adaptor", MESSAGE.colors.adaptor, g.adaptor),
      pap: enzymeMat("pr-pap", MESSAGE.colors.pap, g.pap),
      // U1 (5' site) and U2 (branch point) in their own colours, distinct from the body and the intron.
      u1: enzymeMat("pr-u1", C.u1, g.u1, true),
      u2: enzymeMat("pr-u2", C.u2, g.u2, true),
      splBody,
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
      frame: createProcessingFrameState(),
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
      (out) => out.copy(t.frame.ePos[5]),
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

  // eslint-disable-next-line complexity -- per-frame processing animation wired directly to processingModel.ts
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
    const { M, Z } = t
    const p = store.getProgress()
    const amb = s.reducedMotion || isCaptureStill() ? 0 : state.clock.elapsedTime * 0.6
    const f = evaluateProcessingFrame(p, amb, t.frame)
    const { ph, gone, ePos, beads, tPos, last, first } = f

    ePos.forEach((q, k) => ex.setMatrixAt(k, sphereMatrix(q, 0.1, M)))
    publishInstanceMatrices(ex)

    for (let j = 0; j < NI; j++) {
      const sc = isMarker(j) || gone ? 0 : j % 2 === 0 ? 0.088 : 0.07
      ;(j % 2 === 0 ? it : it2).setMatrixAt(j >> 1, sc > 0 ? sphereMatrix(beads[j], sc, M) : Z)
    }
    publishInstanceMatrices(it)
    publishInstanceMatrices(it2)
    setFadeOpacity(m.intron, f.fadeI)
    setFadeOpacity(m.intronAlt, f.fadeI)

    MARKERS.forEach((j, n) =>
      mk.setMatrixAt(n, gone ? Z : sphereMatrix(beads[j], 0.07 + 0.03 * ph.signals, M))
    )
    mk.instanceMatrix.needsUpdate = true
    setFadeOpacity(m.marker, f.fadeI)
    m.marker.emissiveIntensity = 0.55 * Math.sin(Math.PI * seg(p, 0.07, 0.24))

    for (let i = 0; i < f.exonLinks.length; i++) {
      const [a, b] = f.exonLinks[i]
      el.setMatrixAt(i, cylinderMatrix(a, b, LINK_R, M))
    }
    for (let i = f.exonLinks.length; i < el.count; i++) el.setMatrixAt(i, Z)
    publishInstanceMatrices(el)

    for (let i = 0; i < f.intronLinks.length; i++) {
      const [a, b] = f.intronLinks[i]
      il.setMatrixAt(i, cylinderMatrix(a, b, LINK_R * 0.9, M))
    }
    for (let i = f.intronLinks.length; i < il.count; i++) il.setMatrixAt(i, Z)
    publishInstanceMatrices(il)

    const intronShadowSolid = !gone && ph.depart <= 0.001 && f.fadeI >= 0.999
    it.castShadow = it2.castShadow = mk.castShadow = il.castShadow = intronShadowSolid

    const u1 = u1Ref.current
    if (u1) {
      u1.position.copy(f.u1Pos)
      u1.scale.setScalar(f.u1Scale)
      setFadeOpacity(m.u1, f.u1Opacity)
      u1.visible = f.u1Opacity > 0.01
      u1.castShadow = u1.visible && f.u1Opacity >= 0.999 && ph.u1Out <= 0.001
    }
    const u2 = u2Ref.current
    if (u2) {
      u2.position.copy(f.u2Pos)
      u2.scale.setScalar(f.u2Scale)
      setFadeOpacity(m.u2, f.u2Opacity)
      u2.visible = ph.u2 > 0.01 && !gone
      u2.castShadow = u2.visible && f.u2Opacity >= 0.999 && ph.depart <= 0.001
    }
    const body = bodyRef.current
    if (body) {
      body.position.copy(f.bodyPos)
      body.scale.setScalar(f.bodyScale)
      body.rotation.set(0, 0, f.bodyRotZ)
      setFadeOpacity(m.splBody, f.bodyOpacity)
      body.visible = ph.body > 0.01 && !gone
      body.castShadow = body.visible && f.bodyOpacity >= 0.999 && ph.depart <= 0.001
    }

    const fl = (o: THREE.Mesh | null, at: THREE.Vector3, glow: number) => {
      if (!o) return
      o.position.copy(at)
      o.scale.setScalar(0.06 + 0.2 * glow)
      o.visible = glow > 0.01
    }
    fl(flash1.current, f.flash1Pos, ph.flash1)
    fl(flash2.current, f.flash2Pos, ph.flash2)
    fl(flash3.current, f.flash3Pos, ph.flashLig)
    m.flash.uniforms.uOpacity.value = Math.max(ph.flash1, ph.flash2, ph.flashLig) * 0.92

    if (capRef.current) {
      capRef.current.position.copy(f.capPos)
      if (capLinkRef.current) {
        cylinderMatrix(capRef.current.position, first, LINK_R * 0.95, M)
        M.decompose(
          capLinkRef.current.position,
          capLinkRef.current.quaternion,
          capLinkRef.current.scale
        )
      }
    }

    for (let j = 0; j < NT; j++) {
      const gr = ph.tail(j)
      tl.setMatrixAt(j, gr > 0.001 ? sphereMatrix(tPos[j], 0.075 * gr, M) : Z)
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
      pap.position.copy(f.papPos)
      pap.scale.setScalar(f.papScale)
    }

    REC_BEADS.forEach((_, n) => {
      const ad = adRefs.current[n]
      if (ad) {
        ad.visible = ph.adaptor(n) > 0.01
        ad.position.copy(f.adPos[n])
        ad.scale.setScalar(f.adScale[n])
      }
      const rm = recRefs.current[n]
      if (rm) {
        rm.visible = ph.receptor(n) > 0.01
        rm.position.copy(f.recPos[n])
        rm.scale.setScalar(f.recScale[n])
        rm.rotation.set(f.recRot[n][0], f.recRot[n][1], f.recRot[n][2])
      }
    })

    focusState.current.tailOn = f.tailOn
    if (f.tailOn) focusState.current.tailPos.copy(f.tailFocusPos)

    const anchorMap: Record<PrAnchorId, THREE.Object3D | null> = {
      "pr.exon": an.exon.current,
      "pr.site5": an.site5.current,
      "pr.branch": an.branch.current,
      "pr.site3": an.site3.current,
      "pr.u1": an.u1.current,
      "pr.u2": an.u2.current,
      "pr.spliceosome": an.spl.current,
      "pr.intron": an.intron.current,
      "pr.cap": an.cap.current,
      "pr.tail": an.tail.current,
      "pr.pap": an.pap.current,
      "pr.adaptor": an.adaptor.current,
      "pr.receptor": an.rec.current,
      "pr.mature": an.mature.current,
    }
    for (const id of PR_ANCHOR_IDS) {
      const o = anchorMap[id]
      if (!o) continue
      const anchor = f.anchors[id]
      o.visible = anchor.visible
      o.position.copy(anchor.position)
    }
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
        <instancedMesh
          ref={exonRef}
          args={[g.bead, m.exon, E1 + E2]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={exonLinkRef}
          args={[g.link, m.exon, E1 + E2 - 1]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
      </group>
      <group {...h("pr.intron")}>
        <instancedMesh
          ref={intronRef}
          args={[g.bead, m.intron, NI / 2]}
          frustumCulled={false}
          receiveShadow
        />
        <instancedMesh
          ref={intronAltRef}
          args={[g.bead, m.intronAlt, NI / 2]}
          frustumCulled={false}
          receiveShadow
        />
        <instancedMesh
          ref={markerRef}
          args={[g.bead, m.marker, MARKERS.length]}
          frustumCulled={false}
          receiveShadow
        />
        <instancedMesh
          ref={intronLinkRef}
          args={[g.link, m.intron, NI + 2]}
          frustumCulled={false}
          receiveShadow
        />
      </group>
      <group {...h("pr.tail")}>
        <instancedMesh
          ref={tailRef}
          args={[g.bead, m.tail, NT]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={tailLinkRef}
          args={[g.link, m.tail, NT]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
      </group>
      <group ref={capRef} {...h("pr.cap")}>
        <mesh
          geometry={g.capDome}
          material={m.cap}
          rotation={[0, Math.PI, 0]}
          castShadow
          receiveShadow
        />
      </group>
      <mesh
        ref={capLinkRef}
        geometry={g.link}
        material={m.cap}
        castShadow
        receiveShadow
        {...h("pr.cap")}
      />
      <mesh
        ref={papRef}
        geometry={g.pap}
        material={m.pap}
        visible={false}
        castShadow
        receiveShadow
        {...h("pr.pap")}
      />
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
            castShadow
            receiveShadow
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
            castShadow
            receiveShadow
          />
        ))}
      </group>

      {/* Spliceosome (stylized): U1 (indigo) and U2 (moss) parts, then the assembled machine behind the loop */}
      <mesh
        ref={u1Ref}
        geometry={g.u1}
        material={m.u1}
        visible={false}
        receiveShadow
        {...h("pr.u1")}
      />
      <mesh
        ref={u2Ref}
        geometry={g.u2}
        material={m.u2}
        visible={false}
        receiveShadow
        {...h("pr.u2")}
      />
      <mesh
        ref={bodyRef}
        geometry={g.body}
        material={m.splBody}
        visible={false}
        renderOrder={1}
        receiveShadow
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
