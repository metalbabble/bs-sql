import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { CellValue } from '../../../shared/types'

export interface GridColumn {
  name: string
  type?: string
  readOnly?: boolean
  isKey?: boolean
}

interface Props {
  columns: GridColumn[]
  rows: CellValue[][]
  editable?: boolean
  onEdit?: (row: number, col: number, value: CellValue) => void
  rowClass?: (row: number) => string | undefined
  cellClass?: (row: number, col: number) => string | undefined
  onSelectionChange?: (rows: number[]) => void
}

interface Pos {
  r: number
  c: number
}

const ROW_H = 22
const HEADER_H = 26
const ROWNUM_W = 52

function display(v: CellValue): string {
  if (v === null) return 'NULL'
  const s = String(v)
  return s.length > 1000 ? s.slice(0, 1000) + '…' : s
}

function initialWidths(columns: GridColumn[], rows: CellValue[][]): number[] {
  return columns.map((col, c) => {
    let max = col.name.length + 2
    for (let r = 0; r < Math.min(rows.length, 200); r++) {
      const v = rows[r][c]
      const len = v === null ? 4 : String(v).length
      if (len > max) max = len
    }
    return Math.min(380, Math.max(60, max * 7.2 + 18))
  })
}

export function rangeToTsv(columns: GridColumn[], rows: CellValue[][], r1: number, r2: number, c1: number, c2: number, headers: boolean): string {
  const lines: string[] = []
  if (headers) lines.push(columns.slice(c1, c2 + 1).map((c) => c.name).join('\t'))
  for (let r = r1; r <= r2; r++) {
    lines.push(rows[r].slice(c1, c2 + 1).map((v) => (v === null ? 'NULL' : String(v).replace(/[\t\r\n]+/g, ' '))).join('\t'))
  }
  return lines.join('\n')
}

