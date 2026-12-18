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
