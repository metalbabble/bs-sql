import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql } from '../setup'
import TableDesigner, { type DesignTabState } from '../../../src/renderer/src/components/TableDesigner'
import type { TableDesign } from '../../../src/shared/types'

const newTab: DesignTabState = { kind: 'design', id: 't', title: 'New Table', profileId: 'p', database: 'd' }
const existingTab: DesignTabState = { ...newTab, title: 'T · Design', schema: 'dbo', name: 'T' }

const design: TableDesign = {
  schema: 'dbo',
  name: 'T',
  pkConstraint: 'PK_T',
  columns: [
    { name: 'Id', type: 'int', nullable: false, identity: true, defaultExpr: '', primaryKey: true, isComputed: false },
    { name: 'Name', type: 'nvarchar(50)', nullable: true, identity: false, defaultExpr: '', primaryKey: false, isComputed: false },
    { name: 'Calc', type: 'int', nullable: true, identity: false, defaultExpr: '', primaryKey: false, isComputed: true }
  ]
}

const rows = (): HTMLElement[] => [...document.querySelectorAll('tbody tr')] as HTMLElement[]
const inputs = (r: number): HTMLInputElement[] => [...rows()[r].querySelectorAll('input')] as HTMLInputElement[]
const button = (name: RegExp | string): HTMLElement => screen.getByRole('button', { name })
const ok = { resultSets: [], messages: [], elapsedMs: 1, canceled: false, hadError: false }

function mount(tab: DesignTabState, active = true) {
  const onOpenQuery = vi.fn()
  const onSaved = vi.fn()
  render(<TableDesigner tab={tab} active={active} onOpenQuery={onOpenQuery} onSaved={onSaved} />)
  return { onOpenQuery, onSaved }
}

describe('TableDesigner: new table [001/FR-043]', () => {
  it('starts with an identity primary key and a blank column', () => {
    mount(newTab)
    expect(rows()).toHaveLength(2)
    const [name, type, nullable, pk, identity] = inputs(0)
    expect(name.value).toBe('Id')
    expect(type.value).toBe('int')
    expect(nullable).not.toBeChecked()
    expect(nullable).toBeDisabled() // primary key
    expect(pk).toBeChecked()
    expect(identity).toBeChecked()
    expect(identity).toBeEnabled()
    expect(rows()[0]).toHaveClass('row-new')
    expect(inputs(1)[1].value).toBe('nvarchar(50)')
    expect(screen.queryByText(/ALTER statements/)).toBeNull()
    expect(document.querySelectorAll('#bs-sql-types option').length).toBeGreaterThan(10)
  })

  it('validates before scripting', async () => {
    mount(newTab)
    await userEvent.click(button('Create table…'))
    expect(screen.getByText('Every column needs a name.')).toBeInTheDocument()
  })

  it('creates the table after review and switches to editing it', async () => {
    const { onSaved } = mount(newTab)
    await userEvent.type(screen.getByPlaceholderText('TableName'), 'Things')
    fireEvent.change(screen.getByDisplayValue('dbo'), { target: { value: 'app' } })
    const [name, , , , , dflt] = inputs(1)
    await userEvent.type(name, 'Label')
    fireEvent.change(dflt, { target: { value: "('x')" } })
    await userEvent.click(button('Create table…'))
    expect(screen.getByText('Create app.Things')).toBeInTheDocument()
    expect(screen.getByTestId('monaco')).toHaveTextContent("CREATE TABLE [app].[Things] ( [Id] int IDENTITY(1,1) NOT NULL, [Label] nvarchar(50) NULL CONSTRAINT [DF_Things_Label] DEFAULT ('x'),")

    bsSql.runScript.mockResolvedValue(ok)
    bsSql.loadTableDesign.mockResolvedValue({ ...design, schema: 'app', name: 'Things' })
    await userEvent.click(button('Execute'))
    expect(onSaved).toHaveBeenCalledWith('app', 'Things')
    await waitFor(() => expect(bsSql.loadTableDesign).toHaveBeenCalledWith('p', 'd', 'app', 'Things'))
    expect(await screen.findByRole('button', { name: 'Save changes…' })).toBeInTheDocument()
    expect(button(/Reload/)).toBeInTheDocument()
  })

  it('reorders, adds and removes new columns; marking a key makes it NOT NULL', async () => {
    mount(newTab)
    await userEvent.click(button(/Add column/))
    fireEvent.change(inputs(1)[0], { target: { value: 'B' } })
    fireEvent.change(inputs(2)[0], { target: { value: 'C' } })
    const names = (): string[] => rows().map((r) => (r.querySelector('input') as HTMLInputElement).value)
    expect(names()).toEqual(['Id', 'B', 'C'])
    await userEvent.click(within(rows()[2]).getByTitle('Move up'))
    expect(names()).toEqual(['Id', 'C', 'B'])
    await userEvent.click(within(rows()[0]).getByTitle('Move up')) // already first
    await userEvent.click(within(rows()[2]).getByTitle('Move down')) // already last
    await userEvent.click(within(rows()[0]).getByTitle('Move down'))
    expect(names()).toEqual(['C', 'Id', 'B'])
    await userEvent.click(within(rows()[0]).getByTitle('Remove column'))
    expect(names()).toEqual(['Id', 'B'])

    const [, , nullable, pk, identity] = inputs(1)
    expect(nullable).toBeChecked()
    await userEvent.click(identity)
    expect(identity).toBeChecked()
    await userEvent.click(pk)
    expect(inputs(1)[2]).not.toBeChecked()
    expect(rows()[1].querySelector('td')).toHaveTextContent('🔑')
    await userEvent.click(inputs(1)[3])
    await userEvent.click(inputs(1)[2])
    expect(inputs(1)[2]).toBeChecked()
  })

  it('opens the script in a query editor or closes the preview', async () => {
    const { onOpenQuery } = mount(newTab)
    await userEvent.type(screen.getByPlaceholderText('TableName'), 'X')
    await userEvent.type(inputs(1)[0], 'A')
    await userEvent.click(button('Create table…'))
    await userEvent.click(button('Cancel'))
    expect(screen.queryByText('Create dbo.X')).toBeNull()
    await userEvent.click(button('Create table…'))
    await userEvent.click(button('Open in query editor'))
    expect(onOpenQuery).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE [dbo].[X]'))
    expect(screen.queryByText('Create dbo.X')).toBeNull()
  })
})

