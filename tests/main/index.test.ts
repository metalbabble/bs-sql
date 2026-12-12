import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Fn = (...a: unknown[]) => unknown

const h = vi.hoisted(() => ({
  handlers: new Map<string, Fn>(),
  appEvents: new Map<string, Fn>(),
  windows: [] as { opts: Record<string, unknown>; openHandler?: Fn; url?: string; file?: string }[],
  focused: null as unknown,
  isPackaged: false,
  saveResult: { canceled: false, filePath: '/tmp/out.csv' } as { canceled: boolean; filePath?: string },
  dockSetIcon: vi.fn(),
  quit: vi.fn(),
  openExternal: vi.fn(),
  showSaveDialog: vi.fn(),
  writeFile: vi.fn(async () => {}),
  store: { listProfiles: vi.fn(), saveProfile: vi.fn(), deleteProfile: vi.fn(), getProfile: vi.fn() },
  db: {
    disconnectProfile: vi.fn(async () => {}),
    testConnection: vi.fn(),
    listDatabases: vi.fn(),
    runScript: vi.fn(),
    execute: vi.fn(),
    cancel: vi.fn(),
    closeSession: vi.fn(),
    closeAll: vi.fn(async () => {})
  },
  meta: { getMetadata: vi.fn(), scriptObject: vi.fn(), loadTableDesign: vi.fn(), loadEditableTable: vi.fn() },
  azure: { azAccounts: vi.fn(), azServers: vi.fn(), azDatabases: vi.fn(), azLogin: vi.fn() },
  auth: { forgetCredential: vi.fn(), parseConnectionString: vi.fn() }
}))

vi.mock('electron', () => {
  class BrowserWindow {
    static getAllWindows = (): unknown[] => h.windows
    static getFocusedWindow = (): unknown => h.focused
    rec: (typeof h.windows)[number]
    webContents = { setWindowOpenHandler: (fn: Fn) => (this.rec.openHandler = fn) }
    constructor(opts: Record<string, unknown>) {
      this.rec = { opts }
      h.windows.push(this.rec)
    }
    loadURL(u: string): void {
      this.rec.url = u
    }
    loadFile(f: string): void {
      this.rec.file = f
    }
  }
  return {
    app: {
      whenReady: () => Promise.resolve(),
      get isPackaged() {
        return h.isPackaged
      },
      dock: { setIcon: h.dockSetIcon },
      on: (ev: string, fn: Fn) => h.appEvents.set(ev, fn),
      quit: h.quit
    },
    BrowserWindow,
    dialog: { showSaveDialog: h.showSaveDialog },
    ipcMain: { handle: (ch: string, fn: Fn) => h.handlers.set(ch, fn) },
    shell: { openExternal: h.openExternal }
  }
})
vi.mock('fs', () => ({ promises: { writeFile: h.writeFile } }))
vi.mock('../../src/main/store', () => h.store)
vi.mock('../../src/main/db', () => h.db)
vi.mock('../../src/main/metadata', () => h.meta)
vi.mock('../../src/main/azure', () => h.azure)
vi.mock('../../src/main/auth', () => h.auth)

const realPlatform = process.platform

async function boot(platform = 'darwin', rendererUrl?: string): Promise<void> {
  Object.defineProperty(process, 'platform', { value: platform })
  if (rendererUrl) process.env.ELECTRON_RENDERER_URL = rendererUrl
  else delete process.env.ELECTRON_RENDERER_URL
  vi.resetModules()
  await import('../../src/main/index')
  await new Promise((r) => setTimeout(r, 0)) // let whenReady().then run
}

/** Invoke an IPC handler the way ipcRenderer.invoke would. */
const invoke = (ch: string, ...args: unknown[]): unknown => h.handlers.get(ch)!({}, ...args)

