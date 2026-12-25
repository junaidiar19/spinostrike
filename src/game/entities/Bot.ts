import * as THREE from 'three'
import { audioManager } from '../core/AudioManager'
import { useGameStore } from '../../stores/useGameStore'
import { useRoomStore } from '../../stores/useRoomStore'
import { OperatorModelGenerator, type OperatorLimbs } from './OperatorModelGenerator'
import type { AttackerInfo, Team } from '../../types/game.types'
import { gameEngine } from '../core/GameEngine'
import { radarManager } from '../core/RadarManager'
import type { BulletManager } from '../weapons/BulletManager'
import type { Bodyguard } from './Bodyguard'

export type BotState = 'PATROL' | 'COMBAT' | 'DEAD'

export class Bot {
  public id: string
  public name: string
  public team: Team
  public mesh = new THREE.Group()
  public position = new THREE.Vector3()
  public health = 100
  public isDead = false

  public state: BotState = 'PATROL'
  public hitboxes: THREE.Object3D[] = []
  public limbs: OperatorLimbs | null = null

  // AI navigation & Animation
  private waypoints: THREE.Vector3[] = []
  private currentWaypointIndex = 0
  private moveSpeed = 4.0
  private targetPlayer: { position: THREE.Vector3 } | null = null
  private activeBodyguardTarget: Bodyguard | null = null
  private bulletManager: BulletManager | null = null

  private walkTimer = Math.random() * 10
  private isMoving = false

  // Combat parameters
  private fireCooldown = 0
  private burstCount = 0
  private maxBurst = 2
  private burstInterval = 0.26
  private reactionDelay = 1.4
  private alertTimer = 0
  private stuckTimer = 0

  // Respawn
  private respawnTimer = 0
  private spawnPoint = new THREE.Vector3()

  constructor(
    id: string,
    name: string,
    team: Team,
    initialPos: THREE.Vector3,
    waypoints: THREE.Vector3[],
    bulletManager?: BulletManager
  ) {
    this.id = id
    this.name = name
    this.team = team
    this.spawnPoint.copy(initialPos)
    this.spawnPoint.y = 0 // Ground floor level - no floating!
    this.position.copy(this.spawnPoint)
    this.waypoints = waypoints
    this.bulletManager = bulletManager || null

    this.buildBotModel()
    this.mesh.position.copy(this.position)
  }

  private buildBotModel() {
    this.mesh.name = `bot_${this.id}`
    const { root, hitboxes, limbs } = OperatorModelGenerator.buildOperator(
      this.team,
      this.name,
      this.onTakeDamage.bind(this)
    )
    this.mesh.add(root)
    this.hitboxes = hitboxes
    this.limbs = limbs
  }

  public setTargetPlayer(player: { position: THREE.Vector3 }) {
    this.targetPlayer = player
  }

  public update(dt: number, collidableMeshes: THREE.Object3D[], bodyguards: Bodyguard[] = []) {
    if (this.isDead) {
      this.respawnTimer -= dt
      if (this.respawnTimer <= 0) {
        this.respawn()
      }
      return
    }

    if (!this.targetPlayer) return

    // Check if player is on the same team as this bot
    const gameStore = useGameStore.getState()
    const myTeam = useRoomStore.getState().myTeam

    if (this.team === myTeam) {
      // Teammate bot: Never target or shoot players/bodyguards on the same team!
      this.state = 'PATROL'
      this.alertTimer = 0
      this.activeBodyguardTarget = null
      this.patrol(dt, collidableMeshes)
    } else {
      // Enemy bot: Acquire nearest visible target between Player and alive Bodyguards
      const isPlayerTargetable =
        !gameStore.isPlayerDead && gameStore.spawnProtection <= 0 && gameStore.matchGraceTimer <= 0

      let bestTargetPos: THREE.Vector3 | null = null
      let bestDist = Infinity
      this.activeBodyguardTarget = null

      if (isPlayerTargetable) {
        const dPlayer = this.position.distanceTo(this.targetPlayer.position)
        if (dPlayer < 38 && this.checkLineOfSight(this.targetPlayer.position, collidableMeshes)) {
          bestDist = dPlayer
          bestTargetPos = this.targetPlayer.position
        }
      }

      if (gameStore.matchGraceTimer <= 0) {
        for (const guard of bodyguards) {
          if (guard.isDead || guard.team === this.team) continue
          const guardEyeTarget = guard.position.clone().add(new THREE.Vector3(0, 1.15, 0))
          const dGuard = this.position.distanceTo(guard.position)
          if (dGuard < 36 && dGuard < bestDist && this.checkLineOfSight(guardEyeTarget, collidableMeshes)) {
            bestDist = dGuard
            bestTargetPos = guard.position
            this.activeBodyguardTarget = guard
          }
        }
      }

      if (bestTargetPos && bestDist < 38) {
        this.state = 'COMBAT'
        this.isMoving = false
        this.alertTimer += dt

        // Face the target smoothly
        const targetDir = new THREE.Vector3()
          .subVectors(bestTargetPos, this.position)
          .setY(0)
          .normalize()

        const targetAngle = Math.atan2(targetDir.x, targetDir.z)
        this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, targetAngle, dt * 8)

        // Shoot in bursts after alert reaction delay
        if (this.alertTimer >= this.reactionDelay) {
          this.combatShooting(dt, bestDist, bestTargetPos, collidableMeshes)
        }
      } else {
        this.state = 'PATROL'
        this.alertTimer = 0
        this.activeBodyguardTarget = null
        this.patrol(dt, collidableMeshes)
      }
    }

