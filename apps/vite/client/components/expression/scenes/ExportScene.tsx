import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, lerp } from "../timeline"
import { EXPORT, exportHead, exportRelease, MESSAGE, setExportFinal } from "../message"
import { PRESETS } from "../SceneDirector"
import { blobGeometry, cylinderMatrix, disposeResources, hotspotHandlers, mergeAndDispose, rng, roleMat, smoothstep, sphereMatrix, sweep, tube, useHighlight } from "../three/helpers"
import { capsulePrim, meshImplicit, spherePrim, type Prim } from "../three/implicit"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { applySurfaceFinish, finishFor } from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"

const IDX = 3
const RC = 16 // envelope curvature radius (nucleus lies below)
const MEM_Y = 0.3 // half-distance between the two membranes (perinuclear space)
const BIL = 0.065 // half thickness of each membrane bilayer
const PORE_R = 0.95 // channel-side edge of the fused membrane lip
const R_MAX = 6.8
// Transport constants come from the shared model (message.ts), which also drives captions and camera.
const NB = EXPORT.NB
const BSP = EXPORT.BSP
/** Same poly(A) tail length as processing and translation (one logical message): 26 exon beads + 8. */
const TAIL = MESSAGE.tailUnits
const CARRIERS = EXPORT.CARRIERS
const RELEASE_AFTER = EXPORT.RELEASE_AFTER // arc length past the pore centre where receptors let go

type Path = { curve: THREE.CatmullRomCurve3; L: number }
/** Bead pose on the path; a gentle lateral wobble away from the channel (a = ambient time, 0 = rest). */
function boundPoseOn(g: Path & { sPore: number }, i: number, sArc: number, a: number, out: THREE.Vector3) {
  g.curve.getPointAt(clamp01(sArc / g.L), out)
  const away = clamp01((Math.abs(sArc - g.sPore) - 1) / 1.5)
  out.x += Math.sin(i * 0.8 + a * 1.2) * 0.06 * away
  out.z += Math.cos(i * 0.6 + a) * 0.06 * away
  return out
}
/**
 * Receptor k pose: riding beside its bead while bound (d = 0); once released it drifts a short way
 * clear of the message and stays visible (slightly smaller) so the escort remains recognisable.
 */
function carrierPoseOn(g: Path & { sPore: number }, k: number, head: number, d: number, a: number, out: THREE.Vector3) {
  const bi = CARRIERS[k]
  boundPoseOn(g, bi, d <= 0 ? head - bi * BSP : g.sPore + RELEASE_AFTER, a, out)
  out.x += 0.17 + d * (0.38 + 0.14 * k)
  out.y += 0.04 + d * (0.72 - 0.06 * k)
  out.z += 0.1 + d * (k - 1) * 0.24
  return out
}
const carrierScale = (d: number) => 1 - 0.22 * d
// Cut-away sector (same as before, expressed as lathe angles).
const CUT_START = 1.85
const CUT_LEN = Math.PI * 2 - 1.6
const PHI_START = Math.PI / 2 - CUT_START - CUT_LEN
const PHI_LEN = CUT_LEN

const curv = (r: number) => (-r * r) / (2 * RC)

/**
 * Radial fade of the outer envelope band (r >= FADE_R0): starts at alpha = 1 along the shared vertex
 * ring at FADE_R0 (seamless with the opaque geometric core) and dissolves smoothly to 0 at FADE_R1,
 * so the patch reads as part of a larger envelope instead of a hard-edged disc. Because core and band
 * are geometrically disjoint, neither uses fragment discard and the GTAO G-buffer never sees the outer
 * faded band. Hooked first; surface finish / soft scattering chain after it.
 */
const FADE_R0 = 3.6
const FADE_R1 = R_MAX * 0.95 - 0.05 // reaches 0% about 5% sooner than the rim
function radialFade<T extends THREE.Material>(material: T, mode: "lathe" | "cap"): T {
  material.transparent = true
  material.depthWrite = false
  const r0 = FADE_R0.toFixed(3)
  const r1 = FADE_R1.toFixed(3)
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (sh, r) => {
    prev.call(material, sh, r)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vEnvFadeR;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvEnvFadeR = ${mode === "lathe" ? "length(position.xz)" : "abs(position.x)"};`,
      )
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vEnvFadeR;")
      .replace("#include <color_fragment>", `#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${r0}, ${r1}, vEnvFadeR);`)
  }
  material.customProgramCacheKey = () => `env-fade-${mode}-band-v3`
  return material
}

