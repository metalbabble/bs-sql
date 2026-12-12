// Renderer test setup: jest-dom matchers, a fully mocked window.bsSql, and a clipboard stub.
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, vi, type Mock } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { BsSqlApi } from '../../src/shared/types'
import { editors, FakeEditor } from './fakes/monaco-react'

type MockedApi = { [K in keyof BsSqlApi]: Mock<BsSqlApi[K]> }

const methods: (keyof BsSqlApi)[] = [
  'listProfiles', 'saveProfile', 'deleteProfile', 'parseConnectionString', 'testConnection', 'disconnect',
  'listDatabases', 'getMetadata', 'scriptObject', 'execute', 'cancel', 'closeSession',
  'loadTableDesign', 'loadEditableTable', 'runScript', 'exportCsv',
  'azAccounts', 'azServers', 'azDatabases', 'azLogin'
]

// The renderer captures window.bsSql at import time, so the object is created once and its
// functions are reset (never replaced) between tests.
export const bsSql = Object.fromEntries(methods.map((m) => [m, vi.fn()])) as unknown as MockedApi
;(window as unknown as { bsSql: MockedApi }).bsSql = bsSql

export const clipboard = { writeText: vi.fn(async (_: string) => {}) }
Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })

/** Sensible defaults so components can mount without each test stubbing every call. */
export function resetApi(): void {
  for (const m of methods) bsSql[m].mockReset()
  bsSql.listProfiles.mockResolvedValue([])
  bsSql.listDatabases.mockResolvedValue([])
  bsSql.getMetadata.mockResolvedValue({ objects: [], columns: [] })
  bsSql.closeSession.mockResolvedValue(undefined)
  bsSql.cancel.mockResolvedValue(undefined)
  bsSql.disconnect.mockResolvedValue(undefined)
  bsSql.deleteProfile.mockResolvedValue(undefined)
  bsSql.azAccounts.mockResolvedValue([])
  bsSql.azServers.mockResolvedValue([])
}

beforeEach(() => {
  resetApi()
  clipboard.writeText.mockClear()
  editors.length = 0
  FakeEditor.mountWithModel = true
})

afterEach(() => {
  cleanup()
})
