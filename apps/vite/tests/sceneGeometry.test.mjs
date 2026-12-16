import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Triangle, Vector3 } from "three"
import { createServer } from "vite"

const scenes = "/client/components/expression/scenes"

let server
let er

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  er = await server.ssrLoadModule(`${scenes}/cellEr.ts`)
})

after(() => server?.close())

test("the ER track clamps to distinct inner and outer cisternae", () => {
  // These local-space anchors are the two authored ends of the track.
  // Copy scalars immediately because erPath reuses its sample object.
  const cases = [
    { u: -0.2, radius: 1.56, angle: 1.75 },
    { u: 0, radius: 1.56, angle: 1.75 },
    { u: 1, radius: 2.16, angle: 1.95 },
    { u: 1.2, radius: 2.16, angle: 1.95 },
  ]
  const radii = []
  for (const { u, radius, angle } of cases) {
    const { R, a } = er.erPath(u)
    assert.ok(Math.abs(R - radius) < 1e-6, `radius at u=${u}: ${R}`)
    assert.ok(Math.abs(a - angle) < 1e-6, `angle at u=${u}: ${a}`)
    radii.push(R)
  }
  assert.ok(radii[0] < radii.at(-1), "inner and outer track ends must differ")
})

test("the ER sheet tapers at the longitudinal tip and both side edges", () => {
  const nearTip = 0.995
  assert.ok(er.erProfile(nearTip, 0.5) > 0, "the center still has thickness before the tip")
  for (const [u, v] of [
    [nearTip, 0],
    [nearTip, 1],
    [1, 0],
    [1, 0.5],
    [1, 1],
  ]) {
    const thickness = er.erProfile(u, v)
    assert.ok(Math.abs(thickness) < 1e-6, `expected a closed edge at (${u}, ${v}): ${thickness}`)
  }
})

/**
 * GIVEN the Golgi's six stacked cisternae,
 * WHEN its implicit surface is built,
 * THEN a central ray crosses all six sacs and color matures cis to trans.
 */
test("Golgi preserves cis-to-trans polarity and six separate cisternae", async (t) => {
  const { buildGolgi } = await server.ssrLoadModule(`${scenes}/cellParts.ts`)
  const { geo } = buildGolgi()
  const material = new MeshBasicMaterial({ side: DoubleSide })
  const mesh = new Mesh(geo, material)
  t.after(() => {
    geo.dispose()
    material.dispose()
  })

  const ray = new Raycaster(new Vector3(0, -1.2, 0), new Vector3(0, 1, 0), 0, 3)
  assert.equal(
    ray.intersectObject(mesh, false).length,
    12,
    "six separate sacs expose twelve crossings"
  )

  const position = geo.getAttribute("position")
  const color = geo.getAttribute("color")
  const bands = {
    cis: { count: 0, red: 0 },
    trans: { count: 0, red: 0 },
  }
  for (let i = 0; i < position.count; i++) {
    const band = position.getY(i) < -0.25 ? bands.cis : position.getY(i) > 0.25 ? bands.trans : null
    if (!band) continue
    band.count++
    band.red += color.getX(i)
  }

  assert.ok(bands.cis.count > 0 && bands.trans.count > 0, "both Golgi faces need sampled vertices")
  assert.ok(
    bands.trans.red / bands.trans.count > bands.cis.red / bands.cis.count,
    "the trans-facing Golgi surface is warmer than its cis-facing surface"
  )
})

test("tRNA geometry provides three separate codon contacts and a peptide attachment", async (t) => {
  const { trnaGeometry } = await server.ssrLoadModule(`${scenes}/translationTrnaGeometry.ts`)
  const geometry = trnaGeometry()
  const material = new MeshBasicMaterial({ side: DoubleSide })
  const mesh = new Mesh(geometry, material)
  t.after(() => {
    geometry.dispose()
    material.dispose()
  })

  // Probe just above the codon bead tops, below the connecting loop.
  const rays = [
    [-0.2, true],
    [-0.1, false],
    [0, true],
    [0.1, false],
    [0.2, true],
  ]
  const origin = new Vector3()
  const up = new Vector3(0, 1, 0)
  const ray = new Raycaster(origin, up, 0, 0.05)
  for (const [x, shouldHit] of rays) {
    ray.set(origin.set(x, 0.1, 0.1), up)
    assert.equal(ray.intersectObject(mesh, false).length > 0, shouldHit, `codon probe at x=${x}`)
  }

  // The attachment sphere is fixed in the rig's local coordinates.
  const aminoAcid = new Vector3(0.3, 1.52, -0.2)
  const point = new Vector3()
  const positions = geometry.getAttribute("position")
  let gapSquared = Infinity
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i)
    gapSquared = Math.min(gapSquared, point.distanceToSquared(aminoAcid))
  }
  assert.ok(gapSquared < 0.17 ** 2, "the CCA end must reach inside the attached amino-acid sphere")
})

