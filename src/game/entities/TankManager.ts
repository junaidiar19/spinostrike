import * as THREE from 'three'
import { Tank } from './Tank'
import { audioManager } from '../core/AudioManager'
import { useGameStore } from '../../stores/useGameStore'
import { useRoomStore } from '../../stores/useRoomStore'
import type { BulletManager } from '../weapons/BulletManager'
import type { Player } from './Player'
import type { Bot } from './Bot'
import type { MapId } from '../../types/game.types'

export class TankManager {
  private scene: THREE.Scene
  private bulletManager: BulletManager
  public tanks: Tank[] = []
  public collidableMeshes: THREE.Object3D[] = []
  private interactionCooldown: number = 0

  constructor(scene: THREE.Scene, bulletManager: BulletManager) {
    this.scene = scene
    this.bulletManager = bulletManager
  }

  public spawnTanksForMap(mapId: MapId, mapBounds: { x: number; z: number } = { x: 116, z: 116 }) {
    this.cleanup()

    const spawnPoints: { pos: THREE.Vector3; yaw: number }[] = []

    switch (mapId) {
      case 'dust_arena':
        spawnPoints.push({ pos: new THREE.Vector3(6, 0, 92), yaw: Math.PI })     // CT Base Tank
        spawnPoints.push({ pos: new THREE.Vector3(-6, 0, -92), yaw: 0 })         // T Base Tank
        spawnPoints.push({ pos: new THREE.Vector3(0, 0, 0), yaw: Math.PI / 2 })  // Mid Tank
        break
      case 'warehouse':
        spawnPoints.push({ pos: new THREE.Vector3(6, 0, 88), yaw: Math.PI })     // CT Dock Tank
        spawnPoints.push({ pos: new THREE.Vector3(-6, 0, -88), yaw: 0 })         // T Dock Tank
        spawnPoints.push({ pos: new THREE.Vector3(-16, 0, 0), yaw: Math.PI / 2 }) // Main Floor Tank
        break
      case 'arctic_outpost':
        spawnPoints.push({ pos: new THREE.Vector3(6, 0, 92), yaw: Math.PI })     // CT Base Tank
        spawnPoints.push({ pos: new THREE.Vector3(-6, 0, -92), yaw: 0 })         // T Base Tank
        spawnPoints.push({ pos: new THREE.Vector3(64, 0, 36), yaw: 0 })          // Helipad Tank
        break
      case 'italian_villa':
        spawnPoints.push({ pos: new THREE.Vector3(6, 0, 92), yaw: Math.PI })     // CT Gate Tank
        spawnPoints.push({ pos: new THREE.Vector3(-6, 0, -92), yaw: 0 })         // T Gate Tank
        spawnPoints.push({ pos: new THREE.Vector3(18, 0, 0), yaw: 0 })           // Piazza Tank
        break
      case 'cargo_harbor':
        spawnPoints.push({ pos: new THREE.Vector3(6, 0, 92), yaw: Math.PI })     // CT Wharf Tank
        spawnPoints.push({ pos: new THREE.Vector3(-6, 0, -92), yaw: 0 })         // T Wharf Tank
        spawnPoints.push({ pos: new THREE.Vector3(-14, 0, 0), yaw: -Math.PI / 2 }) // Crane Pier Tank
        break
    }

    spawnPoints.forEach((sp) => {
      const tank = new Tank(sp.pos, sp.yaw, this.bulletManager)
      tank.mapBounds = { ...mapBounds }
      this.tanks.push(tank)
      this.scene.add(tank.mesh)
      // Push actual THREE.Mesh collider so Player, Bot, and other Tanks collide solidly with it
      this.collidableMeshes.push(tank.hullColliderMesh)
    })
  }

