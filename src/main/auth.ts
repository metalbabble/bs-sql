// Entra ID token acquisition for Azure SQL.
import { AzureCliCredential, InteractiveBrowserCredential, type TokenCredential, type AccessToken } from '@azure/identity'
import type { ConnectionProfile } from '../shared/types'

const SQL_SCOPE = 'https://database.windows.net/.default'

// Keep credential instances so interactive sign-in is only prompted once
// (later calls refresh silently using MSAL's in-memory cache).
const credentials = new Map<string, TokenCredential>()

function credentialFor(p: ConnectionProfile): TokenCredential {
  const key = `${p.id}|${p.auth}|${p.tenantId ?? ''}`
  let c = credentials.get(key)
  if (!c) {
    if (p.auth === 'azure-cli') {
      c = new AzureCliCredential(p.tenantId ? { tenantId: p.tenantId } : {})
    } else {
      c = new InteractiveBrowserCredential({
        tenantId: p.tenantId || undefined,
        loginHint: p.user || undefined,
        redirectUri: 'http://localhost'
      })
    }
    credentials.set(key, c)
  }
  return c
}

export async function getSqlToken(p: ConnectionProfile): Promise<AccessToken> {
  const token = await credentialFor(p).getToken(SQL_SCOPE)
  if (!token) throw new Error('Could not acquire an Entra ID access token')
  return token
}

export function forgetCredential(profileId: string): void {
  for (const k of credentials.keys()) if (k.startsWith(profileId + '|')) credentials.delete(k)
}

/**
 * Parse an ADO.NET / ODBC style connection string into a partial profile.
 * e.g. Server=tcp:myserver.database.windows.net,1433;Initial Catalog=mydb;User ID=me;Password=...;
 */
export function parseConnectionString(cs: string): Partial<ConnectionProfile> {
  const parts: Record<string, string> = {}
  // Split on ; but honour {braced} or "quoted" values.
  const re = /\s*([^=;]+?)\s*=\s*(\{(?:[^}]|\}\})*\}|"(?:[^"]|"")*"|'(?:[^']|'')*'|[^;]*)\s*(?:;|$)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(cs)) && m[0].length) {
    let v = m[2].trim()
    if (v.startsWith('{')) v = v.slice(1, -1).replace(/\}\}/g, '}')
    else if (v.startsWith('"')) v = v.slice(1, -1).replace(/""/g, '"')
    else if (v.startsWith("'")) v = v.slice(1, -1).replace(/''/g, "'")
    parts[m[1].toLowerCase().replace(/\s+/g, ' ')] = v
  }
  const get = (...keys: string[]): string | undefined => {
    for (const k of keys) if (parts[k] !== undefined) return parts[k]
    return undefined
  }
  const bool = (v: string | undefined, dflt: boolean): boolean =>
    v === undefined ? dflt : /^(true|yes|1|mandatory|strict)$/i.test(v)

  const out: Partial<ConnectionProfile> = {}
  let server = get('server', 'data source', 'address', 'addr', 'network address')
  if (server) {
    server = server.replace(/^tcp:/i, '')
    const [host, port] = server.split(',')
    out.server = host.trim()
    if (port && /^\d+$/.test(port.trim())) out.port = Number(port.trim())
  }
  const db = get('initial catalog', 'database')
  if (db) out.database = db
  const user = get('user id', 'uid', 'user')
  if (user) out.user = user
  const pw = get('password', 'pwd')
  if (pw) out.password = pw

  const authMode = (get('authentication') ?? '').toLowerCase()
  if (authMode.includes('interactive')) out.auth = 'azure-interactive'
  else if (authMode.includes('active directory') || authMode.includes('default') || authMode.includes('integrated'))
    out.auth = 'azure-cli'
  else if (user || pw || authMode.includes('sql')) out.auth = 'sql'

  const isAzure = !!out.server && /\.database\.(windows|azure|usgovcloudapi|chinacloudapi)\./i.test(out.server)
  out.encrypt = bool(get('encrypt'), true)
  out.trustServerCertificate = bool(get('trustservercertificate', 'trust server certificate'), false)
  if (!out.auth) out.auth = isAzure ? 'azure-cli' : 'sql'
  out.name = out.database ? `${out.server} / ${out.database}` : out.server
  return out
}