/**
 * GIVEN a signed sphere spanning negative and positive grid coordinates,
 * WHEN the mesher projects the lattice crossings,
 * THEN the sphere stays closed and outward facing within the radius and field budgets.
 */
test("surface nets project a signed sphere within a bounded field budget", async (t) => {
  const { meshImplicit } = await server.ssrLoadModule(`${scenes}/../three/implicit.ts`)
  let samples = 0
  const sphere = {
    min: [-0.51, -0.51, -0.51],
    max: [0.51, 0.51, 0.51],
    f(x, y, z) {
      samples++
      return Math.hypot(x, y, z) - 0.51
    },
  }
  const geometry = meshImplicit([sphere], { voxel: 0.08 })
  t.after(() => geometry.dispose())
  const { position, normal } = geometry.attributes
  geometry.computeBoundingBox()
  assert.ok(geometry.boundingBox.min.x < -0.5 && geometry.boundingBox.max.x > 0.5)
  const point = new Vector3()
  const direction = new Vector3()
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i)
    direction.fromBufferAttribute(normal, i)
    assert.ok(Math.abs(point.length() - 0.51) < 0.001)
    assert.ok(Math.abs(direction.length() - 1) < 1e-5)
    assert.ok(point.normalize().dot(direction) > 0.999)
  }
  const faces = geometry.index.array
  assert.ok(faces.length > 0)
  const triangle = new Triangle()
  const edges = new Map()
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = faces.subarray(i, i + 3)
    triangle.setFromAttributeAndIndices(position, a, b, c)
    assert.ok(triangle.getNormal(direction).dot(triangle.a) > 0, "face points outside")
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const edge = Math.min(u, v) * position.count + Math.max(u, v)
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
  }
  for (const count of edges.values()) assert.equal(count, 2, "two faces meet at each edge")
  // A padded radius of 0.71 spans at most 19 lattice points per axis.
  assert.ok(samples <= 19 ** 3 + 8 * position.count, `${samples} field evaluations`)
})

/**
 * GIVEN the unit mesh instanced along each message,
 * WHEN viewed and picked from opposite sides,
 * THEN its faces stay within 3% of a sphere on a budget of 200 triangles.
 */
test("message beads keep a round silhouette within the repeated mesh budget", async (t) => {
  const { beadGeometry } = await server.ssrLoadModule(`${scenes}/../three/helpers.ts`)
  const geometry = beadGeometry()
  const mesh = new Mesh(geometry, new MeshBasicMaterial())
  t.after(() => {
    geometry.dispose()
    mesh.material.dispose()
  })
  const {
    index,
    attributes: { position },
  } = geometry
  assert.ok(index.count / 3 <= 200)
  const center = new Vector3()
  const vertex = new Vector3()
  for (let i = 0; i < index.count; i += 3) {
    center.set(0, 0, 0)
    for (const offset of [0, 1, 2]) {
      center.add(vertex.fromBufferAttribute(position, index.getX(i + offset)))
    }
    center.divideScalar(3)
    assert.ok(center.length() > 0.97 && center.length() <= 1.000001)
  }
  const axis = new Vector3(1, 2, 3).normalize()
  const hits = [-1, 1].map((sign) => {
    const origin = axis.clone().multiplyScalar(2 * sign)
    const ray = new Raycaster(origin, axis.clone().multiplyScalar(-sign))
    const [hit] = ray.intersectObject(mesh, false)
    assert.ok(hit && Math.abs(hit.distance - 1) < 0.03)
    return hit.point
  })
  assert.ok(hits[0].distanceTo(hits[1]) > 1.94)
})

/**
 * GIVEN a thick shell painted the same amber on both sides,
 * WHEN its surface colors are baked,
 * THEN the concave lining is darker than the exterior without changing hue.
 */
test("surface relief separates the inner and outer walls without recoloring them", async (t) => {
  const { meshImplicit } = await server.ssrLoadModule(`${scenes}/../three/implicit.ts`)
  const shell = {
    min: [-1, -1, -1],
    max: [1, 1, 1],
    f: (x, y, z) => Math.abs(Math.hypot(x, y, z) - 0.8) - 0.2,
  }
  const geo = meshImplicit([shell], { voxel: 0.1, color: (_, out) => out.setRGB(0.8, 0.4, 0.1) })
  t.after(() => geo.dispose())
  const { position, color } = geo.attributes
  const point = new Vector3()
  const inner = []
  const outer = []
  for (let i = 0; i < position.count; i++) {
    const wall = point.fromBufferAttribute(position, i).length() < 0.8 ? inner : outer
    const red = color.getX(i)
    assert.ok(red >= 0.48 && red <= 0.88)
    assert.ok(Math.abs(red - 2 * color.getY(i)) < 1e-6)
    assert.ok(Math.abs(red - 8 * color.getZ(i)) < 1e-6)
    wall.push(red)
  }
  assert.ok(inner.length > 0 && outer.length > 0)
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length
  assert.ok(mean(inner) < 0.95 * mean(outer))
})

/**
 * GIVEN the shared 5′ cap dome factory,
 * WHEN two geometries are built,
 * THEN each call owns independent position storage and tapers on -X in local space.
 */
