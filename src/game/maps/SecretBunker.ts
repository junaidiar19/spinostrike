import * as THREE from 'three'
import type { PhysicsWorld } from '../core/Physics'
import { TextureGenerator } from './TextureGenerator'

export interface BunkerSpot {
  x: number
  z: number
}

interface BuildContext {
  group: THREE.Group
  collidableMeshes: THREE.Object3D[]
  physics: PhysicsWorld
  ctSpawn: THREE.Vector3
  tSpawn: THREE.Vector3
  mapBounds: { x: number; z: number }
}

// Outer footprint of one bunker (long axis = Z)
const W = 8.8
const L = 16
const H = 3
const T = 0.3
const SLIT_Y0 = 1.2
const SLIT_Y1 = 1.8
const SLIT_W = 1.4

let wallMat: THREE.MeshStandardMaterial | null = null
let glowMat: THREE.MeshBasicMaterial | null = null

function getMats() {
  if (!wallMat) {
    wallMat = new THREE.MeshStandardMaterial({
      map: TextureGenerator.createContainerTexture('#c2410c'),
      roughness: 0.6,
      metalness: 0.4,
      side: THREE.DoubleSide
    })
  }
  if (!glowMat) {
    glowMat = new THREE.MeshBasicMaterial({ color: 0x22ff88 })
  }
  return { wallMat, glowMat }
}

/** Is a (margin-expanded) footprint centered at x,z free of any ground-level obstacle? */
function isFootprintFree(x: number, z: number, ctx: BuildContext, margin = 3): boolean {
  const foot = new THREE.Box3(
    new THREE.Vector3(x - W / 2 - margin, 0.2, z - L / 2 - margin),
    new THREE.Vector3(x + W / 2 + margin, H + 0.3, z + L / 2 + margin)
  )
  for (const obj of ctx.collidableMeshes) {
    if (!(obj instanceof THREE.Mesh)) continue
    const box = new THREE.Box3().setFromObject(obj)
    if (box.max.y <= 0.3 || box.min.y > H + 0.3) continue
    if (box.intersectsBox(foot)) return false
  }
  return true
}

/**
 * Procedurally places up to three hollow "secret" container bunkers on free ground
 * (CT side, middle, T side) and returns their centers (used for the minimap).
 * Each bunker has: gun slits on the long walls and rear wall, an open 2m door on the
 * north end marked by a glowing green frame + sign, and a roof beacon so it is easy to spot.
 */
export function buildSecretBunkers(ctx: BuildContext): BunkerSpot[] {
  const zonesDefs = [
    { name: 'ct', zMin: 38, zMax: 72, sign: 1 },
    { name: 'mid', zMin: -14, zMax: 14, sign: 1 },
    { name: 't', zMin: -72, zMax: -38, sign: -1 }
  ]
  const maxX = ctx.mapBounds.x - 14
  const maxZ = ctx.mapBounds.z - 14
  const spots: BunkerSpot[] = []

  zonesDefs.forEach((zone, zi) => {
    // Candidate X positions: alternate sides, scan outwards. Stagger sides per zone.
    const xs: number[] = []
    for (let d = 0; d <= maxX; d += 6) {
      if (zi % 2 === 0) xs.push(d, -d)
      else xs.push(-d, d)
    }
    const zs: number[] = []
    for (let z = zone.zMin; z <= zone.zMax; z += 6) zs.push(z)
    // Prefer z closest to the zone centre
    const zc = (zone.zMin + zone.zMax) / 2
    zs.sort((a, b) => Math.abs(a - zc) - Math.abs(b - zc))

    for (const z of zs) {
      if (Math.abs(z) > maxZ) continue
      for (const x of xs) {
        if (x === 0 && zone.name === 'mid') continue
        if (Math.abs(x) < 14) continue // keep central lanes clear
        const p = new THREE.Vector3(x, 0, z)
        if (p.distanceTo(new THREE.Vector3(ctx.ctSpawn.x, 0, ctx.ctSpawn.z)) < 30) continue
        if (p.distanceTo(new THREE.Vector3(ctx.tSpawn.x, 0, ctx.tSpawn.z)) < 30) continue
        if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 30)) continue
        if (!isFootprintFree(x, z, ctx)) continue
        buildBunker(x, z, ctx)
        spots.push({ x, z })
        return
      }
    }
  })

  return spots
}

