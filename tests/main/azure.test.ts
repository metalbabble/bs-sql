import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'

type ExecCb = (err: (Error & { code?: string }) | null, stdout: string, stderr: string) => void

const execFile = vi.fn()
const spawn = vi.fn()
vi.mock('child_process', () => ({ execFile, spawn }))

const realPlatform = process.platform
const setPlatform = (p: string): void => {
  Object.defineProperty(process, 'platform', { value: p, configurable: true })
}

async function load(platform = 'darwin'): Promise<typeof import('../../src/main/azure')> {
  setPlatform(platform)
  vi.resetModules()
  return import('../../src/main/azure')
}

/** Make the next execFile call answer with the given result. */
function answer(err: (Error & { code?: string }) | null, stdout = '', stderr = ''): void {
  execFile.mockImplementationOnce((_cmd: string, _args: string[], _opts: unknown, cb: ExecCb) => cb(err, stdout, stderr))
}

beforeEach(() => {
  execFile.mockReset()
  spawn.mockReset()
})

afterEach(() => setPlatform(realPlatform))

describe('Azure discovery via az [001/FR-004]', () => {
  it('lists enabled subscriptions, default first, then by name', async () => {
    const az = await load()
    answer(
      null,
      JSON.stringify([
        { id: '2', name: 'Beta', tenantId: 't', isDefault: false, state: 'Enabled' },
        { id: '3', name: 'Off', tenantId: 't', isDefault: false, state: 'Disabled' },
        { id: '1', name: 'Alpha', tenantId: 't', isDefault: false, state: 'Enabled' },
        { id: '4', name: 'Zed', tenantId: 't', isDefault: true, state: 'Enabled' }
      ])
    )
    const subs = await az.azAccounts()
    expect(subs.map((s) => s.id)).toEqual(['4', '1', '2'])
    expect(subs[0]).toEqual({ id: '4', name: 'Zed', tenantId: 't', isDefault: true })
    const [cmd, args, opts] = execFile.mock.calls[0]
    expect(cmd).toBe('az')
    expect(args).toEqual(['account', 'list', '--all', '-o', 'json'])
    expect(opts).toMatchObject({ shell: false, timeout: 120000 })
  })

  it('lists servers sorted by name with their FQDN', async () => {
    const az = await load()
    answer(
      null,
      JSON.stringify([
        { name: 'b', resourceGroup: 'rg', fullyQualifiedDomainName: 'b.database.windows.net' },
        { name: 'a', resourceGroup: 'rg', fullyQualifiedDomainName: 'a.database.windows.net' }
      ])
    )
    expect(await az.azServers('sub')).toEqual([
      { name: 'a', resourceGroup: 'rg', fqdn: 'a.database.windows.net', subscriptionId: 'sub' },
      { name: 'b', resourceGroup: 'rg', fqdn: 'b.database.windows.net', subscriptionId: 'sub' }
    ])
    expect(execFile.mock.calls[0][1]).toEqual(['sql', 'server', 'list', '--subscription', 'sub', '-o', 'json'])
  })

  it('lists databases excluding master', async () => {
    const az = await load()
    answer(null, JSON.stringify([{ name: 'zdb' }, { name: 'master' }, { name: 'adb' }]))
    expect(await az.azDatabases('sub', 'rg', 'srv')).toEqual([
      { name: 'adb', server: 'srv' },
      { name: 'zdb', server: 'srv' }
    ])
    expect(execFile.mock.calls[0][1]).toEqual(['sql', 'db', 'list', '--subscription', 'sub', '--resource-group', 'rg', '--server', 'srv', '-o', 'json'])
  })

  it('reports a missing az CLI clearly', async () => {
    const az = await load()
    answer(Object.assign(new Error('spawn az ENOENT'), { code: 'ENOENT' }))
    await expect(az.azAccounts()).rejects.toThrow('Azure CLI (az) not found on PATH.')
  })

  it('reports a signed-out az CLI clearly', async () => {
    const az = await load()
    answer(new Error('exit 1'), '', "ERROR: Please run 'az login' to setup account.")
    await expect(az.azAccounts()).rejects.toThrow('Not logged in to Azure CLI')
  })

  it('passes other errors through, preferring stderr', async () => {
    const az = await load()
    answer(new Error('exit 1'), '', '  boom  ')
    await expect(az.azAccounts()).rejects.toThrow(/^boom$/)
    answer(new Error('plain failure'))
    await expect(az.azAccounts()).rejects.toThrow('plain failure')
  })

  it('rejects on unparseable output and tolerates empty output', async () => {
    const az = await load()
    answer(null, 'not json')
    await expect(az.azAccounts()).rejects.toThrow(SyntaxError)
    answer(null, '')
    await expect(az.azServers('s')).rejects.toThrow(TypeError) // null.map
  })

  it('uses az.cmd through a shell on Windows [001/FR-051]', async () => {
    const az = await load('win32')
    answer(null, '[]')
    await az.azAccounts()
    expect(execFile.mock.calls[0][0]).toBe('az.cmd')
    expect(execFile.mock.calls[0][2]).toMatchObject({ shell: true })

    const child = new EventEmitter()
    spawn.mockReturnValue(child)
    const p = az.azLogin()
    child.emit('exit', 0)
    await p
    expect(spawn).toHaveBeenCalledWith('az.cmd', ['login', '-o', 'none'], { shell: true, stdio: 'ignore' })
  })
})

describe('az login [001/FR-004]', () => {
  it('resolves when az login exits 0', async () => {
    const az = await load()
    const child = new EventEmitter()
    spawn.mockReturnValue(child)
    const p = az.azLogin()
    child.emit('exit', 0)
    await expect(p).resolves.toBeUndefined()
    expect(spawn).toHaveBeenCalledWith('az', ['login', '-o', 'none'], { shell: false, stdio: 'ignore' })
  })

  it('rejects on a non-zero exit code or a spawn error', async () => {
    const az = await load()
    const child = new EventEmitter()
    spawn.mockReturnValue(child)
    const p = az.azLogin()
    child.emit('exit', 2)
    await expect(p).rejects.toThrow('az login exited with code 2')

    const child2 = new EventEmitter()
    spawn.mockReturnValue(child2)
    const p2 = az.azLogin()
    child2.emit('error', new Error('nope'))
    await expect(p2).rejects.toThrow('nope')
  })
})
