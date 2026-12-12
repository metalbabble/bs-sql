import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql } from '../setup'
import EditDataTab, { type EditTabState } from '../../../src/renderer/src/components/EditDataTab'
import type { DbColumn, EditableTable } from '../../../src/shared/types'

const h = vi.hoisted(() => ({ failScript: false }))
vi.mock('../../../src/renderer/src/sqlgen', async (orig) => {
  const actual = await orig<typeof import('../../../src/renderer/src/sqlgen')>()
  return {
    ...actual,
    dataEditScript: (...a: Parameters<typeof actual.dataEditScript>) => {
      if (h.failScript) throw new Error('script generation failed')
      return actual.dataEditScript(...a)
    }
  }
})

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
})

const col = (name: string, typeName: string, over: Partial<DbColumn> = {}): DbColumn => ({
  objectId: 1,
  name,
  typeName,
  fullType: typeName,
  nullable: true,
  isIdentity: false,
  isComputed: false,
  isPrimaryKey: false,
  ...over
})

const table: EditableTable = {
  schema: 'dbo',
  name: 'People',
  columns: [col('Id', 'int', { isPrimaryKey: true, isIdentity: true }), col('Name', 'nvarchar'), col('Ver', 'timestamp'), col('Calc', 'int', { isComputed: true })],
  rows: [
    [1, 'Ann', '0x01', 2],
    [2, 'Bob', '0x02', 4]
  ]
}

const tab: EditTabState = { kind: 'edit', id: 't', title: 'People · Edit', profileId: 'p', database: 'd', schema: 'dbo', name: 'People' }

