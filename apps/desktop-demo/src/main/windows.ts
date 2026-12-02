// The app's windows: the splash shown while the system starts, and the main window, which opens
// the site (landing page and login) and then moves between the four web apps as the web does.
import { BrowserWindow, Menu, shell, type WebContents } from 'electron'
import { join } from 'node:path'
import logoSvg from '../../../../brand/svg/masarat-logo-horizontal.svg?raw'
import fontUrl from '../../../../packages/ui/node_modules/@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-500-normal.woff2?inline'
import iconPath from '../../build/icon.png?asset'
import { URLS } from './ports'
import type { StartupStep } from './startup'

const APP_ORIGINS = new Set(
  [URLS.site, URLS.owner, URLS.govt, URLS.ops].map((url) => new URL(url).origin)
)

export function isAppOrigin(url: string): boolean {
  try {
    return APP_ORIGINS.has(new URL(url).origin)
  } catch {
    return false
  }
}

const STEPS: Record<StartupStep, string> = {
  database: 'جاري تجهيز قاعدة البيانات…',
  demo: 'جاري تجهيز بيانات العرض… قد يستغرق ذلك قليلاً عند التشغيل الأول',
  serving: 'جاري فتح النظام…'
}

const splashHtml = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>مسارات</title>
<style>
@font-face { font-family: 'Plex'; src: url('${fontUrl}') format('woff2'); }
html, body { margin: 0; height: 100%; background: #ffffff; font-family: 'Plex', system-ui, sans-serif; }
body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px;
  border-top: 6px solid #03814C; box-sizing: border-box; user-select: none; }
.logo svg { width: 300px; height: auto; display: block; }
.step { color: #01392E; font-size: 15px; min-height: 1.5em; text-align: center; padding: 0 24px; }
.bar { width: 220px; height: 4px; border-radius: 2px; background: #e6f2ec; overflow: hidden; }
.bar::after { content: ''; display: block; width: 40%; height: 100%; background: #036a40;
  border-radius: 2px; animation: slide 1.4s ease-in-out infinite; }
@keyframes slide { 0% { transform: translateX(160%); } 100% { transform: translateX(-260%); } }
</style></head>
<body><div class="logo">${logoSvg}</div><div class="bar"></div><div class="step" id="step">${STEPS.database}</div></body></html>`

export function createSplash(): BrowserWindow {
  const splash = new BrowserWindow({
    width: 520,
    height: 340,
    frame: false,
    resizable: false,
    show: false,
    center: true,
    backgroundColor: '#ffffff',
    icon: iconPath,
    webPreferences: { sandbox: true, javascript: true }
  })
  splash.once('ready-to-show', () => splash.show())
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`)
  return splash
}

export function showStep(splash: BrowserWindow, step: StartupStep): void {
  if (splash.isDestroyed()) return
  void splash.webContents
    .executeJavaScript(
      `document.getElementById('step').textContent = ${JSON.stringify(STEPS[step])}`
    )
    .catch(() => {})
}

// Only the four web apps open inside the app; any other link goes to the system browser
function guard(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    if (isAppOrigin(url)) return
    event.preventDefault()
    if (/^https?:/.test(url)) void shell.openExternal(url)
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppOrigin(url)) return { action: 'allow' }
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('did-create-window', (child) => guard(child.webContents))
  // Copy and paste, as a browser offers them
  contents.on('context-menu', (_event, params) => {
    const items: Electron.MenuItemConstructorOptions[] = []
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' })
    else if (params.selectionText) items.push({ role: 'copy' })
    if (items.length) Menu.buildFromTemplate(items).popup()
  })
}

export function createMainWindow(devTools: boolean): BrowserWindow {
  const window = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    title: 'مسارات',
    icon: iconPath,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      devTools
    }
  })
  window.setMenuBarVisibility(false)
  guard(window.webContents)
  if (devTools) {
    window.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') window.webContents.toggleDevTools()
    })
  }
  window.once('ready-to-show', () => {
    window.maximize()
    window.show()
  })
  void window.loadURL(URLS.site)
  return window
}
