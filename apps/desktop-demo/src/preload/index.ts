// What the desktop adds to the web pages:
// - window.print() goes to the main process (src/main/print.ts), which offers "Save as PDF" or
//   "Print", since Electron has no print preview. The page still gets its afterprint event, so
//   printDocument restores the title as in a browser.
// - masaratDesktop.updater: the app's updates (src/main/updater.ts), shown by the pages' header
//   (UpdateControl in packages/ui), which renders nothing in a browser.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { UpdateState } from '../main/updater'

contextBridge.exposeInMainWorld('masaratDesktop', {
  print: (title: string, lang: string): Promise<void> =>
    ipcRenderer.invoke('desktop:print', title, lang),
  updater: {
    state: (): Promise<UpdateState> => ipcRenderer.invoke('desktop:update-state'),
    check: (): Promise<void> => ipcRenderer.invoke('desktop:update-check'),
    install: (): Promise<void> => ipcRenderer.invoke('desktop:update-install'),
    onStatus: (listener: (state: UpdateState) => void): (() => void) => {
      const handler = (_event: IpcRendererEvent, state: UpdateState): void => listener(state)
      ipcRenderer.on('desktop:update-status', handler)
      return () => ipcRenderer.removeListener('desktop:update-status', handler)
    }
  }
})

contextBridge.executeInMainWorld({
  func: () => {
    const desktop = (
      window as unknown as {
        masaratDesktop: { print: (title: string, lang: string) => Promise<void> }
      }
    ).masaratDesktop
    window.print = () => {
      const title = document.title
      const lang = document.documentElement.lang.startsWith('en') ? 'en' : 'ar'
      void desktop
        .print(title, lang)
        .catch(() => {})
        .finally(() => window.dispatchEvent(new Event('afterprint')))
    }
  }
})
