// Printing the receipt, the manifests and the report. The web apps call window.print() (packages/ui
// src/lib/printDocument.ts) and the browser's print preview offers "Save as PDF"; Electron has no
// print preview, so the preload sends the call here instead. It asks whether to save a PDF (the
// page's print styles, A4, named after the title printDocument set) or to print.
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isAppOrigin } from './windows'

const TEXT = {
  ar: {
    message: 'طباعة المستند',
    detail: 'احفظ المستند كملف PDF، أو اطبعه مباشرة.',
    buttons: ['حفظ كملف PDF', 'طباعة', 'إلغاء'],
    save: 'حفظ المستند'
  },
  en: {
    message: 'Print the document',
    detail: 'Save the document as a PDF, or print it.',
    buttons: ['Save as PDF', 'Print', 'Cancel'],
    save: 'Save the document'
  }
}

// A file name the system accepts, from the page title
const safeName = (title: string): string =>
  title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'masarat-document'

export function registerPrinting(): void {
  ipcMain.handle('desktop:print', async (event, title: unknown, lang: unknown) => {
    const contents = event.sender
    if (!isAppOrigin(contents.getURL())) return
    const window = BrowserWindow.fromWebContents(contents)
    const text = lang === 'en' ? TEXT.en : TEXT.ar
    // Development only: MASARAT_PRINT_TO=<file.pdf> saves without the dialogs (to check the output)
    const testFile = !app.isPackaged ? process.env.MASARAT_PRINT_TO : undefined
    if (testFile) {
      const pdf = await contents.printToPDF({ preferCSSPageSize: true, printBackground: true })
      await writeFile(testFile, pdf)
      return
    }
    const options = {
      type: 'question' as const,
      message: text.message,
      detail: text.detail,
      buttons: text.buttons,
      defaultId: 0,
      cancelId: 2,
      noLink: true
    }
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options)

    if (response === 0) {
      const pdf = await contents.printToPDF({ preferCSSPageSize: true, printBackground: true })
      const saveOptions = {
        title: text.save,
        defaultPath: join(app.getPath('documents'), `${safeName(String(title ?? ''))}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      }
      const { canceled, filePath } = window
        ? await dialog.showSaveDialog(window, saveOptions)
        : await dialog.showSaveDialog(saveOptions)
      if (canceled || !filePath) return
      await writeFile(filePath, pdf)
      await shell.openPath(filePath)
    } else if (response === 1) {
      await new Promise<void>((done) => contents.print({ printBackground: true }, () => done()))
    }
  })
}