function buildBunker(cx: number, cz: number, ctx: BuildContext) {
  const { wallMat: mat, glowMat: glow } = getMats()
  const { group, collidableMeshes, physics } = ctx

  const solid = (x: number, y0: number, y1: number, z: number, w: number, d: number) => {
    if (y1 - y0 < 0.01 || w < 0.01 || d < 0.01) return
    const h = y1 - y0
    const y = (y0 + y1) / 2
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    collidableMeshes.push(mesh)
    physics.createBox(x, y, z, w / 2, h / 2, d / 2, true)
  }

  type Opening = [number, number, number, number] // [center, width, y0, y1]

  const wallAlongZ = (x: number, openings: Opening[]) => {
    const zMin = cz - L / 2
    const zMax = cz + L / 2
    let cursor = zMin
    for (const [c, w, y0, y1] of [...openings].sort((a, b) => a[0] - b[0])) {
      solid(x, 0, H, (cursor + (c - w / 2)) / 2, T, c - w / 2 - cursor)
      solid(x, 0, y0, c, T, w)
      solid(x, y1, H, c, T, w)
      cursor = c + w / 2
    }
    solid(x, 0, H, (cursor + zMax) / 2, T, zMax - cursor)
  }

  const wallAlongX = (z: number, openings: Opening[]) => {
    const xMin = cx - (W - 2 * T) / 2
    const xMax = cx + (W - 2 * T) / 2
    let cursor = xMin
    for (const [c, w, y0, y1] of [...openings].sort((a, b) => a[0] - b[0])) {
      solid((cursor + (c - w / 2)) / 2, 0, H, z, c - w / 2 - cursor, T)
      solid(c, 0, y0, z, w, T)
      solid(c, y1, H, z, w, T)
      cursor = c + w / 2
    }
    solid((cursor + xMax) / 2, 0, H, z, xMax - cursor, T)
  }

  const slitsZ: Opening[] = [-5.5, -2, 1.5, 5].map((o) => [cz + o, SLIT_W, SLIT_Y0, SLIT_Y1] as Opening)

  solid(cx, H - T, H, cz, W, L) // roof
  wallAlongZ(cx - (W - T) / 2, slitsZ)
  wallAlongZ(cx + (W - T) / 2, slitsZ)
  wallAlongX(cz + (L - T) / 2, [
    [cx - 2, SLIT_W, SLIT_Y0, SLIT_Y1],
    [cx + 2, SLIT_W, SLIT_Y0, SLIT_Y1]
  ])
  wallAlongX(cz - (L - T) / 2, [[cx, 2.0, 0, 2.4]]) // open, clearly visible door

  // --- Visibility aids (non-collidable) ---
  const frontZ = cz - L / 2 - 0.05
  const addGlow = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glow)
    m.position.set(x, y, z)
    group.add(m)
  }
  // Glowing green door frame
  addGlow(cx - 1.1, 1.2, frontZ, 0.15, 2.4, 0.15)
  addGlow(cx + 1.1, 1.2, frontZ, 0.15, 2.4, 0.15)
  addGlow(cx, 2.45, frontZ, 2.35, 0.15, 0.15)
  // Roof beacon strip + mast
  addGlow(cx, H + 0.08, cz, W - 0.6, 0.12, 0.3)
  addGlow(cx, H + 1.4, cz - L / 2 + 1, 0.25, 2.6, 0.25)

  const makeSign = (x: number, y: number, z: number, w: number, h: number, rotY: number, title: string, sub: string) => {
    const tex = TextureGenerator.createSignTexture(title, sub, { theme: 'military', arrow: 'none' })
    const sm = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
    )
    sm.position.set(x, y, z)
    sm.rotation.y = rotY
    sm.userData.isSign = true
    group.add(sm)
    collidableMeshes.push(sm)
  }
  // Outside sign above the door (faces north / outside); inside plaque on rear wall
  makeSign(cx, 2.85, frontZ - 0.02, 4.2, 0.55, Math.PI, 'POS PENGINTAIAN RAHASIA', 'MASUK DI SINI ▼')
  makeSign(cx, 2.45, cz + L / 2 - T - 0.05, 6, 0.8, Math.PI, 'RUANG RAHASIA KONTAINER', 'POS PENGINTAIAN - LUBANG BIDIK')
}