/** Mid-line (r, y) of the envelope with exact sample rings at FADE_R0 (core/band split). */
function envelopeMidParts() {
  const rc = PORE_R + MEM_Y
  const upperBand: THREE.Vector2[] = []
  for (let i = 0; i <= 14; i++) {
    const r = lerp(R_MAX, FADE_R0, i / 14)
    upperBand.push(new THREE.Vector2(r, MEM_Y + curv(r)))
  }
  const core: THREE.Vector2[] = []
  for (let i = 0; i <= 16; i++) {
    const r = lerp(FADE_R0, rc, i / 16)
    core.push(new THREE.Vector2(r, MEM_Y + curv(r)))
  }
  for (let i = 1; i < 16; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / 16
    core.push(new THREE.Vector2(rc + MEM_Y * Math.cos(a), curv(rc) + MEM_Y * Math.sin(a)))
  }
  for (let i = 0; i <= 16; i++) {
    const r = lerp(rc, FADE_R0, i / 16)
    core.push(new THREE.Vector2(r, -MEM_Y + curv(r)))
  }
  const lowerBand: THREE.Vector2[] = []
  for (let i = 0; i <= 14; i++) {
    const r = lerp(FADE_R0, R_MAX, i / 14)
    lowerBand.push(new THREE.Vector2(r, -MEM_Y + curv(r)))
  }
  const full = [...upperBand, ...core.slice(1), ...lowerBand.slice(1)]
  return { full, core, upperBand, lowerBand }
}

/**
 * Closed (r, y) cross-section of the whole envelope with real bilayer thickness.
 * Revolved for the envelope, filled for cut faces.
 */
function envelopeProfile(mid: THREE.Vector2[]) {
  const outer: THREE.Vector2[] = []
  const inner: THREE.Vector2[] = []
  const tan = new THREE.Vector2()
  for (let i = 0; i < mid.length; i++) {
    tan.subVectors(mid[Math.min(mid.length - 1, i + 1)], mid[Math.max(0, i - 1)]).normalize()
    const n = new THREE.Vector2(-tan.y, tan.x) // left normal (away from the lumen)
    outer.push(mid[i].clone().addScaledVector(n, BIL))
    inner.push(mid[i].clone().addScaledVector(n, -BIL))
  }
  return [...outer, ...inner.reverse(), outer[0].clone()]
}

/* ---------- phospholipids on the cut faces: one row of molecules per leaflet ---------- */
const HEAD_R = 0.019
const TAIL_LEN = 0.026
const LIPID_SP = 0.05
/** Lipids run to the visible end of the cross-section, leaving only head-radius terminal clearance. */
const LIPID_END_R = R_MAX - HEAD_R * 1.5
const UP = new THREE.Vector3(0, 1, 0)

/**
 * Each membrane in the cut face is drawn as a bilayer: heads line both faces, pairs of fatty tails
 * point inward and meet in the middle. Matrices for both cut planes (rotated about the pore axis).
 * Not rendered at present (the cut faces show as plain membrane); kept for a possible close-up view.
 */
export function lipidMatrices(mid: THREE.Vector2[], angles: number[]) {
  const heads: THREE.Matrix4[] = []
  const tails: THREE.Matrix4[] = []
  const cum = [0]
  for (let i = 1; i < mid.length; i++) cum.push(cum[i - 1] + mid[i].distanceTo(mid[i - 1]))
  const total = cum[cum.length - 1]
  const rots = angles.map((a) => new THREE.Matrix4().makeRotationY(a))
  const local = new THREE.Matrix4()
  const one = new THREE.Vector3(1, 1, 1)
  const hs = new THREE.Vector3(HEAD_R, HEAD_R * 0.9, HEAD_R)
  let j = 0
  for (let s = LIPID_SP / 2; s < total; s += LIPID_SP) {
    while (j < cum.length - 2 && cum[j + 1] < s) j++
    const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j])
    const M = mid[j].clone().lerp(mid[j + 1], t)
    if (M.x > LIPID_END_R) continue
    const tan = mid[j + 1].clone().sub(mid[j]).normalize()
    const nx = -tan.y
    const ny = tan.x
    for (const sg of [1, -1]) {
      const head = new THREE.Vector3(M.x + nx * sg * (BIL - HEAD_R), M.y + ny * sg * (BIL - HEAD_R), 0)
      const inward = new THREE.Vector3(-nx * sg, -ny * sg, 0)
      const q = new THREE.Quaternion().setFromUnitVectors(UP, inward)
      const hq = new THREE.Quaternion().setFromUnitVectors(UP, inward.clone().negate())
      for (const rot of rots) {
        heads.push(rot.clone().multiply(local.compose(head, hq, hs)))
        for (const off of [-1, 1]) {
          const c = head
            .clone()
            .addScaledVector(inward, HEAD_R * 0.6 + (TAIL_LEN + 0.011) / 2)
            .add(new THREE.Vector3(tan.x * off * 0.0075, tan.y * off * 0.0075, 0))
          tails.push(rot.clone().multiply(local.compose(c, q, one)))
        }
      }
    }
  }
  return { heads, tails }
}

