import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import type { ConnectionProfile } from '../../src/shared/types'

const state = { dir: '', available: true, failDecrypt: false }

vi.mock('electron', () => ({
  app: { getPath: () => state.dir },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => state.available,
    encryptStringAsync: async (s: string) => Buffer.from('enc:' + s),
    decryptStringAsync: async (b: Buffer) => {
      if (state.failDecrypt) throw new Error('key changed')
      return { result: b.toString().replace(/^enc:/, '') }
    }
  }
}))

async function load(): Promise<typeof import('../../src/main/store')> {
  vi.resetModules()
  return import('../../src/main/store')
}

const file = (): string => path.join(state.dir, 'connections.json')
const onDisk = (): Record<string, unknown>[] => JSON.parse(readFileSync(file(), 'utf8'))

const sqlProfile = (over: Partial<ConnectionProfile> = {}): ConnectionProfile => ({
  id: '',
  name: 'local',
  server: 'localhost',
  auth: 'sql',
  user: 'sa',
  password: 'secret',
  savePassword: true,
  encrypt: true,
  trustServerCertificate: false,
  ...over
})

beforeEach(() => {
  state.dir = path.join(mkdtempSync(path.join(tmpdir(), 'bs-sql-store-')), 'nested')
  state.available = true
  state.failDecrypt = false
})

afterEach(() => rmSync(path.dirname(state.dir), { recursive: true, force: true }))

describe('profile storage [001/FR-001] [001/FR-005]', () => {
  it('starts empty when no file exists', async () => {
    const store = await load()
    expect(await store.listProfiles()).toEqual([])
    await expect(store.getProfile('nope')).rejects.toThrow('Unknown connection nope')
  })

  it('saves with a generated id, encrypts the password on disk, and never returns it', async () => {
    const store = await load()
    const saved = await store.saveProfile(sqlProfile())
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(saved).not.toHaveProperty('password')
    const disk = onDisk()
    expect(disk[0]).not.toHaveProperty('password')
    expect(Buffer.from(disk[0].encPassword as string, 'base64').toString()).toBe('enc:secret')
    expect(JSON.stringify(disk)).not.toContain('"secret"')
    expect(await store.listProfiles()).toEqual([saved])
    expect((await store.getProfile(saved.id)).password).toBe('secret')
  })

  it('reloads and decrypts saved passwords after restart', async () => {
    const id = (await (await load()).saveProfile(sqlProfile())).id
    const store = await load()
    expect((await store.getProfile(id)).password).toBe('secret')
  })

  it('keeps the existing password when an update leaves it blank [001/FR-001]', async () => {
    const store = await load()
    const { id } = await store.saveProfile(sqlProfile())
    await store.saveProfile(sqlProfile({ id, password: '', name: 'renamed' }))
    const p = await store.getProfile(id)
    expect(p).toMatchObject({ name: 'renamed', password: 'secret' })
  })

  it('does not persist passwords unless opted in, for SQL auth, with encryption available', async () => {
    const store = await load()
    await store.saveProfile(sqlProfile({ savePassword: false }))
    await store.saveProfile(sqlProfile({ auth: 'azure-cli' }))
    state.available = false
    await store.saveProfile(sqlProfile())
    expect(onDisk().every((s) => !('encPassword' in s))).toBe(true)
  })

  it('keeps session-only passwords in memory', async () => {
    const store = await load()
    const { id } = await store.saveProfile(sqlProfile({ savePassword: false }))
    expect((await store.getProfile(id)).password).toBe('secret')
  })

  it('drops a password that can no longer be decrypted', async () => {
    const id = (await (await load()).saveProfile(sqlProfile())).id
    state.failDecrypt = true
    const store = await load()
    expect((await store.getProfile(id)).password).toBeUndefined()
  })

  it('skips decryption when encryption is unavailable', async () => {
    const id = (await (await load()).saveProfile(sqlProfile())).id
    state.available = false
    const store = await load()
    expect((await store.getProfile(id)).password).toBeUndefined()
  })

  it('loads profiles without a stored password', async () => {
    const store0 = await load()
    await store0.saveProfile(sqlProfile({ auth: 'azure-cli', password: undefined }))
    const store = await load()
    expect(await store.listProfiles()).toHaveLength(1)
  })

  it('tolerates a corrupt file', async () => {
    await (await load()).saveProfile(sqlProfile())
    writeFileSync(file(), '{not json')
    const store = await load()
    expect(await store.listProfiles()).toEqual([])
  })

  it('deletes profiles', async () => {
    const store = await load()
    const { id } = await store.saveProfile(sqlProfile())
    await store.deleteProfile(id)
    expect(await store.listProfiles()).toEqual([])
    expect(existsSync(file())).toBe(true)
    expect(onDisk()).toEqual([])
  })
})
