import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql, clipboard } from '../setup'
import { editors, FakeEditor } from '../fakes/monaco-react'
import { KeyCode, KeyMod, providers } from '../fakes/monaco-editor'
import QueryTab, { type QueryTabState } from '../../../src/renderer/src/components/QueryTab'
import { clearMeta } from '../../../src/renderer/src/metaStore'
import type { ConnectionProfile, QueryResult } from '../../../src/shared/types'

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
})
afterEach(() => vi.useRealTimers())

const profiles: ConnectionProfile[] = [{ id: 'p', name: 'Local', server: 'localhost', auth: 'sql', encrypt: true, trustServerCertificate: false }]
const baseTab: QueryTabState = { kind: 'query', id: 'tab1', title: 'Query 1', profileId: 'p', database: 'app', initialSql: 'select 1' }

const result = (over: Partial<QueryResult> = {}): QueryResult => ({
  resultSets: [{ columns: [{ name: 'n', type: 'int' }], rows: [[1], [2]], truncated: false }],
  messages: [{ kind: 'rows', text: '(2 rows affected)' }],
  elapsedMs: 1234,
  canceled: false,
  hadError: false,
  ...over
})

const button = (name: RegExp | string): HTMLElement => screen.getByRole('button', { name })
const editor = () => editors[editors.length - 1]

function mount(tab: Partial<QueryTabState> = {}, active = true) {
  const onChange = vi.fn()
  const t = { ...baseTab, ...tab }
  const utils = render(<QueryTab tab={t} active={active} profiles={profiles} onChange={onChange} />)
  return { ...utils, onChange, tab: t }
}

describe('QueryTab setup [001/FR-019]', () => {
  it('lists databases, loads autocomplete metadata and shows the connection', async () => {
    bsSql.listDatabases.mockResolvedValue(['app', 'master'])
    clearMeta('p')
    mount()
    expect(screen.getByTestId('monaco')).toHaveTextContent('select 1')
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['app', 'master']))
    expect(bsSql.getMetadata).toHaveBeenCalledWith('p', 'app')
    expect(screen.getByText('Local')).toHaveAttribute('title', 'localhost (sql)')
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(editor().focused).toBeGreaterThan(0)
  })

  it('keeps the tab database when the server does not list it, and labels the default database', async () => {
    bsSql.listDatabases.mockResolvedValueOnce(['master'])
    const { unmount } = mount({ database: 'contained' })
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['contained', 'master']))
    unmount()
    bsSql.listDatabases.mockResolvedValueOnce(['master'])
    mount({ database: '' })
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['master']))
    expect(screen.getAllByText('(default)').length).toBeGreaterThan(0)
  })

  it('tolerates listing and metadata failures, and unknown profiles', async () => {
    bsSql.listDatabases.mockRejectedValue(new Error('x'))
    bsSql.getMetadata.mockRejectedValue(new Error('y'))
    clearMeta('nope')
    render(<QueryTab tab={{ ...baseTab, profileId: 'nope', initialSql: undefined }} active={false} profiles={profiles} onChange={vi.fn()} />)
    expect(screen.getByText('Unknown connection')).toHaveAttribute('title', '')
    expect(document.querySelector('.query-tab')).toHaveStyle({ display: 'none' })
    expect(screen.getByTestId('monaco')).toHaveTextContent('')
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalled())
  })

  it('feeds this tab’s metadata to autocomplete [001/FR-018]', async () => {
    clearMeta('p')
    bsSql.getMetadata.mockResolvedValue({ objects: [{ objectId: 1, schema: 'dbo', name: 'Orders', type: 'U' }], columns: [] })
    mount()
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalled())
    const provider = providers.find((p) => p.language === 'sql')!.provider
    await waitFor(() => {
      const labels = provider.provideCompletionItems(editor().getModel(), { lineNumber: 1, column: 1 }).suggestions.map((x) => x.label)
      expect(labels).toContain('dbo.Orders')
    })
  })

  it('copes with an editor that mounts without a model', async () => {
    FakeEditor.mountWithModel = false
    mount()
    await userEvent.click(button(/Execute/))
    expect(bsSql.execute).not.toHaveBeenCalled()
  })

  it('switches database through onChange', async () => {
    bsSql.listDatabases.mockResolvedValue(['app', 'other'])
    const { onChange } = mount()
    await screen.findByRole('option', { name: 'other' })
    await userEvent.selectOptions(screen.getByRole('combobox'), 'other')
    expect(onChange).toHaveBeenCalledWith({ database: 'other' })
  })

  it('closes its server session when the tab closes [001/FR-010]', () => {
    const { unmount } = mount()
    unmount()
    expect(bsSql.closeSession).toHaveBeenCalledWith('tab1')
  })

  it('refocuses the editor when the tab becomes active', () => {
    const onChange = vi.fn()
    const { rerender } = render(<QueryTab tab={baseTab} active={false} profiles={profiles} onChange={onChange} />)
    const before = editor().focused
    rerender(<QueryTab tab={baseTab} active profiles={profiles} onChange={onChange} />)
    expect(editor().focused).toBe(before + 1)
  })
})

