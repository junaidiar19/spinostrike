import React, { useEffect, useState } from 'react'
import { Smartphone, Maximize } from 'lucide-react'
import { useGameStore } from '../../stores/useGameStore'

export const OrientationNotice: React.FC = () => {
  const isMobile = useGameStore((state) => state.isMobile)
  const [isPortrait, setIsPortrait] = useState(false)

  useEffect(() => {
    const checkOrientation = () => {
      if (typeof window !== 'undefined') {
        setIsPortrait(window.innerHeight > window.innerWidth)
      }
    }

    const tryLockLandscape = () => {
      try {
        const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
        orientation?.lock?.('landscape').catch(() => {})
      } catch {
        // iOS Safari & non-fullscreen browsers ignore orientation.lock
      }
    }

    checkOrientation()
    if (isMobile) tryLockLandscape()

    window.addEventListener('resize', checkOrientation)
    window.addEventListener('orientationchange', checkOrientation)

    return () => {
      window.removeEventListener('resize', checkOrientation)
      window.removeEventListener('orientationchange', checkOrientation)
    }
  }, [isMobile])

  const handleForceLandscapeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      }
      const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
      await orientation?.lock?.('landscape')
    } catch {
      // ignore if browser requires manual rotation
    }
  }

  // Force horizontal mode on mobile: always block portrait until rotated (no dismiss button)
  if (!isMobile || !isPortrait) {
    return null
  }

  return (
    <div className="orientation-notice-backdrop">
      <div className="orientation-notice-card">
        <div className="orientation-icon-wrapper">
          <Smartphone size={44} className="orientation-phone-icon" />
        </div>

        <h3 className="orientation-title">MODE HORIZONTAL WAJIB</h3>
        <p className="orientation-desc">
          Putar HP ke posisi <strong>Landscape (Mendatar)</strong> untuk bermain.
        </p>

        <div className="orientation-btn-row">
          <button
            type="button"
            className="btn-orientation-fullscreen"
            onClick={handleForceLandscapeFullscreen}
          >
            <Maximize size={16} /> KUNCI LAYAR PENUH HORIZONTAL
          </button>
        </div>
      </div>
    </div>
  )
}
