import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql, clipboard } from '../setup'
import ObjectExplorer, { type ExplorerActions } from '../../../src/renderer/src/components/ObjectExplorer'
import type { MenuItem, MenuState } from '../../../src/renderer/src/components/ContextMenu'
import { clearMeta } from '../../../src/renderer/src/metaStore'
import type { ConnectionProfile, DatabaseMetadata } from '../../../src/shared/types'

const profiles: ConnectionProfile[] = [
  { id: 'p1', name: 'Local', server: 'localhost', database: 'app', auth: 'sql', encrypt: true, trustServerCertificate: false },
  { id: 'p2', name: 'Cloud', server: 'x.database.windows.net', auth: 'azure-cli', encrypt: true, trustServerCertificate: false }
]

const meta: DatabaseMetadata = {
  objects: [
    { objectId: 1, schema: 'dbo', name: 'Orders', type: 'U' },
    { objectId: 2, schema: 'dbo', name: 'vOrders', type: 'V' },
    { objectId: 3, schema: 'dbo', name: 'GetOrders', type: 'P' },
    { objectId: 4, schema: 'dbo', name: 'fnTotal', type: 'FN' },
    { objectId: 5, schema: 'sales', name: 'tvf', type: 'IF' },
    { objectId: 6, schema: 'sales', name: 'mstvf', type: 'TF' }
  ],
  columns: [
    { objectId: 1, name: 'OrderId', typeName: 'int', fullType: 'int', nullable: false, isIdentity: true, isComputed: false, isPrimaryKey: true },
    { objectId: 1, name: 'Note', typeName: 'nvarchar', fullType: 'nvarchar(50)', nullable: true, isIdentity: false, isComputed: false, isPrimaryKey: false }
  ]
}

function makeActions(): ExplorerActions & { menus: MenuState[] } {
  const menus: MenuState[] = []
  return {
    menus,
    openQuery: vi.fn(),
    editData: vi.fn(),
    design: vi.fn(),
    newConnection: vi.fn(),
    editConnection: vi.fn(),
    deleteConnection: vi.fn(),
    select: vi.fn(),
    showMenu: vi.fn((m: MenuState) => void menus.push(m)),
    error: vi.fn()
  }
}

/** Open the context menu on an element and return its items keyed by label. */
function contextMenu(actions: ReturnType<typeof makeActions>, el: Element): Record<string, MenuItem> {
  fireEvent.contextMenu(el, { clientX: 5, clientY: 6 })
  const m = actions.menus[actions.menus.length - 1]
  expect(m).toMatchObject({ x: 5, y: 6 })
  return Object.fromEntries(m.items.filter((i) => !i.separator).map((i) => [i.label, i]))
}

const row = (text: string | RegExp): HTMLElement => screen.getByText(text).closest('.tree-row') as HTMLElement

async function expandToObjects(actions = makeActions()) {
  bsSql.listDatabases.mockResolvedValue(['app', 'master'])
  bsSql.getMetadata.mockResolvedValue(meta)
  const utils = render(<ObjectExplorer profiles={profiles} actions={actions} />)
  await userEvent.click(row('Local'))
  await userEvent.click(await screen.findByText('app'))
  for (const f of ['Tables', 'Views', 'Stored Procedures', 'Functions']) await userEvent.click(await screen.findByText(f))
  return { actions, ...utils }
}

beforeEach(() => {
  clearMeta('p1')
  clearMeta('p2')
})

