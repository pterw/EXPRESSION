import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let exportGeometry
let helpers

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  exportGeometry = await server.ssrLoadModule(`${expr}/scenes/exportGeometry.ts`)
  helpers = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
})

after(() => server?.close())

/**
 * Given buildExportCutawayGeometry exported from scenes/exportGeometry.ts,
 * When comparing paired Lathe and Cap seam vertices across both cutaway angles (core and band), checking
 * triangle winding on ext/lum/front/back faces, measuring rounded bevel span, and checking pore radius,
 * Then seam positions match within 1e-4, normals align within 15 deg, winding faces outward, bevel >= 0.02 over >= 2 steps, and pore r >= 0.75.
 */
test("Ch3 exportGeometry maintains paired cutaway seam continuity, outward winding, bevel span, and pore clearance", () => {
  const bundle = exportGeometry.buildExportCutawayGeometry()
  const { capAngle0, capAngle1, seamSamples } = bundle

  try {
    assert.ok(
      seamSamples.bevelRadius >= 0.02,
      `expected bevelRadius >= 0.02, got ${seamSamples.bevelRadius}`
    )
    assert.ok(
      seamSamples.bevelSteps >= 2,
      `expected bevelSteps >= 2, got ${seamSamples.bevelSteps}`
    )
    assert.ok(
      seamSamples.poreClearanceRadius >= 0.75,
      `expected NPC pore clearance >= 0.75, got ${seamSamples.poreClearanceRadius}`
    )
    assert.ok(
      seamSamples.membraneInnerLipRadius >= 0.75,
      `expected membrane lip inner radius >= 0.75, got ${seamSamples.membraneInnerLipRadius}`
    )

    // Verify bevel span & step count directly from real capCore vertices
    const capPos = bundle.capCore.attributes.position
    const zVals = new Set()
    let maxAbsZ = 0
    for (let i = 0; i < capPos.count; i++) {
      const az = Math.abs(capPos.getZ(i))
      maxAbsZ = Math.max(maxAbsZ, az)
      zVals.add(az.toFixed(4))
    }
    assert.ok(maxAbsZ >= 0.02, `expected capCore z span >= 0.02, got ${maxAbsZ}`)
    assert.ok(
      zVals.size >= 3,
      `expected >= 2 bevel steps (>= 3 distinct z values), got ${zVals.size}`
    )

    // Verify paired seam position & normal continuity on BOTH cutaway angles, core + band, ext + lum
    const counts = {
      "0-core-ext": 0,
      "0-core-lum": 0,
      "0-band-ext": 0,
      "0-band-lum": 0,
      "1-core-ext": 0,
      "1-core-lum": 0,
      "1-band-ext": 0,
      "1-band-lum": 0,
    }
    const rot0 = new THREE.Matrix4().makeRotationY(capAngle0)
    const rot1 = new THREE.Matrix4().makeRotationY(capAngle1)
    const nMat0 = new THREE.Matrix3().getNormalMatrix(rot0)
    const nMat1 = new THREE.Matrix3().getNormalMatrix(rot1)
    const pEnv = new THREE.Vector3()
    const nEnv = new THREE.Vector3()
    const pCap = new THREE.Vector3()
    const nCap = new THREE.Vector3()

    let maxPosDiff = 0
    let maxNormalDeg = 0
    for (const pair of seamSamples.pairs) {
      const is0 = Math.abs(pair.angle - capAngle0) < 1e-6
      const rot = is0 ? rot0 : rot1
      const nMat = is0 ? nMat0 : nMat1
      const eg = bundle[pair.envGeo]
      const cg = bundle[pair.capGeo]
      pEnv.fromBufferAttribute(eg.attributes.position, pair.envVertIndex)
      nEnv.fromBufferAttribute(eg.attributes.normal, pair.envVertIndex).normalize()
      pCap.fromBufferAttribute(cg.attributes.position, pair.capVertIndex).applyMatrix4(rot)
      nCap
        .fromBufferAttribute(cg.attributes.normal, pair.capVertIndex)
        .applyMatrix3(nMat)
        .normalize()

      const posDiff = pEnv.distanceTo(pCap)
      maxPosDiff = Math.max(maxPosDiff, posDiff)
      assert.ok(
        posDiff <= 1e-4,
        `seam gap (${pair.envGeo} <-> ${pair.capGeo}, ${pair.region}/${pair.kind}): ${posDiff}`
      )

      const dot = THREE.MathUtils.clamp(nEnv.dot(nCap), -1, 1)
      const deg = THREE.MathUtils.radToDeg(Math.acos(dot))
      maxNormalDeg = Math.max(maxNormalDeg, deg)
      assert.ok(
        deg <= 15,
        `seam normal jump (${pair.envGeo} <-> ${pair.capGeo}, ${pair.region}/${pair.kind}): ${deg.toFixed(2)} deg`
      )

      // Check join vertex sits on the flat bevelled cap face
      const joinZ = Math.abs(cg.attributes.position.getZ(pair.bevelJoinCapVertIndex))
      assert.ok(
        Math.abs(joinZ - seamSamples.bevelRadius) <= 1e-4,
        `expected bevel join |z|=${seamSamples.bevelRadius}, got ${joinZ}`
      )
      counts[`${is0 ? 0 : 1}-${pair.region}-${pair.kind}`]++
    }
    for (const [k, cnt] of Object.entries(counts)) {
      assert.ok(cnt > 0, `missing seam samples for bucket ${k}`)
    }
    assert.ok(maxPosDiff <= 1e-4)
    assert.ok(maxNormalDeg <= 15)

    // Verify membrane inner pore clearance directly on envCore positions
    const envPos = bundle.envCore.attributes.position
    let minEnvR = Infinity
    for (let i = 0; i < envPos.count; i++) {
      minEnvR = Math.min(minEnvR, Math.hypot(envPos.getX(i), envPos.getZ(i)))
    }
    assert.ok(minEnvR >= 0.75, `envelope inner radius ${minEnvR} violates >= 0.75 clearance`)

    // Verify outward triangle winding across envelope surfaces and front/back cap faces
    const assertMeshWindingMatchesNormals = (geo, label) => {
      const pos = geo.attributes.position
      const nrm = geo.attributes.normal
      const idx = geo.index
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const e2 = new THREE.Vector3()
      const fn = new THREE.Vector3()
      const vn = new THREE.Vector3()
      let checked = 0
      for (let i = 0; i < idx.count; i += 3) {
        const ia = idx.getX(i)
        const ib = idx.getX(i + 1)
        const ic = idx.getX(i + 2)
        a.fromBufferAttribute(pos, ia)
        b.fromBufferAttribute(pos, ib)
        c.fromBufferAttribute(pos, ic)
        e1.subVectors(b, a)
        e2.subVectors(c, a)
        fn.crossVectors(e1, e2)
        if (fn.lengthSq() < 1e-12) continue
        fn.normalize()
        vn.fromBufferAttribute(nrm, ia)
        assert.ok(fn.dot(vn) > 0, `${label} tri ${i / 3} inverted vs vertex normal`)
        checked++
      }
      assert.ok(checked > 0, `${label} had 0 non-degenerate triangles`)
    }

    assertMeshWindingMatchesNormals(bundle.envCore, "envCore")
    assertMeshWindingMatchesNormals(bundle.envUpper, "envUpper")
    assertMeshWindingMatchesNormals(bundle.envLower, "envLower")
    assertMeshWindingMatchesNormals(bundle.capCore, "capCore")
    assertMeshWindingMatchesNormals(bundle.capBand, "capBand")
    assertMeshWindingMatchesNormals(bundle.capCoreBack, "capCoreBack")
    assertMeshWindingMatchesNormals(bundle.capBandBack, "capBandBack")

    // Verify flat interior triangles explicitly face +Z on front caps and -Z on back caps
    const assertFlatFaceSign = (geo, expectedZSign, label) => {
      const pos = geo.attributes.position
      const idx = geo.index
      const a = new THREE.Vector3()
      const b = new THREE.Vector3()
      const c = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const e2 = new THREE.Vector3()
      const fn = new THREE.Vector3()
      let flatCount = 0
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i))
        b.fromBufferAttribute(pos, idx.getX(i + 1))
        c.fromBufferAttribute(pos, idx.getX(i + 2))
        if (
          Math.abs(Math.abs(a.z) - seamSamples.bevelRadius) < 1e-4 &&
          Math.abs(Math.abs(b.z) - seamSamples.bevelRadius) < 1e-4 &&
          Math.abs(Math.abs(c.z) - seamSamples.bevelRadius) < 1e-4
        ) {
          e1.subVectors(b, a)
          e2.subVectors(c, a)
          fn.crossVectors(e1, e2)
          if (fn.lengthSq() < 1e-12) continue
          fn.normalize()
          assert.ok(
            fn.z * expectedZSign > 0.99,
            `${label} flat cap tri ${i / 3} facing wrong Z direction (${fn.z})`
          )
          flatCount++
        }
      }
      assert.ok(flatCount > 0, `${label} missing flat cap interior triangles`)
    }
    assertFlatFaceSign(bundle.capCore, 1, "capCore")
    assertFlatFaceSign(bundle.capBand, 1, "capBand")
    assertFlatFaceSign(bundle.capCoreBack, -1, "capCoreBack")
    assertFlatFaceSign(bundle.capBandBack, -1, "capBandBack")
  } finally {
    helpers.disposeResources(bundle)
  }
})

