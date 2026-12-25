import * as THREE from 'three'
import { audioManager } from '../core/AudioManager'
import { BulletManager } from '../weapons/BulletManager'
import { WeaponModelGenerator } from '../weapons/WeaponModelGenerator'
import { WEAPON_DEFINITIONS } from '../weapons/definitions/weapons'
import { useGameStore } from '../../stores/useGameStore'
import { realtimeManager } from '../../services/supabase/realtime'
import { radarManager } from '../core/RadarManager'
import { useRoomStore } from '../../stores/useRoomStore'
import type { WeaponId, WeaponSlot } from '../../types/game.types'

export class Player {
  public camera: THREE.PerspectiveCamera
  public position = new THREE.Vector3(0, 1.65, 20)
  public velocity = new THREE.Vector3()

  // Rotations (in radians)
  public yaw: number = 0
  public pitch: number = 0

  // Movement parameters
  private walkSpeed = 6.0
  private sprintSpeed = 8.5
  private crouchSpeed = 3.0
  private jumpForce = 10.2
  private climbSpeed = 6.0
  private gravity = 24.0

  public isGrounded = true
  public isCrouching = false
  public isSprinting = false
  public isWallClimbing = false
  private climbAudioTimer = 0

  // Viewmodel & Weapon System
  private viewmodelContainer = new THREE.Group()
  private currentWeaponMeshGroup: THREE.Group | null = null
  private currentMuzzlePos = new THREE.Vector3()
  private currentMuzzleFlash: THREE.Mesh | null = null
  private bulletManager: BulletManager
  public mapBounds = { x: 58, z: 58 }

  public setMapBounds(x: number, z: number) {
    this.mapBounds = { x, z }
  }

  // Procedural weapon animation offsets
  private weaponOffset = new THREE.Vector3(0.22, -0.2, -0.45)
  private swayOffset = new THREE.Vector3()
  private recoilOffset = new THREE.Vector3()
  private recoilRotation = new THREE.Vector3()
  private bobTimer = 0
  private stepTimer = 0

  // Combat Timers
  private lastShootTime = 0
  private reloadStartTime = 0

  constructor(camera: THREE.PerspectiveCamera, bulletManager: BulletManager) {
    this.camera = camera
    this.bulletManager = bulletManager

    // Setup viewmodel container attached to camera
    this.camera.add(this.viewmodelContainer)
  }

  public initWeapon(id: WeaponId) {
    // Clear old weapon
    if (this.currentWeaponMeshGroup) {
      this.viewmodelContainer.remove(this.currentWeaponMeshGroup)
    }

    const { root, muzzlePos, flash } = WeaponModelGenerator.createWeapon(id)
    this.currentWeaponMeshGroup = root
    this.currentMuzzlePos.copy(muzzlePos)
    this.currentMuzzleFlash = flash

    // Apply baseline idle offset
    root.position.copy(this.weaponOffset)
    this.viewmodelContainer.add(root)
  }