export default function DataGrid({ columns, rows, editable, onEdit, rowClass, cellClass, onSelectionChange }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [widths, setWidths] = useState(() => initialWidths(columns, rows))
  const [anchor, setAnchor] = useState<Pos | null>(null)
  const [focus, setFocus] = useState<Pos | null>(null)
  const [editing, setEditing] = useState<{ r: number; c: number; value: string } | null>(null)

  // Reset widths when the column set changes.
  const colKey = columns.map((c) => c.name).join('\u0001')
  useEffect(() => {
    setWidths(initialWidths(columns, rows))
    setAnchor(null)
    setFocus(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colKey])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 20
  })

  const offsets = useMemo(() => {
    const o: number[] = []
    let x = ROWNUM_W
    for (const w of widths) {
      o.push(x)
      x += w
    }
    return { left: o, total: x }
  }, [widths])

  const sel = useMemo(() => {
    if (!anchor || !focus) return null
    return {
      r1: Math.min(anchor.r, focus.r),
      r2: Math.max(anchor.r, focus.r),
      c1: Math.min(anchor.c, focus.c),
      c2: Math.max(anchor.c, focus.c)
    }
  }, [anchor, focus])

  useEffect(() => {
    if (!onSelectionChange) return
    const out: number[] = []
    if (sel) for (let r = sel.r1; r <= sel.r2; r++) out.push(r)
    onSelectionChange(out)
  }, [sel, onSelectionChange])

  const lastCol = columns.length - 1
  const lastRow = rows.length - 1

  const select = (p: Pos, extend: boolean): void => {
    if (extend && anchor) setFocus(p)
    else {
      setAnchor(p)
      setFocus(p)
    }
  }

  const scrollIntoView = (p: Pos): void => {
    virtualizer.scrollToIndex(p.r, { align: 'auto' })
    // Only called from the grid's own key handler, so the scroll element is mounted.
    const el = scrollRef.current!
    const left = offsets.left[p.c]
    const right = left + widths[p.c]
    if (left - ROWNUM_W < el.scrollLeft) el.scrollLeft = left - ROWNUM_W
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth
  }

  const canEdit = (c: number): boolean => !!editable && !columns[c]?.readOnly

  const beginEdit = (r: number, c: number, initial?: string): void => {
    if (!canEdit(c)) return
    const v = rows[r][c]
    setEditing({ r, c, value: initial ?? (v === null ? 'NULL' : String(v)) })
  }

  // Only called from the cell editor, which exists only while editing.
  const commitEdit = (): void => {
    const { r, c, value } = editing!
    setEditing(null)
    const v: CellValue = value === 'NULL' ? null : value
    const old = rows[r][c]
    if (v !== (old === null ? null : String(old))) onEdit?.(r, c, v)
    scrollRef.current?.focus()
  }

  const copy = (headers: boolean): void => {
    if (!sel) return
    navigator.clipboard.writeText(rangeToTsv(columns, rows, sel.r1, sel.r2, sel.c1, sel.c2, headers))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault()
      copy(e.shiftKey)
      return
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      if (rows.length && columns.length) {
        setAnchor({ r: 0, c: 0 })
        setFocus({ r: lastRow, c: lastCol })
      }
      return
    }
    if (!focus) return
    const moves: Record<string, Pos> = {
      ArrowUp: { r: Math.max(0, focus.r - 1), c: focus.c },
      ArrowDown: { r: Math.min(lastRow, focus.r + 1), c: focus.c },
      ArrowLeft: { r: focus.r, c: Math.max(0, focus.c - 1) },
      ArrowRight: { r: focus.r, c: Math.min(lastCol, focus.c + 1) },
      PageUp: { r: Math.max(0, focus.r - 20), c: focus.c },
      PageDown: { r: Math.min(lastRow, focus.r + 20), c: focus.c },
      Home: { r: mod ? 0 : focus.r, c: 0 },
      End: { r: mod ? lastRow : focus.r, c: lastCol }
    }
    const m = moves[e.key]
    if (m) {
      e.preventDefault()
      select(m, e.shiftKey)
      scrollIntoView(m)
      return
    }
    if (editable && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault()
      beginEdit(focus.r, focus.c)
    } else if (editable && e.key.length === 1 && !mod) {
      beginEdit(focus.r, focus.c, e.key)
      e.preventDefault()
    }
  }

  const startResize = (e: MouseEvent, c: number): void => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startW = widths[c]
    const move = (ev: globalThis.MouseEvent): void => {
      const w = Math.max(40, startW + ev.clientX - startX)
      setWidths((ws) => ws.map((x, i) => (i === c ? w : x)))
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const inSel = (r: number, c: number): boolean => !!sel && r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2

  const items = virtualizer.getVirtualItems()
  const innerStyle: CSSProperties = { height: virtualizer.getTotalSize() + HEADER_H, width: offsets.total, position: 'relative' }

  return (
    <div className="grid" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown}>
      <div style={innerStyle}>
        <div className="grid-header" style={{ width: offsets.total, height: HEADER_H }}>
          <div
            className="grid-corner"
            style={{ width: ROWNUM_W }}
            onClick={() => {
              if (rows.length && columns.length) {
                setAnchor({ r: 0, c: 0 })
                setFocus({ r: lastRow, c: lastCol })
              }
            }}
          />
          {columns.map((col, c) => (
            <div
              key={c}
              className="grid-hcell"
              style={{ width: widths[c], minWidth: widths[c] }}
              title={col.type ? `${col.name} (${col.type})` : col.name}
              onClick={(e) => {
                if (!rows.length) return
                if (e.shiftKey && anchor) setFocus({ r: lastRow, c })
                else {
                  setAnchor({ r: 0, c })
                  setFocus({ r: lastRow, c })
                }
              }}
            >
              {col.isKey && <span className="key-icon">🔑</span>}
              {col.name}
              <span className="grid-resize" onMouseDown={(e) => startResize(e, c)} onClick={(e) => e.stopPropagation()} />
            </div>
          ))}
        </div>
        {items.map((it) => {
          const r = it.index
          const row = rows[r]
          return (
            <div
              key={it.key}
              className={'grid-row ' + (rowClass?.(r) ?? '')}
              style={{ transform: `translateY(${it.start + HEADER_H}px)`, width: offsets.total, height: ROW_H }}
            >
              <div
                className={'grid-rownum' + (sel && r >= sel.r1 && r <= sel.r2 ? ' sel' : '')}
                style={{ width: ROWNUM_W }}
                onMouseDown={(e) => {
                  scrollRef.current?.focus()
                  if (e.shiftKey && anchor) setFocus({ r, c: lastCol })
                  else {
                    setAnchor({ r, c: 0 })
                    setFocus({ r, c: lastCol })
                  }
                }}
              >
                {r + 1}
              </div>
              {row.map((v, c) => {
                if (editing && editing.r === r && editing.c === c) {
                  return (
                    <input
                      key={c}
                      className="grid-editor"
                      style={{ width: widths[c], minWidth: widths[c] }}
                      autoFocus
                      value={editing.value}
                      onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                      onBlur={commitEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit()
                        else if (e.key === 'Escape') {
                          setEditing(null)
                          scrollRef.current?.focus()
                        } else if (e.key === 'Tab') {
                          e.preventDefault()
                          commitEdit()
                          const next = { r, c: Math.min(lastCol, c + (e.shiftKey ? -1 : 1)) }
                          select(next, false)
                        }
                        e.stopPropagation()
                      }}
                    />
                  )
                }
                const cls =
                  'grid-cell' +
                  (v === null ? ' null' : typeof v === 'number' ? ' num' : '') +
                  (inSel(r, c) ? ' sel' : '') +
                  (focus && focus.r === r && focus.c === c ? ' focus' : '') +
                  (columns[c]?.readOnly && editable ? ' ro' : '') +
                  (cellClass ? ' ' + (cellClass(r, c) ?? '') : '')
                return (
                  <div
                    key={c}
                    className={cls}
                    style={{ width: widths[c], minWidth: widths[c] }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return
                      select({ r, c }, e.shiftKey)
                    }}
                    onMouseEnter={(e) => {
                      if (e.buttons === 1 && anchor) setFocus({ r, c })
                    }}
                    onDoubleClick={() => beginEdit(r, c)}
                  >
                    {display(v)}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
