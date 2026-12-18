import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import {
  clamp01,
  smooth,
  tlArrive,
  tlFactorIn,
  tlFactorOut,
  tlInitArrive,
  CODONS,
  tlPhase,
  tlScan,
  tlShift,
  tlSplit,
  tlTerminalExit,
} from "../timeline"
import { MESSAGE } from "../message"
import {
  beadGeometry,
  setFadeOpacity,
  setTransparency,
  capDomeGeometry,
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
import { isDev } from "../three/geometryAudit"
import { getPalette } from "../three/visuals"
import {
  applySurfaceFinish,
  finishFor,
  RIBOSOME_FINISH,
  RIBOSOME_INNER_FINISH,
} from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { extendMaterialShader } from "../three/shaderExtension"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"
import {
  ACC,
  auditTrna,
  computePeptideFrame,
  createPeptideFrameState,
  CW,
  NT,
  PEPTIDE_BOND_RADIUS,
  picPose,
  trnaGeometry,
  trnaPose,
  trnaSigma,
  TL_RIBOSOME_ANCHOR,
  ERF1_PIVOT,
  largeOffset,
  largeGeometry,
  smallGeometry,
  erf1Geometry,
  U5,
  NCODING,
  UTR_BEAD_R,
  NT_SP,
  LOAD_Q,
  SCAN_CODONS,
  CAP_AT_LOAD,
  CAP_GAP,
  ntX,
  BASE_HIGHLIGHT_COLORS,
  codingBaseHighlightWeights,
  codingMaterials,
} from "./translationTrnaGeometry"

export { trnaPose } from "./translationTrnaGeometry"

const IDX = 4
const factorLocal = new THREE.Vector3(...ERF1_PIVOT).negate()
const baseColors = CODONS.flatMap(({ codon }) =>
  Array.from(
    codon,
    (base) => new THREE.Color(BASE_HIGHLIGHT_COLORS[base as keyof typeof BASE_HIGHLIGHT_COLORS])
  )
)

function updateBaseColors(
  mesh: THREE.InstancedMesh,
  p: number,
  weights: Float32Array,
  color: THREE.Color,
  rna: THREE.Color
) {
  codingBaseHighlightWeights(p, weights)
  for (let i = 0; i < NCODING; i++) {
    const w = weights[i]
    color
      .copy(rna)
      .lerp(baseColors[i], w)
      .multiplyScalar(1 + 0.16 * w)
    color.setRGB(Math.min(1, color.r), Math.min(1, color.g), Math.min(1, color.b))
    mesh.setColorAt(i, color)
  }
  mesh.instanceColor!.needsUpdate = true
}

/**
 * The journey's mature message, bead for bead as in export: 5′ cap · 26 exon beads (exon 1 + exon 2
 * spliced together) · poly(A) tail. In this close-up one bead is one nucleotide: a 6-nt 5′ UTR, the
 * 18-nt coding region AUG GCU UUC GAA CUG UAA, then a 2-nt 3′ UTR before the tail.
 */
const NBODY = MESSAGE.regions.reduce((s, r) => (r.kind === "exon" ? s + r.units : s), 0)
const ARRIVE_OFF = new THREE.Vector3(1.5, 2.3, 2.4)
/** Departure of the deacylated tRNA left in the P site after release, and of the release factor. */
const DEPART = new THREE.Vector3(-0.4, 1.8, 2.4)
const SMALL_SPLIT = new THREE.Vector3(-0.1, -0.85, -0.75)
/** Poly(A) tail beads after the last codon (same tail colour as processing / export). */
const TAIL_N = MESSAGE.tailUnits
/** Amino-acid tints in chain order: Met (gold), Ala (peach), Phe (pale olive), Glu (rose), Leu (cream). */
const AA_COLORS = ["#F0CF8E", "#F2B79A", "#D6D59A", "#E8A9B4", "#F3E3BE"]
/** Reveal fades the front of the large subunit back behind the polypeptide exit tunnel (z ∈ [-0.6, -0.3]). */
const CUT_Z = -0.52
/** Reveal: opacity of the front of the large subunit, and the soft band over which it fades. */
const REVEAL_FRONT = 0.11
/** Reveal: the interior wall fades smoothly out across the cut band (no hard clipping rim). */
const INNER_PICK_Z = CUT_Z + 0.18

/**
 * Large-subunit material with a soft Reveal gradient: alpha fades from opaque (back) to REVEAL_FRONT
 * (front) across a band around CUT_Z in world z, exposing both the tRNA cleft and exit tunnel bore.
 */
function revealMaterial(color: string, o: THREE.MeshPhysicalMaterialParameters = {}) {
  const m = mat(color, { transparent: true, ...o })
  const u = { uFront: { value: 1 }, uCut: { value: CUT_Z } }
  extendMaterialShader(m, {
    id: "tlReveal",
    key: "reveal-v3",
    uniforms: u,
    slots: {
      vertexCommon: "varying float vRevZ;",
      vertexWorldPos: "vRevZ = (modelMatrix * vec4(transformed, 1.0)).z;",
      fragmentCommon: "uniform float uFront;\nuniform float uCut;\nvarying float vRevZ;",
      fragmentLight: /* glsl */ `
        float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        float revealRim = (1.0 - uFront) * pow(clamp(edge, 0.0, 1.0), 3.0);
        outgoingLight += vec3(0.26, 0.22, 0.37) * revealRim;
        diffuseColor.a += (1.0 - diffuseColor.a) * 0.36 * revealRim;
      `,
      fragmentAlpha:
        "diffuseColor.a *= mix(1.0, uFront, smoothstep(uCut - 0.24, uCut + 0.32, vRevZ));",
    },
  })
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
  return extendMaterialShader(m, {
    id: "tlRevealInner",
    key: "reveal-inner-v2",
    uniforms: u,
    slots: {
      vertexCommon: "varying float vRevZ;",
      vertexWorldPos: "vRevZ = (modelMatrix * vec4(transformed, 1.0)).z;",
      fragmentCommon: "uniform float uFront;\nuniform float uCut;\nvarying float vRevZ;",
      fragmentAlpha: `float revK = clamp((1.0 - uFront) / ${(1 - REVEAL_FRONT).toFixed(4)}, 0.0, 1.0);\ndiffuseColor.a *= revK * (1.0 - smoothstep(uCut - 0.24, uCut + 0.22, vRevZ));`,
    },
  })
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
  const radSegs = 24
  const frames = curve.computeFrenetFrames(steps, false)
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const deepCol = new THREE.Color("#362E4E")
  const rimCol = new THREE.Color("#736A8E")
  const c = new THREE.Color()
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()

  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    curve.getPointAt(t, p)
    const N = frames.normals[i]
    const B = frames.binormals[i]
    // Wide gently flared vestibule so grazing edges stay soft without any cylindrical edge cutout.
    const flare = 0.1 * Math.pow(1 - t, 3) + 0.08 * Math.pow(t, 3)
    const r = 0.36 + flare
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
  return extendMaterialShader(m, {
    id: "tlTunnelBore",
    key: "tunnel-bore-v3",
    slots: {
      vertexCommon: "varying float vTunT;\nvarying vec3 vTunN;\nvarying vec3 vTunV;",
      vertexUv: "vTunT = uv.y;",
      vertexProject: "vTunN = normalize(transformedNormal);\nvTunV = -mvPosition.xyz;",
      fragmentCommon: "varying float vTunT;\nvarying vec3 vTunN;\nvarying vec3 vTunV;",
      // Fade both axially (top/bottom mouths) AND laterally at grazing cylinder silhouette angles
      // so the concave tunnel channel blends organically into largeInner with zero rectangular edges.
      fragmentAlpha:
        "float tunAx = smoothstep(0.0, 0.28, vTunT) * (1.0 - smoothstep(0.72, 1.0, vTunT));\n" +
        "float tunSil = smoothstep(0.22, 0.78, abs(dot(normalize(vTunN), normalize(vTunV))));\n" +
        "diffuseColor.a *= tunAx * tunSil;",
    },
  })
}

function mrnaY(x: number) {
  const k = smooth(clamp01((Math.abs(x) - 2.2) / 1.2))
  return 0.16 * Math.sin(x * 0.9) * k
}

if (isDev()) {
  console.info(
    `[EXPRESSION] initiation: 5′ UTR ${U5} nt, loading P site over nt ${LOAD_Q} (cap-proximal triplet), ` +
      `scan ${SCAN_CODONS.toFixed(3)} codons = ${(SCAN_CODONS * CW).toFixed(3)} units, cap at x = ${CAP_AT_LOAD.toFixed(3)} on loading ` +
      `(E site at ${(-CW).toFixed(2)}, anticodon 5′ base at ${(-NT_SP).toFixed(2)}).`
  )
  if (U5 < 3 || SCAN_CODONS <= 0.8 || ntX(-1) > ntX(0) - 0.18)
    console.warn("[EXPRESSION] initiation: loading region does not clear AUG")
}

export function TranslationScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    return {
      large: largeGeometry(),
      tunnelBore: tunnelBoreGeometry(),
      factor: erf1Geometry(),
      small: smallGeometry(),
      bead: beadGeometry(),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      trna: auditTrna(trnaGeometry()),
      capDome: capDomeGeometry(),
    }
  }, [])

  const reveal = useMemo(() => {
    const { molecular: C } = getPalette()
    const r = revealMaterial(
      C.machineryAlt,
      roleParams("protein", C.machineryAlt, { roughness: 0.56, vertexColors: true })
    )
    // Task 03 pilot: chained after the Reveal hook (its uFront / uCut / vRevZ and key are retained).
    applySurfaceFinish(r.m, RIBOSOME_FINISH, { name: "ribosome-large-reveal" })
    return r
  }, [])
  const m = useMemo(() => {
    const { molecular: C, organelle: O, finish: PALETTE_FINISH } = getPalette()
    return {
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
      bond: roleMat("protein", "#C27652", {
        roughness: 0.36,
        emissive: "#9E5332",
        emissiveIntensity: 0.18,
      }),
      ...codingMaterials(C.rna),
      utr: roleMat("nucleic", "#7C8594", { roughness: 0.5, emissiveIntensity: 0.03 }),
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
    }
  }, [reveal, g])
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("tl.ribosome", [m.small, m.large, m.largeInner], 0.3)
  useHighlight("tl.trna", m.trnas, 0.45)
  useHighlight("tl.mrna", [m.coding, m.codingLink, m.utr, m.capM, m.tail], 0.5, 0.05)

  const codingRef = useRef<THREE.InstancedMesh>(null)
  const utrRef = useRef<THREE.InstancedMesh>(null)
  const trnaRefs = useRef<(THREE.Group | null)[]>([])
  const trnaMeshRefs = useRef<(THREE.Mesh | null)[]>([])
  const resRefs = useRef<(THREE.Mesh | null)[]>([])
  const trnaAnchor = useRef<THREE.Object3D | null>(null)
  const pepAnchor = useRef<THREE.Object3D | null>(null)
  const factorRef = useRef<THREE.Group>(null)
  const factorMeshRef = useRef<THREE.Mesh>(null)
  const factorAnchor = useRef<THREE.Object3D | null>(null)
  const innerRef = useRef<THREE.Mesh>(null)
  const tunnelRef = useRef<THREE.Mesh>(null)
  const depthRef = useRef<THREE.Mesh>(null)
  const shellRef = useRef<THREE.Mesh>(null)
  const smallMeshRef = useRef<THREE.Mesh>(null)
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
      weights: new Float32Array(NCODING),
      color: new THREE.Color(),
      peptide: createPeptideFrameState(),
      Z: new THREE.Matrix4().makeScale(0, 0, 0),
    }),
    []
  )

  // Allocate instanceColor before the first material compile.
  useLayoutEffect(() => {
    const mesh = codingRef.current
    if (!mesh) return
    updateBaseColors(mesh, store.getProgress(), t.weights, t.color, m.codingLink.color)
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage)
  }, [m, t])

  // eslint-disable-next-line complexity -- per-frame translation animation; split each phase into a helper before adding one
  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const cod = codingRef.current,
      utr = utrRef.current
    if (!cod || !utr) return
    const { P, B, M, pose, acc, dock, accDock, sc, Z } = t
    const p = store.getProgress()
    const phase = tlPhase(p)
    // Before elongation the mRNA is displaced upstream: the cap starts at the small subunit and the
    // complex scans to AUG (tlShift itself stays 0 → 4 for the codon strip).
    const shift = tlShift(p) - SCAN_CODONS * (1 - tlScan(p))

    // mRNA slides 5′→3′ through the ribosome one codon per translocation.
    updateBaseColors(cod, p, t.weights, t.color, m.codingLink.color)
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
        else utr.setMatrixAt(ui++, sphereMatrix(P, q < 0 ? UTR_BEAD_R : 0.1, M))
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
    const split = tlSplit(p)
    const lg = largeRef.current
    if (lg) {
      largeOffset(p, lg.position)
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
      setFadeOpacity(m.small, op)
      if (smallMeshRef.current) smallMeshRef.current.castShadow = sm.visible && op >= 0.999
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
        setFadeOpacity(tm, op)
        const tMesh = trnaMeshRefs.current[j]
        if (tMesh) tMesh.castShadow = grp.visible && op >= 0.999
      }
      if (sc[j] > 0.6 && trnaSigma(j, p) < 2) newest = j
    }

    // Peptide chain: driven verbatim by pure computePeptideFrame() in translationTrnaGeometry.ts.
    const frame = computePeptideFrame(p, { acc, accDock, sc }, t.peptide)
    for (let r = 0; r < NT; r++) {
      const mesh = resRefs.current[r]
      if (!mesh) continue
      const res = frame.residues[r]
      mesh.position.copy(res.position)
      mesh.visible = res.visible
      mesh.scale.setScalar(res.scale)
    }
    const bonds = bondRef.current
    if (bonds) {
      for (let r = 0; r < NT - 1; r++) {
        const bond = frame.bonds[r]
        bonds.setMatrixAt(
          r,
          bond.linked ? cylinderMatrix(bond.a, bond.b, PEPTIDE_BOND_RADIUS, M) : Z
        )
      }
      bonds.instanceMatrix.needsUpdate = true
    }
    const h = frame.anchorH
    const rel = frame.rel
    const pres = frame.present

    // Release factor: a distinct protein (no amino acid) binds the stop codon in the A site, then leaves.
    const rf = factorRef.current
    if (rf) {
      const fin = tlFactorIn(p)
      const fout = tlFactorOut(p)
      rf.visible = fin > 0.001 && fout < 0.98
      rf.position
        .fromArray(ERF1_PIVOT)
        .addScaledVector(ARRIVE_OFF, 1 - fin)
        .addScaledVector(DEPART, fout)
      rf.scale.setScalar(Math.max(0.001, (0.45 + 0.55 * fin) * (1 - 0.85 * fout)))
      const fop = smoothstep(0, 0.45, fin) * (1 - smoothstep(0.45, 1, fout))
      setFadeOpacity(m.factor, fop)
      if (factorMeshRef.current) factorMeshRef.current.castShadow = rf.visible && fop >= 0.999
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
    setTransparency(m.large, seeThrough)
    m.large.depthWrite = !seeThrough
    if (shellRef.current) {
      shellRef.current.castShadow = !seeThrough
      shellRef.current.receiveShadow = !seeThrough
    }
    if (innerRef.current) innerRef.current.visible = seeThrough
    if (tunnelRef.current) {
      const revK = clamp01((1 - front.value) / (1 - REVEAL_FRONT))
      m.tunnel.opacity = 0.62 * revK
      tunnelRef.current.visible = revK > 0.01
    }
    if (depthRef.current) depthRef.current.visible = seeThrough

    const ta = trnaAnchor.current
    if (ta) {
      ta.visible = newest >= 0
      // Keep the tag on the outer shoulder, clear of the peptide in Reveal.
      if (newest >= 0)
        ta.position.copy(pose[newest]).addScaledVector(P.set(-0.04, 0.96, 0.34), sc[newest])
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
          <mesh
            ref={smallMeshRef}
            geometry={g.small}
            material={m.small}
            position={[0.1, -0.65, 0.05]}
            receiveShadow
          />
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
            receiveShadow
            raycast={pick.shell}
          />
          <object3D ref={anchorRef("tl.ribosome")} position={TL_RIBOSOME_ANCHOR} />
        </group>
      </group>

      <group ref={factorRef} visible={false}>
        <mesh
          ref={factorMeshRef}
          geometry={g.factor}
          material={m.factor}
          position={factorLocal}
          receiveShadow
          raycast={noRaycast}
        />
      </group>

      <group {...h("tl.mrna")}>
        <instancedMesh
          ref={codingRef}
          args={[g.bead, m.coding, NCODING]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={utrRef}
          args={[g.bead, m.utr, NBODY - NCODING]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={linkRef}
          args={[g.link, m.codingLink, NBODY - 1]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={tailRef}
          args={[g.bead, m.tail, TAIL_N]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        <instancedMesh
          ref={tailLinkRef}
          args={[g.link, m.tail, TAIL_N]}
          frustumCulled={false}
          castShadow
          receiveShadow
        />
        {/* 5′ cap: same smooth dome + covalent bridge as in transcription / processing / export. */}
        <mesh
          ref={capRef}
          geometry={g.capDome}
          material={m.capM}
          rotation={[0, Math.PI, 0]}
          castShadow
          receiveShadow
        />
        <mesh ref={capLinkRef} geometry={g.link} material={m.capM} castShadow receiveShadow />
      </group>

      {trnas.map((j) => (
        <group
          key={j}
          ref={(el) => {
            trnaRefs.current[j] = el
          }}
          visible={false}
          {...h("tl.trna")}
        >
          <mesh
            ref={(el) => {
              trnaMeshRefs.current[j] = el
            }}
            geometry={g.trna}
            material={m.trnas[j]}
            receiveShadow
          />
        </group>
      ))}

      {trnas.map((r) => (
        <mesh
          key={r}
          ref={(el) => {
            resRefs.current[r] = el
          }}
          geometry={g.bead}
          material={m.peptides[r]}
          visible={false}
          castShadow
          receiveShadow
          raycast={noRaycast}
        />
      ))}
      <instancedMesh
        ref={bondRef}
        args={[g.link, m.bond, NT - 1]}
        frustumCulled={false}
        castShadow
        receiveShadow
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