describe('QueryTab execution [001/FR-011] [001/FR-013]', () => {
  it('runs the whole script and shows results, messages and status', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount()
    await userEvent.click(button(/Execute/))
    expect(bsSql.execute).toHaveBeenCalledWith({ sessionId: 'tab1', profileId: 'p', database: 'app', sql: 'select 1', lineOffset: 0 })
    expect(await screen.findByText('Query executed successfully')).toHaveClass('ok')
    expect(button(/^Results/)).toHaveTextContent('Results (2)')
    expect(screen.getByText('1.23s')).toBeInTheDocument()
    expect(screen.getByText('2 rows')).toBeInTheDocument()
    expect(document.querySelectorAll('.grid-row')).toHaveLength(2)
    await userEvent.click(button(/^Messages/))
    expect(screen.getByText('(2 rows affected)')).toBeInTheDocument()
    expect(screen.getByText(/Completion time:/)).toBeInTheDocument()
    expect(document.querySelector('.grid')).toBeNull()
    await userEvent.click(button(/^Results/))
    expect(document.querySelector('.grid')).not.toBeNull()
  })

  it('runs only the selection, mapping lines through its offset', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount({ initialSql: 'a\nb\nselect 2' })
    editor().selection = { startLineNumber: 3, text: 'select 2' }
    await userEvent.click(button(/Execute/))
    expect(bsSql.execute).toHaveBeenCalledWith(expect.objectContaining({ sql: 'select 2', lineOffset: 2 }))
  })

  it('runs the whole script when the selection is empty, and nothing for blank scripts', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount({ initialSql: '   ' })
    editor().selection = { startLineNumber: 1, text: '' }
    await userEvent.click(button(/Execute/))
    expect(bsSql.execute).not.toHaveBeenCalled()
    editor().hasModel = false
    await userEvent.click(button(/Execute/))
    expect(bsSql.execute).not.toHaveBeenCalled()
  })

  it('binds F5, Ctrl/Cmd+Enter and Ctrl/Cmd+E', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount()
    for (const k of [KeyCode.F5, KeyMod.CtrlCmd | KeyCode.Enter, KeyMod.CtrlCmd | KeyCode.KeyE]) {
      await act(async () => editor().press(k))
    }
    expect(bsSql.execute).toHaveBeenCalledTimes(3)
  })

  it('auto-runs scripts opened with autoRun', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount({ autoRun: true })
    await waitFor(() => expect(bsSql.execute).toHaveBeenCalledTimes(1))
  })

  it('shows "commands completed" when there are no messages or result sets', async () => {
    bsSql.execute.mockResolvedValue(result({ resultSets: [], messages: [] }))
    mount()
    await userEvent.click(button(/Execute/))
    expect(await screen.findByText('Commands completed successfully.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy all' })).toBeNull()
  })

  it('numbers multiple result sets and flags truncation [001/FR-017]', async () => {
    bsSql.execute.mockResolvedValue(
      result({
        resultSets: [
          { columns: [{ name: 'a', type: 'int' }], rows: [[1]], truncated: false },
          { columns: [{ name: 'b', type: 'int' }], rows: [[2], [3]], truncated: true }
        ]
      })
    )
    mount()
    await userEvent.click(button(/Execute/))
    await userEvent.click(await screen.findByRole('button', { name: /Results 2/ }))
    expect(button(/Results 2/)).toHaveTextContent('Results 2 (2+)')
    expect(screen.getByText(/Showing first 2 rows; the rest were not fetched/)).toBeInTheDocument()
    expect(screen.getByText('3 rows')).toBeInTheDocument()
  })
})

describe('QueryTab errors [001/FR-014]', () => {
  it('opens Messages, highlights error lines and jumps to them on click', async () => {
    bsSql.execute.mockResolvedValue(
      result({
        hadError: true,
        messages: [
          { kind: 'error', text: 'Msg 208, Level 16, State 1, Line 3\nInvalid object name', line: 3 },
          { kind: 'info', text: 'no line' }
        ]
      })
    )
    mount()
    await userEvent.click(button(/Execute/))
    expect(await screen.findByText('Completed with errors')).toHaveClass('err')
    expect(button(/Messages/)).toHaveTextContent('Messages ⚠')
    expect(editor().decorations.at(-1)!.map((d) => d.range.startLineNumber)).toEqual([3])
    expect(screen.queryByText(/Completion time/)).toBeNull()
    const msg = screen.getByText(/Invalid object name/)
    expect(msg).toHaveClass('link')
    await userEvent.click(screen.getByText('no line'))
    expect(editor().revealed).toEqual([])
    await userEvent.click(msg)
    expect(editor().revealed).toEqual([3])
    expect(editor().position).toEqual({ lineNumber: 3, column: 1 })
  })

  it('shows IPC failures as error messages', async () => {
    bsSql.execute.mockRejectedValue(new Error("Error invoking remote method 'query:execute': Error: boom"))
    mount()
    await userEvent.click(button(/Execute/))
    expect(await screen.findByText('boom')).toHaveClass('error')
  })

  it('refreshes autocomplete metadata after DDL', async () => {
    bsSql.execute.mockResolvedValue(result())
    clearMeta('p')
    mount({ initialSql: 'CREATE TABLE t (a int)' })
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(1))
    await userEvent.click(button(/Execute/))
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(2))
    editor().value = "exec sp_rename 'a', 'b'"
    await userEvent.click(button(/Execute/))
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(3))
    bsSql.getMetadata.mockRejectedValue(new Error('ignored'))
    editor().value = 'drop view v'
    await userEvent.click(button(/Execute/))
    await waitFor(() => expect(bsSql.getMetadata).toHaveBeenCalledTimes(4))
  })
})

