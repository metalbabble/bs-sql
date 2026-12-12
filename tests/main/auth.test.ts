import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionProfile } from '../../src/shared/types'

const cliCtor = vi.fn()
const browserCtor = vi.fn()
const getToken = vi.fn()

vi.mock('@azure/identity', () => ({
  AzureCliCredential: class {
    constructor(opts: unknown) {
      cliCtor(opts)
    }
    getToken = getToken
  },
  InteractiveBrowserCredential: class {
    constructor(opts: unknown) {
      browserCtor(opts)
    }
    getToken = getToken
  }
}))

const { parseConnectionString, getSqlToken, forgetCredential } = await import('../../src/main/auth')

const profile = (over: Partial<ConnectionProfile> = {}): ConnectionProfile => ({
  id: 'p1',
  name: 'n',
  server: 's',
  auth: 'azure-cli',
  encrypt: true,
  trustServerCertificate: false,
  ...over
})

describe('parseConnectionString [001/FR-003]', () => {
  it('parses an Azure AD default string', () => {
    expect(
      parseConnectionString(
        'Server=tcp:myserver.database.windows.net,1433;Initial Catalog=mydb;Authentication=Active Directory Default;Encrypt=True;'
      )
    ).toEqual({
      server: 'myserver.database.windows.net',
      port: 1433,
      database: 'mydb',
      auth: 'azure-cli',
      encrypt: true,
      trustServerCertificate: false,
      name: 'myserver.database.windows.net / mydb'
    })
  })

  it('parses SQL login with aliases and quoted values', () => {
    const p = parseConnectionString(
      'Data Source=localhost; Database = sales ; UID=sa; PWD={p;w}}d}; TrustServerCertificate=yes; Encrypt=false'
    )
    expect(p).toMatchObject({
      server: 'localhost',
      database: 'sales',
      user: 'sa',
      password: 'p;w}d',
      auth: 'sql',
      encrypt: false,
      trustServerCertificate: true,
      name: 'localhost / sales'
    })
    expect(p.port).toBeUndefined()
  })

  it('unquotes double- and single-quoted values', () => {
    expect(parseConnectionString(`Server=a;User ID="x""y";Password='it''s'`)).toMatchObject({ user: 'x"y', password: "it's" })
  })

  it('maps interactive and integrated authentication modes', () => {
    expect(parseConnectionString('Server=a;Authentication=Active Directory Interactive').auth).toBe('azure-interactive')
    expect(parseConnectionString('Server=a;Authentication=ActiveDirectoryIntegrated').auth).toBe('azure-cli')
    expect(parseConnectionString('Server=a;Authentication=Active Directory Password').auth).toBe('azure-cli')
    expect(parseConnectionString('Server=a;Authentication=SqlPassword').auth).toBe('sql')
  })

  it('defaults auth by host: Azure hosts use the CLI, others SQL login', () => {
    expect(parseConnectionString('Server=x.database.windows.net').auth).toBe('azure-cli')
    expect(parseConnectionString('Server=x.database.usgovcloudapi.net').auth).toBe('azure-cli')
    expect(parseConnectionString('Server=localhost').auth).toBe('sql')
    expect(parseConnectionString('Database=only').auth).toBe('sql')
  })

  it('ignores a non-numeric port and names a server-only profile after the server', () => {
    expect(parseConnectionString('Address=host,abc')).toMatchObject({ server: 'host', name: 'host' })
    expect(parseConnectionString('Address=host,abc').port).toBeUndefined()
  })

  it('returns defaults for an empty string', () => {
    expect(parseConnectionString('')).toEqual({ encrypt: true, trustServerCertificate: false, auth: 'sql', name: undefined })
  })
})

describe('Entra ID tokens [001/FR-002]', () => {
  beforeEach(() => {
    forgetCredential('p1')
    forgetCredential('p2')
    cliCtor.mockClear()
    browserCtor.mockClear()
    getToken.mockReset()
  })

  it('uses the Azure CLI credential with an optional tenant and caches it per profile', async () => {
    getToken.mockResolvedValue({ token: 't', expiresOnTimestamp: 1 })
    await expect(getSqlToken(profile())).resolves.toEqual({ token: 't', expiresOnTimestamp: 1 })
    await getSqlToken(profile())
    expect(cliCtor).toHaveBeenCalledTimes(1)
    expect(cliCtor).toHaveBeenCalledWith({})
    expect(getToken).toHaveBeenCalledWith('https://database.windows.net/.default')

    await getSqlToken(profile({ id: 'p2', tenantId: 'ten' }))
    expect(cliCtor).toHaveBeenLastCalledWith({ tenantId: 'ten' })
  })

  it('uses interactive browser sign-in with tenant and login hint', async () => {
    getToken.mockResolvedValue({ token: 't', expiresOnTimestamp: 1 })
    await getSqlToken(profile({ auth: 'azure-interactive', tenantId: 'ten', user: 'me@x' }))
    expect(browserCtor).toHaveBeenCalledWith({ tenantId: 'ten', loginHint: 'me@x', redirectUri: 'http://localhost' })
    await getSqlToken(profile({ id: 'p2', auth: 'azure-interactive' }))
    expect(browserCtor).toHaveBeenLastCalledWith({ tenantId: undefined, loginHint: undefined, redirectUri: 'http://localhost' })
  })

  it('throws when no token is returned', async () => {
    getToken.mockResolvedValue(null)
    await expect(getSqlToken(profile())).rejects.toThrow('Could not acquire an Entra ID access token')
  })

  it('forgetCredential drops cached credentials so the next call recreates them [001/FR-007]', async () => {
    getToken.mockResolvedValue({ token: 't', expiresOnTimestamp: 1 })
    await getSqlToken(profile())
    forgetCredential('p1')
    await getSqlToken(profile())
    expect(cliCtor).toHaveBeenCalledTimes(2)
  })
})
