import * as THREE from 'three'
import { audioManager } from '../core/AudioManager'
import { radarManager } from '../core/RadarManager'
import { useGameStore } from '../../stores/useGameStore'
import { OperatorModelGenerator, type OperatorLimbs } from './OperatorModelGenerator'
import type { BulletManager } from '../weapons/BulletManager'
import type { Bot } from './Bot'
import type { AttackerInfo, BodyguardStatus, Team } from '../../types/game.types'

export class Bodyguard {
  public id: string
  public name: string
  public callsign: string
  public team: Team
  public slotIndex: number

  public mesh = new THREE.Group()
  public position = new THREE.Vector3()
  public health = 150
  public maxHealth = 150
  public isDead = false
  public state: 'ESCORT' | 'COMBAT' | 'DEAD' = 'ESCORT'

  public hitboxes: THREE.Object3D[] = []
  public limbs: OperatorLimbs | null = null
  private updateOverheadBadge?: (hp: number, maxHp: number) => void

  private bulletManager: BulletManager
  private moveSpeed = 7.4
  private walkTimer = Math.random() * 10
  private isMoving = false

  private fireCooldown: number
  private stuckTimer = 0
  private respawnTimer = 0
  private mapBounds = { x: 114, z: 114 }

  constructor(
    id: string,
    name: string,
    callsign: string,
    team: Team,
    slotIndex: number,
    initialPos: THREE.Vector3,
    bulletManager: BulletManager,
    mapBounds: { x: number; z: number }
  ) {
    this.id = id
    this.name = name
    this.callsign = callsign
    this.team = team
    this.slotIndex = slotIndex
    this.position.copy(initialPos)
    this.bulletManager = bulletManager
    this.mapBounds = { ...mapBounds }

    // Stagger initial bazooka cooldowns across the 4 guards (0.8s, 1.6s, 2.4s, 3.2s)
    this.fireCooldown = 0.8 + slotIndex * 0.8

    this.buildModel()
    this.mesh.position.copy(this.position)
  }

  private buildModel() {
    this.mesh.name = `bodyguard_${this.id}`
    const { root, hitboxes, limbs, updateOverheadBadge } = OperatorModelGenerator.buildOperator(
      this.team,
      this.name,
      this.onTakeDamage.bind(this),
      undefined,
      'vip_bodyguard'
    )
    this.mesh.add(root)
    this.hitboxes = hitboxes
    this.limbs = limbs
    this.updateOverheadBadge = updateOverheadBadge
  }

  public getStatus(): BodyguardStatus {
    return {
      id: this.id,
      name: this.name,
      callsign: this.callsign,
      health: this.health,
      maxHealth: this.maxHealth,
      isAlive: !this.isDead,
      respawnTimer: this.respawnTimer,
      state: this.state
    }
  }

