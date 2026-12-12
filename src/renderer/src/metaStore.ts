// Renderer-side cache of database metadata (objects + columns), shared by the explorer and autocomplete.
import { useSyncExternalStore } from 'react'
import type { DatabaseMetadata } from '../../shared/types'
import { api } from './api'

const cache = new Map<string, DatabaseMetadata>()
const inflight = new Map<string, Promise<DatabaseMetadata>>()
const listeners = new Set<() => void>()
let version = 0

const key = (pid: string, db: string): string => `${pid}|${db}`
const notify = (): void => {
  version++
  listeners.forEach((l) => l())
}

export function getMeta(pid: string, db: string): DatabaseMetadata | undefined {
  return cache.get(key(pid, db))
}

export function loadMeta(pid: string, db: string, force = false): Promise<DatabaseMetadata> {
  const k = key(pid, db)
  if (!force) {
    const hit = cache.get(k)
    if (hit) return Promise.resolve(hit)
    const pending = inflight.get(k)
    if (pending) return pending
  }
  const p = api
    .getMetadata(pid, db)
    .then((m) => {
      cache.set(k, m)
      notify()
      return m
    })
    .finally(() => inflight.delete(k))
  inflight.set(k, p)
  return p
}

export function clearMeta(pid: string): void {
  for (const k of [...cache.keys()]) if (k.startsWith(pid + '|')) cache.delete(k)
  notify()
}

export function useMetaVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version
  )
}