describe('QueryTab running and cancel [001/FR-015]', () => {
  it('shows elapsed time, blocks re-runs, and cancels', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let finish!: (r: QueryResult) => void
    bsSql.execute.mockReturnValue(new Promise((r) => (finish = r)))
    mount()
    expect(button(/Cancel/)).toBeDisabled()
    fireEvent.click(button(/Execute/))
    expect(button(/Execute/)).toBeDisabled()
    expect(screen.getByRole('combobox')).toBeDisabled()
    await act(async () => vi.advanceTimersByTime(1000))
    expect(screen.getByText(/Executing… \d+\.\ds/)).toBeInTheDocument()
    await act(async () => editor().press(KeyCode.F5)) // ignored while running
    expect(bsSql.execute).toHaveBeenCalledTimes(1)
    fireEvent.click(button(/Cancel/))
    expect(bsSql.cancel).toHaveBeenCalledWith('tab1')
    await act(async () => finish(result({ canceled: true, resultSets: [], messages: [{ kind: 'error', text: 'Query was canceled by user.' }] })))
    expect(screen.getByText('Canceled')).toBeInTheDocument()
    expect(screen.queryByText(/Completion time/)).toBeNull()
  })
})

describe('QueryTab results actions [001/FR-020] [001/FR-021]', () => {
  it('copies all rows with headers and shows a brief toast', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    bsSql.execute.mockResolvedValue(result())
    mount()
    fireEvent.click(button(/Execute/))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy all' }))
    expect(clipboard.writeText).toHaveBeenCalledWith('n\n1\n2')
    expect(screen.getByText('Copied with headers')).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTime(2600))
    expect(screen.queryByText('Copied with headers')).toBeNull()
  })

  it('exports CSV named after the tab, numbering multiple result sets', async () => {
    bsSql.execute.mockResolvedValue(
      result({
        resultSets: [
          { columns: [{ name: 'a', type: 'int' }], rows: [[1]], truncated: false },
          { columns: [{ name: 'b', type: 'int' }], rows: [[2]], truncated: false }
        ]
      })
    )
    bsSql.exportCsv.mockResolvedValueOnce('/tmp/x.csv').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('EACCES'))
    mount({ title: 'Orders · SELECT' })
    await userEvent.click(button(/Execute/))
    await userEvent.click(await screen.findByRole('button', { name: /Results 2/ }))
    await userEvent.click(button('Export CSV'))
    expect(bsSql.exportCsv).toHaveBeenCalledWith('Orders_SELECT_2.csv', ['b'], [[2]])
    expect(await screen.findByText('Saved 1 rows to /tmp/x.csv')).toBeInTheDocument()
    await userEvent.click(button('Export CSV')) // canceled: no toast change
    await userEvent.click(button('Export CSV'))
    expect(await screen.findByText('EACCES')).toBeInTheDocument()
  })

  it('names a single result set export without a suffix', async () => {
    bsSql.execute.mockResolvedValue(result())
    bsSql.exportCsv.mockResolvedValue(null)
    mount()
    await userEvent.click(button(/Execute/))
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))
    expect(bsSql.exportCsv).toHaveBeenCalledWith('Query_1.csv', ['n'], [[1], [2]])
  })

  it('resizes the results pane by dragging the splitter', async () => {
    bsSql.execute.mockResolvedValue(result())
    mount()
    await userEvent.click(button(/Execute/))
    const results = (): HTMLElement => document.querySelector('.results') as HTMLElement
    expect(results().style.height).toBe('320px')
    fireEvent.mouseDown(document.querySelector('.hsplit')!, { clientY: 500 })
    fireEvent.mouseMove(window, { clientY: 400 })
    expect(results().style.height).toBe('420px')
    fireEvent.mouseMove(window, { clientY: 5000 })
    expect(results().style.height).toBe('80px')
    fireEvent.mouseMove(window, { clientY: -5000 })
    expect(results().style.height).toBe(`${window.innerHeight - 200}px`)
    fireEvent.mouseUp(window)
    fireEvent.mouseMove(window, { clientY: 500 })
    expect(results().style.height).toBe(`${window.innerHeight - 200}px`)
  })
})
