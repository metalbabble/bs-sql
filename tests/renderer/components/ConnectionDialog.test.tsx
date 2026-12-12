import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql } from '../setup'
import ConnectionDialog from '../../../src/renderer/src/components/ConnectionDialog'
import type { AzSqlServer, ConnectionProfile } from '../../../src/shared/types'

const button = (name: RegExp | string): HTMLElement => screen.getByRole('button', { name })
const field = (placeholder: string): HTMLInputElement => screen.getByPlaceholderText(placeholder) as HTMLInputElement
const server = (): HTMLInputElement => field('myserver.database.windows.net or localhost')
const authSelect = (): HTMLSelectElement => screen.getByDisplayValue(/SQL login|Entra ID/) as HTMLSelectElement

function mount(initial?: ConnectionProfile) {
  const onClose = vi.fn()
  const onSaved = vi.fn()
  render(<ConnectionDialog initial={initial} onClose={onClose} onSaved={onSaved} />)
  return { onClose, onSaved }
}

const existing: ConnectionProfile = {
  id: 'p1',
  name: 'Prod',
  server: 'prod.db',
  database: 'app',
  auth: 'sql',
  user: 'admin',
  savePassword: true,
  encrypt: true,
  trustServerCertificate: false
}

describe('ConnectionDialog details [001/FR-001] [001/FR-002] [001/FR-006]', () => {
  it('defaults to SQL login with encryption on and certificate validation on', () => {
    mount()
    expect(screen.getByText('New Connection')).toBeInTheDocument()
    expect(authSelect().value).toBe('sql')
    const [savePw, encrypt, trust] = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(savePw).toBeChecked()
    expect(encrypt).toBeChecked()
    expect(trust).not.toBeChecked()
  })

  it('requires a server', async () => {
    const { onSaved } = mount()
    await userEvent.click(button('Save & Connect'))
    expect(screen.getByText('Server is required.')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('saves with a default name derived from server and database', async () => {
    const { onSaved } = mount()
    bsSql.saveProfile.mockImplementation(async (p) => ({ ...p, id: 'new' }))
    await userEvent.type(server(), 'localhost')
    await userEvent.click(button('Save & Connect'))
    expect(bsSql.saveProfile).toHaveBeenLastCalledWith(expect.objectContaining({ server: 'localhost', name: 'localhost' }))
    await userEvent.type(field('(server default)'), 'sales')
    await userEvent.click(button('Save & Connect'))
    expect(bsSql.saveProfile).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'localhost / sales', database: 'sales' }))
    await userEvent.type(field('(defaults to server / database)'), '  Mine  ')
    await userEvent.click(button('Save & Connect'))
    expect(bsSql.saveProfile).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Mine' }))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }))
  })

  it('shows save errors', async () => {
    mount()
    bsSql.saveProfile.mockRejectedValue(new Error('disk full'))
    await userEvent.type(server(), 'x')
    await userEvent.click(button('Save & Connect'))
    expect(await screen.findByText('disk full')).toHaveClass('err')
  })

  it('edits an existing profile without revealing its password', () => {
    mount(existing)
    expect(screen.getByText('Edit Connection')).toBeInTheDocument()
    expect(server().value).toBe('prod.db')
    expect(field('(unchanged)').value).toBe('')
  })

  it('accepts digits only for the port and clears it when empty', async () => {
    mount()
    bsSql.saveProfile.mockImplementation(async (p) => p)
    await userEvent.type(server(), 's')
    const port = field('1433')
    await userEvent.type(port, '14a33')
    expect(port.value).toBe('1433')
    await userEvent.clear(port)
    await userEvent.click(button('Save & Connect'))
    expect(bsSql.saveProfile.mock.calls[0][0].port).toBeUndefined()
  })

  it('shows the fields each authentication method needs', async () => {
    mount()
    bsSql.saveProfile.mockImplementation(async (p) => p)
    const [user] = screen.getAllByRole('textbox').filter((e) => !(e as HTMLInputElement).placeholder)
    await userEvent.type(user, 'sa')
    expect(document.querySelector('input[type=password]')).not.toBeNull()
    await userEvent.type(document.querySelector('input[type=password]') as HTMLInputElement, 'pw')
    await userEvent.click(screen.getAllByRole('checkbox')[0])

    await userEvent.selectOptions(authSelect(), 'azure-cli')
    expect(document.querySelector('input[type=password]')).toBeNull()
    await userEvent.type(field('(optional)'), 'tenant-1')
    expect(screen.queryByPlaceholderText('user@contoso.com (optional)')).toBeNull()

    await userEvent.selectOptions(authSelect(), 'azure-interactive')
    // The login hint shares the profile's user field with SQL login.
    expect(field('user@contoso.com (optional)').value).toBe('sa')
    await userEvent.clear(field('user@contoso.com (optional)'))
    await userEvent.type(field('user@contoso.com (optional)'), 'me@x')
    const [encrypt, trust] = screen.getAllByRole('checkbox')
    await userEvent.click(encrypt)
    await userEvent.click(trust)
    await userEvent.type(server(), 'srv')
    await userEvent.click(button('Save & Connect'))
    expect(bsSql.saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({ auth: 'azure-interactive', tenantId: 'tenant-1', user: 'me@x', password: 'pw', savePassword: false, encrypt: false, trustServerCertificate: true })
    )
  })

  it('tests the connection and reports success or failure', async () => {
    mount()
    let resolve!: (s: string) => void
    bsSql.testConnection.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    await userEvent.click(button('Test'))
    expect(button('Testing…')).toBeDisabled()
    resolve('Connected as sa to master')
    expect(await screen.findByText('Connected as sa to master')).toHaveClass('ok')
    bsSql.testConnection.mockRejectedValueOnce(new Error("Error invoking remote method 'profiles:test': ConnectionError: Login failed"))
    await userEvent.click(button('Test'))
    expect(await screen.findByText('Login failed')).toHaveClass('err')
  })

  it('cancels', async () => {
    const { onClose } = mount()
    await userEvent.click(button('Cancel'))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('ConnectionDialog connection string [001/FR-003]', () => {
  it('parses a connection string into the form, keeping the profile id', async () => {
    const { onSaved } = mount(existing)
    bsSql.parseConnectionString.mockResolvedValue({ id: 'ignored', server: 'parsed.db', database: 'pdb', auth: 'azure-cli' })
    bsSql.saveProfile.mockImplementation(async (p) => p)
    await userEvent.click(button('Connection string'))
    const parse = button('Parse into details')
    expect(parse).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Server=parsed.db' } })
    await userEvent.click(parse)
    expect(bsSql.parseConnectionString).toHaveBeenCalledWith('Server=parsed.db')
    expect(server().value).toBe('parsed.db')
    await userEvent.click(button('Save & Connect'))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1', server: 'parsed.db', auth: 'azure-cli' }))
  })

  it('shows empty fields for values the string leaves undefined', async () => {
    mount(existing)
    bsSql.parseConnectionString.mockResolvedValue({ server: 'x', database: undefined, user: undefined, password: undefined })
    await userEvent.click(button('Connection string'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Server=x' } })
    await userEvent.click(button('Parse into details'))
    expect(field('(server default)').value).toBe('')
    expect((document.querySelector('input[type=password]') as HTMLInputElement).value).toBe('')
    await userEvent.selectOptions(authSelect(), 'azure-interactive')
    expect(field('user@contoso.com (optional)').value).toBe('')
  })

  it('shows parse errors', async () => {
    mount()
    bsSql.parseConnectionString.mockRejectedValue(new Error('bad string'))
    await userEvent.click(button('Connection string'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } })
    await userEvent.click(button('Parse into details'))
    expect(await screen.findByText('bad string')).toBeInTheDocument()
  })
})

describe('ConnectionDialog Azure browser [001/FR-004]', () => {
  const subs = [
    { id: 's1', name: 'Dev', tenantId: 't1', isDefault: true },
    { id: 's2', name: 'Prod', tenantId: 't2', isDefault: false }
  ]
  const srv = (name: string, sub = 's1'): AzSqlServer => ({ name, resourceGroup: 'rg', fqdn: `${name}.database.windows.net`, subscriptionId: sub })

  async function openAzure(initial?: ConnectionProfile) {
    const r = mount(initial)
    bsSql.saveProfile.mockImplementation(async (p) => p)
    await userEvent.click(button('Browse Azure'))
    return r
  }

  it('lists subscriptions and servers, and picks a server', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockImplementation(async (sub) => (sub === 's1' ? [srv('alpha')] : []))
    const { onSaved } = await openAzure()
    expect(await screen.findByText(/alpha/)).toBeInTheDocument()
    expect(bsSql.azServers).toHaveBeenCalledWith('s1')
    await userEvent.click(button('Use server'))
    expect(server().value).toBe('alpha.database.windows.net')
    expect(authSelect().value).toBe('azure-cli')
    await userEvent.click(button('Save & Connect'))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'alpha', database: '', tenantId: 't1', encrypt: true }))
  })

  it('expands a server to pick a database, keeping an Entra auth choice', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockResolvedValue([srv('alpha')])
    let resolveDbs!: (d: { name: string; server: string }[]) => void
    bsSql.azDatabases.mockReturnValueOnce(new Promise((r) => (resolveDbs = r)))
    const { onSaved } = await openAzure({ ...existing, auth: 'azure-interactive' })
    await userEvent.click(await screen.findByRole('button', { name: 'Expand alpha' }))
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(bsSql.azDatabases).toHaveBeenCalledWith('s1', 'rg', 'alpha')
    resolveDbs([{ name: 'db1', server: 'alpha' }, { name: 'db2', server: 'alpha' }])
    expect(await screen.findByText(/db2/)).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Use' })[1])
    expect(authSelect().value).toBe('azure-interactive')
    await userEvent.click(button('Save & Connect'))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'alpha / db2', database: 'db2', server: 'alpha.database.windows.net' }))
  })

  it('picks a database by double-click and collapses expanded servers', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockResolvedValue([srv('alpha')])
    bsSql.azDatabases.mockResolvedValue([{ name: 'db1', server: 'alpha' }])
    await openAzure()
    await userEvent.click(await screen.findByText(/alpha/))
    expect(await screen.findByText(/db1/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Collapse alpha' }))
    expect(screen.queryByText(/db1/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Expand alpha' })).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(screen.getByRole('button', { name: 'Expand alpha' }))
    expect(screen.getByRole('button', { name: 'Collapse alpha' })).toHaveAttribute('aria-expanded', 'true')
    await userEvent.dblClick(await screen.findByText(/db1/))
    expect(field('(server default)').value).toBe('db1')
  })

  it('reports database listing errors and collapses the server', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockResolvedValue([srv('alpha')])
    bsSql.azDatabases.mockRejectedValue(new Error('forbidden'))
    await openAzure()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand alpha' }))
    expect(await screen.findByText('forbidden')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand alpha' })).toBeInTheDocument()
  })

  it('switches subscription, and says when it has no servers', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockImplementation(async (sub) => (sub === 's1' ? [srv('alpha')] : []))
    await openAzure()
    await screen.findByText(/alpha/)
    await userEvent.selectOptions(screen.getByDisplayValue('Dev'), 's2')
    expect(await screen.findByText('No SQL servers in this subscription.')).toBeInTheDocument()
    expect(bsSql.azServers).toHaveBeenLastCalledWith('s2')
  })

  it('shows CLI errors from listing subscriptions and servers', async () => {
    bsSql.azAccounts.mockRejectedValueOnce(new Error('Azure CLI (az) not found on PATH.'))
    await openAzure()
    expect(await screen.findByText('Azure CLI (az) not found on PATH.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '' })).toBeDisabled()

    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockRejectedValue(new Error('server list failed'))
    await userEvent.click(button('Refresh'))
    expect(await screen.findByText('server list failed')).toBeInTheDocument()
  })

  it('keeps the current subscription on refresh and handles an empty account list', async () => {
    bsSql.azAccounts.mockResolvedValue(subs)
    bsSql.azServers.mockResolvedValue([])
    await openAzure()
    await screen.findByText('No SQL servers in this subscription.')
    await userEvent.selectOptions(screen.getByDisplayValue('Dev'), 's2')
    await userEvent.click(button('Refresh'))
    await waitFor(() => expect(bsSql.azAccounts).toHaveBeenCalledTimes(2))
    expect((screen.getByDisplayValue('Prod') as HTMLSelectElement).value).toBe('s2')

    bsSql.azAccounts.mockResolvedValue([])
    await userEvent.click(button('Refresh'))
    await waitFor(() => expect(bsSql.azAccounts).toHaveBeenCalledTimes(3))
  })

  it('runs az login and reloads, or reports failure', async () => {
    bsSql.azAccounts.mockRejectedValueOnce(new Error('Not logged in to Azure CLI.'))
    await openAzure()
    await screen.findByText('Not logged in to Azure CLI.')
    let finish!: () => void
    bsSql.azLogin.mockReturnValueOnce(new Promise((r) => (finish = () => r(undefined))))
    bsSql.azAccounts.mockResolvedValue(subs)
    await userEvent.click(button('az login'))
    expect(screen.getByText('Waiting for az login in your browser…')).toBeInTheDocument()
    finish()
    await waitFor(() => expect(bsSql.azServers).toHaveBeenCalledWith('s1'))

    bsSql.azLogin.mockRejectedValueOnce(new Error('az login exited with code 1'))
    await userEvent.click(button('az login'))
    expect(await screen.findByText('az login exited with code 1')).toBeInTheDocument()
  })
})
