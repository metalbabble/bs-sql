import { beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { clipboard } from '../setup'
import DataGrid, { rangeToTsv, type GridColumn } from '../../../src/renderer/src/components/DataGrid'
import type { CellValue } from '../../../src/shared/types'

// jsdom has no layout; give the scroll container a size so the virtualizer renders rows.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
})

const columns: GridColumn[] = [
  { name: 'id', type: 'int', isKey: true },
  { name: 'name', type: 'nvarchar(50)' },
  { name: 'calc', readOnly: true }
]
const rows: CellValue[][] = [
  [1, 'alpha', null],
  [2, 'be\tta', 'x'],
  [3, 'gamma', 'y']
]

const grid = (): HTMLElement => document.querySelector('.grid') as HTMLElement
const cell = (r: number, c: number): HTMLElement => document.querySelectorAll('.grid-row')[r].querySelectorAll('.grid-cell, .grid-editor')[c] as HTMLElement
const rownum = (r: number): HTMLElement => document.querySelectorAll('.grid-rownum')[r] as HTMLElement
const selected = (): number => document.querySelectorAll('.grid-cell.sel').length
const key = (k: string, opts: Partial<KeyboardEventInit> = {}): void => void fireEvent.keyDown(grid(), { key: k, ...opts })

describe('rangeToTsv [001/FR-020]', () => {
  it('copies a range as TSV with optional headers, flattening tabs and newlines', () => {
    expect(rangeToTsv(columns, rows, 0, 1, 0, 1, true)).toBe('id\tname\n1\talpha\n2\tbe ta')
    expect(rangeToTsv(columns, [['a\r\nb', null]], 0, 0, 0, 1, false)).toBe('a b\tNULL')
  })
})

describe('DataGrid display [001/FR-020]', () => {
  it('renders headers, row numbers and formatted cells', () => {
    render(<DataGrid columns={columns} rows={[...rows, [4, 'z'.repeat(1200), 5.5]]} />)
    expect(screen.getByTitle('id (int)')).toHaveTextContent('🔑id')
    expect(screen.getByTitle('calc')).toBeInTheDocument()
    expect(cell(0, 2)).toHaveTextContent('NULL')
    expect(cell(0, 2)).toHaveClass('null')
    expect(cell(0, 0)).toHaveClass('num')
    expect(cell(3, 1).textContent).toHaveLength(1001)
    expect(rownum(3)).toHaveTextContent('4')
  })

  it('sizes columns from content within bounds', () => {
    render(<DataGrid columns={[{ name: 'a' }, { name: 'b' }]} rows={[['x', 'y'.repeat(500)]]} />)
    expect(cell(0, 0).style.width).toBe('60px')
    expect(cell(0, 1).style.width).toBe('380px')
  })

  it('applies row and cell classes', () => {
    render(<DataGrid columns={columns} rows={rows} rowClass={(r) => (r === 1 ? 'row-new' : undefined)} cellClass={(r, c) => (r === 0 && c === 1 ? 'cell-dirty' : undefined)} />)
    expect(document.querySelectorAll('.grid-row')[1]).toHaveClass('row-new')
    expect(cell(0, 1)).toHaveClass('cell-dirty')
  })

  it('resets widths and selection when the columns change', () => {
    const { rerender } = render(<DataGrid columns={columns} rows={rows} />)
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    expect(selected()).toBe(1)
    rerender(<DataGrid columns={[{ name: 'other' }]} rows={[['v']]} />)
    expect(selected()).toBe(0)
  })
})