describe('ObjectExplorer tree [001/FR-030]', () => {
  it('invites a first connection when there are none', async () => {
    const actions = makeActions()
    render(<ObjectExplorer profiles={[]} actions={actions} />)
    expect(screen.getByText(/No connections yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'New Connection' }))
    await userEvent.click(screen.getByTitle('New connection'))
    expect(actions.newConnection).toHaveBeenCalledTimes(2)
  })

  it('expands connections → databases → folders → objects → columns', async () => {
    const { actions } = await expandToObjects()
    expect(row('Local')).toHaveAttribute('title', 'localhost / app (sql)')
    expect(row('Cloud')).toHaveAttribute('title', 'x.database.windows.net (azure-cli)')
    expect(actions.select).toHaveBeenCalledWith('p1', 'app')
    expect(bsSql.listDatabases).toHaveBeenCalledWith('p1')
    expect(bsSql.getMetadata).toHaveBeenCalledWith('p1', 'app')
    expect(row('Tables')).toHaveTextContent('Tables (1)')
    expect(row('Functions')).toHaveTextContent('Functions (3)')
    expect(screen.getByText('dbo.Orders')).toBeInTheDocument()
    expect(screen.getByText('sales.mstvf')).toBeInTheDocument()

    expect(row('dbo.Orders')).toHaveAttribute('aria-expanded', 'false')
    expect(row('dbo.Orders').querySelector('.twisty')).toHaveClass('chev')
    expect(row('dbo.Orders').querySelector('.twisty')).not.toHaveClass('open')
    await userEvent.click(row('dbo.Orders'))
    expect(row('dbo.Orders')).toHaveAttribute('aria-expanded', 'true')
    expect(row('dbo.Orders').querySelector('.twisty')).toHaveClass('chev', 'open')
    expect(screen.getByText('OrderId').closest('.tree-row')).toHaveTextContent('🔑OrderId (int, identity, not null)')
    expect(screen.getByText('Note').closest('.tree-row')).toHaveTextContent('▫Note (nvarchar(50), null)')
    expect(row('dbo.Orders')).toHaveClass('selected')

    await userEvent.click(row('dbo.GetOrders')) // procedures have no children
    expect(row('dbo.GetOrders')).not.toHaveAttribute('aria-expanded')
    expect(row('dbo.GetOrders').querySelector('.twisty')).not.toHaveClass('chev')

    await userEvent.click(row('dbo.Orders'))
    expect(screen.queryByText('OrderId')).toBeNull()
    await userEvent.click(row('Tables'))
    expect(screen.queryByText('dbo.Orders')).toBeNull()
    await userEvent.click(row('app'))
    expect(screen.queryByText('Tables')).toBeNull()
    await userEvent.click(row('app')) // metadata is cached
    expect(bsSql.getMetadata).toHaveBeenCalledTimes(1)
    await userEvent.click(row('Local'))
    expect(screen.queryByText('app')).toBeNull()
    await userEvent.click(row('Local')) // database list is cached
    expect(bsSql.listDatabases).toHaveBeenCalledTimes(1)
  })

  it('shows loading and error states', async () => {
    let failDbs!: (e: Error) => void
    bsSql.listDatabases.mockReturnValueOnce(new Promise((_, r) => (failDbs = r)))
    render(<ObjectExplorer profiles={profiles} actions={makeActions()} />)
    await userEvent.click(row('Cloud'))
    expect(screen.getByText('Connecting…')).toBeInTheDocument()
    await act(async () => failDbs(new Error("Error invoking remote method 'db:list': Error: Login failed")))
    expect(screen.getByText('Login failed')).toHaveClass('err')

    bsSql.listDatabases.mockResolvedValue(['db'])
    await userEvent.click(row('Cloud'))
    await userEvent.click(row('Cloud')) // reopening retries after an error
    let failMeta!: (e: Error) => void
    bsSql.getMetadata.mockReturnValueOnce(new Promise((_, r) => (failMeta = r)))
    await userEvent.click(await screen.findByText('db'))
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    await act(async () => failMeta(new Error('permission denied')))
    expect(screen.getByText('permission denied')).toHaveClass('err')
  })

  it('filters objects by schema-qualified name and opens matching folders', async () => {
    await expandToObjects()
    await userEvent.click(row('Tables'))
    await userEvent.click(row('Views'))
    await userEvent.click(row('Stored Procedures'))
    await userEvent.click(row('Functions'))
    expect(screen.queryByText('dbo.Orders')).toBeNull()
    await userEvent.type(screen.getByPlaceholderText('Filter objects…'), ' SALES. ')
    expect(screen.getByText('sales.tvf')).toBeInTheDocument()
    expect(screen.queryByText('dbo.Orders')).toBeNull()
    expect(row('Functions')).toHaveTextContent('Functions (2)')
    expect(row('Tables')).toHaveTextContent('Tables (0)')
  })

  it('double-click selects from tables and views, and scripts ALTER for routines [001/FR-031]', async () => {
    const { actions } = await expandToObjects()
    bsSql.scriptObject.mockResolvedValue('-- sql')
    await userEvent.dblClick(row('dbo.vOrders'))
    expect(bsSql.scriptObject).toHaveBeenLastCalledWith('p1', 'app', meta.objects[1], 'select')
    expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: '-- sql', autoRun: true, title: 'vOrders · SELECT' })
    await userEvent.dblClick(row('dbo.GetOrders'))
    expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: '-- sql', autoRun: false, title: 'GetOrders · ALTER' })
    bsSql.scriptObject.mockRejectedValue(new Error('no VIEW DEFINITION'))
    await userEvent.dblClick(row('dbo.fnTotal'))
    expect(actions.error).toHaveBeenCalledWith('no VIEW DEFINITION')
  })
})

