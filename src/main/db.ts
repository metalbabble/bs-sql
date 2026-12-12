// Connection pooling and query execution against SQL Server via the mssql (tedious) driver.
import sql from 'mssql'
import type { CellValue, ConnectionProfile, ExecuteRequest, QueryMessage, QueryResult, ResultSet } from '../shared/types'
import { getProfile } from './store'
import { getSqlToken } from './auth'

interface PoolEntry {
  pool: sql.ConnectionPool
  /** Epoch ms after which the access token is considered stale (token auth only). */
  expires?: number
}

/** Shared pools for metadata / scripted work, keyed by profileId|database. */
const pools = new Map<string, Promise<PoolEntry>>()

/** Dedicated single-connection pools per query tab, so session state (temp tables, SET options, transactions) persists. */
interface Session {
  key: string
  entry: Promise<PoolEntry>
  current?: sql.Request
  canceled?: boolean
}
const sessions = new Map<string, Session>()

const TOKEN_SKEW_MS = 5 * 60 * 1000

async function buildConfig(p: ConnectionProfile, database: string, max: number): Promise<{ config: sql.config; expires?: number }> {
  const config: sql.config = {
    server: p.server,
    port: p.port || undefined,
    database: database || undefined,
    requestTimeout: 0, // ad-hoc queries may legitimately run long; use Cancel instead
    connectionTimeout: 30000,
    options: {
      encrypt: p.encrypt,
      trustServerCertificate: p.trustServerCertificate,
      // Race all resolved addresses instead of trying them in order. mDNS names (e.g. host.local) often
      // resolve to an unscoped IPv6 link-local address first, which hangs until timeout before IPv4 is tried.
      multiSubnetFailover: true,
      appName: 'bs-sql',
      useUTC: true,
      enableArithAbort: true
    },
    pool: { max, min: 0, idleTimeoutMillis: max === 1 ? 24 * 3600 * 1000 : 5 * 60 * 1000 }
  }
  if (p.auth === 'sql') {
    if (!p.user) throw new Error('A user name is required for SQL authentication')
    if (!p.password) throw new Error('No password available for this connection. Edit the connection and enter it.')
    config.user = p.user
    config.password = p.password
    return { config }
  }
  const token = await getSqlToken(p)
  config.authentication = {
    type: 'azure-active-directory-access-token',
    options: { token: token.token }
  }
  return { config, expires: token.expiresOnTimestamp }
}

/**
 * Connect a pool, rewriting socket failures so the underlying cause is visible. tedious wraps per-address
 * socket errors in an AggregateError ("Could not connect (sequence)") that hides codes like EHOSTUNREACH.
 */
async function connectPool(pool: sql.ConnectionPool): Promise<void> {
  try {
    await pool.connect()
  } catch (err) {
    const e = err as Error & { originalError?: Error }
    const inner = (e.originalError ?? e) as Error & { cause?: unknown }
    const agg = inner.cause instanceof AggregateError ? inner.cause : undefined
    const causes = (agg?.errors ?? []) as (Error & { code?: string })[]
    if (causes.length) {
      let msg = `${e.message} [${causes.map((c) => c.code ?? c.message).join(', ')}]`
      if (process.platform === 'darwin' && causes.some((c) => c.code === 'EHOSTUNREACH')) {
        msg +=
          '\nmacOS may be blocking this app from reaching the local network. Allow bs-sql in ' +
          'System Settings > Privacy & Security > Local Network, then retry.'
      }
      e.message = msg
    }
    throw e
  }
}

async function openPool(p: ConnectionProfile, database: string, max: number): Promise<PoolEntry> {
  const { config, expires } = await buildConfig(p, database, max)
  const pool = new sql.ConnectionPool(config)
  pool.on('error', (err) => console.error('[pool]', err))
  await connectPool(pool)
  return { pool, expires }
}

function isStale(e: PoolEntry): boolean {
  return !!e.expires && Date.now() > e.expires - TOKEN_SKEW_MS
}

export async function getPool(profileId: string, database: string): Promise<sql.ConnectionPool> {
  const key = `${profileId}|${database}`
  let pending = pools.get(key)
  if (pending) {
    try {
      const e = await pending
      if (!isStale(e) && e.pool.connected) return e.pool
      e.pool.close().catch(() => {})
    } catch {
      /* previous attempt failed; retry below */
    }
    pools.delete(key)
  }
  const p = await getProfile(profileId)
  pending = openPool(p, database, 4)
  pools.set(key, pending)
  try {
    return (await pending).pool
  } catch (err) {
    pools.delete(key)
    throw err
  }
}

async function getSessionPool(req: ExecuteRequest, messages: QueryMessage[]): Promise<{ pool: sql.ConnectionPool; session: Session }> {
  const key = `${req.profileId}|${req.database}`
  let s = sessions.get(req.sessionId)
  if (s && s.key !== key) {
    await closeSession(req.sessionId)
    s = undefined
  }
  if (s) {
    try {
      const e = await s.entry
      if (!isStale(e) && e.pool.connected) return { pool: e.pool, session: s }
      e.pool.close().catch(() => {})
      messages.push({ kind: 'info', text: 'Reconnected (session was closed or token expired). Session state was reset.' })
    } catch {
      /* retry */
    }
  }
  const p = await getProfile(req.profileId)
  const entry = openPool(p, req.database, 1)
  s = { key, entry }
  sessions.set(req.sessionId, s)
  try {
    return { pool: (await entry).pool, session: s }
  } catch (err) {
    sessions.delete(req.sessionId)
    throw err
  }
}

