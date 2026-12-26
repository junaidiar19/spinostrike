import React, { useEffect, useState } from 'react'
import { WifiOff, Download, RefreshCw, CheckCircle2, X } from 'lucide-react'
import { useGameStore } from '../../stores/useGameStore'

declare global {
  interface Window {
    __pwaUpdateSW?: (reloadPage?: boolean) => Promise<void>
  }
}

export const PwaManager: React.FC = () => {
  const gameStatus = useGameStore((state) => state.gameStatus)
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false))
  const [offlineReady, setOfflineReady] = useState(false)
  const [needRefresh, setNeedRefresh] = useState(false)

  useEffect(() => {
    const onOnline = () => setIsOffline(false)
    const onOffline = () => setIsOffline(true)
    const onOfflineReady = () => {
      setOfflineReady(true)
      window.setTimeout(() => setOfflineReady(false), 5000)
    }
    const onNeedRefresh = () => setNeedRefresh(true)

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('pwa:offline-ready', onOfflineReady)
    window.addEventListener('pwa:need-refresh', onNeedRefresh)

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('pwa:offline-ready', onOfflineReady)
      window.removeEventListener('pwa:need-refresh', onNeedRefresh)
    }
  }, [])

  // Hide notifications during active FPS combat so they never distract or steal focus
  if (gameStatus === 'PLAYING' && !isOffline) return null

  return (
    <div
      style={{
        position: 'fixed',
        bottom: 14,
        right: 14,
        zIndex: 9995,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 8,
        pointerEvents: 'none'
      }}
    >
      {isOffline && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 12px',
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.92)',
            border: '1px solid rgba(250, 204, 21, 0.5)',
            color: '#fde047',
            fontSize: 12,
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            pointerEvents: 'auto'
          }}
        >
          <WifiOff size={15} />
          <span>MODE OFFLINE — SIAP MAIN VS BOTS</span>
        </div>
      )}

      {offlineReady && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 10,
            background: 'rgba(6, 78, 59, 0.94)',
            border: '1px solid rgba(52, 211, 153, 0.55)',
            color: '#a7f3d0',
            fontSize: 12,
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            pointerEvents: 'auto'
          }}
        >
          <CheckCircle2 size={15} />
          <span>PWA siap dimainkan offline!</span>
          <button
            type="button"
            onClick={() => setOfflineReady(false)}
            style={{ background: 'transparent', border: 'none', color: '#a7f3d0', cursor: 'pointer', padding: 2 }}
            aria-label="Tutup"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {needRefresh && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '9px 14px',
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.95)',
            border: '1px solid rgba(56, 189, 248, 0.6)',
            color: '#e0f2fe',
            fontSize: 12,
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
            pointerEvents: 'auto'
          }}
        >
          <Download size={15} color="#38bdf8" />
          <span>Update SpinoStrike tersedia</span>
          <button
            type="button"
            onClick={() => window.__pwaUpdateSW?.(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 10px',
              borderRadius: 6,
              border: 'none',
              background: '#0284c7',
              color: '#fff',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            <RefreshCw size={12} />
            <span>MUAT ULANG</span>
          </button>
        </div>
      )}
    </div>
  )
}
