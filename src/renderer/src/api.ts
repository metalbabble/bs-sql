import type { BsSqlApi } from '../../shared/types'

declare global {
  interface Window {
    bsSql: BsSqlApi
  }
}

export const api: BsSqlApi = window.bsSql

/** Strip Electron's IPC wrapper from error messages. */
export function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}

export const newId = (): string => Math.random().toString(36).slice(2, 10)
