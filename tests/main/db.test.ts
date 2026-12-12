import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { ConnectionProfile, ExecuteRequest } from '../../src/shared/types'

// ---------------------------------------------------------------------------
// Scriptable fake of the mssql driver

const h = vi.hoisted(() => ({
  connectErrors: [] as unknown[],
  closeError: null as unknown,
  batches: [] as string[],
  queries: [] as string[],
  onBatch: (_r: unknown, _t: string): void => {},
  onQuery: (_t: string): unknown => ({ recordset: [] }),
  pools: [] as unknown[],
  requests: [] as unknown[],
  profiles: {} as Record<string, unknown>,
  token: { token: 'tok', expiresOnTimestamp: 0 }
}))

class FakePool extends EventEmitter {
  connected = false
  closed = 0
  constructor(public config: Record<string, unknown>) {
    super()
    h.pools.push(this)
  }
  async connect(): Promise<void> {
    const err = h.connectErrors.shift()
    if (err) throw err
    this.connected = true
  }
  async close(): Promise<void> {
    this.connected = false
    this.closed++
    if (h.closeError) throw h.closeError
  }
  request(): FakeRequest {
    return new FakeRequest(this)
  }
}

class FakeRequest extends EventEmitter {
  stream = false
  arrayRowMode = false
  canceled = false
  constructor(public pool: FakePool) {
    super()
    h.requests.push(this)
  }
  batch(text: string): void {
    h.batches.push(text)
    queueMicrotask(() => h.onBatch(this, text))
  }
  cancel(): void {
    this.canceled = true
  }
  async query(text: string): Promise<unknown> {
    h.queries.push(text)
    return h.onQuery(text)
  }
}

vi.mock('mssql', () => ({ default: { ConnectionPool: FakePool, Request: FakeRequest } }))
vi.mock('../../src/main/store', () => ({
  getProfile: async (id: string) => {
    const p = h.profiles[id]
    if (!p) throw new Error(`Unknown connection ${id}`)
    return p
  }
}))
vi.mock('../../src/main/auth', () => ({ getSqlToken: async () => h.token }))

type Db = typeof import('../../src/main/db')
async function load(): Promise<Db> {
  vi.resetModules()
  return import('../../src/main/db')
}

const sqlP: ConnectionProfile = {
  id: 'p1',
  name: 'n',
  server: 'srv',
  auth: 'sql',
  user: 'sa',
  password: 'pw',
  encrypt: true,
  trustServerCertificate: false
}
const tokenP: ConnectionProfile = { ...sqlP, id: 'p2', auth: 'azure-cli', user: undefined, password: undefined }

const pool = (i: number): FakePool => h.pools[i] as FakePool
const req = (i: number): FakeRequest => h.requests[i] as FakeRequest

/** A batch handler that just completes. */
const done = (r: unknown): void => void (r as FakeRequest).emit('done')

const exec = (over: Partial<ExecuteRequest> = {}): ExecuteRequest => ({
  sessionId: 'tab1',
  profileId: 'p1',
  database: 'db1',
  sql: 'SELECT 1',
  lineOffset: 0,
  ...over
})

beforeEach(() => {
  h.connectErrors = []
  h.closeError = null
  h.batches = []
  h.queries = []
  h.onBatch = done
  h.onQuery = () => ({ recordset: [] })
  h.pools = []
  h.requests = []
  h.profiles = { p1: sqlP, p2: tokenP }
  h.token = { token: 'tok', expiresOnTimestamp: Date.now() + 3600_000 }
})

afterEach(() => vi.useRealTimers())

// ---------------------------------------------------------------------------