const rowEl = (r: number): HTMLElement => document.querySelectorAll('.grid-row')[r] as HTMLElement
const cell = (r: number, c: number): HTMLElement => rowEl(r).querySelectorAll('.grid-cell')[c] as HTMLElement
const editCell = (r: number, c: number, value: string): void => {
  fireEvent.doubleClick(cell(r, c))
  const input = document.querySelector('.grid-editor') as HTMLInputElement
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
const selectRow = (r: number): void => void fireEvent.mouseDown(rowEl(r).querySelector('.grid-rownum')!)
const button = (name: RegExp | string): HTMLElement => screen.getByRole('button', { name })

async function mount(data: EditableTable = table, onOpenQuery = vi.fn()) {
  bsSql.loadEditableTable.mockResolvedValue(data)
  const utils = render(<EditDataTab tab={tab} active onOpenQuery={onOpenQuery} />)
  await screen.findByText(`${data.rows.length} rows`)
  return { ...utils, onOpenQuery }
}

beforeEach(() => {
  h.failScript = false
})

describe('EditDataTab [001/FR-040]', () => {
  it('loads the top 200 rows and marks read-only columns', async () => {
    await mount()
    expect(bsSql.loadEditableTable).toHaveBeenCalledWith('p', 'd', 'dbo', 'People', 200)
    expect(screen.getByText('dbo.People')).toBeInTheDocument()
    expect(cell(0, 0)).toHaveClass('ro') // identity
    expect(cell(0, 2)).toHaveClass('ro') // timestamp
    expect(cell(0, 3)).toHaveClass('ro') // computed
    expect(cell(0, 1)).not.toHaveClass('ro')
    expect(button(/Review/)).toBeDisabled()
  })

  it('reloads with a different row count; non-numeric input means 1', async () => {
    await mount()
    const top = screen.getByDisplayValue('200')
    fireEvent.change(top, { target: { value: '5x0' } })
    await userEvent.click(button(/Refresh/))
    expect(bsSql.loadEditableTable).toHaveBeenLastCalledWith('p', 'd', 'dbo', 'People', 50)
    fireEvent.change(top, { target: { value: 'abc' } })
    expect(screen.getByDisplayValue('1')).toBeInTheDocument()
  })

  it('shows load errors and a loading state', async () => {
    let reject!: (e: Error) => void
    bsSql.loadEditableTable.mockReturnValue(new Promise((_, r) => (reject = r)))
    render(<EditDataTab tab={tab} active={false} onOpenQuery={vi.fn()} />)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(document.querySelector('.query-tab')).toHaveStyle({ display: 'none' })
    reject(new Error("Error invoking remote method 'db:editable': Error: denied"))
    expect(await screen.findByText('denied')).toBeInTheDocument()
    expect(screen.getByText('0 rows')).toBeInTheDocument()
  })

  it('disables editing for tables without a primary key', async () => {
    await mount({ ...table, columns: table.columns.map((c) => ({ ...c, isPrimaryKey: false })) })
    expect(screen.getByText(/no primary key/)).toBeInTheDocument()
    expect(button(/Add row/)).toBeDisabled()
    expect(button(/Delete rows/)).toBeDisabled()
    fireEvent.doubleClick(cell(0, 1))
    expect(document.querySelector('.grid-editor')).toBeNull()
  })

  it('tracks edits, and reverting a cell clears its change', async () => {
    await mount()
    editCell(0, 1, 'Anne')
    expect(cell(0, 1)).toHaveClass('cell-dirty')
    expect(screen.getByText('1 edited · 0 new · 0 deleted')).toBeInTheDocument()
    expect(button('Review & apply (1)')).toBeEnabled()
    editCell(1, 1, 'NULL')
    editCell(1, 1, 'Bobby')
    expect(screen.getByText('2 edited · 0 new · 0 deleted')).toBeInTheDocument()
    editCell(0, 1, 'Ann')
    expect(cell(0, 1)).not.toHaveClass('cell-dirty')
    expect(screen.getByText('1 edited · 0 new · 0 deleted')).toBeInTheDocument()
  })

  it('tracks edits to NULL cells', async () => {
    await mount({ ...table, rows: [[1, null, '0x01', 2]] })
    editCell(0, 1, 'Now set')
    expect(cell(0, 1)).toHaveClass('cell-dirty')
    editCell(0, 1, 'NULL')
    expect(cell(0, 1)).not.toHaveClass('cell-dirty')
  })

  it('adds rows, edits them, and removes new rows instead of marking them', async () => {
    await mount()
    await userEvent.click(button(/Add row/))
    await userEvent.click(button(/Add row/))
    expect(rowEl(2)).toHaveClass('row-new')
    expect(cell(2, 1)).toHaveTextContent('NULL')
    editCell(2, 1, 'Cy')
    expect(cell(2, 1)).toHaveTextContent('Cy')
    expect(cell(2, 1)).not.toHaveClass('cell-dirty')
    selectRow(3)
    await userEvent.click(button(/Delete rows/))
    expect(document.querySelectorAll('.grid-row')).toHaveLength(3)
    expect(screen.getByText('0 edited · 1 new · 0 deleted')).toBeInTheDocument()
  })

  it('marks and unmarks existing rows for deletion', async () => {
    await mount()
    expect(button(/Delete rows/)).toBeDisabled()
    selectRow(1)
    await userEvent.click(button(/Delete rows/))
    expect(rowEl(1)).toHaveClass('row-deleted')
    await userEvent.click(button(/Delete rows/))
    expect(rowEl(1)).not.toHaveClass('row-deleted')
  })

  it('reviews the generated script; deleted rows are not also updated [001/FR-041]', async () => {
    const { onOpenQuery } = await mount()
    editCell(0, 1, 'Anne')
    editCell(1, 1, 'Bobby')
    selectRow(1)
    await userEvent.click(button(/Delete rows/))
    await userEvent.click(button(/Review/))
    const script = screen.getByTestId('monaco').textContent!
    expect(script).toContain("UPDATE [dbo].[People] SET [Name] = N'Anne' WHERE [Id] = 1;")
    expect(script).toContain('DELETE FROM [dbo].[People] WHERE [Id] = 2;')
    expect(script).not.toContain('Bobby')
    await userEvent.click(button('Open in query editor'))
    expect(onOpenQuery).toHaveBeenCalledWith(script)
    expect(screen.queryByText('Apply data changes')).toBeNull()
  })

  it('applies changes and reloads on success; Cancel keeps the edits', async () => {
    await mount()
    editCell(0, 1, 'Anne')
    await userEvent.click(button(/Review/))
    await userEvent.click(button('Cancel'))
    expect(screen.queryByText('Apply data changes')).toBeNull()
    expect(screen.getByText('1 edited · 0 new · 0 deleted')).toBeInTheDocument()

    await userEvent.click(button(/Review/))
    bsSql.runScript.mockResolvedValue({ resultSets: [], messages: [], elapsedMs: 1, canceled: false, hadError: false })
    await userEvent.click(button('Execute'))
    await waitFor(() => expect(bsSql.loadEditableTable).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Apply data changes')).toBeNull()
    await waitFor(() => expect(button(/Review/)).toBeDisabled())
  })

  it('discards pending changes', async () => {
    await mount()
    editCell(0, 1, 'Anne')
    await userEvent.click(button(/Add row/))
    await userEvent.click(button('Discard'))
    expect(document.querySelectorAll('.grid-row')).toHaveLength(2)
    expect(button('Discard')).toBeDisabled()
  })

  it('shows script generation errors', async () => {
    await mount()
    editCell(0, 1, 'Anne')
    h.failScript = true
    await userEvent.click(button(/Review/))
    expect(screen.getByText('script generation failed')).toBeInTheDocument()
  })
})