describe('ObjectExplorer context menus [001/FR-031] [001/FR-040] [001/FR-043]', () => {
  it('offers table actions', async () => {
    const { actions } = await expandToObjects()
    bsSql.scriptObject.mockResolvedValue('sql')
    const m = contextMenu(actions, row('dbo.Orders'))
    expect(Object.keys(m)).toEqual(['Select Top 1000 Rows', 'Edit Top 200 Rows', 'Design', 'Script as CREATE', 'Script as DROP', 'Copy name'])
    m['Select Top 1000 Rows'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: true, title: 'Orders · SELECT' }))
    m['Edit Top 200 Rows'].onClick!()
    expect(actions.editData).toHaveBeenCalledWith('p1', 'app', meta.objects[0])
    m['Design'].onClick!()
    expect(actions.design).toHaveBeenCalledWith('p1', 'app', meta.objects[0])
    m['Script as CREATE'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: false, title: 'Orders · CREATE' }))
    m['Script as DROP'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: false, title: 'Orders · DROP' }))
    m['Copy name'].onClick!()
    expect(clipboard.writeText).toHaveBeenCalledWith('[dbo].[Orders]')
  })

  it('offers view, procedure and function actions', async () => {
    const { actions } = await expandToObjects()
    bsSql.scriptObject.mockResolvedValue('sql')
    expect(Object.keys(contextMenu(actions, row('dbo.vOrders')))).toEqual(['Select Top 1000 Rows', 'Script as CREATE', 'Script as ALTER (Modify)', 'Script as DROP', 'Copy name'])
    const p = contextMenu(actions, row('dbo.GetOrders'))
    expect(Object.keys(p)).toEqual(['Script as EXECUTE', 'Script as CREATE', 'Script as ALTER (Modify)', 'Script as DROP', 'Copy name'])
    p['Script as EXECUTE'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: false, title: 'GetOrders · EXEC' }))
    p['Script as ALTER (Modify)'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: false, title: 'GetOrders · ALTER' }))
    for (const name of ['dbo.fnTotal', 'sales.tvf', 'sales.mstvf']) {
      const f = contextMenu(actions, row(name))
      expect(Object.keys(f)[0]).toBe('Script as SELECT')
    }
    contextMenu(actions, row('sales.tvf'))['Script as SELECT'].onClick!()
    await waitFor(() => expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app', { sql: 'sql', autoRun: false, title: 'tvf · SELECT' }))
  })

  it('offers column, folder and database actions', async () => {
    const { actions } = await expandToObjects()
    await userEvent.click(row('dbo.Orders'))
    contextMenu(actions, screen.getByText('Note').closest('.tree-row')!)['Copy name'].onClick!()
    expect(clipboard.writeText).toHaveBeenCalledWith('Note')

    const tables = contextMenu(actions, row('Tables'))
    expect(Object.keys(tables)).toEqual(['New Table…', 'Refresh'])
    tables['New Table…'].onClick!()
    expect(actions.design).toHaveBeenLastCalledWith('p1', 'app')
    tables['Refresh'].onClick!()
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(2))
    const views = contextMenu(actions, row('Views'))
    expect(Object.keys(views)).toEqual(['Refresh'])
    views['Refresh'].onClick!()
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(3))

    const db = contextMenu(actions, row('app'))
    expect(Object.keys(db)).toEqual(['New Query', 'New Table…', 'Refresh'])
    db['New Query'].onClick!()
    expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app')
    db['New Table…'].onClick!()
    expect(actions.design).toHaveBeenLastCalledWith('p1', 'app')
    db['Refresh'].onClick!()
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(4))
    expect(actions.select).toHaveBeenLastCalledWith('p1', 'app')
  })

  it('offers connection actions: query, refresh, edit, disconnect and delete', async () => {
    const { actions } = await expandToObjects()
    const m = contextMenu(actions, row('Local'))
    expect(Object.keys(m)).toEqual(['New Query', 'New Database…', 'Refresh', 'Edit Connection…', 'Disconnect', 'Delete Connection'])
    expect(m['Delete Connection'].danger).toBe(true)
    m['New Query'].onClick!()
    expect(actions.openQuery).toHaveBeenLastCalledWith('p1', 'app')
    contextMenu(actions, row('Cloud'))['New Query'].onClick!()
    expect(actions.openQuery).toHaveBeenLastCalledWith('p2', '')
    expect(actions.select).toHaveBeenLastCalledWith('p2', '')
    m['Edit Connection…'].onClick!()
    expect(actions.editConnection).toHaveBeenCalledWith(profiles[0])
    m['Delete Connection'].onClick!()
    expect(actions.deleteConnection).toHaveBeenCalledWith(profiles[0])

    await act(async () => m['Refresh'].onClick!())
    expect(bsSql.listDatabases).toHaveBeenCalledTimes(2)

    await act(async () => m['Disconnect'].onClick!())
    expect(bsSql.disconnect).toHaveBeenCalledWith('p1')
    expect(screen.queryByText('app')).toBeNull()
    await userEvent.click(row('Local'))
    expect(bsSql.listDatabases).toHaveBeenCalledTimes(3)
  })
})

