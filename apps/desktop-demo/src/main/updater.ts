// Updates come from the GitHub releases (electron-builder.yml): checked at start and on demand,
// downloaded in the background, installed on restart. The pages show it in their header
// (UpdateControl in packages/ui) through the preload's masaratDesktop.updater.
//
// The window moves between the four web apps, so each page asks for the current state when it
// loads (desktop:update-state) and then follows desktop:update-status.
import { app, ipcMain, type BrowserWindow } from 'electron'
import log from 'electron-log/main'
import { autoUpdater } from 'electron-updater'

export type UpdateState =
  | { status: 'idle' | 'checking' | 'none' | 'unsupported' }
  | { status: 'available'; version: string }
  | { status: 'downloading'; version?: string; percent: number }
  | { status: 'downloaded'; version: string }
  | { status: 'error'; message: string }

let state: UpdateState = { status: 'idle' }
let window: () => BrowserWindow | null = () => null

function set(next: UpdateState): void {
  state = next
  const target = window()
  if (target && !target.isDestroyed()) target.webContents.send('desktop:update-status', next)
}

// electron-updater updates the installed app and the AppImage only: not the portable .exe, not an
// unpacked build
export function canAutoUpdate(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE)
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR
  return true
}

async function check(): Promise<void> {
  if (!canAutoUpdate()) {
    set({ status: 'unsupported' })
    return
  }
  // A download already under way or finished stays as it is
  if (state.status === 'downloading' || state.status === 'downloaded') return
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    log.warn('Update check failed', err)
    set({ status: 'error', message: (err as Error)?.message ?? String(err) })
  }
}

export function registerUpdates(getWindow: () => BrowserWindow | null): void {
  window = getWindow
  ipcMain.handle('desktop:update-state', () => state)
  ipcMain.handle('desktop:update-check', () => check())
  ipcMain.handle('desktop:update-install', () => {
    if (state.status === 'downloaded') autoUpdater.quitAndInstall()
  })

  if (!canAutoUpdate()) return
  autoUpdater.logger = log
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }))
  autoUpdater.on('update-available', (info) => set({ status: 'available', version: info.version }))
  autoUpdater.on('update-not-available', () => set({ status: 'none' }))
  autoUpdater.on('download-progress', (progress) =>
    set({
      status: 'downloading',
      version: 'version' in state ? state.version : undefined,
      percent: Math.round(progress.percent)
    })
  )
  autoUpdater.on('update-downloaded', (info) =>
    set({ status: 'downloaded', version: info.version })
  )
  autoUpdater.on('error', (err) => {
    log.warn('Update failed', err)
    set({ status: 'error', message: err?.message ?? 'Update failed' })
  })
}

// The check at start, once the window is open
export function checkForUpdatesAtStart(): void {
  if (canAutoUpdate()) void check()
}
