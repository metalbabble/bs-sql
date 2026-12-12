import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql } from '../setup'
import App from '../../../src/renderer/src/App'
import { clearMeta } from '../../../src/renderer/src/metaStore'
import type { ConnectionProfile, DatabaseMetadata } from '../../../src/shared/types'

const local: ConnectionProfile = { id: 'p1', name: 'Local', server: 'localhost', database: 'app', auth: 'sql', encrypt: true, trustServerCertificate: false }
const cloud: ConnectionProfile = { id: 'p2', name: 'Cloud', server: 'cloud', auth: 'azure-cli', encrypt: true, trustServerCertificate: false }
const meta: DatabaseMetadata = { objects: [{ objectId: 1, schema: 'dbo', name: 'Orders', type: 'U' }], columns: [] }

const tabs = (): HTMLElement[] => [...document.querySelectorAll('.tabstrip .tab')] as HTMLElement[]
const titles = (): string[] => tabs().map((t) => t.querySelector('.tab-title')!.textContent!)
const activeTitle = (): string | undefined => document.querySelector('.tab.active .tab-title')?.textContent ?? undefined
const treeRow = (text: string): HTMLElement => screen.getByText(text, { selector: '.tree-row' })
const key = (k: string, mod = true): void => void fireEvent.keyDown(window, { key: k, ctrlKey: mod })

async function mount(profiles: ConnectionProfile[] = [local, cloud]) {
  clearMeta('p1')
  clearMeta('p2')
  bsSql.listProfiles.mockResolvedValue(profiles)
  bsSql.listDatabases.mockResolvedValue(['app'])
  bsSql.getMetadata.mockResolvedValue(meta)
  render(<App />)
  await waitFor(() => expect(bsSql.listProfiles).toHaveBeenCalled())
  if (profiles.length) await screen.findByText(profiles[0].name)
}

/** Expand Local → app → Tables and open the context menu on dbo.Orders. */
async function openOrdersMenu(): Promise<void> {
  await userEvent.click(treeRow('Local'))
  await userEvent.click(await screen.findByText('app', { selector: '.tree-row' }))
  await userEvent.click(await screen.findByText('Tables'))
  fireEvent.contextMenu(await screen.findByText('dbo.Orders'))
}

