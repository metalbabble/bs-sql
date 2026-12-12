import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import path from 'path'
import { promises as fs } from 'fs'
import type { CellValue, ConnectionProfile, DbObject, ExecuteRequest } from '../shared/types'
import * as store from './store'
import * as db from './db'
import * as meta from './metadata'
import * as azure from './azure'
import { forgetCredential, parseConnectionString } from './auth'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'bs-sql',
    backgroundColor: '#1e1e1e',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  // Open external links in the system browser, never in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function csvCell(v: CellValue): string {
  if (v === null) return ''
  const s = String(v)
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function registerIpc(): void {
  const h = <A extends unknown[], R>(ch: string, fn: (...a: A) => Promise<R> | R): void => {
    ipcMain.handle(ch, (_e, ...args) => fn(...(args as A)))
  }
  h('profiles:list', store.listProfiles)
  h('profiles:save', async (p: ConnectionProfile) => {
    // Credentials may have changed: drop pools so the next use reconnects.
    if (p.id) {
      await db.disconnectProfile(p.id)
      forgetCredential(p.id)
    }
    return store.saveProfile(p)
  })
  h('profiles:delete', async (id: string) => {
    await db.disconnectProfile(id)
    forgetCredential(id)
    await store.deleteProfile(id)
  })
  h('profiles:parse', (cs: string) => parseConnectionString(cs))
  h('profiles:test', async (p: ConnectionProfile) => {
    // Use the stored password if the form left it blank.
    if (p.auth === 'sql' && !p.password && p.id) {
      try {
        p = { ...p, password: (await store.getProfile(p.id)).password }
      } catch {
        /* new profile */
      }
    }
    return db.testConnection(p)
  })
  h('profiles:disconnect', db.disconnectProfile)

  h('db:list', db.listDatabases)
  h('db:metadata', meta.getMetadata)
  h('db:script', (pid: string, d: string, o: DbObject, k: string) => meta.scriptObject(pid, d, o, k))
  h('db:design', meta.loadTableDesign)
  h('db:editable', meta.loadEditableTable)
  h('db:runScript', db.runScript)

  h('query:execute', (r: ExecuteRequest) => db.execute(r))
  h('query:cancel', db.cancel)
  h('query:close', db.closeSession)

  h('export:csv', async (defaultName: string, columns: string[], rows: CellValue[][]) => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = { defaultPath: defaultName, filters: [{ name: 'CSV', extensions: ['csv'] }] }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    const lines = [columns.map(csvCell).join(',')]
    for (const r of rows) lines.push(r.map(csvCell).join(','))
    await fs.writeFile(res.filePath, lines.join('\r\n') + '\r\n', 'utf8')
    return res.filePath
  })

  h('az:accounts', azure.azAccounts)
  h('az:servers', azure.azServers)
  h('az:databases', azure.azDatabases)
  h('az:login', azure.azLogin)
}

app.whenReady().then(() => {
  // Packaged builds get their icon from the bundle; in dev, show it in the Dock.
  if (process.platform === 'darwin' && !app.isPackaged) {
    app.dock?.setIcon(path.join(__dirname, '../../build/icon.png'))
  }
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

let quitting = false
app.on('before-quit', (e) => {
  if (quitting) return
  e.preventDefault()
  quitting = true
  db.closeAll().finally(() => app.quit())
})