  public update(
    dt: number,
    input: {
      dx: number
      dy: number
      fwd: number
      rgt: number
      jump: boolean
      crouch: boolean
      sprint: boolean
      shoot: boolean
      aim: boolean
      reload: boolean
      slot: number | null
    },
    collidableMeshes: THREE.Object3D[],
    targetMeshes: THREE.Object3D[]
  ) {
    const gameStore = useGameStore.getState()
    const activeId = gameStore.activeWeaponId
    const activeConfig = WEAPON_DEFINITIONS[activeId]
    const weaponState = gameStore.weaponStates[activeId]

    // 1. Check weapon slot change
    if (input.slot !== null && input.slot >= 1 && input.slot <= 8 && !gameStore.isPlayerDead) {
      gameStore.setCurrentSlot(input.slot as WeaponSlot)
      const newActive = useGameStore.getState().activeWeaponId
      this.initWeapon(newActive)
    }

    // When piloting battle tank, tank controls movement, aiming, and firing
    if (gameStore.isDrivingTank) {
      this.viewmodelContainer.visible = false
      this.velocity.set(0, 0, 0)
      return
    } else {
      this.viewmodelContainer.visible = true
    }

    // 2. Camera Rotations (Mouse / Touch Look)
    if (!gameStore.isPlayerDead) {
      this.yaw -= input.dx
      this.pitch -= input.dy
      // Limit pitch to avoid flipping (-88 deg to +88 deg)
      const maxPitch = (88 * Math.PI) / 180
      this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch))
    } else {
      // In elimination / death state: lower camera towards ground
      this.pitch = Math.min(0.5, this.pitch + dt * 1.5)
    }

    // Camera rotation set directly to player pitch and yaw (zero recoil drift, consistent resting aim)
    this.camera.up.set(0, 1, 0)
    this.camera.rotation.order = 'YXZ'
    this.camera.rotation.x = this.pitch
    this.camera.rotation.y = this.yaw
    this.camera.rotation.z = 0 // Prevent any roll or inverted orientation!

    if (gameStore.isPlayerDead) {
      this.velocity.set(0, 0, 0)
      if (this.currentWeaponMeshGroup) {
        this.currentWeaponMeshGroup.position.y = -1.0 // Lower weapon when dead
      }
      return
    }

    // 3. Movement Calculations
    this.isCrouching = input.crouch
    this.isSprinting = input.sprint && !this.isCrouching

    let speed = this.walkSpeed
    if (this.isCrouching) speed = this.crouchSpeed
    else if (this.isSprinting) speed = this.sprintSpeed

    // Direction vectors based on player yaw
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize()
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize()

    const moveDir = new THREE.Vector3()
    moveDir.addScaledVector(forward, input.fwd)
    moveDir.addScaledVector(right, input.rgt)
    if (moveDir.lengthSq() > 0) moveDir.normalize()

    // Smooth horizontal velocity
    this.velocity.x = moveDir.x * speed
    this.velocity.z = moveDir.z * speed

    // Collision parameters
    const playerRadius = 0.44
    const eyeHeight = this.isCrouching ? 1.15 : 1.65
    const currentFeetY = this.position.y - eyeHeight

    // 1. Horizontal Movement Candidate (Target position)
    let targetX = this.position.x + this.velocity.x * dt
    let targetZ = this.position.z + this.velocity.z * dt

    // Helper to get fresh or cached Box3
    const getMeshBox = (mesh: THREE.Mesh): THREE.Box3 => {
      if (mesh.userData.isDynamicCollider) {
        return new THREE.Box3().setFromObject(mesh)
      }
      return mesh.userData.box3 || (mesh.userData.box3 = new THREE.Box3().setFromObject(mesh))
    }

    // 2. Parkour Wall-Climb / Auto-Mantle Probe (Hold Space against interior buildings/crates/towers)
    this.isWallClimbing = false
    let climbWallTopY = -Infinity
    const climbInwardDir = new THREE.Vector3()

    if (input.jump) {
      const climbProbeRadius = playerRadius + 0.42 // 0.86m catches walls + inset rooftop parapet railings
      for (const obj of collidableMeshes) {
        if (!(obj instanceof THREE.Mesh) || !obj.geometry) continue
        if (obj.userData.isRamp || obj.userData.isSign || obj.userData.isPerimeterWall || obj.userData.isTank) continue

        const box = getMeshBox(obj)
        if (box.max.y <= currentFeetY + 0.32) continue // Already above this surface
        if (currentFeetY + eyeHeight + 0.3 < box.min.y) continue // Floating overhead structure above head

        const closestX = Math.max(box.min.x, Math.min(box.max.x, targetX))
        const closestZ = Math.max(box.min.z, Math.min(box.max.z, targetZ))
        const dx = closestX - targetX
        const dz = closestZ - targetZ
        const distSq = dx * dx + dz * dz

        if (distSq <= climbProbeRadius * climbProbeRadius) {
          // Direction from player toward obstacle wall/center
          const boxCenterX = (box.min.x + box.max.x) * 0.5
          const boxCenterZ = (box.min.z + box.max.z) * 0.5
          const toWall = new THREE.Vector3(
            distSq > 0.0004 ? dx : boxCenterX - targetX,
            0,
            distSq > 0.0004 ? dz : boxCenterZ - targetZ
          )
          if (toWall.lengthSq() > 0.00001) toWall.normalize()

          const facingDot = forward.x * toWall.x + forward.z * toWall.z
          const movingDot = moveDir.lengthSq() > 0.01 ? moveDir.x * toWall.x + moveDir.z * toWall.z : 0

          if (facingDot > 0.2 || movingDot > 0.2) {
            this.isWallClimbing = true
            if (box.max.y > climbWallTopY) {
              climbWallTopY = box.max.y
              climbInwardDir.copy(toWall)
            }
          }
        }
      }
    }

    // 3. Vertical Physics (Jump, Parkour Wall-Climb, & Gravity)
    if (this.isWallClimbing) {
      this.velocity.y = this.climbSpeed
      this.isGrounded = false
      this.climbAudioTimer += dt
      if (this.climbAudioTimer >= 0.28) {
        audioManager.playFootstep()
        this.climbAudioTimer = 0
      }
    } else if (this.isGrounded) {
      this.climbAudioTimer = 0
      if (input.jump) {
        this.velocity.y = this.jumpForce
        this.isGrounded = false
      } else {
        this.velocity.y = 0
      }
    } else {
      this.velocity.y -= this.gravity * dt
    }

    // 4. Elevated Surface & Sloped Ramp Floor Detection (AABB + Downward Multi-Ray)
    const stepUpTolerance = this.isGrounded ? 0.68 : 0.48
    let nextY = this.position.y + this.velocity.y * dt

    // Auto-Mantle boost when climbing reaches the top lip of a building/parapet
    if (this.isWallClimbing && nextY - eyeHeight >= climbWallTopY - 0.42) {
      nextY = Math.max(nextY, climbWallTopY + eyeHeight + 0.06)
      targetX += climbInwardDir.x * 0.42
      targetZ += climbInwardDir.z * 0.42
      this.velocity.y = 0
      this.isWallClimbing = false
    }

    let floorY = 0
    const nearbyWalkables: THREE.Mesh[] = []

    for (const obj of collidableMeshes) {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) continue
      if (obj.userData.isSign) continue
      const box = getMeshBox(obj)
      if (box.max.y <= 0.05) continue // skip flat base ground

      // Broadphase check within player's horizontal neighborhood
      if (
        targetX + playerRadius + 0.45 > box.min.x &&
        targetX - playerRadius - 0.45 < box.max.x &&
        targetZ + playerRadius + 0.45 > box.min.z &&
        targetZ - playerRadius - 0.45 < box.max.z
      ) {
        nearbyWalkables.push(obj)

        // Fast AABB floor support for flat non-ramp surfaces (crates, platforms, roofs, catwalks)
        if (!obj.userData.isRamp) {
          const overlapsFootprint =
            targetX + playerRadius * 0.85 > box.min.x &&
            targetX - playerRadius * 0.85 < box.max.x &&
            targetZ + playerRadius * 0.85 > box.min.z &&
            targetZ - playerRadius * 0.85 < box.max.z

          if (overlapsFootprint && currentFeetY + stepUpTolerance >= box.max.y) {
            if (box.max.y > floorY) {
              floorY = box.max.y
            }
          }
        }
      }
    }

    // Downward multi-raycast onto sloped ramps and elevated meshes
    if (nearbyWalkables.length > 0 && !this.isWallClimbing) {
      const rayStartOffset = 1.25
      const rayOriginY = currentFeetY + rayStartOffset
      const maxDrop = Math.max(0.75, -this.velocity.y * dt + 0.5)
      const downDir = new THREE.Vector3(0, -1, 0)
      const rayOffsets: [number, number][] = [
        [0, 0],
        [0.24, 0],
        [-0.24, 0],
        [0, 0.24],
        [0, -0.24]
      ]
      const downRay = new THREE.Raycaster()
      downRay.near = 0.02
      downRay.far = rayStartOffset + maxDrop

      for (const [ox, oz] of rayOffsets) {
        downRay.set(new THREE.Vector3(targetX + ox, rayOriginY, targetZ + oz), downDir)
        const hits = downRay.intersectObjects(nearbyWalkables, false)
        for (const hit of hits) {
          if (hit.point.y <= currentFeetY + stepUpTolerance && hit.point.y > floorY) {
            floorY = hit.point.y
          }
        }
      }
    }

    const currentEyeHeight = floorY + eyeHeight
    if (!this.isWallClimbing && nextY <= currentEyeHeight) {
      this.position.y = currentEyeHeight
      this.isGrounded = true
      this.velocity.y = 0
    } else {
      this.position.y = nextY
      this.isGrounded = false
    }

    // 5. Multi-pass Circle-AABB Horizontal Wall Penetration Resolution
    const playerFeetY = this.position.y - eyeHeight
    for (let pass = 0; pass < 3; pass++) {
      for (const obj of collidableMeshes) {
        if (!(obj instanceof THREE.Mesh) || !obj.geometry) continue
        // Skip sloped ramps (walkable surfaces) and thin decorative wall signs
        if (obj.userData.isRamp || obj.userData.isSign) continue

        const box = getMeshBox(obj)
        if (box.max.y <= 0.05) continue // skip ground

        // If player is on top of or mantling onto this surface, do not treat it as a side wall!
        if (playerFeetY >= box.max.y - 0.32) continue

        // Check if player body vertically overlaps with obstacle side walls
        const playerBottom = playerFeetY + 0.12
        const playerTop = this.position.y + 0.15

        if (playerBottom < box.max.y && playerTop > box.min.y) {
          const closestX = Math.max(box.min.x, Math.min(box.max.x, targetX))
          const closestZ = Math.max(box.min.z, Math.min(box.max.z, targetZ))

          const diffX = targetX - closestX
          const diffZ = targetZ - closestZ
          const distSq = diffX * diffX + diffZ * diffZ

          if (distSq < playerRadius * playerRadius) {
            if (distSq > 0.0001) {
              const dist = Math.sqrt(distSq)
              const overlap = playerRadius - dist
              targetX += (diffX / dist) * overlap
              targetZ += (diffZ / dist) * overlap
            } else {
              // Player center is inside box: push out along shortest axis
              const dLeft = targetX - box.min.x
              const dRight = box.max.x - targetX
              const dFront = targetZ - box.min.z
              const dBack = box.max.z - targetZ
              const minPen = Math.min(dLeft, dRight, dFront, dBack)

              if (minPen === dLeft) targetX = box.min.x - playerRadius
              else if (minPen === dRight) targetX = box.max.x + playerRadius
              else if (minPen === dFront) targetZ = box.min.z - playerRadius
              else targetZ = box.max.z + playerRadius
            }
          }
        }
      }
    }

    // 6. Ceiling / Overhead Slab Head-Bump Check (tunnels & underpasses)
    for (const obj of nearbyWalkables) {
      if (obj.userData.isRamp || obj.userData.isSign) continue
      const box = getMeshBox(obj)
      const headTopY = this.position.y + 0.22
      if (
        box.min.y > playerFeetY + 0.85 &&
        headTopY > box.min.y &&
        playerFeetY < box.min.y &&
        targetX + playerRadius * 0.7 > box.min.x &&
        targetX - playerRadius * 0.7 < box.max.x &&
        targetZ + playerRadius * 0.7 > box.min.z &&
        targetZ - playerRadius * 0.7 < box.max.z
      ) {
        this.position.y = box.min.y - 0.22
        if (this.velocity.y > 0) this.velocity.y = 0
      }
    }

    // Map outer perimeter boundary clamp (dynamic based on current map size)
    this.position.x = Math.max(-this.mapBounds.x, Math.min(this.mapBounds.x, targetX))
    this.position.z = Math.max(-this.mapBounds.z, Math.min(this.mapBounds.z, targetZ))

    // Update camera position
    this.camera.position.copy(this.position)

    // 7. Footsteps & Bobbing
    const isMoving = (this.isGrounded && moveDir.lengthSq() > 0.01) || this.isWallClimbing
    if (isMoving) {
      this.bobTimer += dt * (this.isSprinting ? 14 : 10)
      this.stepTimer += dt * (this.isSprinting ? 1.4 : 1.0)
      if (this.stepTimer >= 0.45) {
        audioManager.playFootstep()
        this.stepTimer = 0
      }
    } else {
      this.bobTimer += dt * 2 // subtle breathing idle
      this.stepTimer = 0.3
    }

    // 5. Reload Handling
    const now = performance.now() / 1000
    if (input.reload && !weaponState.isReloading && weaponState.clip < activeConfig.clipSize) {
      if (weaponState.reserve > 0) {
        gameStore.updateWeaponState(activeId, { isReloading: true, reloadProgress: 0 })
        this.reloadStartTime = now
        audioManager.playReloadSound()
      } else if (activeId !== 'knife') {
        gameStore.refillAmmo(activeId)
        audioManager.playReloadSound()
      }
    }

    if (weaponState.isReloading) {
      const elapsed = now - this.reloadStartTime
      const progress = Math.min(1.0, elapsed / activeConfig.reloadTime)
      gameStore.updateWeaponState(activeId, { reloadProgress: progress })

      if (elapsed >= activeConfig.reloadTime) {
        const needed = activeConfig.clipSize - weaponState.clip
        const toAdd = Math.min(needed, weaponState.reserve)
        gameStore.updateWeaponState(activeId, {
          clip: weaponState.clip + toAdd,
          reserve: weaponState.reserve - toAdd,
          isReloading: false,
          reloadProgress: 0
        })
      }
    }

    // 6. Shooting Mechanics
    const fireInterval = 1.0 / activeConfig.fireRate
    if (input.shoot && !weaponState.isReloading) {
      if (now - this.lastShootTime >= fireInterval) {
        if (weaponState.clip > 0) {
          this.shootWeapon(activeId, activeConfig, collidableMeshes, targetMeshes)
          this.lastShootTime = now
        } else {
          // Auto-reload on empty clip if reserve ammo is available
          if (weaponState.reserve > 0 && activeId !== 'knife') {
            gameStore.updateWeaponState(activeId, { isReloading: true, reloadProgress: 0 })
            this.reloadStartTime = now
            audioManager.playReloadSound()
          } else {
            audioManager.playDryFire()
            if (activeId !== 'knife') {
              gameStore.triggerAmmoNotice('PELURU HABIS! Tekan [T] atau klik REFILL untuk isi ulang cadangan.')
            }
          }
          this.lastShootTime = now + 0.25
        }
      }
    }

    // 7. Dynamic Crosshair Spread
    let baseSpread = activeConfig.spread * 100
    if (isMoving) baseSpread *= 2.2
    if (!this.isGrounded) baseSpread *= 3.5
    if (input.aim) baseSpread *= 0.3
    gameStore.setCrosshairSpread(Math.max(1.0, baseSpread))

    // 8. FOV & ADS Zoom
    const targetFov = input.aim && activeConfig.zoomFov ? activeConfig.zoomFov : 75
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, dt * 16)
    this.camera.updateProjectionMatrix()

    // 9. Procedural Viewmodel Animation (Recoil, Sway, Bob)
    this.updateViewmodelAnimations(dt, input, isMoving, activeId)
  }

  private shootWeapon(
    activeId: WeaponId,
    config: typeof WEAPON_DEFINITIONS[WeaponId],
    collidableMeshes: THREE.Object3D[],
    targetMeshes: THREE.Object3D[]
  ) {
    const gameStore = useGameStore.getState()
    const weaponState = gameStore.weaponStates[activeId]

    // Decrement ammo
    if (activeId !== 'knife') {
      gameStore.updateWeaponState(activeId, { clip: weaponState.clip - 1 })
    }

    // Muzzle Flash
    if (this.currentMuzzleFlash) {
      this.currentMuzzleFlash.visible = true
      this.currentMuzzleFlash.rotation.z = Math.random() * Math.PI
      setTimeout(() => {
        if (this.currentMuzzleFlash) this.currentMuzzleFlash.visible = false
      }, 45)
    }

    // Recoil Kickback
    this.recoilOffset.z = 0.08
    this.recoilOffset.y = 0.02
    this.recoilRotation.x = config.recoilVertical * 1.5
    this.recoilRotation.y = (Math.random() - 0.5) * config.recoilHorizontal * 2.0

    // Zero camera aim shift: Player's resting aim crosshair remains 100% consistent!
    // Gun recoil kickback animation on viewmodel provides high-impact visual feedback
    // Calculate bullet trajectory with spread
    const spread = (Math.random() - 0.5) * config.spread
    const spreadY = (Math.random() - 0.5) * config.spread

    const shootDir = new THREE.Vector3(spread, spreadY, -1)
    shootDir.applyQuaternion(this.camera.quaternion).normalize()

    // Raycast hit detection
    const shootOrigin = this.camera.position.clone()
    const allHitTargets = [...targetMeshes, ...collidableMeshes]
    this.bulletManager.fireBullet(shootOrigin, shootDir, activeId, allHitTargets)

    // Radar gunfire ping
    const myTeam = useRoomStore.getState().myTeam
    radarManager.addGunfirePing(this.position.x, this.position.z, myTeam)

    // Broadcast shoot to Supabase Realtime room
    if (realtimeManager.currentRoomId) {
      realtimeManager.broadcastShoot(
        { x: shootOrigin.x, y: shootOrigin.y, z: shootOrigin.z },
        { x: shootDir.x, y: shootDir.y, z: shootDir.z },
        activeId
      )
    }
  }

  private updateViewmodelAnimations(
    dt: number,
    input: { dx: number; dy: number; aim: boolean; shoot?: boolean },
    isMoving: boolean,
    activeId: WeaponId
  ) {
    if (!this.currentWeaponMeshGroup) return

    // Hide weapon model when zoomed in with sniper scope
    if ((activeId === 'awp' || activeId === 'ssg08') && input.aim) {
      this.currentWeaponMeshGroup.visible = false
      return
    } else {
      this.currentWeaponMeshGroup.visible = true
    }

    // Minigun 6-Barrel Rotary Spin Animation
    if (activeId === 'minigun') {
      const barrels = this.currentWeaponMeshGroup.getObjectByName('minigun_barrels')
      const isShootingRecent = performance.now() - this.lastShootTime < 250
      if (barrels && (input.shoot || isShootingRecent)) {
        barrels.rotation.z += dt * 45
      }
    }

    // Bazooka Rocket Warhead Visibility (hidden when fired/empty)
    if (activeId === 'bazooka') {
      const warhead = this.currentWeaponMeshGroup.getObjectByName('bazooka_warhead')
      const st = useGameStore.getState().weaponStates.bazooka
      if (warhead) {
        warhead.visible = st.clip > 0
      }
    }

    // Weapon Sway (lagging slightly behind mouse rotation)
    const targetSwayX = -input.dx * 0.04
    const targetSwayY = -input.dy * 0.04
    this.swayOffset.x = THREE.MathUtils.lerp(this.swayOffset.x, targetSwayX, dt * 10)
    this.swayOffset.y = THREE.MathUtils.lerp(this.swayOffset.y, targetSwayY, dt * 10)

    // Weapon Bobbing (walking oscillation)
    const bobAmount = isMoving ? 0.015 : 0.003
    const bobX = Math.cos(this.bobTimer) * bobAmount
    const bobY = Math.abs(Math.sin(this.bobTimer)) * bobAmount * 1.5

    // Smooth Recoil Recovery
    this.recoilOffset.z = THREE.MathUtils.lerp(this.recoilOffset.z, 0, dt * 14)
    this.recoilOffset.y = THREE.MathUtils.lerp(this.recoilOffset.y, 0, dt * 14)
    this.recoilRotation.x = THREE.MathUtils.lerp(this.recoilRotation.x, 0, dt * 16)
    this.recoilRotation.y = THREE.MathUtils.lerp(this.recoilRotation.y, 0, dt * 16)

    // Position composition
    this.currentWeaponMeshGroup.position.set(
      this.weaponOffset.x + this.swayOffset.x + bobX,
      this.weaponOffset.y + this.swayOffset.y + bobY + this.recoilOffset.y,
      this.weaponOffset.z + this.recoilOffset.z
    )

    // Rotation composition
    this.currentWeaponMeshGroup.rotation.set(
      this.recoilRotation.x,
      this.recoilRotation.y + this.swayOffset.x * 0.8,
      -this.swayOffset.x * 1.2
    )
  }

  public respawn(spawnPoint: THREE.Vector3) {
    this.position.copy(spawnPoint)
    this.camera.position.copy(this.position)
    this.velocity.set(0, 0, 0)
    this.yaw = 0
    this.pitch = 0
    this.camera.up.set(0, 1, 0)
    this.camera.rotation.order = 'YXZ'
    this.camera.rotation.set(0, 0, 0)
    this.camera.quaternion.identity()
    if (this.currentWeaponMeshGroup) {
      this.currentWeaponMeshGroup.position.copy(this.weaponOffset)
    }
    useGameStore.getState().respawnPlayer()
  }
}