describe('App shell [001/FR-050]', () => {
  it('opens the connection dialog on first run', async () => {
    await mount([])
    expect(await screen.findByText('New Connection', { selector: '.modal-title span' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New Query' })).toBeNull()
  })

  it('opens numbered query tabs from the toolbar, welcome screen and Ctrl/Cmd+N', async () => {
    await mount()
    expect(screen.getByText('A minimal SQL Server studio.')).toBeInTheDocument()
    await userEvent.click(within(document.querySelector('.welcome') as HTMLElement).getByRole('button', { name: 'New Query' }))
    await userEvent.click(screen.getByTitle('New query (Ctrl/Cmd+N)'))
    key('n')
    await waitFor(() => expect(titles()).toEqual(['Query 1', 'Query 2', 'Query 3']))
    expect(activeTitle()).toBe('Query 3')
    expect(tabs()[0]).toHaveAttribute('title', 'Local / app')
    expect(tabs()[0].querySelector('.tab-kind')).toHaveTextContent('SQL')
    key('x')
    key('n', false)
    expect(tabs()).toHaveLength(3)
  })

  it('closes tabs with ✕, middle-click and Ctrl/Cmd+W, activating a neighbour', async () => {
    await mount()
    for (let i = 0; i < 4; i++) key('n')
    await waitFor(() => expect(tabs()).toHaveLength(4))
    await userEvent.click(tabs()[1])
    expect(activeTitle()).toBe('Query 2')
    key('w')
    await waitFor(() => expect(titles()).toEqual(['Query 1', 'Query 3', 'Query 4']))
    expect(activeTitle()).toBe('Query 3')
    fireEvent(tabs()[0], new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(titles()).toEqual(['Query 3', 'Query 4'])
    expect(activeTitle()).toBe('Query 3')
    fireEvent(tabs()[0], new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    expect(tabs()).toHaveLength(2)
    await userEvent.click(tabs()[1])
    await userEvent.click(within(tabs()[1]).getByRole('button', { name: '✕' }))
    expect(activeTitle()).toBe('Query 3')
    key('w')
    await waitFor(() => expect(tabs()).toHaveLength(0))
    key('w') // nothing active: no-op
    expect(screen.getByText('A minimal SQL Server studio.')).toBeInTheDocument()
  })

  it('targets new queries at the active tab, else the explorer selection, else the first connection', async () => {
    await mount()
    await userEvent.click(treeRow('Cloud'))
    key('n')
    await waitFor(() => expect(tabs()[0]).toHaveAttribute('title', 'Cloud / '))
    await userEvent.click(treeRow('Local'))
    key('n') // the active tab (Cloud) wins over the explorer selection
    await waitFor(() => expect(tabs()[1]).toHaveAttribute('title', 'Cloud / '))
  })

  it('targets the first connection’s default database, which may be unset', async () => {
    await mount([cloud, local])
    key('n')
    await waitFor(() => expect(tabs()[0]).toHaveAttribute('title', 'Cloud / '))
  })

  it('opens the connection dialog from the explorer', async () => {
    await mount()
    await userEvent.click(screen.getByTitle('New connection'))
    expect(screen.getByText('New Connection', { selector: '.modal-title span' })).toBeInTheDocument()
  })

  it('asks for a connection when there is nowhere to run a query', async () => {
    await mount([])
    await userEvent.click(screen.getByLabelText('Close'))
    expect(screen.queryByText('New Connection', { selector: '.modal-title span' })).toBeNull()
    key('n')
    expect(await screen.findByText('New Connection', { selector: '.modal-title span' })).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Close'))
    await userEvent.click(within(document.querySelector('.welcome') as HTMLElement).getByRole('button', { name: 'New Connection' }))
    await userEvent.click(screen.getByLabelText('Close'))
    await userEvent.click(screen.getByRole('button', { name: '＋ Connection' }))
    expect(screen.getByText('New Connection', { selector: '.modal-title span' })).toBeInTheDocument()
  })

  it('adds a saved connection and opens a query for it [001/FR-001]', async () => {
    await mount([])
    bsSql.saveProfile.mockImplementation(async (p) => ({ ...p, id: 'new', database: undefined }))
    await userEvent.type(screen.getByPlaceholderText('myserver.database.windows.net or localhost'), 'fresh')
    await userEvent.click(screen.getByRole('button', { name: 'Save & Connect' }))
    expect(await screen.findByText('fresh', { selector: '.tree-row' })).toBeInTheDocument()
    expect(titles()).toEqual(['Query 1'])
    expect(tabs()[0]).toHaveAttribute('title', 'fresh / ')
  })

  it('edits a connection in place without opening a query', async () => {
    await mount()
    fireEvent.contextMenu(treeRow('Local'))
    await userEvent.click(screen.getByText('Edit Connection…'))
    expect(screen.getByText('Edit Connection')).toBeInTheDocument()
    bsSql.saveProfile.mockImplementation(async (p) => ({ ...p, name: 'Renamed' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save & Connect' }))
    expect(await screen.findByText('Renamed')).toBeInTheDocument()
    expect(screen.queryByText('Local')).toBeNull()
    expect(tabs()).toHaveLength(0)
  })

  it('deletes a connection after confirmation, closing its tabs [001/FR-001]', async () => {
    await mount()
    const confirm = vi.spyOn(window, 'confirm')
    await userEvent.click(treeRow('Local'))
    key('n')
    await userEvent.click(treeRow('Cloud'))
    await waitFor(() => expect(tabs()).toHaveLength(1))
    confirm.mockReturnValueOnce(false)
    fireEvent.contextMenu(treeRow('Local'))
    await userEvent.click(screen.getByText('Delete Connection'))
    expect(bsSql.deleteProfile).not.toHaveBeenCalled()
    confirm.mockReturnValueOnce(true)
    fireEvent.contextMenu(treeRow('Local'))
    await userEvent.click(screen.getByText('Delete Connection'))
    await waitFor(() => expect(screen.queryByText('Local', { selector: '.tree-row' })).toBeNull())
    expect(confirm).toHaveBeenLastCalledWith('Delete connection "Local"?')
    expect(bsSql.deleteProfile).toHaveBeenCalledWith('p1')
    expect(tabs()).toHaveLength(0)
    expect(screen.getByText('Cloud')).toBeInTheDocument()
  })

  it('shows explorer errors in the toolbar until dismissed', async () => {
    await mount()
    bsSql.scriptObject.mockRejectedValue(new Error('no permission'))
    await openOrdersMenu()
    await userEvent.click(screen.getByText('Script as CREATE'))
    const err = await screen.findByText('⚠ no permission')
    await userEvent.click(err)
    expect(screen.queryByText('⚠ no permission')).toBeNull()
  })

  it('resizes the sidebar within limits', async () => {
    await mount()
    const aside = document.querySelector('aside') as HTMLElement
    fireEvent.mouseDown(document.querySelector('.vsplit')!, { clientX: 300 })
    fireEvent.mouseMove(window, { clientX: 400 })
    expect(aside.style.width).toBe('400px')
    fireEvent.mouseMove(window, { clientX: 0 })
    expect(aside.style.width).toBe('180px')
    fireEvent.mouseMove(window, { clientX: 5000 })
    expect(aside.style.width).toBe('700px')
    fireEvent.mouseUp(window)
    fireEvent.mouseMove(window, { clientX: 400 })
    expect(aside.style.width).toBe('700px')
  })
})

describe('App tab kinds [001/FR-040] [001/FR-043]', () => {
  it('opens Edit Data tabs, and their scripts in new query tabs', async () => {
    bsSql.loadEditableTable.mockResolvedValue({ schema: 'dbo', name: 'Orders', columns: [], rows: [] })
    await mount()
    await openOrdersMenu()
    await userEvent.click(screen.getByText('Edit Top 200 Rows'))
    expect(titles()).toEqual(['Orders · Edit'])
    expect(tabs()[0].querySelector('.tab-kind')).toHaveTextContent('EDIT')
    expect(bsSql.loadEditableTable).toHaveBeenCalledWith('p1', 'app', 'dbo', 'Orders', 200)
  })

  it('opens designer tabs for new and existing tables; saving renames the tab and refreshes metadata', async () => {
    bsSql.loadTableDesign.mockResolvedValue({
      schema: 'dbo',
      name: 'Orders',
      columns: [{ name: 'Id', type: 'int', nullable: false, identity: true, defaultExpr: '', primaryKey: true, isComputed: false }]
    })
    await mount()
    await openOrdersMenu()
    await userEvent.click(screen.getByText('Design'))
    expect(titles()).toEqual(['Orders · Design'])
    expect(tabs()[0].querySelector('.tab-kind')).toHaveTextContent('DSGN')

    fireEvent.contextMenu(screen.getByText('Tables'))
    await userEvent.click(screen.getByText('New Table…'))
    expect(titles()).toEqual(['Orders · Design', 'New Table'])

    const designer = document.querySelectorAll('.query-tab')[1] as HTMLElement
    await userEvent.type(within(designer).getByPlaceholderText('TableName'), 'Things')
    await userEvent.type(designer.querySelectorAll('tbody tr')[1].querySelector('input')!, 'Label')
    await userEvent.click(within(designer).getByRole('button', { name: 'Create table…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Open in query editor' }))
    expect(titles()).toEqual(['Orders · Design', 'New Table', 'Query 1'])
    expect(activeTitle()).toBe('Query 1')

    await userEvent.click(tabs()[1])
    await userEvent.click(within(designer).getByRole('button', { name: 'Create table…' }))
    bsSql.runScript.mockResolvedValue({ resultSets: [], messages: [], elapsedMs: 1, canceled: false, hadError: false })
    const metaCalls = bsSql.getMetadata.mock.calls.length
    bsSql.getMetadata.mockRejectedValueOnce(new Error('refresh failed is ignored'))
    await userEvent.click(screen.getByRole('button', { name: 'Execute' }))
    await waitFor(() => expect(titles()[1]).toBe('Things · Design'))
    await waitFor(() => expect(bsSql.getMetadata.mock.calls.length).toBeGreaterThan(metaCalls))
  })

  it('a query tab can change its database', async () => {
    await mount()
    bsSql.listDatabases.mockResolvedValue(['app', 'other'])
    await userEvent.click(treeRow('Local'))
    key('n')
    const select = (await screen.findAllByRole('combobox')).at(-1)!
    await screen.findByRole('option', { name: 'other' })
    await userEvent.selectOptions(select, 'other')
    expect(tabs()[0]).toHaveAttribute('title', 'Local / other')
  })

  it('Edit Data scripts open in a new query tab', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
    bsSql.loadEditableTable.mockResolvedValue({
      schema: 'dbo',
      name: 'Orders',
      columns: [{ objectId: 1, name: 'Id', typeName: 'int', fullType: 'int', nullable: false, isIdentity: false, isComputed: false, isPrimaryKey: true }],
      rows: [[1]]
    })
    await mount()
    await openOrdersMenu()
    await userEvent.click(screen.getByText('Edit Top 200 Rows'))
    await screen.findByText('1 rows')
    await userEvent.click(screen.getByRole('button', { name: /Add row/ }))
    await userEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => userEvent.click(screen.getByRole('button', { name: 'Open in query editor' })))
    expect(titles()).toEqual(['Orders · Edit', 'Query 1'])
  })
})
