import type { Vector3 } from "three"
import { smoothstep, type BlobOptions } from "../three/helpers"

/** Domain rest positions (enzyme space) and the direction each one arrives from. */
export const DOMAINS: { pos: [number, number, number]; from: [number, number, number] }[] = [
  { pos: [0.1, 0.15, -0.95], from: [0, 0.4, -3.2] }, // core
  { pos: [-0.1, -1.3, 0.12], from: [0, -2.8, 0.6] }, // jaw
  { pos: [1.2, 1.3, -0.9], from: [2.4, 2.4, -0.6] }, // stalk
  { pos: [-1.1, 1.15, -0.55], from: [-2.6, 2.2, -0.2] }, // upper lobe
  { pos: [0.34, 0.24, 0.94], from: [0.3, 1.4, 3.2] }, // clamp (closes last, anchored into jaw & upper core; clears left RNA mouth)
]

/** Rest ellipsoid half-extents of each domain blob (same order as DOMAINS). */
export const DOMAIN_SCALE: [number, number, number][] = [
  [1.6, 1.35, 1.05], // core
  [1.35, 0.5, 0.8], // jaw
  [0.55, 0.7, 0.5], // stalk
  [0.55, 0.5, 0.55], // upper lobe
  [1.04, 1.0, 0.48], // clamp
]

/** Sub-ellipsoids of the hinged Pol II clamp in enzyme space (shield + crown arch + jaw bridge). */
export const CLAMP_SUBS: { pos: [number, number, number]; scale: [number, number, number] }[] = [
  { pos: DOMAINS[4].pos, scale: [1.04, 1.0, 0.48] },
  {
    pos: [DOMAINS[4].pos[0] + 0.06, DOMAINS[4].pos[1] + 0.98, DOMAINS[4].pos[2] - 0.8],
    scale: [0.72, 0.3, 0.9],
  },
  {
    pos: [DOMAINS[4].pos[0] - 0.2, DOMAINS[4].pos[1] - 1.18, DOMAINS[4].pos[2] - 0.48],
    scale: [0.8, 0.38, 0.62],
  },
]

/** Fine creases + broad lobes; no scattered bumps. */
const crease = (n: Vector3, f = 1) =>
  1 - 0.03 * f * Math.pow(Math.abs(Math.sin(n.x * 3.1 + n.y * 1.9 + n.z * 2.4)), 8)

/** Pol II domain blobs (same order as DOMAINS). Shared by the assembling meshes and the fused unit. */
export const DOMAIN_BLOBS: BlobOptions[] = [
  {
    // Core: one cohesive asymmetric body with an open DNA cleft on its front face.
    detail: 14,
    scale: [1.6, 1.35, 1.05],
    amp: 0.11,
    freq: 1.7,
    seed: 11,
    cavity: 1.9,
    shape: (n) => {
      const groove = smoothstep(0.05, 0.75, n.z) * (1 - smoothstep(0.25, 0.75, Math.abs(n.y + 0.1)))
      return (1 - 0.5 * groove) * crease(n)
    },
  },
  {
    detail: 10,
    scale: [1.35, 0.5, 0.8],
    amp: 0.12,
    freq: 2,
    seed: 12,
    cavity: 1.6,
    shape: (n) => crease(n, 0.8),
  },
  { detail: 8, scale: [0.55, 0.7, 0.5], amp: 0.14, freq: 2.4, seed: 14, cavity: 1.6 },
  { detail: 8, scale: [0.55, 0.5, 0.55], amp: 0.16, freq: 2.5, seed: 15, cavity: 1.6 },
  {
    detail: 12,
    scale: [1.04, 1.0, 0.48],
    amp: 0.11,
    freq: 2.0,
    seed: 13,
    cavity: 1.7,
    // Hollow the posterior midline slightly so the front shield clears the open DNA bubble.
    shape: (n) => {
      const back = smoothstep(0.05, 0.8, -n.z)
      const cleftHollow = back * (1 - smoothstep(0.2, 0.58, Math.abs(n.y)))
      return (1 - 0.14 * cleftHollow) * crease(n)
    },
  },
]

export const CLAMP_CROWN_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.72, 0.3, 0.9],
  amp: 0.08,
  freq: 2.2,
  seed: 31,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
export const CLAMP_JAW_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.8, 0.38, 0.62],
  amp: 0.08,
  freq: 2.1,
  seed: 37,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
export const CLAMP_CROWN_OFF: [number, number, number] = [0.06, 0.98, -0.8]
export const CLAMP_JAW_OFF: [number, number, number] = [-0.2, -1.18, -0.48]
