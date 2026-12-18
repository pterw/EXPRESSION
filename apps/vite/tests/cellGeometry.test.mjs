import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let cell, parts, geometry
let er
let cellMaterials
let helpers

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  cell = await server.ssrLoadModule(`${expr}/scenes/cellBuild.ts`)
  parts = await server.ssrLoadModule(`${expr}/scenes/cellParts.ts`)
  er = await server.ssrLoadModule(`${expr}/scenes/cellEr.ts`)
  cellMaterials = await server.ssrLoadModule(`${expr}/scenes/cellMaterials.ts`)
  helpers = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
})

after(() => {
  if (geometry) helpers.disposeResources(geometry)
  return server?.close()
})

function makeMaterials() {
  const sampleProfile = {
    frequency: 4.5,
    colourAmount: 0.08,
    roughnessAmount: 0.1,
    bumpHeight: 0.01,
  }
  return cellMaterials.createCellMaterials({
    maxAnisotropy: 4,
    wedge: { gapStart: 0.02, gapLength: Math.PI / 2 - 0.04 },
    finish: {
      cellShell: sampleProfile,
      nucleus: sampleProfile,
      nucleolus: sampleProfile,
      er: sampleProfile,
      golgi: sampleProfile,
      mito: [sampleProfile, sampleProfile, sampleProfile],
      mitoInner: [sampleProfile, sampleProfile, sampleProfile],
      featured: sampleProfile,
    },
    mitoCount: 3,
    mitoClip: [[], [], []],
    lysosomeCount: 2,
    peroxisomeCount: 2,
    uViewMix: { value: 0 },
    uCytoGrow: { value: 1 },
  })
}
/**
 * Given Ch0 cell materials constructed with live presets and Fresnel rims,
 * When comparing plasma membrane, cutaway rim, inner wall, nuclear envelope, chromatin, ER/SER, Golgi, mitochondria, and featured ribosome,
 * Then roughness profiles and shader cache keys differ clearly across biological roles.
 */
test("Ch0 materials differentiate organelle roughness and shader extension keys", () => {
  const mats = makeMaterials()
  try {
    const classRoughness = [
      mats.memOuter.roughness,
      mats.memRim.roughness,
      mats.memInner.roughness,
      mats.nucleus.roughness,
      mats.chromatin.roughness,
      mats.er.roughness,
      mats.ser.roughness,
      mats.golgi.roughness,
      mats.mitoOuter[0].roughness,
      mats.mitoInner[0].roughness,
      mats.featured.roughness,
    ]
    const spread = Math.max(...classRoughness) - Math.min(...classRoughness)
    assert.ok(spread >= 0.35, `expected biological roughness spread >= 0.35, got ${spread}`)

    // Structural contrasts between coupled membrane/organelle pairs
    assert.ok(
      mats.memInner.roughness > mats.memOuter.roughness,
      "velvety inner leaflet must stay rougher than phospholipid exterior"
    )
    assert.ok(
      mats.memRim.roughness < mats.memOuter.roughness,
      "cutaway bevel rim must stay crisper than outer cell shell"
    )
    assert.ok(
      mats.ser.roughness < mats.er.roughness,
      "smooth ER must retain sleeker specular roughness than rough ER"
    )
    assert.ok(
      mats.mitoInner[0].roughness > mats.mitoOuter[0].roughness,
      "cristae inner wall must stay matter than outer mitochondrial capsule"
    )
    assert.notEqual(
      mats.nucleus.roughness,
      mats.chromatin.roughness,
      "nuclear envelope and chromatin must not share identical roughness"
    )
    assert.notEqual(
      mats.memOuter.roughness,
      mats.golgi.roughness,
      "plasma membrane and Golgi stack must use distinct surface roughness"
    )

    // Distinct shader cache keys confirm separate material extension composition
    const memKey = mats.memOuter.customProgramCacheKey()
    const erKey = mats.er.customProgramCacheKey()
    const chromaKey = mats.chromatin.customProgramCacheKey()
    const mitoInnerKey = mats.mitoInner[0].customProgramCacheKey()
    assert.notEqual(memKey, erKey)
    assert.notEqual(memKey, chromaKey)
    assert.notEqual(erKey, mitoInnerKey)
    assert.ok(mats.memRim.customProgramCacheKey().includes("xpFresnel"))
  } finally {
    helpers.disposeResources(mats)
  }
})