export async function closeSession(sessionId: string): Promise<void> {
  const s = sessions.get(sessionId)
  sessions.delete(sessionId)
  if (s) {
    try {
      await (await s.entry).pool.close()
    } catch {
      /* ignore */
    }
  }
}

export async function disconnectProfile(profileId: string): Promise<void> {
  const closing: Promise<unknown>[] = []
  for (const [k, v] of pools) {
    if (k.startsWith(profileId + '|')) {
      pools.delete(k)
      closing.push(v.then((e) => e.pool.close()).catch(() => {}))
    }
  }
  for (const [id, s] of sessions) {
    if (s.key.startsWith(profileId + '|')) closing.push(closeSession(id))
  }
  await Promise.all(closing)
}

export async function closeAll(): Promise<void> {
  const ids = new Set([...pools.keys()].map((k) => k.split('|')[0]))
  for (const [, s] of sessions) ids.add(s.key.split('|')[0])
  await Promise.all([...ids].map(disconnectProfile))
}

// ---------------------------------------------------------------------------
// Batch splitting (GO separators, like sqlcmd/SSMS)

export interface Batch {
  text: string
  /** 0-based line where this batch starts in the input. */
  startLine: number
  repeat: number
}

export function splitBatches(input: string): Batch[] {
  const lines = input.split(/\r?\n/)
  const batches: Batch[] = []
  let buf: string[] = []
  let start = 0
  let inBlock = false
  let inString = false
  const goRe = /^\s*go(?:\s+(\d+))?\s*(?:--.*)?$/i

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!inBlock && !inString) {
      const m = goRe.exec(line)
      if (m) {
        if (buf.join('\n').trim()) batches.push({ text: buf.join('\n'), startLine: start, repeat: m[1] ? Number(m[1]) : 1 })
        buf = []
        start = i + 1
        continue
      }
    }
    // Track block comment / string state so GO inside them is ignored.
    for (let j = 0; j < line.length; j++) {
      const c = line[j]
      const n = line[j + 1]
      if (inBlock) {
        if (c === '*' && n === '/') {
          inBlock = false
          j++
        }
      } else if (inString) {
        if (c === "'") {
          if (n === "'") j++
          else inString = false
        }
      } else if (c === '-' && n === '-') {
        break
      } else if (c === '/' && n === '*') {
        inBlock = true
        j++
      } else if (c === "'") {
        inString = true
      }
    }
    buf.push(line)
  }
  if (buf.join('\n').trim()) batches.push({ text: buf.join('\n'), startLine: start, repeat: 1 })
  return batches
}

// ---------------------------------------------------------------------------
// Value formatting

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

