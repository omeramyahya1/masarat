// The AMD desktop demo: the whole system on one machine. The real API (apps/api) runs in this
// process on an embedded Postgres (PGlite) and serves the three real web apps (apps/site and both
// portals) to one window, on localhost. See CLAUDE.md in this folder.
import './runtime'
import { app, BrowserWindow, dialog, session } from 'electron'
import log from 'electron-log/main'
import { join } from 'node:path'
import { PORTS } from './ports'
import { registerPrinting } from './print'
import { startSystem, stopSystem } from './startup'
import { checkForUpdatesAtStart, registerUpdates } from './updater'
import { createMainWindow, createSplash, showStep } from './windows'

log.initialize({ preload: false })
log.transports.file.level = 'info'

let mainWindow: BrowserWindow | null = null

if (!app.requestSingleInstanceLock()) {
  // Another copy is open (it holds the ports and the database): it's brought to the front
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  void app.whenReady().then(start)
}

// The saved file keeps the name the page gave it (an export, an attachment)
function handleDownloads(): void {
  session.defaultSession.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename()) })
  })
}

function busyPortsMessage(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'EADDRINUSE') {
    const ports = Object.values(PORTS).join(', ')
    return (
      `لا يمكن تشغيل نظام إعلان المانفيست المُسبق: أحد المنافذ (${ports}) مستخدم من برنامج آخر.\n` +
      `AMD cannot start: one of the ports ${ports} is used by another program.`
    )
  }
  return `تعذر تشغيل نظام إعلان المانفيست المُسبق.\nAMD could not start.\n\n${(err as Error)?.message ?? String(err)}`
}

async function start(): Promise<void> {
  registerPrinting()
  registerUpdates(() => mainWindow)
  handleDownloads()
  const splash = createSplash()
  try {
    await startSystem((step) => showStep(splash, step))
  } catch (err) {
    log.error('Startup failed', err)
    dialog.showErrorBox('AMD', busyPortsMessage(err))
    app.exit(1)
    return
  }
  mainWindow = createMainWindow(!app.isPackaged)
  mainWindow.once('show', () => {
    if (!splash.isDestroyed()) splash.close()
  })
  mainWindow.on('closed', () => (mainWindow = null))
  checkForUpdatesAtStart()
}

app.on('window-all-closed', () => app.quit())

// The database flushes its writes when it closes, so quitting waits for it
let stopped = false
app.on('before-quit', (event) => {
  if (stopped) return
  event.preventDefault()
  stopped = true
  stopSystem()
    .catch((err) => log.error('Stopping failed', err))
    .finally(() => app.quit())
})
