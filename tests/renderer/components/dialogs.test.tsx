import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { bsSql } from '../setup'
import Modal from '../../../src/renderer/src/components/Modal'
import ContextMenu from '../../../src/renderer/src/components/ContextMenu'
import ScriptPreview from '../../../src/renderer/src/components/ScriptPreview'
import NewDatabaseDialog, { createDatabaseSql } from '../../../src/renderer/src/components/NewDatabaseDialog'
import type { QueryResult } from '../../../src/shared/types'

const ok: QueryResult = { resultSets: [], messages: [], elapsedMs: 1, canceled: false, hadError: false }
const failed = (text: string): QueryResult => ({ ...ok, hadError: true, messages: [{ kind: 'info', text: 'ctx' }, { kind: 'error', text }] })

describe('Modal', () => {
  it('renders title, body and footer, and closes on ✕, Escape or backdrop click', async () => {
    const onClose = vi.fn()
    const { container } = render(
      <Modal title="Hello" onClose={onClose} footer={<button>OK</button>}>
        <p>Body</p>
      </Modal>
    )
    expect(screen.getByText('Hello')).toBeInTheDocument()
    expect(screen.getByText('Body')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument()
    expect(container.querySelector('.modal')).toHaveStyle({ width: '560px' })

    await userEvent.click(screen.getByLabelText('Close'))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'a' })
    fireEvent.mouseDown(container.querySelector('.modal-body')!)
    fireEvent.mouseDown(container.querySelector('.modal-backdrop')!)
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('omits the footer when not given and honours width', () => {
    const { container } = render(
      <Modal title="T" onClose={() => {}} width={300}>
        x
      </Modal>
    )
    expect(container.querySelector('.modal-footer')).toBeNull()
    expect(container.querySelector('.modal')).toHaveStyle({ width: '300px' })
  })
})

describe('ContextMenu', () => {
  it('runs an item and closes; separators and danger items render', async () => {
    const onClose = vi.fn()
    const run = vi.fn()
    const { container } = render(
      <ContextMenu
        menu={{ x: 10, y: 20, items: [{ label: 'Run', onClick: run }, { label: '', separator: true }, { label: 'Delete', danger: true }] }}
        onClose={onClose}
      />
    )
    expect(container.querySelector('.menu-sep')).not.toBeNull()
    expect(screen.getByText('Delete')).toHaveClass('danger')
    await userEvent.click(screen.getByText('Run'))
    expect(run).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByText('Delete')) // no handler: just closes
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('closes on outside mousedown, Escape and window blur, but not on inside mousedown', () => {
    const onClose = vi.fn()
    render(<ContextMenu menu={{ x: 0, y: 0, items: [{ label: 'A' }] }} onClose={onClose} />)
    fireEvent.mouseDown(screen.getByText('A'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'x' })
    fireEvent.blur(window)
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('stays on screen', () => {
    const { container } = render(<ContextMenu menu={{ x: 5000, y: 5000, items: [{ label: 'A' }] }} onClose={() => {}} />)
    const el = container.querySelector('.context-menu') as HTMLElement
    expect(el.style.left).toBe(`${window.innerWidth - 230}px`)
    expect(el.style.top).toBe(`${window.innerHeight - 26 - 12}px`)
  })
})

describe('ScriptPreview [001/FR-041]', () => {
  const props = () => ({
    title: 'Apply',
    script: 'UPDATE t SET a = 1',
    profileId: 'p',
    database: 'd',
    onClose: vi.fn(),
    onOpenInEditor: vi.fn(),
    onSuccess: vi.fn()
  })

  it('shows the script and runs it on request', async () => {
    const p = props()
    bsSql.runScript.mockResolvedValue(ok)
    render(<ScriptPreview {...p} />)
    expect(screen.getByTestId('monaco')).toHaveTextContent('UPDATE t SET a = 1')
    await userEvent.click(screen.getByRole('button', { name: 'Execute' }))
    expect(bsSql.runScript).toHaveBeenCalledWith('p', 'd', 'UPDATE t SET a = 1')
    expect(p.onSuccess).toHaveBeenCalled()
  })

  it('shows server messages when the script fails, and IPC errors', async () => {
    const p = props()
    bsSql.runScript.mockResolvedValueOnce(failed('Expected exactly 1 row'))
    render(<ScriptPreview {...p} />)
    await userEvent.click(screen.getByRole('button', { name: 'Execute' }))
    expect(await screen.findByText('Expected exactly 1 row')).toHaveClass('error')
    expect(screen.getByText('ctx')).toBeInTheDocument()
    expect(p.onSuccess).not.toHaveBeenCalled()

    bsSql.runScript.mockRejectedValueOnce(new Error("Error invoking remote method 'db:runScript': Error: offline"))
    await userEvent.click(screen.getByRole('button', { name: 'Execute' }))
    expect(await screen.findByText('offline')).toBeInTheDocument()
  })

  it('disables Execute while running', async () => {
    let resolve!: (r: QueryResult) => void
    bsSql.runScript.mockReturnValue(new Promise((r) => (resolve = r)))
    render(<ScriptPreview {...props()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Execute' }))
    expect(screen.getByRole('button', { name: 'Executing…' })).toBeDisabled()
    resolve(ok)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Execute' })).toBeEnabled())
  })

  it('offers "Open in query editor" and Cancel; an empty script cannot run', async () => {
    const p = { ...props(), script: '' }
    render(<ScriptPreview {...p} />)
    expect(screen.getByTestId('monaco')).toHaveTextContent('-- No changes')
    expect(screen.getByRole('button', { name: 'Execute' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Open in query editor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(p.onOpenInEditor).toHaveBeenCalled()
    expect(p.onClose).toHaveBeenCalled()
  })
})

describe('NewDatabaseDialog [001/FR-044]', () => {
  const props = () => ({ profileId: 'p', serverName: 'srv', onClose: vi.fn(), onCreated: vi.fn(), onOpenInEditor: vi.fn() })

  it('builds CREATE DATABASE with optional collation', () => {
    expect(createDatabaseSql(' Sales ', '')).toBe('CREATE DATABASE [Sales];')
    expect(createDatabaseSql('a]b', ' Latin1_General_CI_AS ')).toBe('CREATE DATABASE [a]]b]\n  COLLATE Latin1_General_CI_AS;')
  })

  it('previews the statement and runs it against master', async () => {
    const p = props()
    bsSql.runScript.mockResolvedValue(ok)
    render(<NewDatabaseDialog {...p} />)
    expect(screen.getByText('New Database · srv')).toBeInTheDocument()
    const create = screen.getByRole('button', { name: 'Create' })
    expect(create).toBeDisabled()
    const [name, collation] = screen.getAllByRole('textbox')
    await userEvent.type(name, 'Sales')
    await userEvent.type(collation, 'Latin1_General_CI_AS')
    expect(screen.getByText(/CREATE DATABASE \[Sales\]/)).toBeInTheDocument()
    await userEvent.click(create)
    expect(bsSql.runScript).toHaveBeenCalledWith('p', 'master', 'CREATE DATABASE [Sales]\n  COLLATE Latin1_General_CI_AS;')
    expect(p.onCreated).toHaveBeenCalledWith('Sales')
  })

  it('rejects collations with unsafe characters', async () => {
    render(<NewDatabaseDialog {...props()} />)
    const [name, collation] = screen.getAllByRole('textbox')
    await userEvent.type(name, 'X')
    await userEvent.type(collation, 'bad; DROP')
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
  })

  it('creates on Enter, shows errors, and ignores Enter while busy or invalid', async () => {
    const p = props()
    render(<NewDatabaseDialog {...p} />)
    const [name] = screen.getAllByRole('textbox')
    fireEvent.keyDown(name, { key: 'Enter' }) // invalid: ignored
    expect(bsSql.runScript).not.toHaveBeenCalled()

    let resolve!: (r: QueryResult) => void
    bsSql.runScript.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    await userEvent.type(name, 'Dup')
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.keyDown(name, { key: 'Enter' }) // busy: ignored
    fireEvent.keyDown(name, { key: 'a' })
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()
    resolve(failed('Database already exists'))
    expect(await screen.findByText('Database already exists')).toBeInTheDocument()
    expect(screen.queryByText('ctx')).toBeNull() // only errors are shown
    expect(bsSql.runScript).toHaveBeenCalledTimes(1)

    bsSql.runScript.mockRejectedValueOnce(new Error('no permission'))
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('no permission')).toBeInTheDocument()
    expect(p.onCreated).not.toHaveBeenCalled()
  })

  it('opens the statement (or a template) in the query editor, and cancels', async () => {
    const p = props()
    render(<NewDatabaseDialog {...p} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open in query editor' }))
    expect(p.onOpenInEditor).toHaveBeenLastCalledWith('CREATE DATABASE [NewDatabase];')
    await userEvent.type(screen.getAllByRole('textbox')[0], 'Mine')
    await userEvent.click(screen.getByRole('button', { name: 'Open in query editor' }))
    expect(p.onOpenInEditor).toHaveBeenLastCalledWith('CREATE DATABASE [Mine];')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(p.onClose).toHaveBeenCalled()
  })
})
