import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef, occluderRef, registerResolver, worldVisible, type Target } from "../labels"
import { actions, store, useXState } from "../store"
import { seg } from "../timeline"
import {
  disposeResources,
  hotspotHandlers,
  instancedTarget,
  lumenMaterial,
  mat,
  noRaycast,
  objectTarget,
  rng,
  roleMat,
  roleParams,
  smoothstep,
  type PickEvent,
} from "../three/helpers"
import { MOLECULAR_COLORS as C, ORGANELLE_COLORS as O, PALETTE_FINISH } from "../three/visuals"
import { applySurfaceFinish, finishFor } from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { cellTravel, setCellFollow } from "../message"
import {
  buildCell,
  CENT,
  F,
  G,
  G_ROT,
  GOLGI_LIGHT,
  GOLGI_SCALE,
  MEM_SHELL,
  MITO,
  MITO_K,
  MITO_SWAY,
  N,
  PORE_PICK,
  TRAD,
  TSEG,
} from "./cellBuild"
import { NUC_SHELL } from "./cellEr"
import { createMembraneTextures, nearFade } from "./cellParts"

const IDX = 0
const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))
const quintic = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * t * (t * (t * 6 - 15) + 10)
}
const UP = new THREE.Vector3(0, 1, 0)
/** Cutaway ↔ Whole transition length (seconds) and the whole shell's resting opacity. */
const VIEW_FADE_S = 0.9
const WHOLE_OPACITY = 0.34
/** Cytoskeleton emergence (polymerization from centrosome) and retraction durations (seconds). */
const CYTO_GROW_S = 1.35
const CYTO_SHRINK_S = 0.75
const GAP_START = MEM_SHELL.gapStart ?? 0.02
const GAP_LEN = MEM_SHELL.gapLength ?? Math.PI / 2 - 0.04
const GAP_CENTER = GAP_START + GAP_LEN * 0.5
const GAP_HALF = GAP_LEN * 0.5

/**
 * Translucent whole-cell membrane material with frosted laboratory-glass Fresnel rim weighting
 * and an azimuthal cutaway-wedge closure sweep driven by `uViewMix` (0 = Cutaway, 1 = Translucent).
 * During the transition, the front 90° cutaway opening smoothly seals inward from both cut lips
 * with a whisper-soft luminous leading rim, while the back 270° crossfades in complement to the
 * cutaway shell (zero double-wall ghosting or circular clearcoat glare).
 */
function translucentShellMaterial(color: string, uViewMix: { value: number }) {
  const m = mat(color, {
    roughness: 0.54,
    clearcoat: 0.14,
    clearcoatRoughness: 0.52,
    sheen: 0.18,
    sheenRoughness: 0.72,
    transparent: true,
    opacity: WHOLE_OPACITY,
    depthWrite: false,
  })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uViewMix = uViewMix
    sh.uniforms.uGapCenter = { value: GAP_CENTER }
    sh.uniforms.uGapHalf = { value: GAP_HALF }
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vShellP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvShellP = position;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uViewMix;
uniform float uGapCenter;
uniform float uGapHalf;
varying vec3 vShellP;`
      )
      .replace(
        "#include <alphamap_fragment>",
        `#include <alphamap_fragment>
{
  vec3 xpV = normalize(vViewPosition);
  float xpFres = pow(1.0 - abs(dot(normalize(vNormal), xpV)), 2.2);
  float xpAng = atan(vShellP.z, vShellP.x);
  float xpD = abs(atan(sin(xpAng - uGapCenter), cos(xpAng - uGapCenter)));
  float xpInWedge = 1.0 - smoothstep(uGapHalf - 0.06, uGapHalf + 0.04, xpD);
  float xpWedgePos = clamp(1.0 - xpD / uGapHalf, 0.0, 1.0);
  float xpSweep = smoothstep(0.08, 0.95, uViewMix);
  float xpLead = xpSweep * 1.24;
  float xpWedgeMask = 1.0 - smoothstep(xpLead - 0.20, xpLead, xpWedgePos);
  float xpBackMask = smoothstep(0.08, 0.92, uViewMix);
  float xpRegion = mix(xpBackMask, xpWedgeMask, xpInWedge);
  float xpRimBand = xpWedgeMask * (1.0 - xpWedgeMask) * 4.0 * xpInWedge * sin(3.14159265 * xpSweep);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.16 + vec3(0.025, 0.055, 0.05), xpFres * 0.65);
  diffuseColor.rgb += vec3(0.08, 0.16, 0.15) * xpRimBand;
  diffuseColor.a = clamp(diffuseColor.a * xpRegion * mix(0.42, 1.50, xpFres) + 0.09 * xpRimBand, 0.0, 1.0);
}`
      )
  }
  m.customProgramCacheKey = () => "mem-whole-fresnel-sweep-v2"
  return m
}

/**
 * GPU progressive polymerization shader for cytoskeleton filaments (microtubules emerging from the
 * centrosome MTOC, followed by cortical actin weaving along the cell cortex). Reads per-vertex
 * `aGrowth` = (normalized arc t in [0, 1], per-filament stagger delay in [0, 1]) and highlights the
 * advancing growing tip before settling cleanly to base material shading at rest.
 */
function cytoGrowthMaterial<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  uCytoGrow: { value: number },
  opts: { min: number; max: number; tipColor: string; tag: string }
): T {
  const tip = new THREE.Color(opts.tipColor)
  const prev = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  material.onBeforeCompile = (sh, r) => {
    prev.call(material, sh, r)
    sh.uniforms.uCytoGrow = uCytoGrow
    sh.uniforms.uCytoMin = { value: opts.min }
    sh.uniforms.uCytoMax = { value: opts.max }
    sh.uniforms.uTipColor = { value: tip }
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 aGrowth;\nvarying vec2 vCytoG;"
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCytoG = aGrowth;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uCytoGrow;
uniform float uCytoMin;
uniform float uCytoMax;
uniform vec3 uTipColor;
varying vec2 vCytoG;`
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
float xpCytoSpan = max(0.001, uCytoMax - uCytoMin);
float xpCytoLin = clamp((uCytoGrow - uCytoMin - vCytoG.y * xpCytoSpan * 0.36) / (xpCytoSpan * 0.64), 0.0, 1.0);
float xpCytoFront = 1.0 - pow(1.0 - xpCytoLin, 2.2);
if (xpCytoFront < 0.002 || vCytoG.x > xpCytoFront) discard;
float xpCytoTip = smoothstep(max(0.0, xpCytoFront - 0.11), xpCytoFront, vCytoG.x)
  * (1.0 - smoothstep(0.90, 1.0, xpCytoFront))
  * smoothstep(0.0, 0.08, xpCytoFront);`
      )
      .replace(
        "#include <opaque_fragment>",
        `outgoingLight += uTipColor * (xpCytoTip * 0.55);
