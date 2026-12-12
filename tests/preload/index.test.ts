import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  exposed: {} as Record<string, unknown>,
  invoke: vi.fn(async (..._a: unknown[]) => 'result')
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: unknown) => (h.exposed[key] = api) },
  ipcRenderer: { invoke: h.invoke }
}))

await import('../../src/preload/index')

describe('preload bridge (Constitution III)', () => {
  const api = (): Record<string, (...a: unknown[]) => Promise<unknown>> => h.exposed.bsSql as never

  it('exposes window.bsSql with every API method', () => {
    expect(Object.keys(api()).sort()).toEqual(
      [
        'listProfiles', 'saveProfile', 'deleteProfile', 'parseConnectionString', 'testConnection', 'disconnect',
        'listDatabases', 'getMetadata', 'scriptObject', 'execute', 'cancel', 'closeSession',
        'loadTableDesign', 'loadEditableTable', 'runScript', 'exportCsv',
        'azAccounts', 'azServers', 'azDatabases', 'azLogin'
      ].sort()
    )
  })

  it('maps each method to its IPC channel and forwards arguments', async () => {
    const channels: Record<string, string> = {
      listProfiles: 'profiles:list', saveProfile: 'profiles:save', deleteProfile: 'profiles:delete',
      parseConnectionString: 'profiles:parse', testConnection: 'profiles:test', disconnect: 'profiles:disconnect',
      listDatabases: 'db:list', getMetadata: 'db:metadata', scriptObject: 'db:script',
      execute: 'query:execute', cancel: 'query:cancel', closeSession: 'query:close',
      loadTableDesign: 'db:design', loadEditableTable: 'db:editable', runScript: 'db:runScript',
      exportCsv: 'export:csv', azAccounts: 'az:accounts', azServers: 'az:servers', azDatabases: 'az:databases', azLogin: 'az:login'
    }
    for (const [method, ch] of Object.entries(channels)) {
      h.invoke.mockClear()
      expect(await api()[method]('a', 2)).toBe('result')
      expect(h.invoke).toHaveBeenCalledWith(ch, 'a', 2)
    }
  })
})
