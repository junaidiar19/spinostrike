import React from 'react'
import { Play, Settings, MapPin, Home, RotateCcw, Shield, Keyboard } from 'lucide-react'
import { useGameStore } from '../../stores/useGameStore'
import { useRoomStore } from '../../stores/useRoomStore'
import { gameEngine } from '../../game/core/GameEngine'

interface Props {
  onOpenSettings: () => void
  onOpenMapSelect: () => void
  onOpenShortcuts: () => void
}

export const PauseModal: React.FC<Props> = ({ onOpenSettings, onOpenMapSelect, onOpenShortcuts }) => {
  const setGameStatus = useGameStore((state) => state.setGameStatus)
  const currentMap = useGameStore((state) => state.currentMap)
  const isBodyguardEnabled = useGameStore((state) => state.isBodyguardEnabled)
  const isOnlineRoom = useGameStore((state) => state.isOnlineRoom)
  const toggleBodyguards = useGameStore((state) => state.toggleBodyguards)

  const handleResume = () => {
    setGameStatus('PLAYING')
    gameEngine.inputManager.requestPointerLock()
  }

  const handleRestart = () => {
    gameEngine.loadMap(currentMap)
    gameEngine.startMatch()
  }

  const handleMainMenu = () => {
    gameEngine.inputManager.exitPointerLock()
    useGameStore.getState().restartMatch()
    if (!useRoomStore.getState().activeRoomId) {
      useGameStore.getState().setIsOnlineRoom(false)
    }
    setGameStatus('MENU')
  }

  return (
    <div className="pause-modal-backdrop">
      <div className="pause-modal-card">
        <h2 className="pause-title">MATCH PAUSED</h2>

        <div className="pause-menu-actions">
          <button type="button" className="btn-pause-action btn-resume" onClick={handleResume}>
            <Play size={20} />
            <span>RESUME COMBAT</span>
          </button>

          {!isOnlineRoom && (
            <button
              type="button"
              className="btn-pause-action"
              onClick={toggleBodyguards}
              style={{
                borderColor: isBodyguardEnabled ? 'rgba(250, 204, 21, 0.7)' : undefined,
                color: isBodyguardEnabled ? '#fde047' : undefined
              }}
            >
              <Shield size={20} />
              <span>BODYGUARD 4x BAZOOKA: {isBodyguardEnabled ? 'ON' : 'OFF'}</span>
            </button>
          )}

          <button type="button" className="btn-pause-action" onClick={handleRestart}>
            <RotateCcw size={20} />
            <span>RESTART ROUND</span>
          </button>

          <button type="button" className="btn-pause-action" onClick={onOpenMapSelect}>
            <MapPin size={20} />
            <span>SWITCH MAP</span>
          </button>

          <button type="button" className="btn-pause-action" onClick={onOpenShortcuts}>
            <Keyboard size={20} />
            <span>SHORTCUT / PANDUAN KEYBOARD</span>
          </button>

          <button type="button" className="btn-pause-action" onClick={onOpenSettings}>
            <Settings size={20} />
            <span>SETTINGS</span>
          </button>

          <button type="button" className="btn-pause-action btn-danger" onClick={handleMainMenu}>
            <Home size={20} />
            <span>QUIT TO MAIN MENU</span>
          </button>
        </div>
      </div>
    </div>
  )
}