describe('DataGrid selection and copy [001/FR-020]', () => {
  it('selects with the mouse, extends with Shift and drag, and ignores right clicks', () => {
    render(<DataGrid columns={columns} rows={rows} />)
    fireEvent.mouseDown(cell(0, 0), { button: 2 })
    expect(selected()).toBe(0)
    fireEvent.mouseEnter(cell(1, 1), { buttons: 1 }) // no anchor yet
    expect(selected()).toBe(0)
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    fireEvent.mouseDown(cell(1, 1), { button: 0, shiftKey: true })
    expect(selected()).toBe(4)
    fireEvent.mouseEnter(cell(2, 2), { buttons: 1 })
    expect(selected()).toBe(9)
    fireEvent.mouseEnter(cell(0, 0), { buttons: 0 })
    expect(selected()).toBe(9)
  })

  it('selects whole rows, columns and everything via headers', () => {
    const onSel = vi.fn()
    render(<DataGrid columns={columns} rows={rows} onSelectionChange={onSel} />)
    expect(onSel).toHaveBeenLastCalledWith([])
    fireEvent.mouseDown(rownum(1))
    expect(selected()).toBe(3)
    expect(rownum(1)).toHaveClass('sel')
    fireEvent.mouseDown(rownum(2), { shiftKey: true })
    expect(onSel).toHaveBeenLastCalledWith([1, 2])
    fireEvent.click(screen.getByTitle('name (nvarchar(50))'))
    expect(selected()).toBe(3)
    fireEvent.click(screen.getByTitle('id (int)'), { shiftKey: true })
    expect(selected()).toBe(6)
    fireEvent.click(document.querySelector('.grid-corner')!)
    expect(selected()).toBe(9)
  })

  it('header and corner clicks do nothing without rows, and shift-clicks without an anchor start fresh', () => {
    const { rerender } = render(<DataGrid columns={columns} rows={[]} />)
    fireEvent.click(document.querySelector('.grid-corner')!)
    fireEvent.click(screen.getByTitle('id (int)'))
    key('a', { ctrlKey: true })
    expect(selected()).toBe(0)
    rerender(<DataGrid columns={[]} rows={[[]]} />)
    fireEvent.click(document.querySelector('.grid-corner')!)
    key('a', { metaKey: true })
    rerender(<DataGrid columns={columns} rows={rows} />)
    fireEvent.click(screen.getByTitle('id (int)'), { shiftKey: true })
    expect(selected()).toBe(3)
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    fireEvent.mouseDown(rownum(2), { shiftKey: false })
    expect(selected()).toBe(3)
  })

  it('copies the selection as TSV, with headers when Shift is held', () => {
    render(<DataGrid columns={columns} rows={rows} />)
    key('c', { ctrlKey: true })
    expect(clipboard.writeText).not.toHaveBeenCalled()
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    fireEvent.mouseDown(cell(1, 1), { button: 0, shiftKey: true })
    key('c', { metaKey: true })
    expect(clipboard.writeText).toHaveBeenLastCalledWith('1\talpha\n2\tbe ta')
    key('C', { ctrlKey: true, shiftKey: true })
    expect(clipboard.writeText).toHaveBeenLastCalledWith('id\tname\n1\talpha\n2\tbe ta')
  })

  it('Ctrl/Cmd+A selects everything', () => {
    render(<DataGrid columns={columns} rows={rows} />)
    key('a', { ctrlKey: true })
    expect(selected()).toBe(9)
  })
})

describe('DataGrid keyboard navigation [001/FR-020]', () => {
  const focused = (): HTMLElement | null => document.querySelector('.grid-cell.focus')

  it('moves with arrows, pages, Home/End, and extends with Shift', () => {
    const many: CellValue[][] = Array.from({ length: 50 }, (_, i) => [i, `n${i}`, null])
    render(<DataGrid columns={columns} rows={many} />)
    key('ArrowDown') // no focus yet
    expect(focused()).toBeNull()
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    key('ArrowRight')
    key('ArrowRight')
    key('ArrowRight') // clamps
    key('ArrowDown')
    expect(focused()).toHaveTextContent('NULL')
    key('ArrowLeft')
    key('ArrowUp')
    key('ArrowUp') // clamps
    expect(focused()).toHaveTextContent('n0')
    key('PageDown')
    expect(focused()).toHaveTextContent('n20')
    key('PageUp')
    key('PageUp')
    expect(focused()).toHaveTextContent('n0')
    key('End')
    key('Home', { shiftKey: true })
    expect(selected()).toBe(3)
    key('End', { ctrlKey: true })
    expect(focused()).toBeNull() // row 49 is outside the rendered window in jsdom
    key('Home', { metaKey: true })
    expect(focused()).toHaveTextContent('0')
    key('PageDown')
    key('PageDown')
    key('PageDown') // clamps at last row
    key('Home', { ctrlKey: true })
    expect(focused()).toHaveTextContent('0')
    key('x') // not editable: ignored
    key('Enter')
    expect(document.querySelector('.grid-editor')).toBeNull()
  })

  it('scrolls horizontally to keep the focused cell visible', () => {
    const wide: GridColumn[] = Array.from({ length: 8 }, (_, i) => ({ name: 'c'.repeat(40) + i }))
    render(<DataGrid columns={wide} rows={[wide.map((_, i) => i)]} />)
    fireEvent.mouseDown(cell(0, 0), { button: 0 })
    key('End')
    expect(grid().scrollLeft).toBeGreaterThan(0)
    key('Home')
    expect(grid().scrollLeft).toBe(0)
  })
})