test("capDomeGeometry returns fresh tapered dome geometry with independent position buffers", async (t) => {
  const { capDomeGeometry } = await server.ssrLoadModule(`${scenes}/../three/helpers.ts`)
  let first
  let second
  t.after(() => {
    first?.dispose()
    second?.dispose()
  })

  first = capDomeGeometry()
  second = capDomeGeometry()
  assert.notEqual(first, second, "each call must return a fresh BufferGeometry instance")

  const posA = first.getAttribute("position")
  const posB = second.getAttribute("position")
  assert.notEqual(posA, posB, "position attributes must not be shared")
  assert.notEqual(posA.array, posB.array, "position typed arrays must not be shared")
  assert.notEqual(posA.array.buffer, posB.array.buffer, "backing ArrayBuffers must not be shared")

  for (const [label, pos] of [
    ["first", posA],
    ["second", posB],
  ]) {
    assert.ok(pos.count > 0, `${label} cap dome needs vertices`)
    let minX = Infinity
    let maxX = -Infinity
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      assert.ok(
        Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z),
        `${label} vertex ${i} must have finite coordinates`
      )
      if (x < minX) minX = x
      if (x > maxX) maxX = x
    }
    assert.ok(minX < 0 && maxX > 0, `${label} cap dome must span negative and positive X`)
    assert.ok(
      Math.abs(minX) < maxX,
      `${label} cap dome must taper shorter on -X (${minX}) than +X (${maxX})`
    )
  }
})

/**
 * GIVEN the shared beveled cutaway rim factory (`cutawayBevelRimGeometry`),
 * WHEN circular and elliptical cutaway rims are generated,
 * THEN every geometry has finite coordinates, strict manifold closure (every edge shared by
 *      exactly two oppositely-oriented half-edges), and outward triangle winding (positive volume).
 */
test("cutawayBevelRimGeometry produces a closed manifold outward-wound mesh", async (t) => {
  const { cutawayBevelRimGeometry } = await server.ssrLoadModule(`${scenes}/../three/helpers.ts`)
  const cases = [
    { name: "circular pore rim", opts: { outerRadiusX: 1.2, innerRadiusX: 0.85, depth: 0.2 } },
    {
      name: "elliptical envelope rim",
      opts: {
        outerRadiusX: 2.4,
        outerRadiusY: 1.6,
        innerRadiusX: 1.9,
        innerRadiusY: 1.1,
        depth: 0.24,
        bevel: 0.05,
        radialSegments: 32,
        bevelSegments: 3,
      },
    },
  ]

  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  const cross = new Vector3()

  for (const tc of cases) {
    const geo = cutawayBevelRimGeometry(tc.opts)
    t.after(() => geo.dispose())

    const pos = geo.getAttribute("position")
    const idx = geo.getIndex()
    assert.ok(pos && pos.count > 0, `${tc.name} needs vertices`)
    assert.ok(idx && idx.count > 0 && idx.count % 3 === 0, `${tc.name} needs triangle index`)

    for (let i = 0; i < pos.count; i++) {
      assert.ok(
        Number.isFinite(pos.getX(i)) &&
          Number.isFinite(pos.getY(i)) &&
          Number.isFinite(pos.getZ(i)),
        `${tc.name} vertex ${i} non-finite`
      )
    }

    const halfEdges = new Map()
    const undirected = new Map()
    let signedVolume = 0

    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i)
      const i1 = idx.getX(i + 1)
      const i2 = idx.getX(i + 2)
      for (const [u, v] of [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ]) {
        const dirKey = `${u}->${v}`
        halfEdges.set(dirKey, (halfEdges.get(dirKey) ?? 0) + 1)
        const undKey = u < v ? `${u}-${v}` : `${v}-${u}`
        undirected.set(undKey, (undirected.get(undKey) ?? 0) + 1)
      }

      a.fromBufferAttribute(pos, i0)
      b.fromBufferAttribute(pos, i1)
      c.fromBufferAttribute(pos, i2)
      signedVolume += a.dot(cross.crossVectors(b, c)) / 6

      ab.subVectors(b, a)
      ac.subVectors(c, a)
      assert.ok(cross.crossVectors(ab, ac).lengthSq() > 1e-12, `${tc.name} degenerate triangle`)
    }

    for (const [edge, count] of undirected) {
      assert.equal(count, 2, `${tc.name} edge ${edge} expected 2 adjacent faces, got ${count}`)
    }
    for (const [dirKey, count] of halfEdges) {
      assert.equal(count, 1, `${tc.name} directed half-edge ${dirKey} duplicated (${count})`)
      const [u, v] = dirKey.split("->")
      assert.equal(
        halfEdges.get(`${v}->${u}`),
        1,
        `${tc.name} half-edge ${dirKey} missing opposing twin`
      )
    }
    assert.ok(
      signedVolume > 0,
      `${tc.name} expected positive outward signed volume, got ${signedVolume}`
    )
  }
})