test("Cell meshes neither cast nor receive projected shadows", () => {
  const roles = Object.keys(cellMaterials.CELL_SHADOW_RULES)
  for (const role of ["memRim", "memWhole", "nucleus", "mitoMatrix", "lyso", "lysoCore", "ribo"])
    assert.ok(roles.includes(role), role)
  for (const role of roles)
    assert.deepEqual(
      cellMaterials.cellShadowProps(role),
      { castShadow: false, receiveShadow: false },
      role
    )
})

test("applyCellViewFade clears depthWrite during Cutaway <-> Translucent transitions and restores it at t=0", (t) => {
  const m = makeMaterials()
  t.after(() => helpers.disposeResources(m))
  cellMaterials.applyCellViewFade(m, 0)
  for (const shell of [...m.lyso, m.lysoBud]) {
    assert.equal(shell.transparent, true)
    assert.equal(shell.depthWrite, false)
    assert.equal(shell.opacity, 0.54)
  }
  assert.equal(m.lysoCore.transparent, false)
  const steps = [0, 0.0049, 0.005, 0.0051, 0.25, 0.26, 0.33, 0.425, 0.5, 1]
  for (const v of [...steps, ...steps.reverse()]) {
    cellMaterials.applyCellViewFade(m, v)
    for (const [material, midpoint] of [
      [m.memInner, 0.26],
      [m.memRim, 0.33],
      [m.memOuter, 0.425],
    ]) {
      assert.equal(material.depthWrite, v <= 0.005)
      if (v === 0 || v === 1) assert.equal(material.opacity, 1 - v)
      if (v === midpoint) assert.ok(Math.abs(material.opacity - 0.5) < 1e-6)
    }
    assert.equal(m.memWhole.depthWrite, false)
    assert.equal(m.memWhole.opacity, 0.34)
  }
})

test("mitoInnerMembrane builds folded cristae baffles over a darker distinct matrix core", (t) => {
  const m = makeMaterials()
  t.after(() => helpers.disposeResources(m))
  geometry ??= cell.buildCell()
  let triangles = geometry.ser.index.count / 3
  const luma = new THREE.Vector3(0.2126, 0.7152, 0.0722)
  for (const [i, { inner, matrix, planes }] of geometry.mito.entries()) {
    assert.ok(matrix?.attributes.position.count > 0 && inner.attributes.position.count > 0)
    assert.equal(planes.length, 2)
    assert.equal(m.mitoInner[i].emissiveIntensity, 0)
    const options = cell.mitoOptions(i)
    const scale = new THREE.Vector3(...options.scale)
    const a = new THREE.Vector3(),
      b = new THREE.Vector3()
    for (const mesh of [inner, matrix]) {
      triangles += mesh.index.count / 3
      const pos = mesh.attributes.position
      for (let j = 0; j < pos.count; j++) {
        a.fromBufferAttribute(pos, j)
        assert.ok(
          planes.some((plane) => plane.distanceToPoint(a) >= 0),
          "cut plane would open the folded surface"
        )
        a.divide(scale)
        helpers.shellPoint(
          options,
          Math.atan2(a.z, a.x),
          Math.acos(a.y / a.length()),
          cell.MITO_OUTER_IN,
          b
        )
        assert.ok(a.length() < b.divide(scale).length(), "inner tissue outside capsule")
      }
    }
    const colors = inner.attributes.color
    let sum = 0
    for (let j = 0; j < colors.count; j++) sum += a.fromBufferAttribute(colors, j).dot(luma)
    assert.ok(sum / colors.count > luma.dot(a.fromArray(m.mitoMatrix[i].color.toArray())))
    // A longitudinal ray through the cavity should alternately enter and leave six folds.
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    t.after(() => mat.dispose())
    const azimuth = options.gapStart + options.gapLength / 2
    const ray = new THREE.Raycaster(
      new THREE.Vector3(-0.05 * Math.cos(azimuth), -0.48, -0.05 * Math.sin(azimuth)),
      new THREE.Vector3(0, 1, 0),
      0,
      0.96
    )
    assert.equal(ray.intersectObject(new THREE.Mesh(inner, mat)).length, 12)
    assert.equal(ray.intersectObject(new THREE.Mesh(matrix, mat)).length, 0)
  }
  // Leave 300k triangles for the rest of the cell. The browser checks the full 650k ceiling.
  assert.ok(triangles <= 350000)
})

