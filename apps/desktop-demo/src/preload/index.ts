// The one thing the desktop adds to the web pages: window.print() goes to the main process
// (src/main/print.ts), which offers "Save as PDF" or "Print", since Electron has no print preview.
// The page still gets its afterprint event, so printDocument restores the title as in a browser.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('masaratDesktop', {
  print: (title: string, lang: string): Promise<void> =>
    ipcRenderer.invoke('desktop:print', title, lang)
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
