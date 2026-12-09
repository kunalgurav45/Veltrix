import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // The browser talks to /auth on the page's own origin (localhost:5173); Vite forwards it to the API.
  // That keeps the HttpOnly session cookie first-party, so it survives F5 reloads, tab switches and idle time.
  // (localhost and 127.0.0.1 are different sites: a SameSite=Lax cookie set by 127.0.0.1:8000 is NOT sent
  // back by a page on localhost:5173, which used to bounce a signed-in user to the Welcome screen.)
  const env = loadEnv(mode, '.', '')
  const target = (env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')
  const proxy = { '/auth': { target, changeOrigin: false } }
  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  }
})
