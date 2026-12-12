// Persists connection profiles in the app's userData folder.
// Passwords are encrypted with Electron safeStorage (OS keychain-backed) when available.
import { app, safeStorage } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { ConnectionProfile } from '../shared/types'

interface StoredProfile extends Omit<ConnectionProfile, 'password'> {
  encPassword?: string
}

const file = (): string => path.join(app.getPath('userData'), 'connections.json')

// In-memory copy of profiles, with decrypted passwords (and session-only passwords).
const cache = new Map<string, ConnectionProfile>()
let loading: Promise<void> | null = null

function load(): Promise<void> {
  return (loading ??= readFromDisk())
}

async function readFromDisk(): Promise<void> {
  try {
    const raw = JSON.parse(await fs.readFile(file(), 'utf8')) as StoredProfile[]
    const canDecrypt = await safeStorage.isAsyncEncryptionAvailable()
    for (const s of raw) {
      const { encPassword, ...rest } = s
      const p: ConnectionProfile = { ...rest }
      if (encPassword && canDecrypt) {
        try {
          p.password = (await safeStorage.decryptStringAsync(Buffer.from(encPassword, 'base64'))).result
        } catch {
          /* key changed; user must re-enter */
        }
      }
      cache.set(p.id, p)
    }
  } catch {
    /* no file yet */
  }
}

async function persist(): Promise<void> {
  const canEncrypt = await safeStorage.isAsyncEncryptionAvailable()
  const out: StoredProfile[] = []
  for (const p of cache.values()) {
    const { password, ...rest } = p
    const s: StoredProfile = { ...rest }
    if (p.auth === 'sql' && p.savePassword && password && canEncrypt) {
      s.encPassword = (await safeStorage.encryptStringAsync(password)).toString('base64')
    }
    out.push(s)
  }
  await fs.mkdir(path.dirname(file()), { recursive: true })
  await fs.writeFile(file(), JSON.stringify(out, null, 2), 'utf8')
}

export async function listProfiles(): Promise<ConnectionProfile[]> {
  await load()
  // Never send passwords back to the renderer.
  return [...cache.values()].map(({ password: _pw, ...p }) => p)
}

export async function getProfile(id: string): Promise<ConnectionProfile> {
  await load()
  const p = cache.get(id)
  if (!p) throw new Error(`Unknown connection ${id}`)
  return p
}

export async function saveProfile(p: ConnectionProfile): Promise<ConnectionProfile> {
  await load()
  const id = p.id || randomUUID()
  const existing = cache.get(id)
  // An empty password on update means "keep the existing one".
  const password = p.password || existing?.password
  const merged: ConnectionProfile = { ...p, id, password }
  cache.set(id, merged)
  await persist()
  const { password: _pw, ...safe } = merged
  return safe
}

export async function deleteProfile(id: string): Promise<void> {
  await load()
  cache.delete(id)
  await persist()
}