test("rough ER terraces taper and smooth ER branches into distinct depth bands from the sheet", () => {
  const layers = er.ER_LAYERS
  assert.ok(layers.slice(1).every((l, i) => l.H < layers[i].H))
  const thickness = [0.13, 0.88].map((u) => er.erProfile(u, 0.5))
  assert.ok(Math.abs(thickness[0] - thickness[1]) > 0.08)
  geometry ??= cell.buildCell()
  const pts = geometry.ser.attributes.position
  const root = new THREE.Vector3(),
    point = new THREE.Vector3()
  const reached = new Set()
  // UV charts share positions but have separate indices at their borders.
  const welded = new Map()
  const ids = []
  let near = 0,
    far = 0,
    dist = Infinity
  for (let j = 0; j < pts.count; j++) {
    point.fromBufferAttribute(pts, j)
    const key = point.toArray().join()
    if (!welded.has(key)) welded.set(key, j)
    ids.push(welded.get(key))
    const r = Math.hypot(point.x, point.z)
    if (r > 2.38 && r < 2.53) near++
    if (r > 2.74) far++
    if (r < 2.32)
      for (let k = 1; k < 20; k++) {
        er.erMid(1 - 0.04 / er.ER_Q, k / 20, root)
        dist = Math.min(dist, root.distanceTo(point))
        if (root.distanceTo(point) <= 0.04) reached.add(ids[j])
      }
  }
  // Start at the sheet margin and follow the actual triangle edges.
  const edges = Array.from({ length: pts.count }, () => [])
  const indices = geometry.ser.index.array.map((i) => ids[i])
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.subarray(i, i + 3)
    edges[a].push(b, c)
    edges[b].push(a, c)
    edges[c].push(a, b)
  }

  for (const i of reached) for (const j of edges[i]) reached.add(j)
  assert.ok(
    indices.every((i) => reached.has(i)),
    "detached smooth ER"
  )
  assert.ok(dist <= 0.04, `sheet gap ${dist}`)
  assert.ok(near > 100 && far > 100, `depth samples ${near}, ${far}`)
})