  private getEscortTarget(playerPos: THREE.Vector3, playerYaw: number, isDrivingTank: boolean): THREE.Vector3 {
    // Wing/diamond escort formation around player or battle tank
    const footOffsets: [number, number][] = [
      [-3.1, 1.6],
      [3.1, 1.6],
      [-2.4, -3.2],
      [2.4, -3.2]
    ]
    const tankOffsets: [number, number][] = [
      [-5.0, -1.2],
      [5.0, -1.2],
      [-4.2, 4.8],
      [4.2, 4.8]
    ]

    const [ox, oz] = isDrivingTank ? tankOffsets[this.slotIndex % 4] : footOffsets[this.slotIndex % 4]
    const offsetVec = new THREE.Vector3(ox, 0, oz)
    offsetVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), playerYaw)

    const target = playerPos.clone().add(offsetVec)
    target.x = Math.max(-this.mapBounds.x + 2, Math.min(this.mapBounds.x - 2, target.x))
    target.z = Math.max(-this.mapBounds.z + 2, Math.min(this.mapBounds.z - 2, target.z))
    return target
  }

  private findNearestVisibleEnemy(bots: Bot[], collidableMeshes: THREE.Object3D[]): Bot | null {
    let bestBot: Bot | null = null
    let bestDist = 46 // max rocket engagement range

    const origin = this.position.clone().add(new THREE.Vector3(0, 1.48, 0))

    for (const bot of bots) {
      if (bot.isDead || bot.team === this.team) continue
      const targetPos = bot.position.clone().add(new THREE.Vector3(0, 1.15, 0))
      const dist = origin.distanceTo(targetPos)
      if (dist > bestDist || dist < 3.5) continue

      const dir = new THREE.Vector3().subVectors(targetPos, origin).normalize()
      const ray = new THREE.Raycaster(origin, dir, 0.2, dist - 0.3)
      const hits = ray.intersectObjects(collidableMeshes, true)
      const blocked = hits.some((h) => !h.object.userData?.isSign)
      if (!blocked) {
        bestDist = dist
        bestBot = bot
      }
    }

    return bestBot
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    isDrivingTank: boolean,
    bots: Bot[],
    collidableMeshes: THREE.Object3D[]
  ) {
    if (this.isDead) {
      this.state = 'DEAD'
      this.respawnTimer -= dt
      if (this.respawnTimer <= 0) {
        const respawnSpot = this.getEscortTarget(playerPos, playerYaw, isDrivingTank)
        respawnSpot.y = Math.max(0, playerPos.y - 1.65)
        this.respawn(respawnSpot)
      }
      return
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - dt)

    const playerFeetY = Math.max(0, playerPos.y - 1.65)
    const escortTarget = this.getEscortTarget(playerPos, playerYaw, isDrivingTank)
    const horizDistToSlot = Math.hypot(escortTarget.x - this.position.x, escortTarget.z - this.position.z)
    const heightDiff = Math.abs(playerFeetY - this.position.y)

    // Tactical regroup if player climbed onto a high rooftop or drove far ahead
    if (horizDistToSlot > 28 || (heightDiff > 2.8 && this.stuckTimer > 1.8)) {
      this.position.set(escortTarget.x, playerFeetY, escortTarget.z)
      this.stuckTimer = 0
      this.mesh.position.copy(this.position)
    }

    // 1. Scan for Enemy Bots in Line of Sight
    const targetEnemy = this.findNearestVisibleEnemy(bots, collidableMeshes)

    if (targetEnemy) {
      this.state = 'COMBAT'
      // Aim toward enemy
      const toEnemy = new THREE.Vector3().subVectors(targetEnemy.position, this.position).setY(0)
      if (toEnemy.lengthSq() > 0.001) {
        const targetAngle = Math.atan2(toEnemy.x, toEnemy.z)
        this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, targetAngle, dt * 10)
      }

      // Fire RPG-7 Bazooka rocket if ready and safe from player
      const enemyDistToPlayer = targetEnemy.position.distanceTo(playerPos)
      if (this.fireCooldown <= 0 && enemyDistToPlayer >= 4.5) {
        this.fireBazooka(targetEnemy, bots, collidableMeshes)
        this.fireCooldown = 3.1 + Math.random() * 0.5
      }

      // Keep closing distance softly if very far from VIP player
      if (horizDistToSlot > 8.5) {
        this.moveToward(dt, escortTarget, collidableMeshes)
      } else {
        this.isMoving = false
      }
    } else {
      this.state = 'ESCORT'
      if (horizDistToSlot > 1.6) {
        this.moveToward(dt, escortTarget, collidableMeshes)
      } else {
        this.isMoving = false
        this.stuckTimer = 0
        // Face same general direction as VIP player when holding formation
        this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, playerYaw + Math.PI, dt * 4)
      }
    }

    // 2. Limb Animations
    if (this.limbs) {
      if (this.isMoving) {
        this.walkTimer += dt * 10
        this.limbs.leftLegGroup.rotation.x = Math.sin(this.walkTimer) * 0.55
        this.limbs.rightLegGroup.rotation.x = -Math.sin(this.walkTimer) * 0.55
        this.limbs.leftArmGroup.rotation.x = -0.45 - Math.sin(this.walkTimer) * 0.2
        this.limbs.torsoGroup.position.y = 1.05 + Math.abs(Math.sin(this.walkTimer * 2)) * 0.03
      } else {
        this.limbs.leftLegGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.leftLegGroup.rotation.x, 0, dt * 8)
        this.limbs.rightLegGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.rightLegGroup.rotation.x, 0, dt * 8)
        this.limbs.leftArmGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.leftArmGroup.rotation.x, -0.45, dt * 8)
        this.limbs.torsoGroup.position.y = 1.05 + Math.sin(performance.now() * 0.003) * 0.01
      }

      // Recover shoulder launcher recoil
      this.limbs.rightArmGroup.rotation.x = THREE.MathUtils.lerp(this.limbs.rightArmGroup.rotation.x, -0.5, dt * 8)
      this.limbs.gunGroup.position.z = THREE.MathUtils.lerp(this.limbs.gunGroup.position.z, 0.08, dt * 8)
    }

    this.mesh.position.copy(this.position)
  }

  private moveToward(dt: number, target: THREE.Vector3, collidableMeshes: THREE.Object3D[]) {
    const toTarget = new THREE.Vector3(target.x - this.position.x, 0, target.z - this.position.z)
    if (toTarget.lengthSq() < 0.01) {
      this.isMoving = false
      return
    }
    this.isMoving = true
    toTarget.normalize()

    let targetX = this.position.x + toTarget.x * this.moveSpeed * dt
    let targetZ = this.position.z + toTarget.z * this.moveSpeed * dt

    const guardRadius = 0.44
    const guardBottom = this.position.y + 0.15
    const guardTop = this.position.y + 1.8

    for (let pass = 0; pass < 2; pass++) {
      for (const obj of collidableMeshes) {
        if (!(obj instanceof THREE.Mesh) || !obj.geometry) continue
        if (obj.userData.isRamp || obj.userData.isSign) continue

        const box: THREE.Box3 = obj.userData.isDynamicCollider
          ? new THREE.Box3().setFromObject(obj)
          : obj.userData.box3 || (obj.userData.box3 = new THREE.Box3().setFromObject(obj))

        if (box.max.y <= 0.05) continue
        if (this.position.y >= box.max.y - 0.35) continue

        if (guardBottom < box.max.y && guardTop > box.min.y) {
          const closestX = Math.max(box.min.x, Math.min(box.max.x, targetX))
          const closestZ = Math.max(box.min.z, Math.min(box.max.z, targetZ))
          const diffX = targetX - closestX
          const diffZ = targetZ - closestZ
          const distSq = diffX * diffX + diffZ * diffZ

          if (distSq < guardRadius * guardRadius && distSq > 0.0001) {
            const d = Math.sqrt(distSq)
            const overlap = guardRadius - d
            targetX += (diffX / d) * overlap
            targetZ += (diffZ / d) * overlap
          }
        }
      }
    }

    targetX = Math.max(-this.mapBounds.x, Math.min(this.mapBounds.x, targetX))
    targetZ = Math.max(-this.mapBounds.z, Math.min(this.mapBounds.z, targetZ))

    // Follow ramp/platform ground height smoothly
    let floorY = 0
    const downRay = new THREE.Raycaster(
      new THREE.Vector3(targetX, this.position.y + 1.2, targetZ),
      new THREE.Vector3(0, -1, 0),
      0.05,
      2.5
    )
    const groundHits = downRay.intersectObjects(collidableMeshes, false)
    for (const h of groundHits) {
      if (h.point.y <= this.position.y + 0.75 && h.point.y > floorY) {
        floorY = h.point.y
      }
    }

    const movedSq = (targetX - this.position.x) ** 2 + (targetZ - this.position.z) ** 2
    if (movedSq < (this.moveSpeed * dt * 0.12) ** 2) {
      this.stuckTimer += dt
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt)
    }

    const dx = targetX - this.position.x
    const dz = targetZ - this.position.z
    this.position.set(targetX, floorY, targetZ)

    if (this.state !== 'COMBAT' && dx * dx + dz * dz > 0.0001) {
      const moveAngle = Math.atan2(dx, dz)
      this.mesh.rotation.y = THREE.MathUtils.lerp(this.mesh.rotation.y, moveAngle, dt * 7)
    }
  }

  private fireBazooka(targetEnemy: Bot, bots: Bot[], collidableMeshes: THREE.Object3D[]) {
    audioManager.playGunshot('bazooka')
    radarManager.addGunfirePing(this.position.x, this.position.z, this.team)

    if (this.limbs) {
      this.limbs.muzzleFlash.visible = true
      this.limbs.rightArmGroup.rotation.x = -0.68
      this.limbs.gunGroup.position.z = 0.02
      setTimeout(() => {
        if (this.limbs) this.limbs.muzzleFlash.visible = false
      }, 70)
    }

    const muzzlePos = new THREE.Vector3()
    if (this.limbs) {
      this.limbs.muzzleFlash.getWorldPosition(muzzlePos)
    } else {
      muzzlePos.copy(this.position).add(new THREE.Vector3(0, 1.45, 0))
    }

    const targetPoint = targetEnemy.position.clone().add(new THREE.Vector3(0, 0.85, 0))
    const shootDir = new THREE.Vector3().subVectors(targetPoint, muzzlePos).normalize()

    const enemyHitboxes: THREE.Object3D[] = []
    for (const b of bots) {
      if (!b.isDead) enemyHitboxes.push(...b.hitboxes)
    }

    const attackerInfo: AttackerInfo = {
      id: this.id,
      name: this.name,
      team: this.team,
      weaponName: 'BAZOOKA',
      isBodyguard: true
    }

    this.bulletManager.fireRocket(
      muzzlePos,
      shootDir,
      [...enemyHitboxes, ...collidableMeshes],
      165,
      6.0,
      false,
      attackerInfo,
      this.mesh
    )
  }

  public onTakeDamage(damage: number, _isHeadshot: boolean, attackerInfo?: AttackerInfo) {
    if (this.isDead) return
    if (attackerInfo && attackerInfo.team === this.team) return

    this.health = Math.max(0, this.health - damage)
    this.updateOverheadBadge?.(this.health, this.maxHealth)

    if (this.health <= 0) {
      this.die(attackerInfo)
    }
  }

  private die(attackerInfo?: AttackerInfo) {
    this.isDead = true
    this.health = 0
    this.state = 'DEAD'
    this.respawnTimer = 6.0

    this.mesh.rotation.x = -Math.PI / 2
    this.mesh.position.y = 0.2

    useGameStore.getState().addKillFeed({
      killerName: attackerInfo?.name || 'Enemy Bot',
      killerTeam: attackerInfo?.team || (this.team === 'CT' ? 'T' : 'CT'),
      victimName: this.name,
      victimTeam: this.team,
      weaponName: attackerInfo?.weaponName || 'AK-47',
      isHeadshot: false
    })
  }

  public respawn(pos: THREE.Vector3) {
    this.isDead = false
    this.health = this.maxHealth
    this.state = 'ESCORT'
    this.respawnTimer = 0
    this.position.copy(pos)
    this.mesh.position.copy(this.position)
    this.mesh.rotation.set(0, 0, 0)
    this.updateOverheadBadge?.(this.health, this.maxHealth)
  }
}