function formatDate(d: Date, decl: string): string {
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`
  switch (decl) {
    case 'date':
      return date
    case 'time':
      return time
    case 'datetimeoffset':
      return `${date} ${time} +00:00`
    case 'smalldatetime':
      return `${date} ${time.slice(0, 5)}:00`
    default:
      return `${date} ${time}`
  }
}

const MAX_BINARY_BYTES = 8192

export function serializeValue(v: unknown, decl = ''): CellValue {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'bigint') return v.toString()
  if (v instanceof Date) return isNaN(v.getTime()) ? null : formatDate(v, decl)
  if (Buffer.isBuffer(v)) {
    const hex = v.subarray(0, MAX_BINARY_BYTES).toString('hex').toUpperCase()
    return '0x' + hex + (v.length > MAX_BINARY_BYTES ? '…' : '')
  }
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

// mssql's column.type is a type factory function carrying a `declaration` (e.g. 'nvarchar').
interface MssqlColumnMeta {
  name: string
  type?: { declaration?: string }
}

function declOf(c: MssqlColumnMeta): string {
  return c.type?.declaration ?? 'unknown'
}

// ---------------------------------------------------------------------------
// Execution

interface SqlError {
  message: string
  number?: number
  class?: number
  state?: number
  lineNumber?: number
  procName?: string
  precedingErrors?: SqlError[]
}

function formatError(err: SqlError, lineBase: number): QueryMessage {
  const line = err.lineNumber ? lineBase + err.lineNumber : undefined
  if (err.number !== undefined) {
    const proc = err.procName ? `, Procedure ${err.procName}` : ''
    return {
      kind: 'error',
      text: `Msg ${err.number}, Level ${err.class ?? 16}, State ${err.state ?? 1}${proc}, Line ${line ?? '?'}\n${err.message}`,
      line: err.procName ? undefined : line
    }
  }
  return { kind: 'error', text: err.message }
}

function runBatch(
  pool: sql.ConnectionPool,
  text: string,
  lineBase: number,
  maxRows: number,
  sets: ResultSet[],
  messages: QueryMessage[],
  onRequest: (r: sql.Request) => void
): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new sql.Request(pool)
    request.stream = true
    request.arrayRowMode = true
    onRequest(request)
    let current: ResultSet | undefined
    let decls: string[] = []
    let hadError = false

    request.on('recordset', (cols: MssqlColumnMeta[]) => {
      decls = cols.map(declOf)
      current = {
        columns: cols.map((c, i) => ({ name: c.name || '(No column name)', type: decls[i] })),
        rows: [],
        truncated: false
      }
      sets.push(current)
    })
    request.on('row', (row: unknown[]) => {
      if (!current) return
      if (current.rows.length >= maxRows) {
        current.truncated = true
        return
      }
      current.rows.push(row.map((v, i) => serializeValue(v, decls[i])))
    })
    request.on('rowsaffected', (n: number) => {
      messages.push({ kind: 'rows', text: `(${n} row${n === 1 ? '' : 's'} affected)` })
    })
    request.on('info', (info: { message: string }) => {
      messages.push({ kind: 'info', text: info.message })
    })
    request.on('error', (err: SqlError) => {
      hadError = true
      for (const pe of err.precedingErrors ?? []) messages.push(formatError(pe, lineBase))
      messages.push(formatError(err, lineBase))
    })
    request.on('done', () => resolve(hadError))
    // batch() sends a raw SQL batch (like SSMS); query() would wrap it in sp_executesql,
    // which scopes #temp tables to that call so they'd vanish before the next execution.
    request.batch(text)
  })
}

async function executeBatches(
  pool: sql.ConnectionPool,
  input: string,
  lineOffset: number,
  maxRows: number,
  messages: QueryMessage[],
  session?: Session
): Promise<QueryResult> {
  const t0 = Date.now()
  const sets: ResultSet[] = []
  let hadError = false
  for (const b of splitBatches(input)) {
    for (let i = 0; i < b.repeat; i++) {
      if (session?.canceled) break
      const err = await runBatch(pool, b.text, lineOffset + b.startLine, maxRows, sets, messages, (r) => {
        if (session) session.current = r
      })
      hadError ||= err
    }
    if (session?.canceled) break
  }
  const canceled = !!session?.canceled
  if (canceled) messages.push({ kind: 'error', text: 'Query was canceled by user.' })
  if (session) {
    session.current = undefined
    session.canceled = false
  }
  return { resultSets: sets, messages, elapsedMs: Date.now() - t0, canceled, hadError }
}

export async function execute(req: ExecuteRequest): Promise<QueryResult> {
  const messages: QueryMessage[] = []
  const t0 = Date.now()
  let pool: sql.ConnectionPool
  let session: Session
  try {
    ;({ pool, session } = await getSessionPool(req, messages))
  } catch (err) {
    return {
      resultSets: [],
      messages: [...messages, { kind: 'error', text: `Connection failed: ${(err as Error).message}` }],
      elapsedMs: Date.now() - t0,
      canceled: false,
      hadError: true
    }
  }
  session.canceled = false
  return executeBatches(pool, req.sql, req.lineOffset, req.maxRows ?? 100_000, messages, session)
}

export async function cancel(sessionId: string): Promise<void> {
  const s = sessions.get(sessionId)
  if (!s) return
  s.canceled = true
  s.current?.cancel()
}

/** Run a generated script (designer / edit data) on the shared pool. */
export async function runScript(profileId: string, database: string, script: string): Promise<QueryResult> {
  const pool = await getPool(profileId, database)
  return executeBatches(pool, script, 0, 1000, [])
}

/** Simple parameterless query helper returning rows as objects. */
export async function query<T = Record<string, unknown>>(profileId: string, database: string, text: string): Promise<T[]> {
  const pool = await getPool(profileId, database)
  const r = await pool.request().query(text)
  return r.recordset as T[]
}

export async function testConnection(p: ConnectionProfile): Promise<string> {
  const { config } = await buildConfig(p, p.database ?? '', 1)
  const pool = new sql.ConnectionPool(config)
  try {
    await connectPool(pool)
    const r = await pool.request().query('SELECT @@VERSION AS v, DB_NAME() AS db, SUSER_SNAME() AS login')
    const row = r.recordset[0] as { v: string; db: string; login: string }
    return `Connected as ${row.login} to ${row.db}\n${String(row.v).split('\n')[0]}`
  } finally {
    pool.close().catch(() => {})
  }
}

export async function listDatabases(profileId: string): Promise<string[]> {
  const p = await getProfile(profileId)
  const dflt = p.database ?? ''
  try {
    const rows = await query<{ name: string }>(
      profileId,
      dflt,
      `SELECT name FROM sys.databases WHERE state_desc = 'ONLINE' AND HAS_DBACCESS(name) = 1 ORDER BY CASE WHEN database_id <= 4 THEN 1 ELSE 0 END, name`
    )
    const names = rows.map((r) => r.name)
    if (dflt && !names.includes(dflt)) names.unshift(dflt)
    return names
  } catch (err) {
    if (dflt) return [dflt]
    throw err
  }
}