describe('TableDesigner: existing table [001/FR-043]', () => {
  it('loads the design; IDENTITY and order are fixed, computed columns are read-only', async () => {
    bsSql.loadTableDesign.mockResolvedValue(design)
    mount(existingTab, false)
    expect(await screen.findByDisplayValue('Name')).toBeInTheDocument()
    expect(document.querySelector('.query-tab')).toHaveStyle({ display: 'none' })
    expect(bsSql.loadTableDesign).toHaveBeenCalledWith('p', 'd', 'dbo', 'T')
    expect(screen.getByText(/ALTER statements in a transaction/)).toBeInTheDocument()
    expect(inputs(0)[4]).toBeDisabled()
    expect(inputs(0)[4]).toHaveAttribute('title', 'Cannot change IDENTITY on an existing column')
    expect(within(rows()[0]).queryByTitle('Move up')).toBeNull()
    const calc = inputs(2)
    expect(calc[1]).toBeDisabled()
    expect(calc[2]).toBeDisabled()
    expect(calc[3]).toBeDisabled()
    expect(calc[5]).toBeDisabled()
    expect(rows()[1]).not.toHaveClass('row-changed')
  })

  it('reports when there is nothing to save, highlights changes, and scripts an ALTER', async () => {
    bsSql.loadTableDesign.mockResolvedValue(design)
    mount(existingTab)
    await screen.findByDisplayValue('Name')
    await userEvent.click(button('Save changes…'))
    expect(screen.getByText('No changes to save.')).toBeInTheDocument()

    fireEvent.change(inputs(1)[1], { target: { value: 'nvarchar(100)' } })
    expect(rows()[1]).toHaveClass('row-changed')
    await userEvent.click(button('Save changes…'))
    expect(screen.queryByText('No changes to save.')).toBeNull()
    expect(screen.getByText('Alter dbo.T')).toBeInTheDocument()
    expect(screen.getByTestId('monaco')).toHaveTextContent('ALTER TABLE [dbo].[T] ALTER COLUMN [Name] nvarchar(100) NULL;')
  })

  it('reload discards changes', async () => {
    bsSql.loadTableDesign.mockResolvedValue(design)
    mount(existingTab)
    await screen.findByDisplayValue('Name')
    fireEvent.change(inputs(1)[0], { target: { value: 'Renamed' } })
    await userEvent.click(button(/Reload/))
    expect(await screen.findByDisplayValue('Name')).toBeInTheDocument()
    expect(bsSql.loadTableDesign).toHaveBeenCalledTimes(2)
  })

  it('shows load errors', async () => {
    bsSql.loadTableDesign.mockRejectedValue(new Error('Table dbo.T not found'))
    mount(existingTab)
    expect(await screen.findByText('Table dbo.T not found')).toBeInTheDocument()
  })
})