describe('splitBatches [001/FR-012]', () => {
  it('splits on GO lines and records start lines', async () => {
    const { splitBatches } = await load()
    expect(splitBatches('select 1\nGO\nselect 2\n  go  \nselect 3')).toEqual([
      { text: 'select 1', startLine: 0, repeat: 1 },
      { text: 'select 2', startLine: 2, repeat: 1 },
      { text: 'select 3', startLine: 4, repeat: 1 }
    ])
  })

  it('supports GO n and trailing comments, and skips empty batches', async () => {
    const { splitBatches } = await load()
    expect(splitBatches('\nGO\ninsert t default values\r\nGO 3 -- repeat\n\n')).toEqual([{ text: 'insert t default values', startLine: 2, repeat: 3 }])
  })

  it('ignores GO inside strings and block comments, and handles escaped quotes and line comments', async () => {
    const { splitBatches } = await load()
    const sql = ["select 'it''s", 'GO', "'", '/* start', 'GO', '*/ select 1 -- GO', 'GO', 'select 2']
    const b = splitBatches(sql.join('\n'))
    expect(b).toHaveLength(2)
    expect(b[0].text).toBe(sql.slice(0, 6).join('\n'))
    expect(b[1]).toEqual({ text: 'select 2', startLine: 7, repeat: 1 })
  })

  it('does not treat GO as a separator mid-line', async () => {
    const { splitBatches } = await load()
    expect(splitBatches('select 1 go')).toHaveLength(1)
    expect(splitBatches('GOTO x')).toHaveLength(1)
  })
})

describe('serializeValue', () => {
  it('passes through primitives and converts booleans and bigints', async () => {
    const { serializeValue } = await load()
    expect(serializeValue(null)).toBeNull()
    expect(serializeValue(undefined)).toBeNull()
    expect(serializeValue(42)).toBe(42)
    expect(serializeValue('x')).toBe('x')
    expect(serializeValue(true)).toBe(1)
    expect(serializeValue(false)).toBe(0)
    expect(serializeValue(12345678901234567890n)).toBe('12345678901234567890')
  })

  it('formats dates in UTC by declared type', async () => {
    const { serializeValue } = await load()
    const d = new Date(Date.UTC(2024, 0, 2, 3, 4, 5, 6))
    expect(serializeValue(d, 'date')).toBe('2024-01-02')
    expect(serializeValue(d, 'time')).toBe('03:04:05.006')
    expect(serializeValue(d, 'datetimeoffset')).toBe('2024-01-02 03:04:05.006 +00:00')
    expect(serializeValue(d, 'smalldatetime')).toBe('2024-01-02 03:04:00')
    expect(serializeValue(d, 'datetime2')).toBe('2024-01-02 03:04:05.006')
    expect(serializeValue(d)).toBe('2024-01-02 03:04:05.006')
    expect(serializeValue(new Date(NaN))).toBeNull()
  })

  it('renders binary as hex, truncated after 8 KB', async () => {
    const { serializeValue } = await load()
    expect(serializeValue(Buffer.from([0xde, 0xad]))).toBe('0xDEAD')
    const big = serializeValue(Buffer.alloc(8193, 0xab)) as string
    expect(big.startsWith('0xABAB')).toBe(true)
    expect(big.endsWith('…')).toBe(true)
    expect(big.length).toBe(2 + 8192 * 2 + 1)
  })

  it('JSON-encodes other objects and falls back to String()', async () => {
    const { serializeValue } = await load()
    expect(serializeValue({ a: 1 })).toBe('{"a":1}')
    const circ: Record<string, unknown> = {}
    circ.self = circ
    expect(serializeValue(circ)).toBe('[object Object]')
  })
})

describe('connection configuration [001/FR-006] [001/FR-016]', () => {
  it('builds a SQL login config with defaults', async () => {
    const db = await load()
    await db.getPool('p1', '')
    expect(pool(0).config).toEqual({
      server: 'srv',
      port: undefined,
      database: undefined,
      requestTimeout: 0,
      connectionTimeout: 30000,
      options: {
        encrypt: true,
        trustServerCertificate: false,
        multiSubnetFailover: true,
        appName: 'bs-sql',
        useUTC: true,
        enableArithAbort: true
      },
      pool: { max: 4, min: 0, idleTimeoutMillis: 300000 },
      user: 'sa',
      password: 'pw'
    })
  })

  it('uses an Entra access token for Azure auth', async () => {
    h.profiles.p2 = { ...tokenP, port: 1444 }
    const db = await load()
    await db.getPool('p2', 'mydb')
    expect(pool(0).config).toMatchObject({
      port: 1444,
      database: 'mydb',
      authentication: { type: 'azure-active-directory-access-token', options: { token: 'tok' } }
    })
  })

  it('requires a user and a password for SQL auth', async () => {
    h.profiles.p1 = { ...sqlP, user: '' }
    const db = await load()
    await expect(db.getPool('p1', '')).rejects.toThrow('A user name is required')
    h.profiles.p1 = { ...sqlP, password: undefined }
    await expect(db.getPool('p1', '')).rejects.toThrow('No password available')
  })

  it('logs pool errors instead of crashing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = await load()
    await db.getPool('p1', '')
    pool(0).emit('error', new Error('socket'))
    expect(spy).toHaveBeenCalledWith('[pool]', expect.any(Error))
  })
})