describe('ObjectExplorer new database [001/FR-044]', () => {
  it('creates a database, then shows and selects it', async () => {
    const { actions } = await expandToObjects()
    await userEvent.click(row('Local'))
    act(() => contextMenu(actions, row('Local'))['New Database…'].onClick!())
    expect(screen.getByText('New Database · Local')).toBeInTheDocument()
    bsSql.runScript.mockResolvedValue({ resultSets: [], messages: [], elapsedMs: 1, canceled: false, hadError: false })
    bsSql.listDatabases.mockResolvedValue(['app', 'fresh', 'master'])
    await userEvent.type(screen.getAllByRole('textbox')[1], 'fresh')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.queryByText('New Database · Local')).toBeNull()
    expect(await screen.findByText('fresh')).toBeInTheDocument()
    expect(row('fresh')).toHaveClass('selected')
  })

  it('opens the statement in a query against master, or cancels', async () => {
    const { actions } = await expandToObjects()
    act(() => contextMenu(actions, row('Local'))['New Database…'].onClick!())
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('New Database · Local')).toBeNull()
    act(() => contextMenu(actions, row('Local'))['New Database…'].onClick!())
    await userEvent.click(screen.getByRole('button', { name: 'Open in query editor' }))
    expect(actions.openQuery).toHaveBeenCalledWith('p1', 'master', { sql: 'CREATE DATABASE [NewDatabase];', title: 'New Database' })
    expect(screen.queryByText('New Database · Local')).toBeNull()
  })
})
