import * as THREE from 'three'
import { PhysicsWorld } from './Physics'
import { InputManager } from './InputManager'
import { audioManager } from './AudioManager'
import { BulletManager } from '../weapons/BulletManager'
import { MapManager } from '../maps/MapManager'
import { Player } from '../entities/Player'
import { BotManager } from '../ai/BotManager'
import { BodyguardManager } from '../ai/BodyguardManager'
import { TankManager } from '../entities/TankManager'
import { useGameStore } from '../../stores/useGameStore'
import { realtimeManager } from '../../services/supabase/realtime'
import type { MapId } from '../../types/game.types'

export class GameEngine {
  private container: HTMLElement | null = null
  private renderer!: THREE.WebGLRenderer
  public scene!: THREE.Scene
  public camera!: THREE.PerspectiveCamera

  // Core Subsystems
  public physics = new PhysicsWorld()
  public inputManager = new InputManager()
  public bulletManager!: BulletManager
  public mapManager!: MapManager
  public player!: Player
  public botManager!: BotManager
  public bodyguardManager!: BodyguardManager
  public tankManager!: TankManager

  // Lighting
  private dirLight!: THREE.DirectionalLight
  private ambientLight!: THREE.AmbientLight

  // Loop control
  private animationFrameId: number | null = null
  private lastTime = 0
  private isRunning = false

  public async init(container: HTMLElement) {
    this.container = container

    // 1. Scene & Camera Setup
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color('#87b5d8') // Sandstone sky
    this.scene.fog = new THREE.FogExp2('#87b5d8', 0.012)

    this.camera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / container.clientHeight,
      0.05,
      500
    )

    // 2. WebGL Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    })
    this.renderer.setSize(container.clientWidth, container.clientHeight)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05

    container.appendChild(this.renderer.domElement)

    // 3. Audio & Input
    audioManager.init()
    this.inputManager.init(container)

    // 4. Physics World (Rapier WASM)
    await this.physics.init()

    // 5. Lighting
    this.setupLighting()

    // 6. Subsystems
    this.bulletManager = new BulletManager(this.scene)
    this.tankManager = new TankManager(this.scene, this.bulletManager)
    this.mapManager = new MapManager(this.scene, this.physics)
    this.botManager = new BotManager(this.scene)
    this.bodyguardManager = new BodyguardManager(this.scene, this.bulletManager)
    this.player = new Player(this.camera, this.bulletManager)
    this.scene.add(this.camera)

    // 7. Load default map
    const defaultMap = useGameStore.getState().currentMap
    this.loadMap(defaultMap)

