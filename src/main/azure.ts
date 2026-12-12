// Azure discovery via the Azure CLI (az). Requires `az login`.
import { execFile, spawn } from 'child_process'
import type { AzSqlDatabase, AzSqlServer, AzSubscription } from '../shared/types'

const isWin = process.platform === 'win32'

function az<T>(args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      isWin ? 'az.cmd' : 'az',
      [...args, '-o', 'json'],
      { maxBuffer: 64 * 1024 * 1024, shell: isWin, timeout: 120000 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message).trim()
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('Azure CLI (az) not found on PATH.'))
          if (/az login/i.test(msg)) return reject(new Error('Not logged in to Azure CLI. Click "az login" or run `az login` in a terminal.'))
          return reject(new Error(msg))
        }
        try {
          resolve(JSON.parse(stdout || 'null') as T)
        } catch (e) {
          reject(e)
        }
      }
    )
  })
}

export async function azAccounts(): Promise<AzSubscription[]> {
  const rows = await az<{ id: string; name: string; tenantId: string; isDefault: boolean; state: string }[]>(['account', 'list', '--all'])
  return rows
    .filter((r) => r.state === 'Enabled')
    .map((r) => ({ id: r.id, name: r.name, tenantId: r.tenantId, isDefault: r.isDefault }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
}

export async function azServers(subscriptionId: string): Promise<AzSqlServer[]> {
  const rows = await az<{ name: string; resourceGroup: string; fullyQualifiedDomainName: string }[]>([
    'sql', 'server', 'list', '--subscription', subscriptionId
  ])
  return rows
    .map((r) => ({ name: r.name, resourceGroup: r.resourceGroup, fqdn: r.fullyQualifiedDomainName, subscriptionId }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function azDatabases(subscriptionId: string, resourceGroup: string, server: string): Promise<AzSqlDatabase[]> {
  const rows = await az<{ name: string }[]>([
    'sql', 'db', 'list', '--subscription', subscriptionId, '--resource-group', resourceGroup, '--server', server
  ])
  return rows
    .filter((r) => r.name !== 'master')
    .map((r) => ({ name: r.name, server }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function azLogin(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(isWin ? 'az.cmd' : 'az', ['login', '-o', 'none'], { shell: isWin, stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`az login exited with code ${code}`))))
  })
}
