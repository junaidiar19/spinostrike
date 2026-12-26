import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App'

// Register PWA service worker with autoUpdate + lifecycle events for UI feedback
const updateSW = registerSW({
  immediate: true,
  onOfflineReady() {
    window.dispatchEvent(new Event('pwa:offline-ready'))
  },
  onNeedRefresh() {
    window.dispatchEvent(new Event('pwa:need-refresh'))
  }
})
;(window as unknown as { __pwaUpdateSW?: (reloadPage?: boolean) => Promise<void> }).__pwaUpdateSW = updateSW

createRoot(document.getElementById('root')!).render(<App />)