// Given both membrane walls, the opaque indices must bridge the old seam
// and carry the full message before either skirt starts losing opacity.
test("Ch3 keeps the transit span inside a continuous opaque envelope", async () => {
  const { FADE_R0, FADE_SHADER_R0, FADE_R1, exportRadialFade, createExportMrnaPath, boundPoseOn } =
    exportGeometry
  assert.equal(FADE_R0, 4.6)
  assert.equal(FADE_SHADER_R0, 4.675)
  assert.equal(FADE_R1, 6.528)
  for (const r of [4.6, 4.64, 4.675]) assert.equal(exportRadialFade(r), 1)
  assert.ok(Math.abs(exportRadialFade(5.6015) - 0.5) < 1e-6)
  assert.equal(exportRadialFade(6.528), 0)
  const bundle = exportGeometry.buildExportCutawayGeometry()
  try {
    const { envCore, envUpper, envLower } = bundle
    const pos = envCore.getAttribute("position")
    const radius = (i) => Math.hypot(pos.getX(i), pos.getZ(i))
    const core = new Set(envCore.index.array)
    for (const band of [envUpper, envLower]) {
      let joins = 0
      for (const i of new Set(band.index.array)) {
        assert.ok(radius(i) >= 4.6 - 0.065)
        if (core.has(i)) {
          assert.equal(exportRadialFade(radius(i)), 1)
          joins++
        }
      }
      assert.ok(joins > 0)
    }
    // No missing profile segment anywhere between the pore and the new split.
    const face = (index, i) => [index.getX(i), index.getX(i + 1), index.getX(i + 2)].join(",")
    const indices = new Set()
    for (let i = 0; i < envCore.index.count; i += 3) indices.add(face(envCore.index, i))
    for (let i = 0; i < bundle.envelope.index.count; i += 3) {
      const a = bundle.envelope.index.getX(i)
      if (radius(a) < 4.53) assert.ok(indices.has(face(bundle.envelope.index, i)))
    }
  } finally {
    helpers.disposeResources(bundle)
  }
  const { EXPORT, exportHead } = await server.ssrLoadModule(`${expr}/message.ts`)
  const path = createExportMrnaPath()
  const head = path.sPore + exportHead(0.52)
  const cap = path.curve.getPointAt((head + EXPORT.CAP_LEAD) / path.L)
  assert.ok(Math.hypot(cap.x, cap.z) <= FADE_R0, `cap radius ${Math.hypot(cap.x, cap.z)}`)
  for (let i = 0; i < EXPORT.NB; i++) {
    const bead = boundPoseOn(path, i, head - i * EXPORT.BSP, 0, new THREE.Vector3())
    assert.ok(Math.hypot(bead.x, bead.z) <= FADE_R0, `bead ${i}`)
  }
})

