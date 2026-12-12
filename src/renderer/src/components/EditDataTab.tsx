import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CellValue, EditableTable } from '../../../shared/types'
import { api, errMsg } from '../api'
import { dataEditScript } from '../sqlgen'
import DataGrid, { type GridColumn } from './DataGrid'
import ScriptPreview from './ScriptPreview'

export interface EditTabState {
  kind: 'edit'
  id: string
  title: string
  profileId: string
  database: string
  schema: string
  name: string
}

interface Props {
  tab: EditTabState
  active: boolean
  onOpenQuery: (sql: string) => void
}

const READONLY_TYPES = new Set(['timestamp', 'rowversion'])

export default function EditDataTab({ tab, active, onOpenQuery }: Props) {
  const [top, setTop] = useState(200)
  const [data, setData] = useState<EditableTable | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [edits, setEdits] = useState<Map<number, Map<number, CellValue>>>(new Map())
  const [newRows, setNewRows] = useState<Map<number, CellValue>[]>([])
  const [deleted, setDeleted] = useState<Set<number>>(new Set())
  const [selection, setSelection] = useState<number[]>([])
  const [preview, setPreview] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await api.loadEditableTable(tab.profileId, tab.database, tab.schema, tab.name, top))
      setEdits(new Map())
      setNewRows([])
      setDeleted(new Set())
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [tab.profileId, tab.database, tab.schema, tab.name, top])

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const hasPk = !!data?.columns.some((c) => c.isPrimaryKey)
  const existing = data?.rows.length ?? 0

  const columns: GridColumn[] = useMemo(
    () =>
      (data?.columns ?? []).map((c) => ({
        name: c.name,
        type: c.fullType,
        isKey: c.isPrimaryKey,
        readOnly: c.isComputed || c.isIdentity || READONLY_TYPES.has(c.typeName)
      })),
    [data]
  )

  const rows: CellValue[][] = useMemo(() => {
    if (!data) return []
    const out = data.rows.map((r, i) => {
      const e = edits.get(i)
      return e ? r.map((v, c) => (e.has(c) ? e.get(c)! : v)) : r
    })
    for (const n of newRows) out.push(data.columns.map((_, c) => (n.has(c) ? n.get(c)! : null)))
    return out
  }, [data, edits, newRows])

  const onEdit = (r: number, c: number, v: CellValue): void => {
    if (r >= existing) {
      setNewRows((rs) => rs.map((m, i) => (i === r - existing ? new Map(m).set(c, v) : m)))
      return
    }
    setEdits((prev) => {
      const next = new Map(prev)
      const m = new Map(next.get(r) ?? [])
      const orig = data!.rows[r][c]
      if ((orig === null ? null : String(orig)) === v) m.delete(c)
      else m.set(c, v)
      if (m.size) next.set(r, m)
      else next.delete(r)
      return next
    })
  }

  const toggleDelete = (): void => {
    const toRemoveNew = selection.filter((r) => r >= existing).map((r) => r - existing)
    if (toRemoveNew.length) setNewRows((rs) => rs.filter((_, i) => !toRemoveNew.includes(i)))
    setDeleted((prev) => {
      const next = new Set(prev)
      for (const r of selection) if (r < existing) next.has(r) ? next.delete(r) : next.add(r)
      return next
    })
  }

  const changeCount = edits.size + newRows.length + deleted.size

  // Review is only enabled once there are changes, which requires loaded data.
  const review = (): void => {
    const d = data!
    try {
      setPreview(
        dataEditScript(d.schema, d.name, d.columns, {
          deletes: [...deleted].map((r) => d.rows[r]),
          updates: [...edits].filter(([r]) => !deleted.has(r)).map(([r, changes]) => ({ row: d.rows[r], changes })),
          inserts: newRows
        })
      )
    } catch (e) {
      setError(errMsg(e))
    }
  }

  return (
    <div className="query-tab" style={{ display: active ? 'flex' : 'none' }}>
      <div className="toolbar">
        <button onClick={load} disabled={loading}>
          ⟳ Refresh
        </button>
        <span className="muted">Top</span>
        <input className="narrow" value={top} onChange={(e) => setTop(Number(e.target.value.replace(/\D/g, '')) || 1)} />
        <span className="sep" />
        <button disabled={!hasPk} onClick={() => setNewRows((r) => [...r, new Map()])}>
          ＋ Add row
        </button>
        <button disabled={!hasPk || !selection.length} onClick={toggleDelete} title="Mark/unmark the selected rows for deletion">
          🗑 Delete rows
        </button>
        <span className="sep" />
        <button className="primary" disabled={!changeCount} onClick={review}>
          Review &amp; apply{changeCount ? ` (${changeCount})` : ''}
        </button>
        <button disabled={!changeCount} onClick={() => { setEdits(new Map()); setNewRows([]); setDeleted(new Set()) }}>
          Discard
        </button>
        <span className="spacer" />
        <span className="muted">
          {tab.schema}.{tab.name}
        </span>
      </div>
      {!hasPk && data && (
        <div className="banner">This table has no primary key, so rows can't be identified safely. Editing is disabled; use a query instead.</div>
      )}
      <div className="banner subtle">Double-click or press Enter to edit a cell. Type NULL for a null value. Changes are applied in one transaction.</div>
      {error && <pre className="status err">{error}</pre>}
      {data && (
        <div className="grid-host">
          <DataGrid
            columns={columns}
            rows={rows}
            editable={hasPk}
            onEdit={onEdit}
            onSelectionChange={setSelection}
            rowClass={(r) => (r >= existing ? 'row-new' : deleted.has(r) ? 'row-deleted' : undefined)}
            cellClass={(r, c) => (r < existing && edits.get(r)?.has(c) ? 'cell-dirty' : undefined)}
          />
        </div>
      )}
      <div className="statusbar">
        <span className="muted">{loading ? 'Loading…' : `${existing} rows`}</span>
        <span className="spacer" />
        {changeCount > 0 && (
          <span className="warn">
            {edits.size} edited · {newRows.length} new · {deleted.size} deleted
          </span>
        )}
      </div>
      {preview !== null && (
        <ScriptPreview
          title="Apply data changes"
          script={preview}
          profileId={tab.profileId}
          database={tab.database}
          onClose={() => setPreview(null)}
          onOpenInEditor={() => {
            onOpenQuery(preview)
            setPreview(null)
          }}
          onSuccess={() => {
            setPreview(null)
            load()
          }}
        />
      )}
    </div>
  )
}
