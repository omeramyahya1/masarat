import { readFileSync } from 'fs'
import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// One version for the whole web system (the root package.json); the desktop demo builds the web
// apps with its own (VITE_APP_VERSION, scripts/build-web.ts), so its badge shows the release
const version: string =
  process.env.VITE_APP_VERSION ||
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8')).version

export default defineConfig({
  resolve: {
    alias: {
      '@masarat/ui': resolve(import.meta.dirname, '../../packages/ui/src')
    }
  },
  // The favicons are shared by the three web apps
  publicDir: resolve(import.meta.dirname, '../../packages/ui/public'),
  define: {
    __APP_VERSION__: JSON.stringify(version)
  },
  server: { port: 5175, strictPort: true },
  plugins: [react(), tailwindcss()]
})