// Given a curved path, the frame must follow the tangent without rolling
// and the actual carrier surfaces must clear the bead in that basis.
test("Ch3 bound adaptors and receptors clear RNA through both pore bends", () => {
  const {
    createExportMrnaPath,
    exportCurveFrame,
    buildExportAdaptor,
    buildExportReceptor,
    ADAPTOR_OFFSET,
    RECEPTOR_OFFSET,
  } = exportGeometry
  const { curve } = createExportMrnaPath()
  const parts = [
    [buildExportAdaptor(), ADAPTOR_OFFSET],
    [buildExportReceptor(), RECEPTOR_OFFSET],
  ]
  const point = new THREE.Vector3()
  let prev
  // Subdivide the original 31 intervals to resolve the turn into the pore.
  const steps = 31 * 8
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const { normal, tangent, binormal } = exportCurveFrame(curve, u)
    assert.ok(tangent.distanceTo(curve.getTangentAt(u)) < 1e-6)
    assert.ok(Math.abs(normal.length() - 1) < 1e-6 && Math.abs(tangent.dot(normal)) < 1e-6)
    assert.ok(binormal.distanceTo(tangent.clone().cross(normal)) < 1e-6)
    if (prev) assert.ok(prev.dot(normal) > 0.9, `twist at ${u}`)
    prev = normal.clone()
    const basis = new THREE.Matrix4().makeBasis(normal, binormal, tangent)
    for (const [geo, offset] of parts) {
      const vertices = geo.getAttribute("position")
      let min = Infinity
      for (let j = 0; j < vertices.count; j++) {
        point.fromBufferAttribute(vertices, j).applyMatrix4(basis).addScaledVector(normal, offset)
        min = Math.min(min, point.length() - 0.1)
      }
      assert.ok(min >= 0.015, `clearance ${min} at ${u}`)
    }
  }
  for (const [geo] of parts) geo.dispose()
})

// Given the third rotated filament and the front shoulder, focus stays on the pore axis.
test("Ch3 labels touch the filament and pore shoulder without moving focus", async () => {
  const { EX_CYTO_ANCHOR, EX_PORE_ANCHOR } = exportGeometry
  const { FOCUS_SPECS } = await server.ssrLoadModule(`${expr}/labels.ts`)
  const tip = new THREE.Vector3(1.91, 2.25, 0.06).applyAxisAngle(
    new THREE.Vector3(0, 1, 0),
    (-3 * Math.PI) / 4 - 0.2
  )
  assert.ok(tip.distanceTo(new THREE.Vector3(...EX_CYTO_ANCHOR)) < 0.02)
  const shoulder = new THREE.Vector3(1.22, 0.4, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.2)
  assert.ok(shoulder.distanceTo(new THREE.Vector3(...EX_PORE_ANCHOR)) < 0.002)
  assert.ok(
    new THREE.Vector3(...EX_PORE_ANCHOR)
      .add(new THREE.Vector3(...FOCUS_SPECS["ex.pore"].offset))
      .length() < 1e-6
  )
})
