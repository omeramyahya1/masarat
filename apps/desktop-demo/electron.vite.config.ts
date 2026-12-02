// The desktop demo bundles the real API (apps/api/src) into the Electron main process. Only its
// infrastructure modules are swapped for desktop ones (see OVERRIDES); every route, service and
// rule is the production code, so the demo behaves as the web system does.
import { cpSync, rmSync } from 'fs'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import { normalizePath, type Plugin } from 'vite'

const api = resolve(import.meta.dirname, '../api/src')
const overrides = resolve(import.meta.dirname, 'src/main/overrides')

// Production module → its desktop replacement, with the same exports. Both sides are in Vite's
// form (forward slashes, also on Windows): a replacement given as C:\…\db.ts would be a different
// module id from the C:/…/db.ts that startup.ts imports, so the bundle would hold two copies of
// it, and the API's copy of the database would never be opened.
const OVERRIDES = new Map(
  [
    ['db/client.ts', 'db.ts'],
    ['services/redis.ts', 'redis.ts'],
    ['services/storage.ts', 'storage.ts'],
    ['services/exportQueue.ts', 'exportQueue.ts'],
    ['log.ts', 'log.ts'],
    // Not infrastructure: the developer's System page, simulated (there's no deployment to show)
    ['services/opsSystem.ts', 'opsSystem.ts']
  ].map(([from, to]) => [normalizePath(resolve(api, from)), normalizePath(resolve(overrides, to))])
)

// Swaps the modules by their resolved path, so './redis', '../services/redis' and a desktop
// file's '../../../api/src/services/redis' are all caught.
// hono/bun's getConnInfo (the client's IP) becomes the Node server's.
function apiOverrides(): Plugin {
  return {
    name: 'masarat-api-overrides',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source === 'hono/bun') {
        return this.resolve('@hono/node-server/conninfo', resolve(overrides, 'db.ts'), options)
      }
      // Any importer, the desktop's own files included (startup.ts imports the API's log)
      if (!importer || importer.includes('node_modules')) return null
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      const replacement = resolved && OVERRIDES.get(normalizePath(resolved.id))
      return replacement ? replacement : resolved
    },
    // Each override holds state (the open database, the in-memory Redis), so it must be bundled
    // once. The same file under two ids (slashes, drive-letter case) fails the build here.
    buildEnd(error) {
      if (error) return
      const seen = new Map<string, string>()
      for (const id of this.getModuleIds()) {
        const key = normalizePath(id).toLowerCase()
        const other = seen.get(key)
        if (other !== undefined && other !== id) {
          this.error(`One module is bundled twice, as ${other} and ${id}`)
        }
        seen.set(key, id)
      }
    }
  }
}

// PGlite loads its .wasm, .data and extension files next to its own module, so it isn't bundled:
// its dist folder is copied to out/pglite and the bundle imports it from there
const PGLITE = '@electric-sql/pglite'
function copyPglite(): Plugin {
  return {
    name: 'masarat-copy-pglite',
    apply: 'build',
    closeBundle() {
      const from = resolve(import.meta.dirname, 'node_modules', PGLITE, 'dist')
      const to = resolve(import.meta.dirname, 'out/pglite')
      rmSync(to, { recursive: true, force: true })
      cpSync(from, to, {
        recursive: true,
        dereference: true,
        filter: (path) =>
          !path.endsWith('.map') && !path.endsWith('.d.ts') && !path.endsWith('.cts')
      })
    }
  }
}

export default defineConfig({
  main: {
    plugins: [apiOverrides(), copyPglite()],
    // config.ts resolves its migrations folder from Bun's import.meta.dir (unused here: the
    // desktop migrates from its own resources)
    define: { 'import.meta.dir': JSON.stringify(api) },
    build: {
      // Everything is bundled (no node_modules in the app), except PGlite (above)
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'src/main/index.ts') },
        external: [PGLITE, `${PGLITE}/contrib/pg_trgm`],
        output: {
          format: 'es',
          paths: {
            [PGLITE]: '../pglite/index.js',
            [`${PGLITE}/contrib/pg_trgm`]: '../pglite/contrib/pg_trgm.js'
          }
        }
      }
    }
  },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  }
})