    // 8. Resize listener
    window.addEventListener('resize', this.onResizeBound)
  }

  private setupLighting() {
    this.ambientLight = new THREE.AmbientLight(0xd4e2f5, 0.75)
    this.scene.add(this.ambientLight)

    this.dirLight = new THREE.DirectionalLight(0xfffae8, 1.4)
    this.dirLight.position.set(35, 60, 30)
    this.dirLight.castShadow = true
    this.dirLight.shadow.mapSize.width = 2048
    this.dirLight.shadow.mapSize.height = 2048
    this.dirLight.shadow.camera.near = 0.5
    this.dirLight.shadow.camera.far = 200

    const d = 75 // Expanded to cover 120m x 120m maps cleanly
    this.dirLight.shadow.camera.left = -d
    this.dirLight.shadow.camera.right = d
    this.dirLight.shadow.camera.top = d
    this.dirLight.shadow.camera.bottom = -d
    this.dirLight.shadow.bias = -0.0005

    this.scene.add(this.dirLight)
  }

  public loadMap(mapId: MapId) {
    this.mapManager.loadMap(mapId)

    // Adjust sky / fog / daylight lighting based on map theme (Bright daylight for competitive clarity)
    if (mapId === 'warehouse') {
      this.scene.background = new THREE.Color('#161a22')
      this.scene.fog = new THREE.FogExp2('#161a22', 0.010)
      this.dirLight.intensity = 0.95
      this.ambientLight.intensity = 0.65
    } else if (mapId === 'arctic_outpost') {
      // Crisp Sub-Zero Arctic Daylight (High visibility)
      this.scene.background = new THREE.Color('#b8dcf5')
      this.scene.fog = new THREE.FogExp2('#b8dcf5', 0.005)
      this.dirLight.color.setHex(0xffffff)
      this.dirLight.intensity = 1.5
      this.ambientLight.color.setHex(0xdbeafe)
      this.ambientLight.intensity = 0.85
    } else if (mapId === 'italian_villa') {
      // Warm Mediterranean Sunny Daylight
      this.scene.background = new THREE.Color('#7dd3fc')
      this.scene.fog = new THREE.FogExp2('#7dd3fc', 0.005)
      this.dirLight.color.setHex(0xfffae8)
      this.dirLight.intensity = 1.45
      this.ambientLight.color.setHex(0xfef3c7)
      this.ambientLight.intensity = 0.8
    } else if (mapId === 'cargo_harbor') {
      // Bright Coastal Ocean Maritime Daylight
      this.scene.background = new THREE.Color('#67e8f9')
      this.scene.fog = new THREE.FogExp2('#67e8f9', 0.005)
      this.dirLight.color.setHex(0xfffbeb)
      this.dirLight.intensity = 1.42
      this.ambientLight.color.setHex(0xe0f2fe)
      this.ambientLight.intensity = 0.8
    } else {
      // Sandstone Arena (Dust II) Desert Sun
      this.scene.background = new THREE.Color('#87b5d8')
      this.scene.fog = new THREE.FogExp2('#87b5d8', 0.006)
      this.dirLight.color.setHex(0xfffae8)
      this.dirLight.intensity = 1.4
      this.ambientLight.color.setHex(0xd4e2f5)
      this.ambientLight.intensity = 0.75
    }

    // Configure Player Map Bounds and Place at CT Spawn
    this.player.setMapBounds(this.mapManager.mapBounds.x, this.mapManager.mapBounds.z)
    this.player.respawn(this.mapManager.ctSpawn)
    const activeWeapon = useGameStore.getState().activeWeaponId
    this.player.initWeapon(activeWeapon)

    // Spawn Bots at ground level with bullet manager
    this.botManager.spawnBots(
      this.mapManager.botWaypoints,
      this.mapManager.tSpawn,
      this.mapManager.ctSpawn,
      this.bulletManager
    )

    // Spawn Arena Tanks on the tactical battlefield
    this.tankManager.spawnTanksForMap(mapId, this.mapManager.mapBounds)

    // Clean any existing bodyguards before match start
    this.bodyguardManager.cleanup()
  }

  public startMatch() {
    this.camera.up.set(0, 1, 0)
    this.camera.rotation.order = 'YXZ'
    this.camera.rotation.set(0, 0, 0)
    this.camera.quaternion.identity()

    this.player.setMapBounds(this.mapManager.mapBounds.x, this.mapManager.mapBounds.z)
    this.player.respawn(this.mapManager.ctSpawn)
    const activeWeapon = useGameStore.getState().activeWeaponId
    this.player.initWeapon(activeWeapon)

    const store = useGameStore.getState()
    store.restartMatch()
    store.resetPlayerStats()
    store.setHealth(100)
    store.setArmor(100)
    store.setMatchGraceTimer(5) // 5-second tactical preparation in spawn hideout
    store.setSpawnProtection(5)
    store.setGameStatus('PLAYING')

    this.bulletManager.cleanup()
    this.inputManager.reset()

    // Spawn Arena Tanks fresh for the match
    this.tankManager.spawnTanksForMap(this.mapManager.getCurrentMapId(), this.mapManager.mapBounds)

    // Respawn bots fresh at ground level
    this.botManager.spawnBots(
      this.mapManager.botWaypoints,
      this.mapManager.tSpawn,
      this.mapManager.ctSpawn,
      this.bulletManager
    )

    // Respawn 4 Bodyguards only if player toggled the feature ON
    this.bodyguardManager.cleanup()
    if (store.isBodyguardEnabled && !store.isOnlineRoom) {
      this.bodyguardManager.spawnSquad(this.player.position, this.player.yaw, this.mapManager.mapBounds)
    }

    if (!store.isMobile) {
      this.inputManager.requestPointerLock()
    }
  }

  public start() {
    if (this.isRunning) return
    this.isRunning = true
    this.lastTime = performance.now()
    this.gameLoop(this.lastTime)
  }

  public stop() {
    this.isRunning = false
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }
  }

  private gameLoop = (currentTime: number) => {
    if (!this.isRunning) return

    const dt = Math.min((currentTime - this.lastTime) / 1000, 0.05)
    this.lastTime = currentTime

    const gameStatus = useGameStore.getState().gameStatus

    // When in MENU or other non-playing states, do NOT run combat, bot shooting, or player damage!
    if (gameStatus !== 'PLAYING') {
      if (gameStatus === 'MENU') {
        // Smooth cinematic ambient camera pan over the tactical arena
        const time = currentTime * 0.00018
        this.camera.position.x = Math.sin(time) * 20
        this.camera.position.z = Math.cos(time) * 20 + 2
        this.camera.position.y = 10
        this.camera.lookAt(0, 1.2, 0)
      }

      this.bulletManager.update(dt)
      this.renderer.render(this.scene, this.camera)
      this.animationFrameId = requestAnimationFrame(this.gameLoop)
      return
    }

    // 1. Step Physics
    this.physics.step(dt)

    // Manage Tactical Timers (Match Timer, Grace Period, Spawn Protection & Respawn)
    const store = useGameStore.getState()
    if (!store.isMatchEnded) {
      store.tickMatchTimer(dt)
    }

    // Freeze active combat while match end modal is displayed
    if (store.isMatchEnded) {
      this.bulletManager.update(dt)
      this.renderer.render(this.scene, this.camera)
      this.animationFrameId = requestAnimationFrame(this.gameLoop)
      return
    }
    if (store.matchGraceTimer > 0) {
      store.setMatchGraceTimer(Math.max(0, store.matchGraceTimer - dt))
    }
    if (store.spawnProtection > 0) {
      store.setSpawnProtection(Math.max(0, store.spawnProtection - dt))
    }
    if (store.isPlayerDead) {
      if (store.respawnCountdown > 0) {
        const nextCd = store.respawnCountdown - dt
        if (nextCd <= 0) {
          this.player.respawn(this.mapManager.ctSpawn)
        } else {
          useGameStore.setState({ respawnCountdown: nextCd })
        }
      }
    }

    // 2. Poll Input
    const frameInput = this.inputManager.consumeFrameDeltas()

    // Collect all hitboxes (Bots + Online Remote Players)
    const remoteHitboxes: THREE.Object3D[] = []
    realtimeManager.remotePlayers.forEach((p) => {
      remoteHitboxes.push(...p.hitboxes)
    })
    const allTargets = [...this.botManager.allHitboxes, ...remoteHitboxes]

    // 3. Update Battle Tank Subsystem (Driving, Turret Aiming, 120mm Cannon, Boarding, Bot Ramming)
    this.tankManager.update(
      dt,
      this.player,
      this.camera,
      frameInput,
      this.mapManager.collidableMeshes,
      allTargets,
      this.botManager.bots
    )

    const combinedCollidables = [...this.mapManager.collidableMeshes, ...this.tankManager.collidableMeshes]

    // 4. Update Player
    this.player.update(
      dt,
      frameInput,
      combinedCollidables,
      allTargets
    )

    // 5. Update Bullet Tracers, Rockets & Explosions
    this.bulletManager.update(dt)

    // 6. Update Optional 4 VIP Bazooka Bodyguards
    const occupiedTank = this.tankManager.getOccupiedTank()
    this.bodyguardManager.update(
      dt,
      this.player,
      occupiedTank ? occupiedTank.hullYaw : null,
      this.botManager.bots,
      combinedCollidables,
      this.mapManager.mapBounds
    )

    // 7. Update Bot AI (only during ACTIVE combat)
    this.botManager.update(
      dt,
      this.player,
      combinedCollidables,
      this.bodyguardManager.bodyguards
    )

    // 8. Update Multiplayer Remote Players
    realtimeManager.update(dt)

    // 9. Render Frame
    this.renderer.render(this.scene, this.camera)

    this.animationFrameId = requestAnimationFrame(this.gameLoop)
  }

  private onResizeBound = () => {
    if (!this.container || !this.renderer || !this.camera) return
    const width = this.container.clientWidth
    const height = this.container.clientHeight

    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
  }

  public destroy() {
    this.stop()
    window.removeEventListener('resize', this.onResizeBound)
    this.inputManager.destroy()
    this.physics.destroy()
    this.bulletManager.cleanup()
    this.tankManager.cleanup()
    this.bodyguardManager.cleanup()
    this.mapManager.cleanup()
    this.botManager.cleanup()

    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement)
    }
    this.renderer.dispose()
  }
}

export const gameEngine = new GameEngine()