  private resolveTankBotCollisions(tank: Tank, bots: Bot[]) {
    if (tank.isDestroyed) return

    const cosY = Math.cos(tank.hullYaw)
    const sinY = Math.sin(tank.hullYaw)
    const halfW = 2.25
    const halfL = 3.55
    const store = useGameStore.getState()
    const myTeam = useRoomStore.getState().myTeam
    const myPlayer = store.scoreboard.find((p) => p.id === 'player-1')
    const myName = myPlayer?.name || 'Striker (You)'

    for (const bot of bots) {
      if (bot.isDead) continue
      // Ignore vertical mismatch if bot were ever elevated above tank
      if (Math.abs(bot.position.y - tank.position.y) > 2.5) continue

      // Transform bot position into tank local coordinates
      const dx = bot.position.x - tank.position.x
      const dz = bot.position.z - tank.position.z
      const localX = dx * cosY - dz * sinY
      const localZ = dx * sinY + dz * cosY

      if (Math.abs(localX) < halfW && Math.abs(localZ) < halfL) {
        // High-speed ramming by occupied tank eliminates enemy bots!
        if (tank.isOccupied && bot.team !== myTeam && Math.abs(tank.speed) >= 5.0) {
          bot.onTakeDamage(220, false, {
            id: 'player-1',
            name: myName,
            team: myTeam,
            weaponName: 'TANK RAM'
          })
          audioManager.playHitmarker(true)
          store.triggerHitmarker(true)
          continue
        }

        // Otherwise push bot cleanly outside tank chassis along nearest face
        const penX = halfW - Math.abs(localX)
        const penZ = halfL - Math.abs(localZ)
        let pushLocalX = 0
        let pushLocalZ = 0
        if (penX < penZ) {
          pushLocalX = localX >= 0 ? penX + 0.15 : -(penX + 0.15)
        } else {
          pushLocalZ = localZ >= 0 ? penZ + 0.15 : -(penZ + 0.15)
        }

        const worldPushX = pushLocalX * cosY + pushLocalZ * sinY
        const worldPushZ = -pushLocalX * sinY + pushLocalZ * cosY
        bot.position.x += worldPushX
        bot.position.z += worldPushZ
        bot.mesh.position.copy(bot.position)
      }
    }
  }

  public update(
    dt: number,
    player: Player,
    camera: THREE.Camera,
    input: {
      fwd: number
      rgt: number
      shoot: boolean
      aim: boolean
      dx: number
      dy: number
      interactTank: boolean
    },
    collidableMeshes: THREE.Object3D[],
    allTargets: THREE.Object3D[],
    bots: Bot[] = []
  ) {
    const store = useGameStore.getState()
    const combinedCollidables = [...collidableMeshes, ...this.collidableMeshes]

    // Decrement debounce timer
    if (this.interactionCooldown > 0) {
      this.interactionCooldown = Math.max(0, this.interactionCooldown - dt)
    }

    let nearestTank: Tank | null = null
    let nearestDist = Infinity

    // Find nearest unoccupied tank
    this.tanks.forEach((tank) => {
      if (!tank.isDestroyed && !tank.isOccupied) {
        const dist = tank.position.distanceTo(player.position)
        if (dist < nearestDist) {
          nearestDist = dist
          nearestTank = tank
        }
      }
    })

    // Generous interaction range (9.5m radius covers all angles of the tank)
    const targetTank = nearestTank as Tank | null
    const isClose = nearestDist <= 9.5 && targetTank !== null

    // 1. Handle Keyboard [E] Boarding and Exiting safely with debounce
    if (store.isDrivingTank) {
      store.setIsNearTank(true, 'TEKAN [E] UNTUK KELUAR DARI TANK')
      if (input.interactTank && this.interactionCooldown <= 0) {
        const occupied = this.getOccupiedTank()
        if (occupied) {
          occupied.ejectDriver(combinedCollidables)
          this.interactionCooldown = 0.5 // 500ms debounce
        }
        return
      }
    } else if (isClose && targetTank && !store.isPlayerDead) {
      store.setIsNearTank(true, 'TEKAN [E] UNTUK NAIK TANK TEMPUR')
      if (input.interactTank && this.interactionCooldown <= 0) {
        targetTank.boardTank(player)
        this.interactionCooldown = 0.5 // 500ms debounce
        return
      }
    } else {
      store.setIsNearTank(false, null)
    }

    // 2. Update all tanks
    this.tanks.forEach((tank) => {
      if (tank.isOccupied) {
        // Update tank driving, solid wall collisions, & 120mm cannon
        tank.update(dt, input, combinedCollidables, allTargets)
        this.resolveTankBotCollisions(tank, bots)

        // Lock player position safely inside tank turret
        player.position.copy(tank.position)
        player.position.y = 1.65

        // Position camera in 3rd person chase view with wall occlusion protection
        const { pos, lookAt } = tank.getCameraPosition(collidableMeshes)
        camera.position.lerp(pos, Math.min(1.0, dt * 18))
        camera.lookAt(lookAt)
      } else {
        tank.update(
          dt,
          { fwd: 0, rgt: 0, shoot: false, aim: false, dx: 0, dy: 0 },
          combinedCollidables,
          allTargets
        )
        this.resolveTankBotCollisions(tank, bots)
      }
    })
  }

  public getOccupiedTank(): Tank | null {
    return this.tanks.find((t) => t.isOccupied) || null
  }

  public cleanup() {
    this.tanks.forEach((tank) => {
      this.scene.remove(tank.mesh)
    })
    this.tanks = []
    this.collidableMeshes = []
  }
}