#include <opaque_fragment>`
      )
  }
  const key = `${prevKey}|cyto-grow-${opts.tag}-v1`
  material.customProgramCacheKey = () => key
  material.needsUpdate = true
  return material
}

/** Fresnel-weighted translucent membrane for peroxisomes so the internal crystalline core reads crisply. */
function translucentPeroxiMaterial(color: string) {
  const m = mat(color, {
    roughness: 0.42,
    clearcoat: 0.16,
    clearcoatRoughness: 0.4,
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
  })
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <alphamap_fragment>",
      `#include <alphamap_fragment>
{
  vec3 xpPV = normalize(vViewPosition);
  float xpPF = pow(1.0 - abs(dot(normalize(vNormal), xpPV)), 1.9);
  diffuseColor.a *= mix(0.46, 1.38, xpPF);
}`
    )
  }
  m.customProgramCacheKey = () => "peroxi-fresnel-v1"
  return m
}

export function CellScene() {
  const gl = useThree((s) => s.gl)
  const visible = useXState((s) => s.chapter === IDX)
  const whole = useXState((s) => s.views[IDX] === "b")
  const cytoOn = useXState((s) => s.cytoskeleton)

  const g = useMemo(() => buildCell(), [])
  // Build cytoskeleton geometry lazily on first toggle so default startup pays 0 ms.
  const cytoCache = useRef<ReturnType<typeof g.buildCytoskeleton> | null>(null)
  const cytoGeo = useMemo(() => {
    if (!cytoOn && !cytoCache.current) return null
    if (!cytoCache.current) cytoCache.current = g.buildCytoskeleton()
    return cytoCache.current
  }, [g, cytoOn])
  useEffect(
    () => () => {
      if (cytoCache.current) {
        disposeResources(cytoCache.current)
        cytoCache.current = null
      }
    },
    [g]
  )
  const cutRef = useRef<THREE.Group>(null)
  const wholeRef = useRef<THREE.Mesh>(null)
  const viewMix = useRef(store.get().views[IDX] === "b" ? 1 : 0)
  const uViewMix = useMemo(() => ({ value: store.get().views[IDX] === "b" ? 1 : 0 }), [])
  const cytoMix = useRef(store.get().cytoskeleton ? 1 : 0)
  const uCytoGrow = useMemo(() => ({ value: store.get().cytoskeleton ? 1 : 0 }), [])
  /**
   * Surface finish measured from each geometry: the same number of features across every element,
   * same colour / roughness amplitude and bump slope (uniform relative change). ER + smooth ER share
   * one field (the ER sheet's size), so their junction stays seamless. Each mitochondrion gets the
   * same profile (one shared size), inner membrane at half bump (no false folds).
   */
  const FINISH_M = useMemo(() => {
    const mitoGeos = g.mito.map((mi) => mi.outer)
    const mito = finishFor("mitochondrion outer", mitoGeos)
    const mitoInner = finishFor("mitochondrion inner (½ bump)", mitoGeos, 0.5)
    // Nuclear envelope, rough ER and smooth ER share ONE finish field (same frequency, same local space
    // at N), so the finish runs continuously across the ER → envelope junction as well as ER → SER.
    const envelopeFinish = finishFor("nuclear envelope + rough/smooth ER (shared)", g.nucleus)
    return {
      cellShell: finishFor("cell shell", g.memOuter),
      nucleus: envelopeFinish,
      nucleolus: finishFor("nucleolus", g.nucleolus),
      er: envelopeFinish,
      golgi: finishFor("Golgi", g.golgi),
      mito: g.mito.map(() => mito),
      mitoInner: g.mito.map(() => mitoInner),
      featured: finishFor("featured ribosome", [g.featuredLarge, g.featuredSmall]),
    }
  }, [g])
  // World-space copies of each mitochondrion's cut planes (updated every frame as they sway).
  const mitoClip = useMemo(() => g.mito.map((mi) => mi.planes.map((p) => p.clone())), [g])

  const m = useMemo(() => {
    const aniso = Math.min(4, gl.capabilities.getMaxAnisotropy())
    const erTex = createMembraneTextures(31, aniso)
    const golgiTex = createMembraneTextures(79, aniso)
    return {
      // Cutaway membrane: only the patch right in front of a very close camera fades (see nearFade).
      // Optical roles (helpers.ROLE): membranes keep a soft wet coat, protein machinery is matte, the
      // cutaway shell no longer reads as glazed plastic (was clearcoat 0.85 / roughness 0.3).
      // Task 04 finish: applied AFTER nearFade (which replaces onBeforeCompile), so it chains on top;
      // the fade's alpha write and transparency are untouched. Cut rims stay untextured.
      memOuter: applySurfaceFinish(
        nearFade(
          roleMat("membrane", C.membrane, {
            roughness: 0.46,
            clearcoat: 0.14,
            clearcoatRoughness: 0.42,
            vertexColors: true,
          })
        ),
        FINISH_M.cellShell,
        { name: "cell-shell" }
      ),
      memRim: nearFade(roleMat("membrane", "#B7D7C9", { roughness: 0.56, side: THREE.DoubleSide })),
      memInner: applySurfaceFinish(
        nearFade(
          roleMat("membrane", "#CFE2DA", { roughness: 0.72, clearcoat: 0, vertexColors: true })
        ),
        FINISH_M.cellShell,
        { name: "cell-inner" }
      ),
      memWhole: translucentShellMaterial(C.membrane, uViewMix),
      // Lysosomes: deep berry with a satin finish — a hue no other organelle uses, so they read at a glance.
      lyso: g.lysosomes.map(() =>
        roleMat("membrane", "#A03F6C", {
          roughness: 0.48,
          clearcoat: 0.22,
          clearcoatRoughness: 0.3,
          vertexColors: true,
        })
      ),
      // Peroxisomes: warm olive-sage Fresnel translucent membrane revealing a dense crystalline urate-oxidase core.
      peroxi: g.peroxisomes.map(() => translucentPeroxiMaterial("#8EA96A")),
      peroxiCore: roleMat("protein", "#D2DF9E", { roughness: 0.55 }),
      // Centrioles: clear gold, apart from the tan mitochondria (microtubule bundles: fibre-matte).
      centriole: roleMat("fibre", "#D2AE58", { roughness: 0.6 }),
      // Cytoskeleton (toggle): fibre-matte with GPU progressive polymerization from the centrosome MTOC.
      // Microtubules cool tubulin blue-steel radiating from centrosome, cortical actin pale silver-mist,
      // pericentriolar cloud faint gold haze around centrioles.
      microtubule: cytoGrowthMaterial(roleMat("fibre", "#82B2CE", { roughness: 0.68 }), uCytoGrow, {
        min: 0.06,
        max: 0.84,
        tipColor: "#DCEEF7",
        tag: "mt",
      }),
      microfilament: cytoGrowthMaterial(
        roleMat("fibre", "#C6D5E0", { roughness: 0.72 }),
        uCytoGrow,
        { min: 0.45, max: 1.0, tipColor: "#E4EEF5", tag: "af" }
      ),
      microfilamentWedge: cytoGrowthMaterial(
        roleMat("fibre", "#C6D5E0", {
          roughness: 0.72,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
        uCytoGrow,
        { min: 0.45, max: 1.0, tipColor: "#E4EEF5", tag: "afw" }
      ),
      pcm: mat("#E2C98A", {
        roughness: 0.6,
        clearcoat: 0,
        sheen: 0,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
      // Nuclear envelope: one continuous surface (leaflets, fusion rims, cut lip) coloured per vertex.
      nucleus: applySoftScatter(
        applySurfaceFinish(
          roleMat("membrane", "#ffffff", {
            roughness: 0.52,
            clearcoat: 0.12,
            side: THREE.DoubleSide,
            vertexColors: true,
            emissive: C.nucleus,
          }),
          FINISH_M.nucleus,
          { name: "nuclear-envelope" }
        ),
        SCATTER
      ),
      // Nuclear pore complexes: protein machinery (violet family), eightfold rings around open channels.
      // Mid violet-grey close in value to the envelope, so the complexes read as embedded, not pasted on.
      pore: roleMat("protein", "#8D90B4", { roughness: 0.62 }),
      // Nucleolus: same uniform surface finish as every other organelle (measured from its geometry).
      nucleolus: applySurfaceFinish(
        roleMat("protein", "#5B6788", { roughness: 0.72 }),
        FINISH_M.nucleolus,
        { name: "nucleolus" }
      ),
      // Chromatin: euchromatin (sea-glass turquoise) → heterochromatin (deep cerulean-teal) vertex-coloured loops.
      chromatin: roleMat("nucleic", "#ffffff", {
        roughness: 0.44,
        clearcoat: PALETTE_FINISH.chromatinCoat,
        vertexColors: true,
        emissive: "#6BC7C9",
      }),
      // Rough ER: periwinkle sheets sharing a continuous lipid-membrane texture set with Smooth ER.
      // Junction match: vertex-coloured (envelope colour at the root → ER periwinkle, see cellBuild) with the
      // envelope's roughness / clearcoat, so the ER and the outer nuclear membrane read as one membrane.
      er: applySoftScatter(
        applySurfaceFinish(
          lumenMaterial(
            "#ffffff",
            "#3E5578",
            roleParams("membrane", "#ffffff", {
              roughness: 0.52,
              clearcoat: 0.14,
              vertexColors: true,
              emissive: C.er,
              map: erTex.map,
              roughnessMap: erTex.roughnessMap,
              bumpMap: erTex.bumpMap,
              bumpScale: 0.008,
            })
          ),
          FINISH_M.er,
          { tintAfterLumen: true, name: "rough-er" }
        ),
        SCATTER
      ),
      // Smooth ER: shares the ER lipid-membrane texture family for a continuous sheet → tubule transition,
      // with soft velvety clearcoat and vertex-coloured rough-ER periwinkle → SER sea-glass cyan blend.
      ser: applySoftScatter(
        applySurfaceFinish(
          roleMat("membrane", "#ffffff", {
            roughness: 0.45,
            clearcoat: 0.2,
            clearcoatRoughness: 0.34,
            vertexColors: true,
            emissive: "#78B6D2",
            sheenColor: new THREE.Color("#88CBD6"),
            map: erTex.map,
            roughnessMap: erTex.roughnessMap,
            bumpMap: erTex.bumpMap,
            bumpScale: 0.009,
          }),
          FINISH_M.er,
          { name: "smooth-er" }
        ),
        SCATTER
      ),
      // Ribosomes: deep violet (machinery family), dark enough to stand out as dots on the ER.
      ribo: roleMat("protein", "#5D5A9E", { roughness: 0.6, vertexColors: true }),
      // Golgi: subtle cis→trans vertex-colour maturation + cleft/rim shading with dedicated organic lipid-membrane textures.
      golgi: applySoftScatter(
        applySurfaceFinish(
          lumenMaterial(
            "#ffffff",
            O.golgiLumen,
            roleParams("membrane", "#ffffff", {
              roughness: 0.44,
              clearcoat: 0.22,
              clearcoatRoughness: 0.3,
              vertexColors: true,
              emissive: C.golgi,
              sheenColor: new THREE.Color(C.golgi),
              map: golgiTex.map,
              roughnessMap: golgiTex.roughnessMap,
              bumpMap: golgiTex.bumpMap,
              bumpScale: 0.009,
              clippingPlanes: g.golgiClip,
            })
          ),
          FINISH_M.golgi,
          { tintAfterLumen: true, name: "golgi" }
        ),
        SCATTER
      ),
      // Vesicles: soft satin membrane bubbles (Golgi family) with visible cargo inside (no pinpoint glare).
      vesicle: mat("#D6A8C2", {
        roughness: 0.28,
        clearcoat: 0.35,
        clearcoatRoughness: 0.25,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
      cargo: roleMat("protein", "#F0D6E4", { roughness: 0.6 }),
      mitoOuter: MITO.map((_, i) =>
        applySoftScatter(
          applySurfaceFinish(
            roleMat("membrane", C.mitochondria, { roughness: 0.55, clearcoat: 0.12 }),
            FINISH_M.mito[i],
            { name: "mito-outer" }
          ),
          SCATTER
        )
      ),
      // Intermembrane face of the outer membrane and cut lip harmonized with the warm interior cristae.
      mitoOuterIn: mat("#B5856E", { roughness: 0.72, clearcoat: 0, sheen: 0 }),
      mitoRim: mat("#D2A78F", { roughness: 0.58, clearcoat: 0, sheen: 0, side: THREE.DoubleSide }),
      // Inner membrane: smooth lamellar cristae with warm apricot-amber soft scatter and subtle interior
      // ambient lift so recessed folds stay luminously sculpted from every angle (never dead black-brown).
      mitoInner: MITO.map((_, i) =>
        applySoftScatter(
          applySurfaceFinish(
            mat("#ffffff", {
              roughness: 0.62,
              clearcoat: 0,
              sheen: 0.16,
              sheenRoughness: 0.65,
              sheenColor: new THREE.Color("#F2B892"),
              side: THREE.DoubleSide,
              vertexColors: true,
              emissive: "#B86B45",
              emissiveIntensity: 0.12,
              clippingPlanes: mitoClip[i],
              clipIntersection: true,
            }),
            FINISH_M.mitoInner[i],
            { name: "mito-inner" }
          ),
          { strength: 0.24, thickness: 0.16, tint: new THREE.Color("#FFD8B0") }
        )
      ),
      featured: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.machineryAlt, { roughness: 0.58, vertexColors: true }),
          FINISH_M.featured,
          { name: "cell-featured-large" }
        ),
        SCATTER
      ),
      featuredSmall: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.machinery, { roughness: 0.6, vertexColors: true }),
          FINISH_M.featured,
          { name: "cell-featured-small" }
        ),
        SCATTER
      ),
      hit: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      rna: roleMat("nucleic", C.rna, { roughness: 0.45, emissiveIntensity: 0.08 }),
      // Selection halo for small instanced structures (design-system primary teal).
      sel: new THREE.MeshBasicMaterial({
        color: "#78D9D0",
        transparent: true,
        opacity: 0.55,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    }
  }, [g, gl, mitoClip, uViewMix, uCytoGrow, FINISH_M])
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  const riboRef = useRef<THREE.InstancedMesh>(null)
  const erRef = useRef<THREE.Mesh>(null)
  const poreRef = useRef<THREE.InstancedMesh>(null)
  const threadRef = useRef<THREE.Mesh>(null)
  const headRef = useRef<THREE.Mesh>(null)
  const selRef = useRef<THREE.Mesh>(null)
  const nucRef = useRef<THREE.Group>(null)
  const nucleolusRef = useRef<THREE.Mesh>(null)
  const golgiRef = useRef<THREE.Group>(null)
  const featuredRef = useRef<THREE.Group>(null)
  const mitoRefs = useRef<(THREE.Group | null)[]>([])
  const vesicleRefs = useRef<(THREE.Object3D | null)[]>([])
  const serAnchorRef = useRef<THREE.Object3D>(null)
  const lysoRefs = useRef<(THREE.Mesh | null)[]>([])
  const peroxiRefs = useRef<(THREE.Group | null)[]>([])
  const centRef = useRef<THREE.Group>(null)
  const cytoGroupRef = useRef<THREE.Group>(null)
  const cytoWedgeRef = useRef<THREE.Mesh>(null)
  const pcmRef = useRef<THREE.Mesh>(null)
  const chromatinAnchor = useRef<THREE.Object3D>(null)
  const envelopeAnchor = useRef<THREE.Object3D>(null)
  const erAnchor = useRef<THREE.Object3D>(null)
  const cytoAnchor = useRef<THREE.Object3D>(null)
  const membraneAnchor = useRef<THREE.Object3D>(null)
  const occMembrane = useMemo(() => occluderRef("cell.membrane|cell.cytoplasm"), [])
  const occNucleus = useMemo(
    () => occluderRef("cell.nucleus|cell.envelope|cell.pore|cell.chromatin|cell.nucleolus"),
    []
  )

  useLayoutEffect(() => {
    const rm = riboRef.current
    if (rm) {
      const mx = new THREE.Matrix4()
      const q = new THREE.Quaternion()
      const tw = new THREE.Quaternion()
      const e = new THREE.Euler()
      const sc = new THREE.Vector3()
      const down = new THREE.Vector3()
      const r = rng(7)
      g.ribos.forEach((p, i) => {
        const s = g.riboS[i]
        const n = g.riboN[i]
        if (n) {
          // ER-bound: the large subunit (+y) faces the membrane; free spin about the attachment normal only.
          q.setFromUnitVectors(UP, down.copy(n).negate())
          tw.setFromAxisAngle(n, r() * Math.PI * 2)
          q.premultiply(tw)
        } else {
          q.setFromEuler(e.set(r() * 6.28, r() * 6.28, r() * 6.28))
        }
        rm.setMatrixAt(i, mx.compose(p, q, sc.set(s, s, s)))
      })
      rm.instanceMatrix.needsUpdate = true
      rm.computeBoundingSphere()
    }
    const pm = poreRef.current
    if (pm) {
      g.poreMatrices.forEach((mx, i) => pm.setMatrixAt(i, mx))
      pm.instanceMatrix.needsUpdate = true
      pm.computeBoundingSphere()
    }
  }, [g])

  // Guided journey camera follows the message's leading end along the same curve the scene draws.
  useEffect(() => {
    const q = new THREE.Vector3()
    setCellFollow((f, out) => {
      g.curve.getPointAt(f, q)
      out[0] = q.x
      out[1] = q.y
      out[2] = q.z
    })
    return () => setCellFollow(null)
  }, [g])

  // Selectable targets: live transforms for labels, focus and the single selection overlay.
  useEffect(() => {
    const cache = new Map<string, Target>()
    const cached = (key: string, make: () => Target) => {
      let t = cache.get(key)
      if (!t) {
        t = make()
        cache.set(key, t)
      }
      return t
    }
    const riboIndex = (k: string) => {
      if (k.startsWith("er-")) return Number(k.slice(3))
      if (k.startsWith("free-")) return g.nBound + Number(k.slice(5))
      return -1
    }
    const offs = [
      registerResolver("cell.nucleus", () =>
        cached("nuc", () => objectTarget(() => nucRef.current, 1.5, 1.5))
      ),
      registerResolver("cell.envelope", () =>
        cached("env", () => objectTarget(() => envelopeAnchor.current, 0.6, 0.05))
      ),
      registerResolver("cell.nucleolus", () =>
        cached("nl", () => objectTarget(() => nucleolusRef.current, 0.5, 0.45))
      ),
      registerResolver("cell.chromatin", () =>
        cached("chr", () => objectTarget(() => chromatinAnchor.current, 0.8, 0.05))
      ),
      registerResolver(
        "cell.pore",
        (k) => {
          const i = Number(k ?? g.porePick)
          if (!(i >= 0 && i < g.pores.length)) return undefined
          return cached(`pore:${i}`, () => {
            // Pores are part of the nucleus surface: resolve from the pore centre in nucleus space.
            const local = g.pores[i].clone()
            const out1 = local.clone().multiplyScalar(1.06)
            return {
              focusRadius: 0.1,
              getWorldPosition: (out) =>
                nucRef.current
                  ? nucRef.current.localToWorld(out.copy(local))
                  : out.copy(local).add(N),
              getLabelPosition: (out) =>
                nucRef.current
                  ? nucRef.current.localToWorld(out.copy(out1))
                  : out.copy(out1).add(N),
              isVisible: () => !!nucRef.current && worldVisible(nucRef.current),
            }
          })
        },
        String(g.porePick)
      ),
      registerResolver(
        "cell.mitochondria",
        (k) => {
          const i = Number(k ?? 2)
          if (!(i >= 0 && i < MITO.length)) return undefined
          return cached(`mito:${i}`, () => objectTarget(() => mitoRefs.current[i], 0.75, 0.7))
        },
        "2"
      ),
      registerResolver("cell.er", () =>
        cached("er", () => objectTarget(() => erAnchor.current, 1.0, 0.25))
      ),
      registerResolver("cell.ser", () =>
        cached("ser", () => objectTarget(() => serAnchorRef.current, 0.7, 0.15))
      ),
      registerResolver(
        "cell.lysosome",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.lysosomes.length)) return undefined
          return cached(`lyso:${i}`, () => objectTarget(() => lysoRefs.current[i], 0.22, 0.18))
        },
        "0"
      ),
      registerResolver(
        "cell.peroxisome",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.peroxisomes.length)) return undefined
          return cached(`peroxi:${i}`, () => objectTarget(() => peroxiRefs.current[i], 0.2, 0.16))
        },
        "0"
      ),
      registerResolver("cell.centrosome", () =>
        cached("cent", () => objectTarget(() => centRef.current, 0.3, 0.25))
      ),
      registerResolver("cell.golgi", () =>
        cached("golgi", () => objectTarget(() => golgiRef.current, 0.75, 0.75))
      ),
      registerResolver(
        "cell.vesicle",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.vesicles.length)) return undefined
          return cached(`ves:${i}`, () => objectTarget(() => vesicleRefs.current[i], 0.16, 0.2))
        },
        "0"
      ),
      registerResolver(
        "cell.ribosome",
        (k) => {
          if (!k || k === "featured")
            return cached("featured", () => objectTarget(() => featuredRef.current, 0.3, 0.26))
          const i = riboIndex(k)
          if (!(i >= 0 && i < g.ribos.length)) return undefined
          return cached(`ribo:${i}`, () => instancedTarget(() => riboRef.current, i, 0.06))
        },
        "featured"
      ),
      registerResolver("cell.cytoplasm", () =>
        cached("cyto", () => objectTarget(() => cytoAnchor.current, 2.4, 0))
      ),
      registerResolver("cell.membrane", () =>
        cached("mem", () => objectTarget(() => membraneAnchor.current, 3, 0))
      ),
    ]
    return () => offs.forEach((off) => off())
  }, [g])

  useFrame((state, dt) => {
    const s = store.get()
    // Cutaway ↔ Whole choreographed transition: quintic-eased mix drives the front cutaway wedge's
    // smooth inward membrane closure on `memWhole` while dissolving inner wall, rim, and outer cutaway
    // shell in complementary order (no double-wall ghosting, no sudden pop). Snaps off-chapter and
    // under reduced motion.
    let viewT = 0
    {
      const target = s.views[IDX] === "b" ? 1 : 0
      const cur = viewMix.current
      const still = s.reducedMotion || isCaptureStill()
      viewMix.current =
        s.chapter !== IDX || still
          ? target
          : cur +
            Math.sign(target - cur) *
              Math.min(Math.abs(target - cur), Math.min(dt, 0.1) / VIEW_FADE_S)
      const t = quintic(viewMix.current)
      viewT = t
      uViewMix.value = t
      if (cutRef.current) cutRef.current.visible = t < 0.999
      if (wholeRef.current) wholeRef.current.visible = t > 0.001
      m.memInner.opacity = 1 - smoothstep(0.0, 0.52, t)
      m.memRim.opacity = 1 - smoothstep(0.04, 0.62, t)
      m.memOuter.opacity = 1 - smoothstep(0.0, 0.85, t)
      // Fixed back-to-front renderOrder (memInner=1, memOuter/Rim=2, interior translucent vesicles/peroxisomes=4,
      // memWhole=5 at scale 1.003) ensures vesicles and peroxisomes NEVER lose their translucent outer shells
      // during Cutaway ↔ Translucent transitions and eliminates z-fighting with zero sorting pops.
      cutRef.current?.children.forEach((o) => {
        o.userData.aoMaskWeight = 1 - t * t
      })
      if (wholeRef.current) wholeRef.current.userData.aoMaskWeight = 1 - (1 - t) * (1 - t)
      m.memWhole.opacity = WHOLE_OPACITY
    }
    // Cytoskeleton progressive emergence from centrosome (PCM bloom → microtubule polymerization →
    // cortical actin weaving), reversing smoothly back into the centrosome on toggle-off.
    {
      const target = s.cytoskeleton ? 1 : 0
      const cur = cytoMix.current
      const still = s.reducedMotion || isCaptureStill()
      const dur = target > cur ? CYTO_GROW_S : CYTO_SHRINK_S
      cytoMix.current =
        s.chapter !== IDX || still
          ? target
          : cur +
            Math.sign(target - cur) * Math.min(Math.abs(target - cur), Math.min(dt, 0.1) / dur)
      const c = cytoMix.current
      uCytoGrow.value = c
      if (cytoGroupRef.current) cytoGroupRef.current.visible = c > 0.002
      const pcmIn = smoothstep(0.0, 0.28, c)
      if (pcmRef.current) {
        pcmRef.current.visible = pcmIn > 0.005
        pcmRef.current.scale.setScalar(0.35 + 0.65 * pcmIn)
      }
      m.pcm.opacity = 0.34 * pcmIn
      m.pcm.emissiveIntensity = 0.48 * bell(c, 0.02, 0.58)
      m.microfilamentWedge.opacity = viewT
      if (cytoWedgeRef.current) cytoWedgeRef.current.visible = c > 0.44 && viewT > 0.01
    }
    if (s.chapter !== IDX) return
    const p = store.getProgress()
    // Overview preview of the journey: arrives at the ribosome by p = 0.72, then holds before the fade.
    const f = cellTravel(p)
    threadRef.current?.geometry.setDrawRange(0, Math.floor(f * TSEG) * TRAD * 6)
    if (headRef.current) {
      headRef.current.visible = f > 0.002
      g.curve.getPointAt(f, headRef.current.position)
      // Small while it threads the pore channel, full size once out in the cytoplasm.
      headRef.current.scale.setScalar(0.065 * (0.3 + 0.7 * smoothstep(0, 0.08, f)))
    }

    // Ambient: slow, independent sway per mitochondrion (within the audited envelope), off under reduced motion.
    const still = s.reducedMotion || isCaptureStill()
    const time = still ? 0 : state.clock.elapsedTime
    mitoRefs.current.forEach((grp, i) => {
      if (!grp) return
      const base = g.mitoP[i]
      grp.position.set(
        base.x + Math.sin(time * 0.31 + i * 2.3) * MITO_SWAY.tx,
        base.y + Math.sin(time * 0.45 + i * 1.7) * MITO_SWAY.ty,
        base.z
      )
      grp.rotation.set(
        MITO[i].r[0],
        MITO[i].r[1] + Math.sin(time * 0.22 + i * 0.9) * MITO_SWAY.ry,
        MITO[i].r[2] + Math.sin(time * 0.3 + i) * MITO_SWAY.rz
      )
      grp.updateMatrixWorld()
      g.mito[i].planes.forEach((pl, k) => mitoClip[i][k].copy(pl).applyMatrix4(grp.matrixWorld))
    })
    // Lysosomes and free vesicles drift the same way, with smaller excursions (placement keeps a
    // clearance margin larger than these amplitudes, so the drift never brings them into contact).
    g.lysosomes.forEach((l, i) => {
      const o = lysoRefs.current[i]
      if (!o) return
      o.position.set(
        l.p.x + Math.sin(time * 0.37 + i * 1.9) * 0.028,
        l.p.y + Math.sin(time * 0.29 + i * 2.7) * 0.032,
        l.p.z + Math.sin(time * 0.33 + i * 0.8) * 0.022
      )
      o.rotation.set(Math.sin(time * 0.21 + i) * 0.25, Math.sin(time * 0.17 + i * 1.3) * 0.3, 0)
    })
    g.peroxisomes.forEach((px, i) => {
      const o = peroxiRefs.current[i]
      if (!o) return
      o.position.set(
        px.p.x + Math.sin(time * 0.34 + i * 2.2) * 0.024,
        px.p.y + Math.sin(time * 0.27 + i * 1.5) * 0.028,
        px.p.z + Math.sin(time * 0.31 + i * 1.1) * 0.02
      )
      o.rotation.set(
        px.rot[0] + Math.sin(time * 0.18 + i) * 0.2,
        px.rot[1] + Math.sin(time * 0.15 + i * 1.4) * 0.24,
        px.rot[2]
      )
    })
    g.vesicles.forEach((v, i) => {
      const o = vesicleRefs.current[i]
      if (!o) return
      const a = Math.min(0.02, v.s * 0.25)
      o.position.set(
        v.p.x + Math.sin(time * 0.41 + i * 2.1) * a,
        v.p.y + Math.sin(time * 0.33 + i * 1.4) * a * 1.2,
        v.p.z + Math.sin(time * 0.38 + i * 0.6) * a
      )
    })

    // Highlight: hover/selection by exact instance + gentle narrative emphasis (nucleus, then ribosome).
    const k = still ? 1 : Math.min(1, dt * 10)
    const on = (id: string, inst?: string | null) => {
      const hit = (sid: string | null, si: string | null) =>
        sid === id && (inst === undefined || si === inst)
      return hit(s.selected, s.selectedInstance) || hit(s.hovered, s.hoveredInstance) ? 1 : 0
    }
    const lift = (mats: THREE.MeshStandardMaterial[], target: number) => {
      for (const mm of mats) mm.emissiveIntensity += (target - mm.emissiveIntensity) * k
    }
    const pulseNuc = 0.25 * bell(p, 0.0, 0.16)
    const pulseRibo = 0.35 * bell(p, 0.66, 0.86) + (p >= 0.76 ? 0.12 : 0)
    lift([m.memOuter, m.memRim, m.memWhole], 0.22 * on("cell.membrane"))
    lift([m.memInner], 0.18 * on("cell.cytoplasm"))
    lift([m.nucleus], 0.32 * on("cell.nucleus") + 0.24 * on("cell.envelope") + pulseNuc)
    lift([m.pore], 0.3 * on("cell.nucleus") + 0.45 * on("cell.pore"))
    lift([m.nucleolus], 0.5 * on("cell.nucleolus"))
    lift([m.chromatin], 0.45 * on("cell.chromatin"))
    lift([m.er], 0.4 * on("cell.er"))
    lift([m.ser], 0.4 * on("cell.ser"))
    lift([m.centriole], 0.5 * on("cell.centrosome"))
    m.lyso.forEach((mm, i) => lift([mm], 0.45 * on("cell.lysosome", String(i))))
    m.peroxi.forEach((mm, i) => lift([mm], 0.45 * on("cell.peroxisome", String(i))))
    lift([m.golgi], 0.4 * on("cell.golgi"))
    lift([m.featured, m.featuredSmall], 0.55 * on("cell.ribosome", "featured") + pulseRibo)
    MITO.forEach((_, i) => {
      const hi = on("cell.mitochondria", String(i))
      lift([m.mitoOuter[i]], 0.4 * hi)
      lift([m.mitoInner[i]], 0.12 + 0.4 * hi)
    })

    // One selection halo for instanced / small repeated structures (no shared-material bleed).
    const sel = selRef.current
    if (sel) {
      const id = s.selected
      const inst = s.selectedInstance
      let show = false
      if (
        inst &&
        (id === "cell.pore" ||
          id === "cell.vesicle" ||
          (id === "cell.ribosome" && inst !== "featured"))
      ) {
        const i = Number(inst.replace(/^(er-|free-)/, ""))
        if (id === "cell.pore" && i < g.pores.length) {
          sel.position.copy(g.pores[i]).add(N)
          sel.scale.setScalar(0.085)
          show = true
        } else if (id === "cell.vesicle" && i < g.vesicles.length) {
          sel.position.copy(vesicleRefs.current[i]?.position ?? g.vesicles[i].p)
          sel.scale.setScalar(g.vesicles[i].s * 1.3)
          show = true
        } else if (id === "cell.ribosome") {
          const idx = inst.startsWith("er-") ? i : g.nBound + i
          if (idx < g.ribos.length) {
            sel.position.copy(g.ribos[idx])
            sel.scale.setScalar(0.1)
            show = true
          }
        }
      }
      sel.visible = show
    }
  })

  const h = (id: string, inst?: string | null | ((e: PickEvent) => string | null)) =>
    visible ? hotspotHandlers(id, inst) : {}
  const riboKey = (e: PickEvent) => {
    const i = e.instanceId
    if (i === undefined) return null
    return i < g.nBound ? `er-${i}` : `free-${i - g.nBound}`
  }
  const poreKey = (e: PickEvent) => (e.instanceId === undefined ? null : String(e.instanceId))
  // The envelope is one mesh: the cut lip is a triangle range; pores are found from the hit point
  // with an enlarged (invisible) angular pick zone, so the small visible pores stay easy to select.
  const nucPart = (e: PickEvent): [string, string | null] => {
    if ((e.faceIndex ?? 0) >= g.nucParts.shellTris) return ["cell.envelope", null]
    const lp = nucRef.current
      ? nucRef.current.worldToLocal(e.point.clone())
      : e.point.clone().sub(N)
    const sc = NUC_SHELL.scale
    lp.set(lp.x / sc[0], lp.y / sc[1], lp.z / sc[2]).normalize()
    let bi = -1
    let bd = Math.cos(PORE_PICK)
    g.poreDirs.forEach((d, i) => {
      const x = d.dot(lp)
      if (x > bd) {
        bd = x
        bi = i
      }
    })
    return bi >= 0 ? ["cell.pore", String(bi)] : ["cell.nucleus", null]
  }
  const nucHandlers = visible
    ? {
        onPointerMove: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          const [id, inst] = nucPart(e)
          actions.hover(id, inst)
          document.body.style.cursor = "pointer"
        },
        onPointerOut: () => {
          actions.hover(null)
          document.body.style.cursor = ""
        },
        onClick: (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation()
          if (e.delta > 5) return
          const [id, inst] = nucPart(e)
          actions.toggleSelect(id, inst)
        },
      }
    : {}
  const cut = visible && !whole

  return (
    <group visible={visible}>
      {/* Soft local key on the Golgi so its curved stack and buds read clearly */}
      <pointLight color="#FFE7D6" intensity={0.8} distance={1.3} decay={2} position={GOLGI_LIGHT} />

      {/* Cell membrane: cutaway (two leaflets + rounded lip, open wedge) or whole translucent overview.
          Strict back-to-front renderOrder: memInner (1) → memOuter/Rim (2) → cytoWedge (3) → interior
          translucent vesicles/peroxisomes/PCM (4) → memWhole (5, scaled 1.003 to prevent z-fighting). */}
      <group ref={cutRef}>
        <mesh
          ref={occMembrane}
          userData={{ noCast: true }}
          geometry={g.memOuter}
          material={m.memOuter}
          renderOrder={2}
          {...(cut ? h("cell.membrane") : {})}
          raycast={cut ? undefined : noRaycast}
        />
        <mesh
          userData={{ noCast: true }}
          geometry={g.memRim}
          material={m.memRim}
          renderOrder={2}
          {...(cut ? h("cell.membrane") : {})}
          raycast={cut ? undefined : noRaycast}
        />
        <mesh
          userData={{ noCast: true }}
          geometry={g.memInner}
          material={m.memInner}
          renderOrder={1}
          {...(cut ? h("cell.cytoplasm") : {})}
          raycast={cut ? undefined : noRaycast}
        />
      </group>
      <mesh
        ref={wholeRef}
        geometry={g.memWhole}
        material={m.memWhole}
        scale={1.003}
        renderOrder={5}
        raycast={noRaycast}
      />

      {/* Centrosome: orthogonal mother and daughter centrioles with a clean pericentriolar gap (no triplet impalement) */}
      <group ref={centRef} position={CENT} rotation={[0.3, 0.5, 0]} {...h("cell.centrosome")}>
        <mesh geometry={g.centriole} material={m.centriole} />
        <mesh
          geometry={g.centriole}
          material={m.centriole}
          position={[0.27, 0.06, 0.04]}
          rotation={[0, 0, Math.PI / 2]}
        />
        <mesh geometry={g.sphere} material={m.hit} scale={0.3} position={[0.12, 0.03, 0.02]} />
      </group>

      {/* Cytoskeleton (toggle, built lazily on first activation; emerges smoothly from the centrosome) */}
      {cytoGeo && (
        <group ref={cytoGroupRef} visible={false}>
          <mesh
            userData={{ noAO: true }}
            geometry={cytoGeo.microtubules}
            material={m.microtubule}
            raycast={noRaycast}
          />
          <mesh
            userData={{ noAO: true }}
            geometry={cytoGeo.microfilaments}
            material={m.microfilament}
            raycast={noRaycast}
          />
          <mesh
            ref={cytoWedgeRef}
            userData={{ noAO: true }}
            geometry={cytoGeo.microfilamentsWedge}
            material={m.microfilamentWedge}
            visible={false}
            renderOrder={3}
            raycast={noRaycast}
          />
          <mesh
            ref={pcmRef}
            userData={{ noAO: true }}
            geometry={cytoGeo.pcm}
            material={m.pcm}
            position={CENT}
            renderOrder={4}
            raycast={noRaycast}
          />
        </group>
      )}

      {/* Lysosomes: small digestive vesicles */}
      {g.lysosomes.map((l, i) => (
        <mesh
          key={i}
          ref={(el) => {
            lysoRefs.current[i] = el
          }}
          geometry={g.lysoGeo}
          material={m.lyso[i]}
          position={l.p}
          scale={l.s}
          {...h("cell.lysosome", String(i))}
        />
      ))}

      {/* Peroxisomes: oxidative sacs with a translucent olive membrane revealing a crystalline core */}
      {g.peroxisomes.map((px, i) => (
        <group
          key={i}
          ref={(el) => {
            peroxiRefs.current[i] = el
          }}
          position={px.p}
          rotation={px.rot}
          scale={px.s}
          {...h("cell.peroxisome", String(i))}
        >
          <mesh geometry={g.peroxiCoreGeo} material={m.peroxiCore} />
          <mesh geometry={g.sphere} material={m.peroxi[i]} renderOrder={4} />
        </group>
      ))}

      {/* Nucleus: one continuous double envelope opened at every pore (fusion rims), plus pore scaffolds */}
      <group ref={nucRef} position={N}>
        <mesh ref={occNucleus} geometry={g.nucleus} material={m.nucleus} {...nucHandlers} />
        <instancedMesh
          ref={poreRef}
          args={[g.poreScaffold, m.pore, g.poreMatrices.length]}
          {...h("cell.pore", poreKey)}
        />
        <mesh
          ref={nucleolusRef}
          geometry={g.nucleolus}
          material={m.nucleolus}
          position={[-0.15, 0.12, -0.15]}
          {...h("cell.nucleolus")}
        />
        <group {...h("cell.chromatin")}>
          {g.chromatin.map((geo, i) => (
            <mesh key={i} geometry={geo} material={m.chromatin} />
          ))}
        </group>
        <object3D ref={chromatinAnchor} position={[0.55, 0.35, 0.55]} />
        <object3D ref={envelopeAnchor} position={[1.32, 0.55, 0.12]} />
      </group>

      {/* Rough ER: one continuous folded sheet beside the nucleus, continuous with its outer membrane; top slice shows the lumen */}
      <group position={N} {...h("cell.er")}>
        <mesh ref={erRef} geometry={g.er} material={m.er} />
        <object3D ref={erAnchor} position={[-1.78, 0.0, 0.82]} />
      </group>

      {/* Smooth ER: ribosome-free network of continuous tubules leaving the rough ER */}
      <group position={N} {...h("cell.ser")}>
        <mesh geometry={g.ser} material={m.ser} />
        <object3D ref={serAnchorRef} position={g.serAnchor} />
      </group>

      {/* Golgi apparatus: curved cis → trans stack, fenestrated trans network and budding vesicles; shown complete (no end slice) */}
      <group ref={golgiRef} position={G} rotation={G_ROT} scale={GOLGI_SCALE} {...h("cell.golgi")}>
        <mesh geometry={g.golgi} material={m.golgi} />
      </group>
      {g.vesicles.map((v, i) => (
        <group
          key={i}
          ref={(el) => {
            vesicleRefs.current[i] = el
          }}
          position={v.p}
          {...h("cell.vesicle", String(i))}
        >
          <mesh geometry={g.sphere} material={m.vesicle} scale={v.s} renderOrder={4} />
          <mesh
            geometry={g.sphere}
            material={m.cargo}
            scale={v.s * 0.45}
            position={[v.s * 0.15, -v.s * 0.1, 0]}
          />
        </group>
      ))}

      {/* Mitochondria: separate outer membrane (cut, rounded lip) and one continuous folded inner membrane */}
      {MITO.map((mi, i) => (
        <group
          key={i}
          ref={(el) => {
            mitoRefs.current[i] = el
          }}
          position={g.mitoP[i]}
          rotation={mi.r}
          scale={MITO_K}
          {...h("cell.mitochondria", String(i))}
        >
          <mesh geometry={g.mito[i].outer} material={m.mitoOuter[i]} />
          <mesh geometry={g.mito[i].outerIn} material={m.mitoOuterIn} />
          <mesh geometry={g.mito[i].rim} material={m.mitoRim} />
          <mesh geometry={g.mito[i].inner} material={m.mitoInner[i]} />
        </group>
      ))}

      <instancedMesh
        ref={riboRef}
        args={[g.riboGeo, m.ribo, g.ribos.length]}
        {...h("cell.ribosome", riboKey)}
      />

      {/* Featured free ribosome (enlarged for visibility) */}
      <group ref={featuredRef} position={F} {...h("cell.ribosome", "featured")}>
        <mesh geometry={g.featuredLarge} material={m.featured} position={[0, 0.07, 0]} />
        <mesh
          geometry={g.featuredSmall}
          material={m.featuredSmall}
          position={[0.02, -0.11, 0.02]}
        />
        <mesh geometry={g.sphere} material={m.hit} scale={0.3} />
      </group>

      <mesh
        ref={selRef}
        geometry={g.sphere}
        material={m.sel}
        visible={false}
        raycast={noRaycast}
        renderOrder={6}
      />

      {/* Illustrative RNA message */}
      <mesh ref={threadRef} geometry={g.thread} material={m.rna} raycast={noRaycast} />
      <mesh
        ref={headRef}
        geometry={g.sphere}
        material={m.rna}
        scale={0.065}
        visible={false}
        raycast={noRaycast}
      />

      {/* Label anchors */}
      <object3D ref={anchorRef("cell.nucleus")} position={[N.x, N.y + 1.5, N.z]} />
      <object3D ref={cytoAnchor} position={[0.9, -1.4, 0.6]} />
      <object3D ref={membraneAnchor} position={[-2.0, 2.2, 1.6]} />
    </group>
  )
}