describe('connection errors', () => {
  const socketError = (codes: (string | undefined)[]): Error => {
    const causes = codes.map((c) => Object.assign(new Error('msg-' + c), c ? { code: c } : {}))
    const inner = Object.assign(new Error('inner'), { cause: new AggregateError(causes) })
    return Object.assign(new Error('Failed to connect'), { originalError: inner })
  }
  const realPlatform = process.platform
  afterEach(() => Object.defineProperty(process, 'platform', { value: realPlatform }))

  it('surfaces underlying socket codes', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    const db = await load()
    h.connectErrors.push(socketError(['ECONNREFUSED', undefined]))
    await expect(db.getPool('p1', '')).rejects.toThrow('Failed to connect [ECONNREFUSED, msg-undefined]')
  })

  it('adds a macOS Local Network hint on EHOSTUNREACH', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const db = await load()
    h.connectErrors.push(socketError(['EHOSTUNREACH']))
    await expect(db.getPool('p1', '')).rejects.toThrow(/Local Network/)
    h.connectErrors.push(socketError(['ETIMEDOUT']))
    await expect(db.getPool('p1', '')).rejects.toThrow(/^Failed to connect \[ETIMEDOUT\]$/)
  })

  it('rethrows other errors unchanged', async () => {
    const db = await load()
    h.connectErrors.push(new Error('Login failed for user'))
    await expect(db.getPool('p1', '')).rejects.toThrow(/^Login failed for user$/)
    h.connectErrors.push(Object.assign(new Error('agg empty'), { cause: new AggregateError([]) }))
    await expect(db.getPool('p1', '')).rejects.toThrow(/^agg empty$/)
  })
})

describe('shared pools', () => {
  it('reuses a connected pool per profile and database', async () => {
    const db = await load()
    const a = await db.getPool('p1', 'x')
    expect(await db.getPool('p1', 'x')).toBe(a)
    expect(await db.getPool('p1', 'y')).not.toBe(a)
    expect(h.pools).toHaveLength(2)
  })

  it('reopens a pool whose token is about to expire', async () => {
    h.token = { token: 'tok', expiresOnTimestamp: Date.now() + 60_000 } // inside the 5 min skew
    const db = await load()
    await db.getPool('p2', '')
    h.closeError = new Error('close failed') // ignored
    await db.getPool('p2', '')
    expect(h.pools).toHaveLength(2)
    expect(pool(0).closed).toBe(1)
  })

  it('reopens a disconnected pool and retries after a failed attempt', async () => {
    const db = await load()
    await db.getPool('p1', '')
    pool(0).connected = false
    await db.getPool('p1', '')
    expect(h.pools).toHaveLength(2)

    h.connectErrors.push(new Error('down'))
    await expect(db.getPool('p1', 'z')).rejects.toThrow('down')
    const retried = await db.getPool('p1', 'z')
    expect(retried).toBe(pool(3))
  })

  it('a pending failure is retried by the next caller', async () => {
    const db = await load()
    h.connectErrors.push(new Error('down'))
    const first = db.getPool('p1', '')
    const second = db.getPool('p1', '')
    await expect(first).rejects.toThrow('down')
    const p = await second
    expect(p).toBe(pool(1))
  })
})

