import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { HelmetProvider } from 'react-helmet-async'
import queryClient from './api/queryClient'
import './index.css'
import App from './App.jsx'
import { initMonitoring } from './lib/monitoring'

initMonitoring()

/** After a deploy, stale tabs can fail to preload hashed chunks. Reload once. */
const CHUNK_RELOAD_KEY = 'forma:chunk-reload'
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  try {
    if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1') return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
  } catch {
    // Avoid reload loops when sessionStorage is unavailable.
    return
  }
  window.location.reload()
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </HelmetProvider>
  </StrictMode>,
)
