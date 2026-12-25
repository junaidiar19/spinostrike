import React from 'react'
import { Shield, ShieldOff, Rocket } from 'lucide-react'
import { useGameStore } from '../../stores/useGameStore'

export const BodyguardHud: React.FC = () => {
  const isBodyguardEnabled = useGameStore((state) => state.isBodyguardEnabled)
  const isOnlineRoom = useGameStore((state) => state.isOnlineRoom)
  const bodyguards = useGameStore((state) => state.bodyguards)
  const toggleBodyguards = useGameStore((state) => state.toggleBodyguards)
  const isMobile = useGameStore((state) => state.isMobile)

  if (isOnlineRoom) return null

  return (
    <div
      style={{
        position: 'fixed',
        top: isMobile ? 64 : 212,
        left: 16,
        zIndex: 35,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        pointerEvents: 'auto',
        userSelect: 'none'
      }}
    >
      <button
        type="button"
        data-hud-interactive="true"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          toggleBodyguards()
        }}
        title="Aktifkan / Nonaktifkan 4 Bodyguard Bazooka (Shortcut: [B])"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 12px',
          borderRadius: 10,
          border: isBodyguardEnabled
            ? '1px solid rgba(250, 204, 21, 0.7)'
            : '1px solid rgba(148, 163, 184, 0.3)',
          background: isBodyguardEnabled
            ? 'linear-gradient(135deg, rgba(20, 26, 38, 0.9), rgba(120, 53, 15, 0.55))'
            : 'rgba(10, 15, 28, 0.72)',
          backdropFilter: 'blur(8px)',
          color: isBodyguardEnabled ? '#fde047' : '#94a3b8',
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: '0.06em',
          cursor: 'pointer',
          boxShadow: isBodyguardEnabled ? '0 0 14px rgba(250, 204, 21, 0.25)' : 'none'
        }}
      >
        {isBodyguardEnabled ? <Shield size={14} /> : <ShieldOff size={14} />}
        <span>BODYGUARD 4x BAZOOKA: {isBodyguardEnabled ? 'ON' : 'OFF'}</span>
        {!isMobile && (
          <kbd
            style={{
              padding: '1px 6px',
              borderRadius: 4,
              background: isBodyguardEnabled ? '#facc15' : 'rgba(148, 163, 184, 0.22)',
              color: isBodyguardEnabled ? '#0f172a' : '#e2e8f0',
              fontSize: 10,
              fontWeight: 900
            }}
          >
            B
          </kbd>
        )}
      </button>

      {isBodyguardEnabled && bodyguards.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '7px 10px',
            borderRadius: 10,
            background: 'rgba(9, 13, 22, 0.78)',
            border: '1px solid rgba(250, 204, 21, 0.28)',
            backdropFilter: 'blur(8px)',
            minWidth: 190
          }}
        >
          {bodyguards.map((g) => {
            const hpRatio = Math.max(0, Math.min(100, (g.health / g.maxHealth) * 100))
            return (
              <div key={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 10,
                    fontWeight: 700,
                    color: g.isAlive ? '#f8fafc' : '#94a3b8'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Rocket size={10} color={g.state === 'COMBAT' ? '#f97316' : '#facc15'} />
                    {g.callsign}
                  </span>
                  <span style={{ color: g.isAlive ? '#fde047' : '#f87171', fontSize: 9 }}>
                    {g.isAlive ? `${Math.ceil(g.health)} HP` : `RESPAWN ${Math.ceil(g.respawnTimer)}s`}
                  </span>
                </div>
                <div
                  style={{
                    width: '100%',
                    height: 4,
                    borderRadius: 99,
                    background: 'rgba(30, 41, 59, 0.9)',
                    overflow: 'hidden'
                  }}
                >
                  <div
                    style={{
                      width: `${g.isAlive ? hpRatio : 0}%`,
                      height: '100%',
                      background:
                        hpRatio > 50 ? '#10b981' : hpRatio > 25 ? '#f59e0b' : '#ef4444',
                      transition: 'width 120ms linear'
                    }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