describe('DataGrid editing [001/FR-040]', () => {
  const setup = () => {
    const onEdit = vi.fn()
    render(<DataGrid columns={columns} rows={rows} editable onEdit={onEdit} />)
    return onEdit
  }
  const editor = (): HTMLInputElement => document.querySelector('.grid-editor') as HTMLInputElement

  it('edits on double-click and commits with Enter', () => {
    const onEdit = setup()
    fireEvent.doubleClick(cell(0, 1))
    expect(editor().value).toBe('alpha')
    fireEvent.change(editor(), { target: { value: 'ALPHA' } })
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(onEdit).toHaveBeenCalledWith(0, 1, 'ALPHA')
    expect(editor()).toBeNull()
  })

  it('starts editing with Enter, F2 or a typed character; NULL means null', () => {
    const onEdit = setup()
    fireEvent.mouseDown(cell(0, 1), { button: 0 })
    key('Enter')
    fireEvent.keyDown(editor(), { key: 'Escape' })
    expect(editor()).toBeNull()
    key('F2')
    key('ArrowDown') // ignored while editing
    fireEvent.change(editor(), { target: { value: 'NULL' } })
    fireEvent.blur(editor())
    expect(onEdit).toHaveBeenCalledWith(0, 1, null)
    key('q')
    expect(editor().value).toBe('q')
    key('c', { ctrlKey: true }) // ignored while editing
    fireEvent.keyDown(editor(), { key: 'a' })
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(onEdit).toHaveBeenLastCalledWith(0, 1, 'q')
  })

  it('does not report unchanged values, including unchanged NULLs', () => {
    const onEdit = setup()
    fireEvent.doubleClick(cell(0, 0))
    fireEvent.keyDown(editor(), { key: 'Enter' })
    fireEvent.mouseDown(cell(1, 2), { button: 0 })
    fireEvent.doubleClick(cell(1, 1))
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('edits NULL cells: shows NULL, and replaces it with a value', () => {
    const onEdit = vi.fn()
    render(<DataGrid columns={[{ name: 'a' }]} rows={[[null]]} editable onEdit={onEdit} />)
    fireEvent.doubleClick(cell(0, 0))
    expect(editor().value).toBe('NULL')
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.doubleClick(cell(0, 0))
    fireEvent.change(editor(), { target: { value: 'v' } })
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(onEdit).toHaveBeenCalledWith(0, 0, 'v')
  })

  it('Tab commits and moves right; Shift+Tab moves left', () => {
    const onEdit = setup()
    fireEvent.doubleClick(cell(1, 0))
    fireEvent.change(editor(), { target: { value: '20' } })
    fireEvent.keyDown(editor(), { key: 'Tab' })
    expect(onEdit).toHaveBeenCalledWith(1, 0, '20')
    expect(document.querySelector('.grid-cell.focus')).toHaveTextContent('be')
    key('Enter')
    fireEvent.keyDown(editor(), { key: 'Tab', shiftKey: true })
    expect(document.querySelector('.grid-cell.focus')).toHaveTextContent('2')
  })

  it('never edits read-only columns', () => {
    setup()
    expect(cell(0, 2)).toHaveClass('ro')
    fireEvent.doubleClick(cell(0, 2))
    expect(editor()).toBeNull()
    fireEvent.mouseDown(cell(0, 2), { button: 0 })
    key('Enter')
    expect(editor()).toBeNull()
  })

  it('works without an onEdit handler', () => {
    render(<DataGrid columns={columns} rows={rows} editable />)
    fireEvent.doubleClick(cell(0, 1))
    fireEvent.change(editor(), { target: { value: 'x' } })
    fireEvent.keyDown(editor(), { key: 'Enter' })
    expect(editor()).toBeNull()
  })
})

describe('DataGrid column resize [001/FR-020]', () => {
  it('resizes a column by dragging its edge, with a minimum width', () => {
    render(<DataGrid columns={columns} rows={rows} />)
    const handle = document.querySelectorAll('.grid-resize')[1]
    const before = parseFloat(cell(0, 1).style.width)
    fireEvent.click(handle) // does not select the column
    expect(selected()).toBe(0)
    fireEvent.mouseDown(handle, { clientX: 100 })
    fireEvent.mouseMove(window, { clientX: 150 })
    expect(parseFloat(cell(0, 1).style.width)).toBe(before + 50)
    fireEvent.mouseMove(window, { clientX: -1000 })
    expect(cell(0, 1).style.width).toBe('40px')
    fireEvent.mouseUp(window)
    fireEvent.mouseMove(window, { clientX: 500 })
    expect(cell(0, 1).style.width).toBe('40px')
  })
})
