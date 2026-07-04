import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Forward API calls to the FastAPI backend so the dev app is
    // same-origin (no CORS handshakes in normal development).
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
})