describe('query execution [001/FR-010] [001/FR-013]', () => {
  it('streams result sets, rows, row counts and info messages in order', async () => {
    h.onBatch = (r) => {
      const q = r as FakeRequest
      expect(q.stream).toBe(true)
      expect(q.arrayRowMode).toBe(true)
      q.emit('row', [0]) // before any recordset: ignored
      q.emit('recordset', [{ name: 'id', type: { declaration: 'int' } }, { name: '', type: { declaration: 'date' } }, { name: 'x' }])
      q.emit('row', [1, new Date(Date.UTC(2020, 4, 6)), null])
      q.emit('rowsaffected', 1)
      q.emit('info', { message: 'hello' })
      q.emit('rowsaffected', 2)
      q.emit('done')
    }
    const db = await load()
    const r = await db.execute(exec())
    expect(r.resultSets).toEqual([
      {
        columns: [
          { name: 'id', type: 'int' },
          { name: '(No column name)', type: 'date' },
          { name: 'x', type: 'unknown' }
        ],
        rows: [[1, '2020-05-06', null]],
        truncated: false
      }
    ])
    expect(r.messages).toEqual([
      { kind: 'rows', text: '(1 row affected)' },
      { kind: 'info', text: 'hello' },
      { kind: 'rows', text: '(2 rows affected)' }
    ])
    expect(r).toMatchObject({ canceled: false, hadError: false })
    expect(r.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(h.batches).toEqual(['SELECT 1'])
  })

  it('caps rows per result set and flags truncation [001/FR-017]', async () => {
    h.onBatch = (r) => {
      const q = r as FakeRequest
      q.emit('recordset', [{ name: 'n', type: { declaration: 'int' } }])
      for (let i = 0; i < 5; i++) q.emit('row', [i])
      q.emit('done')
    }
    const db = await load()
    const r = await db.execute(exec({ maxRows: 3 }))
    expect(r.resultSets[0].rows).toEqual([[0], [1], [2]])
    expect(r.resultSets[0].truncated).toBe(true)
  })

  it('defaults the row cap to 100,000 [001/FR-017]', async () => {
    h.onBatch = (r) => {
      const q = r as FakeRequest
      q.emit('recordset', [{ name: 'n', type: { declaration: 'int' } }])
      for (let i = 0; i < 100_001; i++) q.emit('row', [i])
      q.emit('done')
    }
    const db = await load()
    const r = await db.execute(exec())
    expect(r.resultSets[0].rows).toHaveLength(100_000)
    expect(r.resultSets[0].truncated).toBe(true)
  })

  it('runs each batch separately, repeating GO n, with lines mapped through the selection offset [001/FR-012] [001/FR-014]', async () => {
    h.onBatch = (r, text) => {
      const q = r as FakeRequest
      if (text.includes('bad')) q.emit('error', { message: 'Invalid object', number: 208, class: 16, state: 1, lineNumber: 2 })
      q.emit('done')
    }
    const db = await load()
    const r = await db.execute(exec({ sql: 'select 1\nGO 2\n\nselect\nbad', lineOffset: 10 }))
    expect(h.batches).toEqual(['select 1', 'select 1', '\nselect\nbad'])
    // batch starts at line 2 (0-based) of the selection, selection starts at line 10, error line 2 → editor line 14
    expect(r.messages).toEqual([{ kind: 'error', text: 'Msg 208, Level 16, State 1, Line 14\nInvalid object', line: 14 }])
    expect(r.hadError).toBe(true)
  })

  it('formats errors with procedures, preceding errors, defaults and driver errors [001/FR-014]', async () => {
    h.onBatch = (r) => {
      const q = r as FakeRequest
      q.emit('error', {
        message: 'outer',
        number: 50000,
        procName: 'dbo.p',
        lineNumber: 3,
        precedingErrors: [{ message: 'first', number: 547 }]
      })
      q.emit('error', { message: 'driver failure' })
      q.emit('done')
    }
    const db = await load()
    const r = await db.execute(exec())
    expect(r.messages).toEqual([
      { kind: 'error', text: 'Msg 547, Level 16, State 1, Line ?\nfirst', line: undefined },
      { kind: 'error', text: 'Msg 50000, Level 16, State 1, Procedure dbo.p, Line 3\nouter', line: undefined },
      { kind: 'error', text: 'driver failure' }
    ])
  })

  it('reports connection failures as a result, not an exception', async () => {
    const db = await load()
    h.connectErrors.push(new Error('nope'))
    const r = await db.execute(exec())
    expect(r).toMatchObject({ resultSets: [], canceled: false, hadError: true })
    expect(r.messages).toEqual([{ kind: 'error', text: 'Connection failed: nope' }])
    // the failed session is forgotten, so the next run reconnects
    await db.execute(exec())
    expect(h.pools).toHaveLength(2)
  })
})

describe('per-tab sessions [001/FR-010] [001/FR-019]', () => {
  it('reuses one single-connection session per tab', async () => {
    const db = await load()
    await db.execute(exec())
    await db.execute(exec())
    expect(h.pools).toHaveLength(1)
    expect(pool(0).config.pool).toEqual({ max: 1, min: 0, idleTimeoutMillis: 24 * 3600 * 1000 })
    await db.execute(exec({ sessionId: 'tab2' }))
    expect(h.pools).toHaveLength(2)
  })

  it('opens a new session when the tab switches database', async () => {
    const db = await load()
    await db.execute(exec())
    await db.execute(exec({ database: 'other' }))
    expect(pool(0).closed).toBe(1)
    expect(h.pools).toHaveLength(2)
    expect(pool(1).config.database).toBe('other')
  })

  it('reconnects a dropped or token-expired session and says state was reset', async () => {
    h.token = { token: 'tok', expiresOnTimestamp: Date.now() + 60_000 }
    const db = await load()
    await db.execute(exec({ profileId: 'p2' }))
    h.closeError = new Error('ignored')
    const r = await db.execute(exec({ profileId: 'p2' }))
    expect(r.messages[0]).toEqual({ kind: 'info', text: 'Reconnected (session was closed or token expired). Session state was reset.' })
    expect(h.pools).toHaveLength(2)
  })

  it('retries a session whose connection attempt failed', async () => {
    const db = await load()
    h.connectErrors.push(new Error('down'))
    const first = db.execute(exec())
    const second = db.execute(exec())
    expect((await first).hadError).toBe(true)
    expect((await second).hadError).toBe(false)
  })

  it('closeSession closes the tab session and ignores unknown or failing ones', async () => {
    const db = await load()
    await db.closeSession('none')
    await db.execute(exec())
    h.closeError = new Error('ignored')
    await db.closeSession('tab1')
    expect(pool(0).closed).toBe(1)
    await db.execute(exec())
    expect(h.pools).toHaveLength(2)
  })
})

describe('cancel [001/FR-015]', () => {
  it('cancels the running request and stops remaining batches', async () => {
    const db = await load()
    let release!: () => void
    h.onBatch = (r) => {
      release = () => (r as FakeRequest).emit('done')
    }
    const running = db.execute(exec({ sql: 'waitfor delay "1:00"\nGO\nselect 2' }))
    await vi.waitFor(() => expect(h.batches).toHaveLength(1))
    await db.cancel('tab1')
    expect(req(0).canceled).toBe(true)
    release()
    const r = await running
    expect(r.canceled).toBe(true)
    expect(r.messages).toEqual([{ kind: 'error', text: 'Query was canceled by user.' }])
    expect(h.batches).toHaveLength(1)

    // the session is usable again afterwards
    h.onBatch = done
    expect((await db.execute(exec())).canceled).toBe(false)
  })

  it('stops a GO n loop', async () => {
    const db = await load()
    let release!: () => void
    h.onBatch = (r) => {
      release = () => (r as FakeRequest).emit('done')
    }
    const running = db.execute(exec({ sql: 'select 1\nGO 5' }))
    await vi.waitFor(() => expect(h.batches).toHaveLength(1))
    await db.cancel('tab1')
    release()
    expect((await running).canceled).toBe(true)
    expect(h.batches).toHaveLength(1)
  })

  it('is a no-op for unknown sessions and idle sessions', async () => {
    const db = await load()
    await db.cancel('nope')
    await db.execute(exec())
    await db.cancel('tab1')
    expect(req(0).canceled).toBe(false)
  })
})

describe('disconnect and shutdown [001/FR-001]', () => {
  it('disconnectProfile closes that profile’s pools and sessions only', async () => {
    const db = await load()
    await db.getPool('p1', 'a')
    await db.getPool('p2', 'a')
    await db.execute(exec())
    h.connectErrors.push(new Error('down'))
    await expect(db.getPool('p1', 'failing')).rejects.toThrow()
    await db.disconnectProfile('p1')
    expect(pool(0).closed).toBe(1)
    expect(pool(1).closed).toBe(0)
    expect(pool(2).closed).toBe(1)
  })

  it('tolerates pools that fail to close', async () => {
    const db = await load()
    await db.getPool('p1', 'a')
    h.closeError = new Error('already gone')
    await expect(db.disconnectProfile('p1')).resolves.toBeUndefined()
    expect(pool(0).closed).toBe(1)
  })

  it('closeAll closes every pool and session', async () => {
    const db = await load()
    await db.getPool('p1', 'a')
    await db.execute(exec({ profileId: 'p2', sessionId: 't9' }))
    await db.closeAll()
    expect(h.pools.every((p) => (p as FakePool).closed === 1)).toBe(true)
  })
})

describe('helpers', () => {
  it('runScript runs generated scripts on the shared pool with a small row cap', async () => {
    h.onBatch = (r) => {
      const q = r as FakeRequest
      q.emit('recordset', [{ name: 'n' }])
      for (let i = 0; i < 1001; i++) q.emit('row', [i])
      q.emit('done')
    }
    const db = await load()
    const r = await db.runScript('p1', 'db', 'select 1\nGO\nselect 2')
    expect(r.resultSets).toHaveLength(2)
    expect(r.resultSets[0].rows).toHaveLength(1000)
    expect(pool(0).config.pool).toMatchObject({ max: 4 })
  })

  it('query returns recordset rows', async () => {
    h.onQuery = () => ({ recordset: [{ a: 1 }] })
    const db = await load()
    expect(await db.query('p1', 'db', 'select 1 as a')).toEqual([{ a: 1 }])
  })

  it('testConnection reports login, database and version, and always closes', async () => {
    h.onQuery = () => ({ recordset: [{ v: 'Microsoft SQL Server 2022\n\tCopyright', db: 'master', login: 'sa' }] })
    const db = await load()
    expect(await db.testConnection({ ...sqlP, database: undefined })).toBe('Connected as sa to master\nMicrosoft SQL Server 2022')
    expect(pool(0).closed).toBe(1)
    h.closeError = new Error('ignored')
    await db.testConnection(sqlP)
    await expect(db.testConnection({ ...sqlP, password: '' })).rejects.toThrow('No password')
  })
})

describe('listDatabases [001/FR-030]', () => {
  it('lists accessible online databases, user databases first', async () => {
    h.onQuery = () => ({ recordset: [{ name: 'app' }, { name: 'master' }] })
    const db = await load()
    expect(await db.listDatabases('p1')).toEqual(['app', 'master'])
    expect(h.queries[0]).toMatch(/state_desc = 'ONLINE' AND HAS_DBACCESS\(name\) = 1 ORDER BY CASE WHEN database_id <= 4/)
  })

  it('includes the profile default database even if not listed', async () => {
    h.profiles.p1 = { ...sqlP, database: 'contained' }
    h.onQuery = () => ({ recordset: [{ name: 'master' }] })
    const db = await load()
    expect(await db.listDatabases('p1')).toEqual(['contained', 'master'])
    h.onQuery = () => ({ recordset: [{ name: 'contained' }] })
    expect(await db.listDatabases('p1')).toEqual(['contained'])
  })

  it('falls back to the default database when listing fails (e.g. Azure contained users)', async () => {
    h.profiles.p1 = { ...sqlP, database: 'mine' }
    h.onQuery = () => {
      throw new Error('denied')
    }
    const db = await load()
    expect(await db.listDatabases('p1')).toEqual(['mine'])
    h.profiles.p1 = sqlP
    await expect(db.listDatabases('p1')).rejects.toThrow('denied')
  })
})