beforeEach(() => {
  h.handlers.clear()
  h.appEvents.clear()
  h.windows.length = 0
  h.focused = null
  h.isPackaged = false
  h.saveResult = { canceled: false, filePath: '/tmp/out.csv' }
  h.showSaveDialog.mockImplementation(async () => h.saveResult)
  for (const group of [h.store, h.db, h.meta, h.azure, h.auth]) for (const f of Object.values(group)) f.mockClear()
  h.writeFile.mockClear()
  h.dockSetIcon.mockClear()
  h.quit.mockClear()
  h.openExternal.mockClear()
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform })
  delete process.env.ELECTRON_RENDERER_URL
})

describe('main window [001/FR-052]', () => {
  it('creates a sandboxed, context-isolated window without node integration', async () => {
    await boot()
    expect(h.windows).toHaveLength(1)
    expect(h.windows[0].opts).toMatchObject({
      title: 'bs-sql',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    expect(String((h.windows[0].opts.webPreferences as Record<string, string>).preload)).toMatch(/preload[/\\]index\.js$/)
    expect(h.windows[0].file).toMatch(/renderer[/\\]index\.html$/)
  })

  it('loads the dev server URL when provided', async () => {
    await boot('darwin', 'http://localhost:5173')
    expect(h.windows[0].url).toBe('http://localhost:5173')
  })

  it('opens http(s) links in the system browser and never opens in-app windows', async () => {
    await boot()
    const open = h.windows[0].openHandler!
    expect(open({ url: 'https://example.com' })).toEqual({ action: 'deny' })
    expect(h.openExternal).toHaveBeenCalledWith('https://example.com')
    expect(open({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' })
    expect(h.openExternal).toHaveBeenCalledTimes(1)
  })
})

describe('app lifecycle [001/FR-051]', () => {
  it('sets the dock icon in macOS dev builds only', async () => {
    await boot('darwin')
    expect(h.dockSetIcon).toHaveBeenCalledWith(expect.stringMatching(/build[/\\]icon\.png$/))
    h.dockSetIcon.mockClear()
    h.isPackaged = true
    await boot('darwin')
    expect(h.dockSetIcon).not.toHaveBeenCalled()
    h.isPackaged = false
    await boot('linux')
    expect(h.dockSetIcon).not.toHaveBeenCalled()
  })

  it('re-creates a window on activate when none are open', async () => {
    await boot()
    h.appEvents.get('activate')!()
    expect(h.windows).toHaveLength(1)
    h.windows.length = 0
    h.appEvents.get('activate')!()
    expect(h.windows).toHaveLength(1)
  })

  it('quits when all windows close, except on macOS', async () => {
    await boot('darwin')
    h.appEvents.get('window-all-closed')!()
    expect(h.quit).not.toHaveBeenCalled()
    await boot('win32')
    h.appEvents.get('window-all-closed')!()
    expect(h.quit).toHaveBeenCalledTimes(1)
  })

  it('closes all connections before quitting, once', async () => {
    await boot()
    const e = { preventDefault: vi.fn() }
    h.appEvents.get('before-quit')!(e)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(h.db.closeAll).toHaveBeenCalled()
    await vi.waitFor(() => expect(h.quit).toHaveBeenCalled())
    const again = { preventDefault: vi.fn() }
    h.appEvents.get('before-quit')!(again)
    expect(again.preventDefault).not.toHaveBeenCalled()
  })
})

describe('IPC handlers', () => {
  it('registers every channel the preload exposes', async () => {
    await boot()
    expect([...h.handlers.keys()].sort()).toEqual(
      [
        'profiles:list', 'profiles:save', 'profiles:delete', 'profiles:parse', 'profiles:test', 'profiles:disconnect',
        'db:list', 'db:metadata', 'db:script', 'db:design', 'db:editable', 'db:runScript',
        'query:execute', 'query:cancel', 'query:close', 'export:csv',
        'az:accounts', 'az:servers', 'az:databases', 'az:login'
      ].sort()
    )
  })

  it('forwards arguments to the main-process modules', async () => {
    await boot()
    const o = { objectId: 1, schema: 's', name: 'n', type: 'U' }
    h.meta.scriptObject.mockResolvedValue('sql')
    expect(await invoke('db:script', 'p', 'd', o, 'create')).toBe('sql')
    expect(h.meta.scriptObject).toHaveBeenCalledWith('p', 'd', o, 'create')
    const req = { sessionId: 's' }
    await invoke('query:execute', req)
    expect(h.db.execute).toHaveBeenCalledWith(req)
    await invoke('profiles:parse', 'Server=x')
    expect(h.auth.parseConnectionString).toHaveBeenCalledWith('Server=x')
    await invoke('db:list', 'p')
    expect(h.db.listDatabases).toHaveBeenCalledWith('p')
  })

  it('profiles:save drops pools and cached credentials for existing profiles [001/FR-007]', async () => {
    await boot()
    h.store.saveProfile.mockResolvedValue({ id: 'p1' })
    expect(await invoke('profiles:save', { id: 'p1' })).toEqual({ id: 'p1' })
    expect(h.db.disconnectProfile).toHaveBeenCalledWith('p1')
    expect(h.auth.forgetCredential).toHaveBeenCalledWith('p1')
    h.db.disconnectProfile.mockClear()
    await invoke('profiles:save', { id: '' })
    expect(h.db.disconnectProfile).not.toHaveBeenCalled()
  })

  it('profiles:delete disconnects, forgets credentials and deletes [001/FR-001]', async () => {
    await boot()
    await invoke('profiles:delete', 'p1')
    expect(h.db.disconnectProfile).toHaveBeenCalledWith('p1')
    expect(h.auth.forgetCredential).toHaveBeenCalledWith('p1')
    expect(h.store.deleteProfile).toHaveBeenCalledWith('p1')
  })

  it('profiles:test fills a blank SQL password from storage [001/FR-001]', async () => {
    await boot()
    h.store.getProfile.mockResolvedValue({ password: 'stored' })
    await invoke('profiles:test', { id: 'p1', auth: 'sql', password: '' })
    expect(h.db.testConnection).toHaveBeenCalledWith({ id: 'p1', auth: 'sql', password: 'stored' })

    h.store.getProfile.mockRejectedValue(new Error('Unknown connection'))
    await invoke('profiles:test', { id: 'new', auth: 'sql' })
    expect(h.db.testConnection).toHaveBeenLastCalledWith({ id: 'new', auth: 'sql' })

    h.store.getProfile.mockClear()
    await invoke('profiles:test', { id: 'p1', auth: 'sql', password: 'typed' })
    await invoke('profiles:test', { id: '', auth: 'sql' })
    await invoke('profiles:test', { id: 'p1', auth: 'azure-cli' })
    expect(h.store.getProfile).not.toHaveBeenCalled()
  })
})

describe('CSV export [001/FR-021]', () => {
  it('writes RFC 4180 CSV with CRLF line endings to the chosen file', async () => {
    await boot()
    h.focused = { id: 'win' }
    const path = await invoke('export:csv', 'q.csv', ['id', 'na,me'], [
      [1, 'plain'],
      [null, 'with "quote"'],
      [2, 'line\nbreak'],
      [3, ' padded']
    ])
    expect(path).toBe('/tmp/out.csv')
    expect(h.showSaveDialog).toHaveBeenCalledWith({ id: 'win' }, { defaultPath: 'q.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
    expect(h.writeFile).toHaveBeenCalledWith(
      '/tmp/out.csv',
      'id,"na,me"\r\n1,plain\r\n,"with ""quote"""\r\n2,"line\nbreak"\r\n3," padded"\r\n',
      'utf8'
    )
  })

  it('works without a focused window and returns null when canceled', async () => {
    await boot()
    h.saveResult = { canceled: true }
    expect(await invoke('export:csv', 'q.csv', ['a'], [])).toBeNull()
    expect(h.showSaveDialog).toHaveBeenCalledWith({ defaultPath: 'q.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
    h.saveResult = { canceled: false }
    expect(await invoke('export:csv', 'q.csv', ['a'], [])).toBeNull()
    expect(h.writeFile).not.toHaveBeenCalled()
  })
})