/**
 * Continuous sculpted 8-fold Nuclear Pore Complex scaffold (cytoplasmic ring, inner spoke columns,
 * nuclear ring, inter-subunit bridges, and flared filament/basket root collars) melded into one
 * organic implicit surface (`smin`), replacing 24 disconnected pebbles while preserving the wide
 * central transport channel (inner spoke radius >= 0.72).
 */
function buildNpcScaffold() {
  const prims: Prim[] = []
  const ringPt = (k: number, r: number, y: number, dAng = 0) => {
    const a = -((k * Math.PI) / 4) - 0.2 + dAng
    return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
  }
  for (let k = 0; k < 8; k++) {
    // Cytoplasmic ring lobe + continuous arc linker to neighbour octant
    const cL = ringPt(k, 1.13, 0.41, -0.14)
    const cR = ringPt(k, 1.13, 0.41, 0.14)
    const cNext = ringPt((k + 1) % 8, 1.13, 0.41, -0.14)
    prims.push(capsulePrim(cL, cR, 0.155, 0.155))
    prims.push(capsulePrim(cR, cNext, 0.105, 0.105))
    // Flared collar where the cytoplasmic filament emerges
    prims.push(capsulePrim(ringPt(k, 1.11, 0.44), ringPt(k, 1.11, 0.56), 0.105, 0.056))

    // Nuclear ring lobe + continuous arc linker to neighbour octant
    const nL = ringPt(k, 1.11, -0.47, -0.14)
    const nR = ringPt(k, 1.11, -0.47, 0.14)
    const nNext = ringPt((k + 1) % 8, 1.11, -0.47, -0.14)
    prims.push(capsulePrim(nL, nR, 0.145, 0.145))
    prims.push(capsulePrim(nR, nNext, 0.1, 0.1))
    // Flared collar where the nuclear basket strut emerges
    prims.push(capsulePrim(ringPt(k, 1.08, -0.49), ringPt(k, 1.06, -0.6), 0.098, 0.054))

    // Central inner spoke column (channel face stays at r >= 0.72) smoothly bridged to both rings
    const spTop = ringPt(k, 0.87, 0.13)
    const spBot = ringPt(k, 0.87, -0.2)
    prims.push(capsulePrim(spTop, spBot, 0.145, 0.145))
    prims.push(capsulePrim(spTop, ringPt(k, 1.1, 0.39), 0.115, 0.125))
    prims.push(capsulePrim(spBot, ringPt(k, 1.09, -0.45), 0.115, 0.12))
    prims.push(spherePrim(ringPt(k, 0.9, -0.03), 0.155))
  }
  const cOuter = new THREE.Color(C.machineryAlt)
  const cInner = new THREE.Color("#7B7EA4")
  return meshImplicit(prims, {
    voxel: 0.052,
    k: 0.12,
    color: (p, out) => {
      const r = Math.hypot(p.x, p.z)
      // Subtle deeper cavity tint along the inner transport wall and between ring lobes.
      out.copy(cInner).lerp(cOuter, smoothstep(0.76, 1.16, r))
    },
  })
}

