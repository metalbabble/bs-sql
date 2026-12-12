import { useCallback, useEffect, useState } from 'react'
import { api, errMsg, newId } from '../api'
import { COMMON_TYPES, designScript, type DesignColumn } from '../sqlgen'
import ScriptPreview from './ScriptPreview'

export interface DesignTabState {
  kind: 'design'
  id: string
  title: string
  profileId: string
  database: string
  /** Existing table; undefined when creating a new one. */
  schema?: string
  name?: string
}

interface Props {
  tab: DesignTabState
  active: boolean
  onOpenQuery: (sql: string) => void
  onSaved: (schema: string, name: string) => void
}

const newColumn = (): DesignColumn => ({
  key: newId(),
  name: '',
  type: 'nvarchar(50)',
  nullable: true,
  identity: false,
  defaultExpr: '',
  primaryKey: false,
  isComputed: false
})

export default function TableDesigner({ tab, active, onOpenQuery, onSaved }: Props) {
  const isNew = !tab.name
  const [schema, setSchema] = useState(tab.schema ?? 'dbo')
  const [name, setName] = useState(tab.name ?? '')
  const [columns, setColumns] = useState<DesignColumn[]>(
    isNew ? [{ ...newColumn(), name: 'Id', type: 'int', nullable: false, identity: true, primaryKey: true }, newColumn()] : []
  )
  const [original, setOriginal] = useState<DesignColumn[]>([])
  const [pkConstraint, setPkConstraint] = useState<string | undefined>()
  const [orig, setOrig] = useState<{ schema: string; name: string } | null>(isNew ? null : { schema: tab.schema!, name: tab.name! })
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<string | null>(null)

  const load = useCallback(async (s: string, n: string) => {
    setError('')
    try {
      const d = await api.loadTableDesign(tab.profileId, tab.database, s, n)
      const cols = d.columns.map((c) => ({ ...c, key: newId(), origName: c.name }))
      setColumns(cols)
      setOriginal(cols.map((c) => ({ ...c })))
      setPkConstraint(d.pkConstraint)
      setSchema(d.schema)
      setName(d.name)
      setOrig({ schema: d.schema, name: d.name })
    } catch (e) {
      setError(errMsg(e))
    }
  }, [tab.profileId, tab.database])

  useEffect(() => {
    if (!isNew) load(tab.schema!, tab.name!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const update = (key: string, patch: Partial<DesignColumn>): void =>
    setColumns((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch, ...(patch.primaryKey ? { nullable: false } : {}) } : c)))

  const move = (i: number, d: number): void =>
    setColumns((cs) => {
      const j = i + d
      if (j < 0 || j >= cs.length) return cs
      const n = [...cs]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  const generate = (): void => {
    setError('')
    try {
      const s = designScript({
        schema,
        name,
        origSchema: orig?.schema,
        origName: orig?.name,
        columns,
        original,
        pkConstraint
      })
      if (!s) setError('No changes to save.')
      else setPreview(s)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  return (
    <div className="query-tab" style={{ display: active ? 'flex' : 'none' }}>
      <div className="toolbar">
        <span className="muted">Schema</span>
        <input className="narrow" value={schema} onChange={(e) => setSchema(e.target.value)} />
        <span className="muted">Table</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="TableName" autoFocus={isNew} />
        <span className="sep" />
        <button onClick={() => setColumns((c) => [...c, newColumn()])}>＋ Add column</button>
        <span className="sep" />
        <button className="primary" onClick={generate}>
          {isNew && !orig ? 'Create table…' : 'Save changes…'}
        </button>
        {orig && (
          <button onClick={() => load(orig.schema, orig.name)} title="Discard changes and reload">
            ⟳ Reload
          </button>
        )}
      </div>
      {!isNew && (
        <div className="banner subtle">
          Changes are scripted as ALTER statements in a transaction and shown for review first. Changing column order or IDENTITY on existing columns isn't
          supported (SQL Server would need the table rebuilt).
        </div>
      )}
      {error && <pre className="status err">{error}</pre>}
      <div className="designer">
        <table>
          <thead>
            <tr>
              <th />
              <th>Column name</th>
              <th>Data type</th>
              <th>Allow nulls</th>
              <th>Primary key</th>
              <th>Identity</th>
              <th>Default</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {columns.map((c, i) => {
              const isExisting = !!c.origName
              const o = original.find((x) => x.name === c.origName)
              const changed =
                !isExisting ||
                (o && (o.name !== c.name || o.type !== c.type || o.nullable !== c.nullable || o.defaultExpr !== c.defaultExpr || o.primaryKey !== c.primaryKey))
              return (
                <tr key={c.key} className={!isExisting ? 'row-new' : changed ? 'row-changed' : ''}>
                  <td className="muted">{c.primaryKey ? '🔑' : ''}</td>
                  <td>
                    <input value={c.name} onChange={(e) => update(c.key, { name: e.target.value })} />
                  </td>
                  <td>
                    <input
                      list="bs-sql-types"
                      value={c.type}
                      disabled={c.isComputed}
                      onChange={(e) => update(c.key, { type: e.target.value })}
                    />
                  </td>
                  <td className="center">
                    <input type="checkbox" checked={c.nullable} disabled={c.primaryKey || c.isComputed} onChange={(e) => update(c.key, { nullable: e.target.checked })} />
                  </td>
                  <td className="center">
                    <input type="checkbox" checked={c.primaryKey} disabled={c.isComputed} onChange={(e) => update(c.key, { primaryKey: e.target.checked })} />
                  </td>
                  <td className="center">
                    <input
                      type="checkbox"
                      checked={c.identity}
                      disabled={isExisting}
                      title={isExisting ? 'Cannot change IDENTITY on an existing column' : ''}
                      onChange={(e) => update(c.key, { identity: e.target.checked })}
                    />
                  </td>
                  <td>
                    <input value={c.defaultExpr} placeholder="e.g. (getdate())" disabled={c.isComputed} onChange={(e) => update(c.key, { defaultExpr: e.target.value })} />
                  </td>
                  <td className="nowrap">
                    {!isExisting && (
                      <>
                        <button className="icon-btn" onClick={() => move(i, -1)} title="Move up">
                          ↑
                        </button>
                        <button className="icon-btn" onClick={() => move(i, 1)} title="Move down">
                          ↓
                        </button>
                      </>
                    )}
                    <button className="icon-btn danger" title="Remove column" onClick={() => setColumns((cs) => cs.filter((x) => x.key !== c.key))}>
                      ✕
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <datalist id="bs-sql-types">
          {COMMON_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      {preview !== null && (
        <ScriptPreview
          title={orig ? `Alter ${schema}.${name}` : `Create ${schema}.${name}`}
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
            onSaved(schema, name)
            load(schema, name)
          }}
        />
      )}
    </div>
  )
}