test("the ER track clamps to distinct inner and outer cisternae", () => {
  // These local-space anchors are the two authored ends of the track.
  // Copy scalars immediately because erPath reuses its sample object.
  const cases = [
    { u: -0.2, radius: 1.56, angle: 1.75 },
    { u: 0, radius: 1.56, angle: 1.75 },
    { u: 1, radius: 2.26, angle: 1.95 },
    { u: 1.2, radius: 2.26, angle: 1.95 },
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
 * Given the final textured Golgi mesh, weld the split UVs before checking
 * closed sacs. Each through-pore reduces the Euler characteristic by two.
 */
test("one Golgi stack has sealed, bowed sheets and fenestrated trans margins", (t) => {
  const { geo, budLysosome, budCenters } = parts.buildGolgi()
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  const mesh = new THREE.Mesh(geo, material)
  t.after(() => {
    geo.dispose()
    material.dispose()
  })

  // Stay off the voxel grid lines to avoid hitting two triangles at one crossing.
  const ray = new THREE.Raycaster(
    new THREE.Vector3(0, -1.2, 0.007),
    new THREE.Vector3(0, 1, 0),
    0,
    3
  )
  const crossings = (x) => {
    ray.ray.origin.x = x
    return ray.intersectObject(mesh, false).map((hit) => hit.point.y)
  }
  assert.equal(crossings(1.02).length, 0, "stray lateral stack")
  const center = crossings(0.003)
  assert.equal(center.length, 12)
  const tips = [-0.255, 0.255].map(crossings)
  for (const tip of tips) assert.equal(tip.length, 12, "a clear inner disk on every sac")
  const shoulder = crossings(0.32)
  assert.ok(shoulder.length >= 6)
  const mid = (hits, i) => (hits[i] + hits[i + 1]) / 2
  for (let i = 0; i < 12; i += 2) {
    assert.ok(center[i + 1] - center[i] >= 2 * 1.35 * parts.GOLGI_VOXEL - 0.001, "collapsed center")
  }
  for (const tip of tips) {
    for (let i = 0; i < 6; i += 2) {
      assert.ok(mid(center, i) - mid(tip, i) > 0.03, "both ends curl toward the small cis face")
    }
    assert.ok(Math.abs(mid(center, 10) - mid(tip, 10)) < 0.04, "the trans face opens out")
  }
  // A side view must see daylight through the fringe with membrane on
  // all four sides. Face-on holes alone cannot create this silhouette.
  const side = (x, y) => {
    const beam = new THREE.Raycaster(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1))
    return beam.intersectObject(mesh, false).length > 0
  }
  assert.equal(side(-0.065, 0.5), false)
  for (const [x, y] of [
    [-0.125, 0.5],
    [-0.005, 0.5],
    [-0.065, 0.44],
    [-0.065, 0.555],
  ]) {
    assert.ok(side(x, y), "open arch on the trans margin")
  }
  assert.ok(shoulder[1] - shoulder[0] > 1.25 * (center[1] - center[0]), "dilated margin")
  assert.ok(budCenters.length >= 10 && budCenters.length <= 20)
  assert.ok(budCenters.includes(budLysosome.pos))
  assert.ok(budLysosome.pos.y > center[9], "bud sits beyond the penultimate sac")
  assert.equal(budLysosome.r, 0.095)
  assert.ok(Math.abs(geo.boundingSphere.radius - 1.12403541) < 1e-6)

  const position = geo.getAttribute("position")
  // Every edge of the welded surface, including the lips of the pores,
  // must have paired faces. A cut shell leaves single-sided boundary edges.
  const weld = new Map()
  const vertices = []
  const ids = []
  for (let i = 0; i < position.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(position, i)
    const key = point.toArray().join()
    if (!weld.has(key)) {
      weld.set(key, vertices.length)
      vertices.push(point)
    }
    ids.push(weld.get(key))
  }
  const edges = new Map()
  const index = geo.index.array
  for (let i = 0; i < index.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = ids[index[i + j]],
        b = ids[index[i + ((j + 1) % 3)]]
      const edge = Math.min(a, b) * weld.size + Math.max(a, b)
      const sign = Math.sign(a - b)
      if (!edges.has(edge)) edges.set(edge, sign)
      else {
        assert.equal(edges.get(edge), -sign, "multiply shared edge or inconsistent winding")
        edges.set(edge, 0)
      }
    }
  }
  for (const n of edges.values()) assert.equal(n, 0, "open Golgi membrane")
  // Every connected component must span the axis of the same stack.
  const neighbors = Array.from({ length: weld.size }, () => [])
  for (const key of edges.keys()) {
    const u = Math.floor(key / weld.size),
      v = key % weld.size
    neighbors[u].push(v)
    neighbors[v].push(u)
  }
  const seen = new Set()
  const layers = []
  for (let i = 0; i < weld.size; i++) {
    if (seen.has(i)) continue
    const sheet = new Set([i])
    let links = 0,
      budDistance = Infinity,
      y = Infinity,
      low = Infinity,
      radius = 0
    for (const id of sheet) {
      seen.add(id)
      const point = vertices[id]
      if (Math.hypot(point.x, point.z) < 0.04) y = Math.min(y, point.y)
      low = Math.min(low, point.y)
      budDistance = Math.min(budDistance, point.distanceTo(budLysosome.pos))
      radius = Math.max(radius, Math.abs(point.x))
      links += neighbors[id].length
      assert.ok(geo.boundingSphere.containsPoint(point))
      for (const j of neighbors[id]) sheet.add(j)
    }
    assert.ok(Number.isFinite(y), "detached fragment")
    layers.push({ y, low, radius, budDistance, pores: 1 - (sheet.size - links / 6) / 2 })
  }
  layers.sort((a, b) => a.y - b.y)
  assert.equal(layers.length, 6)
  // Textbook polarity: each sac's tips dip toward the cis face, and every sac toward trans dips
  // clearly less than the one before it (cupped cis cisternae, a nearly flat trans face).
  const dip = layers.map((l) => l.y - l.low)
  for (let i = 1; i < 6; i++) {
    assert.ok(dip[i] < dip[i - 1] - 0.005, `sac ${i} must be flatter than sac ${i - 1}: ${dip}`)
  }
  assert.ok(layers[5].budDistance < budLysosome.r, "pickable bud meets the outermost sac")
  assert.deepEqual(
    layers.slice(0, 3).map((l) => l.pores),
    [0, 0, 0]
  )
  assert.ok(layers[3].pores > 0 && layers[4].pores > 0 && layers[5].pores >= 3)
  assert.ok(layers[0].radius < 0.9 * layers[2].radius)
  assert.ok(layers[5].radius > layers[2].radius)
  for (const bud of budCenters) {
    const distance = vertices.reduce((d, v) => Math.min(d, v.distanceTo(bud)), Infinity)
    assert.ok(distance > 0.03 && distance < 0.105, "bud must sit inside a bulb on the same surface")
  }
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
