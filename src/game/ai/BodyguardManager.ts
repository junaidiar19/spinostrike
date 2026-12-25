import * as THREE from 'three'
import { Bodyguard } from '../entities/Bodyguard'
import { useGameStore } from '../../stores/useGameStore'
import { useRoomStore } from '../../stores/useRoomStore'
import type { BulletManager } from '../weapons/BulletManager'
import type { Bot } from '../entities/Bot'
import type { Player } from '../entities/Player'

const BODYGUARD_ROSTER = [
  { id: 'guard-alpha', name: 'Bodyguard Alpha', callsign: 'ALPHA' },
  { id: 'guard-bravo', name: 'Bodyguard Bravo', callsign: 'BRAVO' },
  { id: 'guard-charlie', name: 'Bodyguard Charlie', callsign: 'CHARLIE' },
  { id: 'guard-delta', name: 'Bodyguard Delta', callsign: 'DELTA' }
]

export class BodyguardManager {
  private scene: THREE.Scene
  private bulletManager: BulletManager
  public bodyguards: Bodyguard[] = []
  public allHitboxes: THREE.Object3D[] = []
  private syncTimer = 0

  constructor(scene: THREE.Scene, bulletManager: BulletManager) {
    this.scene = scene
    this.bulletManager = bulletManager
  }

  public spawnSquad(
    playerPos: THREE.Vector3,
    playerYaw: number,
    mapBounds: { x: number; z: number }
  ) {
    this.cleanup()

    const myTeam = useRoomStore.getState().myTeam
    const offsets: [number, number][] = [
      [-3.1, 1.6],
      [3.1, 1.6],
      [-2.4, -3.2],
      [2.4, -3.2]
    ]

    const baseFeetY = Math.max(0, playerPos.y - 1.65)

    BODYGUARD_ROSTER.forEach((cfg, idx) => {
      const [ox, oz] = offsets[idx]
      const offsetVec = new THREE.Vector3(ox, 0, oz).applyAxisAngle(new THREE.Vector3(0, 1, 0), playerYaw)
      const spawnPos = new THREE.Vector3(
        Math.max(-mapBounds.x + 2, Math.min(mapBounds.x - 2, playerPos.x + offsetVec.x)),
        baseFeetY,
        Math.max(-mapBounds.z + 2, Math.min(mapBounds.z - 2, playerPos.z + offsetVec.z))
      )

      const guard = new Bodyguard(
        cfg.id,
        cfg.name,
        cfg.callsign,
        myTeam,
        idx,
        spawnPos,
        this.bulletManager,
        mapBounds
      )
      this.bodyguards.push(guard)
      this.scene.add(guard.mesh)
      this.allHitboxes.push(...guard.hitboxes)
    })

    this.pushStatusesToStore()
  }

  public update(
    dt: number,
    player: Player,
    tankYaw: number | null,
    bots: Bot[],
    collidableMeshes: THREE.Object3D[],
    mapBounds: { x: number; z: number }
  ) {
    const store = useGameStore.getState()

    // Ensure squad is cleanly despawned if disabled or in an online multiplayer room
    if (!store.isBodyguardEnabled || store.isOnlineRoom) {
      if (this.bodyguards.length > 0) {
        this.cleanup()
      }
      return
    }

    // Spawn squad immediately when toggled ON during gameplay
    if (this.bodyguards.length === 0) {
      this.spawnSquad(player.position, player.yaw, mapBounds)
    }

    const activeYaw = store.isDrivingTank && tankYaw !== null ? tankYaw : player.yaw

    for (const guard of this.bodyguards) {
      guard.update(dt, player.position, activeYaw, store.isDrivingTank, bots, collidableMeshes)
    }

    // Throttle React/Zustand HUD status sync to ~10 Hz
    this.syncTimer += dt
    if (this.syncTimer >= 0.1) {
      this.syncTimer = 0
      this.pushStatusesToStore()
    }
  }

  private pushStatusesToStore() {
    useGameStore.getState().updateBodyguardStatuses(this.bodyguards.map((g) => g.getStatus()))
  }

  public cleanup() {
    this.bodyguards.forEach((g) => {
      this.scene.remove(g.mesh)
    })
    this.bodyguards = []
    this.allHitboxes = []
    useGameStore.getState().updateBodyguardStatuses([])
  }
}
