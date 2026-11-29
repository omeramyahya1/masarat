// The Masarat desktop demo: the whole system on one machine. The real API (apps/api) runs in this
// process on an embedded Postgres (PGlite) and serves the three real web apps (apps/site and both
// portals) to one window, on localhost. See CLAUDE.md in this folder.
import './runtime'
import { app, BrowserWindow, dialog, session } from 'electron'
import log from 'electron-log/main'
import { autoUpdater } from 'electron-updater'
import { join } from 'node:path'
import { PORTS } from './ports'
import { registerPrinting } from './print'
import { startSystem, stopSystem } from './startup'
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
      `لا يمكن تشغيل مسارات: أحد المنافذ (${ports}) مستخدم من برنامج آخر.\n` +
      `Masarat cannot start: one of the ports ${ports} is used by another program.`
    )
  }
  return `تعذر تشغيل مسارات.\nMasarat could not start.\n\n${(err as Error)?.message ?? String(err)}`
}

async function start(): Promise<void> {
  registerPrinting()
  handleDownloads()
  const splash = createSplash()
  try {
    await startSystem((step) => showStep(splash, step))
  } catch (err) {
    log.error('Startup failed', err)
    dialog.showErrorBox('Masarat', busyPortsMessage(err))
    app.exit(1)
    return
  }
  mainWindow = createMainWindow(!app.isPackaged)
  mainWindow.once('show', () => {
    if (!splash.isDestroyed()) splash.close()
  })
  mainWindow.on('closed', () => (mainWindow = null))
  checkForUpdates()
}

// Updates come from the GitHub releases (electron-builder.yml): downloaded in the background,
// installed on restart. Only packaged builds update, and on Linux only the AppImage.
function checkForUpdates(): void {
  if (!app.isPackaged || (process.platform === 'linux' && !process.env.APPIMAGE)) return
  autoUpdater.logger = log
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('update-downloaded', async (info) => {
    const options = {
      type: 'info' as const,
      message: `نسخة جديدة من مسارات (${info.version}) جاهزة`,
      detail: 'ستُثبَّت عند إغلاق البرنامج، أو أعد التشغيل الآن.\nA new version is ready.',
      buttons: ['إعادة التشغيل الآن', 'لاحقاً'],
      defaultId: 0,
      cancelId: 1
    }
    const { response } = mainWindow
      ? await dialog.showMessageBox(mainWindow, options)
      : await dialog.showMessageBox(options)
    if (response === 0) autoUpdater.quitAndInstall()
  })
  autoUpdater.checkForUpdates().catch((err) => log.warn('Update check failed', err))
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