    // Dynamic soldier limb animations (walking & combat stance)
    if (this.limbs) {
      if (this.isMoving) {
        this.walkTimer += dt * 9
        this.limbs.leftLegGroup.rotation.x = Math.sin(this.walkTimer) * 0.55
        this.limbs.rightLegGroup.rotation.x = -Math.sin(this.walkTimer) * 0.55
        this.limbs.leftArmGroup.rotation.x = -0.55 - Math.sin(this.walkTimer) * 0.25
        this.limbs.torsoGroup.position.y = 1.05 + Math.abs(Math.sin(this.walkTimer * 2)) * 0.03
      } else {
        // Combat ready stance (standing firmly)
        this.limbs.leftLegGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.leftLegGroup.rotation.x, 0, dt * 8)
        this.limbs.rightLegGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.rightLegGroup.rotation.x, 0, dt * 8)
        this.limbs.leftArmGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.leftArmGroup.rotation.x, -0.55, dt * 8)
        this.limbs.torsoGroup.position.y = 1.05 + Math.sin(performance.now() * 0.003) * 0.01
      }

      // Recover gun recoil smoothly
      this.limbs.rightArmGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.rightArmGroup.rotation.x, -0.5, dt * 10)
      this.limbs.gunGroup.position.z = THREE.MathUtils.lerp(this.limbs.gunGroup.position.z, 0.15, dt * 10)
    }

    this.position.y = 0 // Ground floor level clamp
    this.mesh.position.copy(this.position)
  }

  private checkLineOfSight(targetPos: THREE.Vector3, collidableMeshes: THREE.Object3D[]): boolean {
    const origin = this.position.clone().add(new THREE.Vector3(0, 1.45, 0))
    const eyeTarget = targetPos.clone().add(new THREE.Vector3(0, 0.85, 0))
    const dir = new THREE.Vector3().subVectors(eyeTarget, origin).normalize()
    const dist = origin.distanceTo(eyeTarget)

    const raycaster = new THREE.Raycaster(origin, dir, 0.1, dist)
    const hits = raycaster.intersectObjects(collidableMeshes, true)
    return hits.length === 0
  }

  private combatShooting(
    dt: number,
    distToTarget: number,
    targetWorldPos: THREE.Vector3,
    collidableMeshes: THREE.Object3D[]
  ) {
    this.fireCooldown -= dt
    if (this.fireCooldown <= 0 && this.targetPlayer) {
      // 1. Bot Gunshot Audio & Radar Ping
      audioManager.playGunshot('ak47')
      radarManager.addGunfirePing(this.position.x, this.position.z, this.team)

      // 2. Muzzle Flash on Bot
      if (this.limbs) {
        this.limbs.muzzleFlash.visible = true
        this.limbs.rightArmGroup.rotation.x = -0.68
        this.limbs.gunGroup.position.z = 0.11
        setTimeout(() => {
          if (this.limbs) this.limbs.muzzleFlash.visible = false
        }, 50)
      }

      // 3. Fire real visible bullet tracer from bot to target
      const botMuzzle = this.position.clone().add(new THREE.Vector3(0, 1.2, 0))
      const rightVec = new THREE.Vector3(0.2, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.mesh.rotation.y)
      botMuzzle.add(rightVec)

      const targetChest = targetWorldPos.clone().add(new THREE.Vector3(0, 1.0, 0))
      const spread = (Math.random() - 0.5) * 0.035
      const shootDir = new THREE.Vector3().subVectors(targetChest, botMuzzle).normalize()
      shootDir.x += spread
      shootDir.y += (Math.random() - 0.5) * 0.025
      shootDir.normalize()

      // Check if bullet trajectory hits any solid obstacle before reaching the target!
      const distToChest = botMuzzle.distanceTo(targetChest)
      const raycaster = new THREE.Raycaster(botMuzzle, shootDir, 0.1, distToChest + 2)
      const obstacleHits = raycaster.intersectObjects(collidableMeshes, true)

      let hitObstacle = false
      if (obstacleHits.length > 0 && obstacleHits[0].distance < distToChest - 0.25) {
        hitObstacle = true
      }

      if (this.bulletManager) {
        this.bulletManager.fireBullet(botMuzzle, shootDir, 'ak47', collidableMeshes)
      }

      // If bullet hit an obstacle, DO NOT DAMAGE THE TARGET!
      if (hitObstacle) {
        this.burstCount++
        if (this.burstCount >= this.maxBurst) {
          this.burstCount = 0
          this.fireCooldown = 2.2 + Math.random() * 0.8
        } else {
          this.fireCooldown = this.burstInterval
        }
        return
      }

      const gameStore = useGameStore.getState()
      const hitChance = Math.max(0.12, 0.40 - distToTarget / 50)

      if (this.activeBodyguardTarget && !this.activeBodyguardTarget.isDead) {
        if (Math.random() < hitChance) {
          const damage = 12 + Math.floor(Math.random() * 8)
          this.activeBodyguardTarget.onTakeDamage(damage, false, {
            id: this.id,
            name: this.name,
            team: this.team,
            weaponName: 'AK-47'
          })
        }
      } else {
        // 4. Damage player (or Tank armor if player is piloting the Battle Tank!)
        if (gameStore.isPlayerDead || gameStore.spawnProtection > 0 || gameStore.matchGraceTimer > 0) {
          return
        }

        if (Math.random() < hitChance) {
          const damage = 10 + Math.floor(Math.random() * 6)
          if (gameStore.isDrivingTank) {
            const occupiedTank = gameEngine.tankManager.getOccupiedTank()
            if (occupiedTank && !occupiedTank.isDestroyed) {
              occupiedTank.takeDamage(damage)
            }
          } else {
            const toBot = new THREE.Vector3().subVectors(this.position, gameEngine.player.camera.position)
            const localDir = toBot.applyQuaternion(gameEngine.player.camera.quaternion.clone().invert())
            const screenAngle = Math.atan2(localDir.x, -localDir.z)
            gameStore.applyDamageToPlayer(damage, this.id, this.name, this.team, 'AK-47', screenAngle)
          }
        }
      }

      this.burstCount++
      if (this.burstCount >= this.maxBurst) {
        this.burstCount = 0
        this.fireCooldown = 2.2 + Math.random() * 0.8 // generous pause between bursts
      } else {
        this.fireCooldown = this.burstInterval
      }
    }
  }

  private patrol(dt: number, collidableMeshes: THREE.Object3D[]) {
    if (this.waypoints.length === 0) {
      this.isMoving = false
      return
    }

    const targetWaypoint = this.waypoints[this.currentWaypointIndex]
    const toWaypoint = new THREE.Vector3().subVectors(targetWaypoint, this.position).setY(0)
    const dist = toWaypoint.length()

    if (dist < 1.4) {
      this.isMoving = false
      // Pick random next waypoint
      this.currentWaypointIndex = Math.floor(Math.random() * this.waypoints.length)
      this.stuckTimer = 0
      return
    }

    this.isMoving = true
    toWaypoint.normalize()

    let targetX = this.position.x + toWaypoint.x * this.moveSpeed * dt
    let targetZ = this.position.z + toWaypoint.z * this.moveSpeed * dt

    const botRadius = 0.44
    const botBottom = this.position.y + 0.15
    const botTop = this.position.y + 1.8

    // Multi-pass Circle-AABB Minimum Translation Vector (MTV) Penetration Resolution
    for (let pass = 0; pass < 3; pass++) {
      for (const mesh of collidableMeshes) {
        if (!(mesh instanceof THREE.Mesh) || !mesh.geometry) continue
        const box: THREE.Box3 = mesh.userData.box3 || (mesh.userData.box3 = new THREE.Box3().setFromObject(mesh))
        if (box.max.y <= 0.05) continue // skip floor ground

        // Check if bot body vertically overlaps with obstacle
        if (botBottom < box.max.y && botTop > box.min.y) {
          const closestX = Math.max(box.min.x, Math.min(box.max.x, targetX))
          const closestZ = Math.max(box.min.z, Math.min(box.max.z, targetZ))

          const diffX = targetX - closestX
          const diffZ = targetZ - closestZ
          const distSq = diffX * diffX + diffZ * diffZ

          if (distSq < botRadius * botRadius) {
            if (distSq > 0.0001) {
              const d = Math.sqrt(distSq)
              const overlap = botRadius - d
              targetX += (diffX / d) * overlap
              targetZ += (diffZ / d) * overlap
            } else {
              // Bot center is inside box: push out along shortest axis
              const dLeft = targetX - box.min.x
              const dRight = box.max.x - targetX
              const dFront = targetZ - box.min.z
              const dBack = box.max.z - targetZ
              const minPen = Math.min(dLeft, dRight, dFront, dBack)

              if (minPen === dLeft) targetX = box.min.x - botRadius
              else if (minPen === dRight) targetX = box.max.x + botRadius
              else if (minPen === dFront) targetZ = box.min.z - botRadius
              else targetZ = box.max.z + botRadius
            }
          }
        }
      }
    }

    // Outer perimeter boundary clamp (expanded 240m map bounds)
    targetX = Math.max(-114, Math.min(114, targetX))
    targetZ = Math.max(-114, Math.min(114, targetZ))

    // Check if bot actually made forward progress or is stuck against a wall
    const movedDistSq = (targetX - this.position.x) ** 2 + (targetZ - this.position.z) ** 2
    if (movedDistSq < (this.moveSpeed * dt * 0.12) ** 2) {
      this.stuckTimer += dt
      if (this.stuckTimer > 0.8) {
        // Stuck against obstacle: switch to another waypoint to reroute!
        this.currentWaypointIndex = Math.floor(Math.random() * this.waypoints.length)
        this.stuckTimer = 0
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt)
    }

    // Actual displacement vector
    const actualDx = targetX - this.position.x
    const actualDz = targetZ - this.position.z

    this.position.x = targetX
    this.position.z = targetZ

    // Smoothly face actual direction of travel
    if (actualDx * actualDx + actualDz * actualDz > 0.0001) {
      const angle = Math.atan2(actualDx, actualDz)
      this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, angle, dt * 6)
    }
  }

  public onTakeDamage(damage: number, isHeadshot: boolean, attackerInfo?: AttackerInfo) {
    if (this.isDead) return
    const myTeam = useRoomStore.getState().myTeam
    if (this.team === myTeam) {
      if (!attackerInfo) {
        useGameStore.getState().triggerAmmoNotice(`🛡️ REKAN TIM (${this.name})! Jangan tembak anggota tim sendiri.`)
      }
      return
    }

    this.health -= damage

    // Knockback
    this.mesh.position.y += 0.08
    setTimeout(() => {
      if (!this.isDead) this.mesh.position.y = this.position.y
    }, 60)

    if (this.health <= 0) {
      this.die(isHeadshot, attackerInfo)
    }
  }

  private die(isHeadshot: boolean, attackerInfo?: AttackerInfo) {
    this.isDead = true
    this.health = 0
    this.state = 'DEAD'
    this.respawnTimer = 3.5

    // Fall backward animation
    this.mesh.rotation.x = -Math.PI / 2
    this.mesh.position.y = 0.2

    // Update Game Store: Killfeed & Scoreboard
    const store = useGameStore.getState()
    if (attackerInfo?.isBodyguard) {
      store.recordCustomKill({
        killerId: attackerInfo.id,
        killerName: attackerInfo.name,
        killerTeam: attackerInfo.team,
        victimId: this.id,
        victimName: this.name,
        victimTeam: this.team,
        weaponName: attackerInfo.weaponName,
        isHeadshot
      })
    } else if (attackerInfo) {
      store.recordPlayerKill(this.id, this.name, this.team, isHeadshot, attackerInfo.weaponName)
    } else {
      store.recordPlayerKill(this.id, this.name, this.team, isHeadshot)
    }
  }

  private respawn() {
    this.isDead = false
    this.health = 100
    this.state = 'PATROL'
    this.position.copy(this.spawnPoint)
    this.position.y = 0
    this.mesh.position.copy(this.position)
    this.mesh.rotation.set(0, 0, 0)
    this.currentWaypointIndex = Math.floor(Math.random() * this.waypoints.length)
  }
}