export function ExportScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    // Long enough on the nuclear side that the whole capped message (body + tail) exists at p = 0.
    // Entry: the message rises from the nucleoplasm and runs straight up the pore axis from well below
    // the basket's distal ring (y = -1.9), so it threads through the ring and up between the basket
    // strands into the channel, instead of cutting in sideways through the basket cage.
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-8.0, -6.0, 2.9),
      new THREE.Vector3(-6.1, -5.7, 2.4),
      new THREE.Vector3(-4.3, -5.25, 1.8),
      new THREE.Vector3(-2.7, -4.7, 1.2),
      new THREE.Vector3(-1.3, -4.05, 0.6),
      new THREE.Vector3(-0.4, -3.45, 0.18),
      new THREE.Vector3(0, -2.9, 0),
      new THREE.Vector3(0, -2.3, 0),
      new THREE.Vector3(0, -1.6, 0),
      new THREE.Vector3(0, -0.85, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.85, 0),
      new THREE.Vector3(0.55, 1.65, -0.2),
      new THREE.Vector3(1.8, 2.35, -0.5),
      new THREE.Vector3(3.3, 2.75, -0.4),
      new THREE.Vector3(4.8, 3.0, 0.2),
      new THREE.Vector3(6.6, 3.15, 0.7),
      new THREE.Vector3(8.4, 3.2, 1.2),
    ])
    const L = curve.getLength()
    let best = 0
    let bestD = Infinity
    for (let i = 0; i <= 400; i++) {
      const d = curve.getPointAt(i / 400).length()
      if (d < bestD) {
        bestD = d
        best = i / 400
      }
    }
    const sPore = best * L

    // Concluding shot measured from the final (p = 1, rest) pose of cap, beads and released receptors,
    // projected onto the export preset's view axes, so the whole free message stays inside the frame.
    const pre = PRESETS[IDX]
    const fwd = new THREE.Vector3(...pre.dir).normalize()
    const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize()
    const up = new THREE.Vector3().crossVectors(fwd, right).normalize()
    const path = { curve, L, sPore }
    const headF = sPore + exportHead(1)
    const pts: { v: THREE.Vector3; r: number }[] = []
    for (let i = 0; i < NB; i++) pts.push({ v: boundPoseOn(path, i, headF - i * BSP, 0, new THREE.Vector3()), r: 0.12 })
    pts.push({ v: curve.getPointAt(clamp01((headF + EXPORT.CAP_LEAD) / L)), r: 0.16 })
    CARRIERS.forEach((_, k) => pts.push({ v: carrierPoseOn(path, k, headF, exportRelease(1, k), 0, new THREE.Vector3()), r: 0.27 }))
    const ext = { r0: Infinity, r1: -Infinity, u0: Infinity, u1: -Infinity, f: 0 }
    for (const { v, r: pr } of pts) {
      const a = v.dot(right)
      const b = v.dot(up)
      ext.r0 = Math.min(ext.r0, a - pr)
      ext.r1 = Math.max(ext.r1, a + pr)
      ext.u0 = Math.min(ext.u0, b - pr)
      ext.u1 = Math.max(ext.u1, b + pr)
      ext.f += v.dot(fwd) / pts.length
    }
    const centre = new THREE.Vector3()
      .addScaledVector(right, (ext.r0 + ext.r1) / 2)
      .addScaledVector(up, (ext.u0 + ext.u1) / 2)
      .addScaledVector(fwd, ext.f)
    // 15% margin covers perspective (parts of the strand sit nearer the camera than the target plane).
    const kFit = Math.max((ext.r1 - ext.r0) / 2 / pre.half[0], (ext.u1 - ext.u0) / 2 / pre.half[1]) * 1.15
    const finalShot = { target: [centre.x, centre.y, centre.z] as [number, number, number], k: THREE.MathUtils.clamp(kFit, 0.8, 1.6) }

    const midParts = envelopeMidParts()
    const profile = envelopeProfile(midParts.full)
    const envelope = new THREE.LatheGeometry(profile, 96, PHI_START, PHI_LEN)
    envelope.computeVertexNormals()
    // Geometrically partition the lathe at the exact FADE_R0 vertex ring into 3 disjoint index sets
    // sharing the same vertex/normal buffer: opaque core (r <= FADE_R0), plus upper and lower fading
    // outer bands (r > FADE_R0) drawn far-layer-first each frame with depthWrite=false.
    const envIdx = envelope.index!
    const envPos = envelope.attributes.position
    const coreIx: number[] = []
    const upperIx: number[] = []
    const lowerIx: number[] = []
    for (let i = 0; i < envIdx.count; i += 3) {
      const a = envIdx.getX(i)
      const b = envIdx.getX(i + 1)
      const c = envIdx.getX(i + 2)
      const cx = (envPos.getX(a) + envPos.getX(b) + envPos.getX(c)) / 3
      const cy = (envPos.getY(a) + envPos.getY(b) + envPos.getY(c)) / 3
      const cz = (envPos.getZ(a) + envPos.getZ(b) + envPos.getZ(c)) / 3
      const cr = Math.hypot(cx, cz)
      const list = cr <= FADE_R0 ? coreIx : cy - curv(cr) >= 0 ? upperIx : lowerIx
      list.push(a, b, c)
    }
    const envLayer = (ix: number[]) => {
      const geo = new THREE.BufferGeometry()
      for (const k of Object.keys(envelope.attributes)) geo.setAttribute(k, envelope.attributes[k])
      geo.setIndex(ix)
      geo.computeBoundingSphere()
      return geo
    }
    const envCore = envLayer(coreIx)
    const envUpper = envLayer(upperIx)
    const envLower = envLayer(lowerIx)
    const capCore = new THREE.ShapeGeometry(new THREE.Shape(envelopeProfile(midParts.core)), 4)
    const capBand = mergeAndDispose([
      new THREE.ShapeGeometry(new THREE.Shape(envelopeProfile(midParts.upperBand)), 4),
      new THREE.ShapeGeometry(new THREE.Shape(envelopeProfile(midParts.lowerBand)), 4),
    ])

    // Central transport barrier: a loose mesh of thin, disordered fibres filling the channel (merged into 1 draw call).
    const r = rng(404)
    const fg = mergeAndDispose(
      Array.from({ length: 20 }, () => {
        const a0 = r() * Math.PI * 2
        const a1 = a0 + Math.PI * (0.6 + r() * 0.8)
        const y0 = (r() - 0.5) * 0.6
        const y1 = (r() - 0.5) * 0.6
        const pts = [
          new THREE.Vector3(Math.cos(a0) * 0.72, y0, Math.sin(a0) * 0.72),
          new THREE.Vector3((r() - 0.5) * 0.5, (y0 + y1) / 2 + (r() - 0.5) * 0.2, (r() - 0.5) * 0.5),
          new THREE.Vector3(Math.cos(a1) * 0.72, y1, Math.sin(a1) * 0.72),
        ]
        return tube(pts, 0.014, 18, 5)
      }),
    )

    return {
      curve,
      L,
      sPore,
      finalShot,
      envelope,
      envCore,
      envUpper,
      envLower,
      capCore,
      capBand,
      fg,
      // 5′ cap: a smooth dome leading the message (flattened where it meets the RNA).
      capDome: blobGeometry({ detail: 5, scale: [0.13, 0.14, 0.14], amp: 0.04, freq: 2, seed: 44, shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1) }),
      npcScaffold: buildNpcScaffold(),
      // Flared cytoplasmic filaments emerge seamlessly from the sculpted NPC ring collars, opening the vestibule.
      filament: sweep(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(1.11, 0.48, 0),
          new THREE.Vector3(1.28, 0.96, 0.12),
          new THREE.Vector3(1.38, 1.46, 0.24),
          new THREE.Vector3(1.58, 1.9, 0.18),
          new THREE.Vector3(1.86, 2.25, 0.06),
        ]),
        (t) => 0.04 + 0.022 * (1 - smoothstep(0, 0.14, t)),
        36,
        8,
        true,
      ),
      // Nuclear basket struts flare smoothly at both the nuclear ring collar (t=0) and the distal basket ring (t=1).
      basket: sweep(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(1.07, -0.52, 0),
          new THREE.Vector3(1.0, -1.05, 0.04),
          new THREE.Vector3(0.8, -1.5, 0),
          new THREE.Vector3(0.58, -1.9, 0),
        ]),
        (t) => 0.038 + 0.02 * (1 - smoothstep(0, 0.14, t)) + 0.018 * smoothstep(0.86, 1, t),
        32,
        8,
        true,
      ),
      // Distal ring wide enough for the mRNA and its bound receptors to pass through the middle.
      basketRing: new THREE.TorusGeometry(0.58, 0.05, 12, 64),
      bead: new THREE.SphereGeometry(1, 22, 16),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      carrier: blobGeometry({ detail: 8, scale: [0.25, 0.19, 0.22], amp: 0.16, freq: 2.6, seed: 41 }),
    }
  }, [])

  // Surface finish + soft scattering, same uniform profile as the cell / transcription families
  // (measured from geometry). Cut faces, fibres, FG mesh, RNA, cap and receptors stay clean.
  const m = useMemo(
    () => ({
      // Opaque core of the envelope (r <= FADE_R0, geometrically split — no discard, clean GTAO G-buffer).
      membraneCore: applySoftScatter(
        applySurfaceFinish(roleMat("membrane", C.nucleus, { roughness: 0.55, side: THREE.DoubleSide }), finishFor("export: nuclear envelope", g.envelope), {
          name: "export-envelope-core",
        }),
        SCATTER,
      ),
      membrane: applySoftScatter(
        applySurfaceFinish(radialFade(roleMat("membrane", C.nucleus, { roughness: 0.55, side: THREE.DoubleSide }), "lathe"), finishFor("export: nuclear envelope", g.envelope), {
          name: "export-envelope",
        }),
        SCATTER,
      ),
      // Cut face: a plain deeper membrane tone (core opaque, outer band faded).
      cutCore: roleMat("lipid", "#56788A", { roughness: 0.75, side: THREE.DoubleSide }),
      cut: radialFade(roleMat("lipid", "#56788A", { roughness: 0.75, side: THREE.DoubleSide }), "cap"),
      ring: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", { roughness: 0.6, vertexColors: true, emissive: C.machineryAlt, sheenColor: new THREE.Color(C.machineryAlt) }),
          finishFor("export: NPC scaffold", g.npcScaffold),
          { name: "export-pore-ring" },
        ),
        SCATTER,
      ),
      strand: roleMat("fibre", C.machinery, { roughness: 0.66 }),
      fg: roleMat("fibre", C.machinery, { roughness: 0.7, transparent: true, opacity: 0.45, depthWrite: false }),
      rna: roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 }),
      tail: roleMat("nucleic", MESSAGE.colors.tail, { roughness: 0.46, emissiveIntensity: 0.04 }),
      capM: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      carrier: applySoftScatter(applySurfaceFinish(roleMat("protein", C.receptor, { roughness: 0.56 }), finishFor("export: export receptor", g.carrier), { name: "export-receptor" }), SCATTER),
    }),
    [g],
  )
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("ex.envelope", [m.membraneCore, m.membrane, m.cutCore, m.cut], 0.35)
  useHighlight("ex.pore", [m.ring, m.strand, m.fg], 0.4)
  useHighlight("ex.mrna", [m.rna, m.tail, m.capM], 0.5, 0.06)
  useHighlight("ex.receptor", [m.carrier], 0.5)

  useEffect(() => {
    setExportFinal(g.finalShot)
    return () => setExportFinal(null)
  }, [g])

  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const linkRef = useRef<THREE.InstancedMesh>(null)
  const tailLinkRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const capLinkRef = useRef<THREE.Mesh>(null)
  const carrierRefs = useRef<(THREE.Mesh | null)[]>([])
  const basketRef = useRef<THREE.InstancedMesh>(null)
  const filamentInstRef = useRef<THREE.InstancedMesh>(null)
  const rnaAnchor = useRef<THREE.Object3D | null>(null)
  const recAnchor = useRef<THREE.Object3D | null>(null)
  const capAnchor = useRef<THREE.Object3D | null>(null)
  const envUpperRef = useRef<THREE.Mesh>(null)
  const envLowerRef = useRef<THREE.Mesh>(null)

  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      Q: new THREE.Vector3(),
      M: new THREE.Matrix4(),
      M2: new THREE.Matrix4(),
      M3: new THREE.Matrix4(),
      positions: Array.from({ length: NB }, () => new THREE.Vector3()),
    }),
    [],
  )

  // Populate static eightfold basket and rest filament instance matrices once.
  useLayoutEffect(() => {
    const bk = basketRef.current
    const fl = filamentInstRef.current
    if (!bk || !fl) return
    const modM = new THREE.Matrix4()
    for (let k = 0; k < 8; k++) {
      modM.makeRotationY(-(k * Math.PI) / 4 - 0.2)
      bk.setMatrixAt(k, modM)
      fl.setMatrixAt(k, modM)
    }
    bk.instanceMatrix.needsUpdate = true
    fl.instanceMatrix.needsUpdate = true
  }, [])

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    // Envelope layers: the one on the camera's side draws last, so the far layer is never hidden by it.
    const eu = envUpperRef.current
    const el = envLowerRef.current
    if (eu && el) {
      const cam = eu.worldToLocal(t.Q.copy(state.camera.position))
      const above = cam.y > curv(Math.hypot(cam.x, cam.z))
      eu.renderOrder = above ? 1 : 0
      el.renderOrder = above ? 0 : 1
    }
    const rn = rnaRef.current
    const tl = tailRef.current
    if (!rn || !tl) return
    const { P, Q, M, positions } = t
    const p = store.getProgress()
    const amb = s.reducedMotion || isCaptureStill() ? 0 : state.clock.elapsedTime
    // Shared transport model: travel completes at p = 0.8, leaving the free message in clear view
    // before the chapter fade. Captions and guided camera read the same head position.
    const head = g.sPore + exportHead(p)
    const boundPose = (i: number, sArc: number, a: number, out: THREE.Vector3) => boundPoseOn(g, i, sArc, a, out)

    // mRNP: the 5′ cap leads; the strand narrows to single file inside the channel.
    for (let i = 0; i < NB; i++) {
      const sArc = head - i * BSP
      const mesh = i >= NB - TAIL ? tl : rn
      const idx = i >= NB - TAIL ? i - (NB - TAIL) : i
      if (sArc < 0 || sArc > g.L) {
        mesh.setMatrixAt(idx, sphereMatrix(P.set(0, -50, 0), 0, M))
        positions[i].copy(P)
        continue
      }
      boundPose(i, sArc, amb, P)
      mesh.setMatrixAt(idx, sphereMatrix(P, i >= NB - TAIL ? 0.08 : 0.1, M))
      positions[i].copy(P)
    }
    rn.instanceMatrix.needsUpdate = true
    tl.instanceMatrix.needsUpdate = true
    // Continuous backbone (same treatment as transcription / processing / translation).
    const lk = linkRef.current
    const tk = tailLinkRef.current
    if (lk && tk) {
      for (let i = 0; i < NB - 1; i++) {
        const on = positions[i].y > -40 && positions[i + 1].y > -40
        const tailSeg = i >= NB - TAIL - 1
        const mx = on ? cylinderMatrix(positions[i], positions[i + 1], tailSeg ? 0.03 : 0.035, M) : M.makeScale(0, 0, 0)
        if (tailSeg) tk.setMatrixAt(i - (NB - TAIL - 1), mx)
        else lk.setMatrixAt(i, mx)
      }
      lk.instanceMatrix.needsUpdate = true
      tk.instanceMatrix.needsUpdate = true
    }

    const cap = capRef.current
    if (cap) {
      const sCap = head + EXPORT.CAP_LEAD
      cap.visible = sCap > 0 && sCap < g.L
      if (cap.visible) {
        g.curve.getPointAt(sCap / g.L, cap.position)
        g.curve.getTangentAt(sCap / g.L, Q)
        cap.quaternion.setFromUnitVectors(P.set(1, 0, 0), Q)
      }
      const cl = capLinkRef.current
      if (cl) {
        cl.visible = cap.visible && positions[0].y > -40
        if (cl.visible) {
          cylinderMatrix(cap.position, positions[0], 0.034, M)
          M.decompose(cl.position, cl.quaternion, cl.scale)
        }
      }
      const ca = capAnchor.current
      if (ca) {
        ca.visible = cap.visible
        ca.position.copy(cap.position).add(P.set(0, 0.26, 0))
      }
    }

    // Export receptors ride with the mRNA through the channel and let go on the cytoplasmic side.
    CARRIERS.forEach((bi, k) => {
      const c = carrierRefs.current[k]
      if (!c) return
      // Release is read from the shared model (same value the captions use). Departure starts from the
      // exact last bound pose (same bead, same ambient offset): no jump. Released receptors stay in view.
      const d = exportRelease(p, k)
      carrierPoseOn(g, k, head, d, amb, c.position)
      c.visible = d > 0 || positions[bi].y > -40
      c.scale.setScalar(carrierScale(d))
      c.rotation.set(k * 1.3 + amb * 0.2, k * 0.7 + d * 1.2, 0)
    })

    // Cytoplasmic filaments sway very slightly (ambient only, single instanced draw call).
    const fl = filamentInstRef.current
    if (fl) {
      for (let k = 0; k < 8; k++) {
        t.M2.makeRotationY(-(k * Math.PI) / 4 - 0.2)
        t.M3.makeRotationZ(Math.sin(amb * 0.6 + k * 0.8) * 0.03)
        fl.setMatrixAt(k, M.multiplyMatrices(t.M2, t.M3))
      }
      fl.instanceMatrix.needsUpdate = true
    }

    const ra = rnaAnchor.current
    if (ra) {
      const q = positions[9]
      ra.visible = q.y > -40
      ra.position.set(q.x, q.y + 0.24, q.z)
    }
    const rc = recAnchor.current
    const c0 = carrierRefs.current[1]
    if (rc && c0) {
      rc.visible = c0.visible
      rc.position.copy(c0.position).add(P.set(0, 0.28, 0))
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const capAngle0 = PHI_START - Math.PI / 2
  const capAngle1 = PHI_START + PHI_LEN - Math.PI / 2

  return (
    <group visible={visible}>
      {/* Slightly warmer cytoplasmic side, cooler nuclear side — positioned outside the filament ring so no single filament blows out. */}
      <pointLight color="#ffcf8a" intensity={1.5} distance={7.5} decay={2} position={[1.5, 2.9, 2.6]} />
      <pointLight color="#9cc7e0" intensity={1.1} distance={6.5} decay={2} position={[-0.6, -2.0, 1.8]} />

      {/* Nuclear envelope: two bilayers joined in one continuous lip around the pore; cut faces show the cross-section */}
      <group {...h("ex.envelope")}>
        <mesh geometry={g.envCore} material={m.membraneCore} />
        <mesh ref={envLowerRef} geometry={g.envLower} material={m.membrane} />
        <mesh ref={envUpperRef} geometry={g.envUpper} material={m.membrane} renderOrder={1} />
        <mesh geometry={g.capCore} material={m.cutCore} rotation={[0, capAngle0, 0]} />
        <mesh geometry={g.capCore} material={m.cutCore} rotation={[0, capAngle1, 0]} />
        <mesh geometry={g.capBand} material={m.cut} rotation={[0, capAngle0, 0]} />
        <mesh geometry={g.capBand} material={m.cut} rotation={[0, capAngle1, 0]} />
      </group>

      {/* Nuclear pore complex: one sculpted SDF-melded eightfold ring+spoke scaffold + flared filaments/basket + FG mesh */}
      <group {...h("ex.pore")}>
        <mesh geometry={g.npcScaffold} material={m.ring} />
        <instancedMesh ref={filamentInstRef} args={[g.filament, m.strand, 8]} frustumCulled={false} />
        <instancedMesh ref={basketRef} args={[g.basket, m.strand, 8]} frustumCulled={false} />
        <mesh geometry={g.basketRing} material={m.strand} position={[0, -1.9, 0]} rotation={[Math.PI / 2, 0, 0]} />
        <mesh geometry={g.fg} material={m.fg} renderOrder={2} />
      </group>
      {/* Side labels sit on the geometry, so they stay truthful from any orbit angle. */}
      <object3D ref={anchorRef("ex.nuc")} position={[0.45, -2.1, 0.3]} />
      <object3D ref={anchorRef("ex.cyto")} position={[-1.2, 2.2, 0.6]} />

      <group {...h("ex.mrna")}>
        <instancedMesh ref={rnaRef} args={[g.bead, m.rna, NB - TAIL]} frustumCulled={false} />
        <instancedMesh ref={tailRef} args={[g.bead, m.tail, TAIL]} frustumCulled={false} />
        <instancedMesh ref={linkRef} args={[g.link, m.rna, NB - TAIL - 1]} frustumCulled={false} />
        <instancedMesh ref={tailLinkRef} args={[g.link, m.tail, TAIL]} frustumCulled={false} />
        <group ref={capRef}>
          <mesh geometry={g.capDome} material={m.capM} />
        </group>
        <mesh ref={capLinkRef} geometry={g.link} material={m.capM} visible={false} />
      </group>
      <group {...h("ex.receptor")}>
        {CARRIERS.map((_, k) => (
          <mesh
            key={k}
            ref={(el) => {
              carrierRefs.current[k] = el
            }}
            geometry={g.carrier}
            material={m.carrier}
          />
        ))}
      </group>

      <object3D ref={anchorRef("ex.envelope")} position={[-2.6, 0.05, -1.45]} />
      <object3D ref={anchorRef("ex.pore")} position={[-0.8, 0.8, -0.75]} />
      <object3D ref={(o: THREE.Object3D | null) => { rnaAnchor.current = o; anchorRef("ex.mrna")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { recAnchor.current = o; anchorRef("ex.receptor")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { capAnchor.current = o; anchorRef("ex.cap")(o) }} />
    </group>
  )
}
