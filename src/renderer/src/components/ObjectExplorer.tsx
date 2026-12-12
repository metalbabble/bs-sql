import { useState, type MouseEvent, type ReactNode } from 'react'
import type { ConnectionProfile, DbObject } from '../../../shared/types'
import { api, errMsg } from '../api'
import { clearMeta, getMeta, loadMeta, useMetaVersion } from '../metaStore'
import type { MenuItem, MenuState } from './ContextMenu'
import NewDatabaseDialog from './NewDatabaseDialog'

export interface ExplorerActions {
  openQuery: (pid: string, db: string, opts?: { sql?: string; autoRun?: boolean; title?: string }) => void
  editData: (pid: string, db: string, obj: DbObject) => void
  design: (pid: string, db: string, obj?: DbObject) => void
  newConnection: () => void
  editConnection: (p: ConnectionProfile) => void
  deleteConnection: (p: ConnectionProfile) => void
  select: (pid: string, db: string) => void
  showMenu: (m: MenuState) => void
  error: (msg: string) => void
}

interface Props {
  profiles: ConnectionProfile[]
  actions: ExplorerActions
}

type DbState = string[] | 'loading' | { error: string }

const FOLDERS: { key: string; label: string; types: DbObject['type'][] }[] = [
  { key: 'tables', label: 'Tables', types: ['U'] },
  { key: 'views', label: 'Views', types: ['V'] },
  { key: 'procs', label: 'Stored Procedures', types: ['P'] },
  { key: 'funcs', label: 'Functions', types: ['FN', 'IF', 'TF'] }
]

const ICON: Record<string, string> = { U: '▦', V: '◫', P: 'ƒ', FN: 'λ', IF: 'λ', TF: 'λ' }

export default function ObjectExplorer({ profiles, actions }: Props) {
  useMetaVersion()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [dbs, setDbs] = useState<Record<string, DbState>>({})
  const [metaState, setMetaState] = useState<Record<string, 'loading' | string>>({})
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const [newDbFor, setNewDbFor] = useState<ConnectionProfile | null>(null)

  const isOpen = (k: string): boolean => expanded.has(k)
  const setOpen = (k: string, open: boolean): void =>
    setExpanded((s) => {
      const n = new Set(s)
      if (open) n.add(k)
      else n.delete(k)
      return n
    })

  const loadDbs = async (pid: string): Promise<void> => {
    setDbs((d) => ({ ...d, [pid]: 'loading' }))
    try {
      const list = await api.listDatabases(pid)
      setDbs((d) => ({ ...d, [pid]: list }))
    } catch (e) {
      setDbs((d) => ({ ...d, [pid]: { error: errMsg(e) } }))
    }
  }

  const ensureMeta = async (pid: string, db: string, force = false): Promise<void> => {
    const k = `${pid}|${db}`
    setMetaState((m) => ({ ...m, [k]: 'loading' }))
    try {
      await loadMeta(pid, db, force)
      setMetaState(({ [k]: _, ...rest }) => rest)
    } catch (e) {
      setMetaState((m) => ({ ...m, [k]: errMsg(e) }))
    }
  }

  const toggleProfile = (pid: string): void => {
    const k = `p:${pid}`
    const open = !isOpen(k)
    setOpen(k, open)
    if (open && !Array.isArray(dbs[pid])) loadDbs(pid)
  }

  const toggleDb = (pid: string, db: string): void => {
    const k = `d:${pid}|${db}`
    const open = !isOpen(k)
    setOpen(k, open)
    if (open && !getMeta(pid, db)) ensureMeta(pid, db)
  }

  const script = async (pid: string, db: string, o: DbObject, kind: 'create' | 'alter' | 'drop' | 'select', autoRun = false): Promise<void> => {
    try {
      const sql = await api.scriptObject(pid, db, o, kind)
      const suffix = { create: 'CREATE', alter: 'ALTER', drop: 'DROP', select: o.type === 'P' ? 'EXEC' : 'SELECT' }[kind]
      actions.openQuery(pid, db, { sql, autoRun, title: `${o.name} · ${suffix}` })
    } catch (e) {
      actions.error(errMsg(e))
    }
  }

  const menu = (e: MouseEvent, items: MenuItem[]): void => {
    e.preventDefault()
    e.stopPropagation()
    actions.showMenu({ x: e.clientX, y: e.clientY, items })
  }

  const objectMenu = (pid: string, db: string, o: DbObject): MenuItem[] => {
    const items: MenuItem[] = []
    if (o.type === 'U' || o.type === 'V') items.push({ label: 'Select Top 1000 Rows', onClick: () => script(pid, db, o, 'select', true) })
    if (o.type === 'U') {
      items.push({ label: 'Edit Top 200 Rows', onClick: () => actions.editData(pid, db, o) })
      items.push({ label: 'Design', onClick: () => actions.design(pid, db, o) })
    }
    if (o.type === 'P') items.push({ label: 'Script as EXECUTE', onClick: () => script(pid, db, o, 'select') })
    if (o.type === 'FN' || o.type === 'IF' || o.type === 'TF') items.push({ label: 'Script as SELECT', onClick: () => script(pid, db, o, 'select') })
    items.push({ separator: true, label: '' })
    items.push({ label: 'Script as CREATE', onClick: () => script(pid, db, o, 'create') })
    if (o.type !== 'U') items.push({ label: 'Script as ALTER (Modify)', onClick: () => script(pid, db, o, 'alter') })
    items.push({ label: 'Script as DROP', onClick: () => script(pid, db, o, 'drop') })
    items.push({ separator: true, label: '' })
    items.push({ label: 'Copy name', onClick: () => navigator.clipboard.writeText(`[${o.schema}].[${o.name}]`) })
    return items
  }

  const row = (
    key: string,
    depth: number,
    label: ReactNode,
    opts: { twisty?: boolean; open?: boolean; onToggle?: () => void; onDouble?: () => void; onContext?: (e: MouseEvent) => void; onClick?: () => void; title?: string }
  ): ReactNode => (
    <div
      key={key}
      className={'tree-row' + (selected === key ? ' selected' : '')}
      style={{ paddingLeft: 6 + depth * 14 }}
      title={opts.title}
      aria-expanded={opts.twisty ? !!opts.open : undefined}
      onClick={() => {
        setSelected(key)
        opts.onClick?.()
        if (opts.twisty) opts.onToggle?.()
      }}
      onDoubleClick={opts.onDouble}
      onContextMenu={(e) => {
        setSelected(key)
        opts.onClick?.()
        opts.onContext?.(e)
      }}
    >
      <span className={'twisty' + (opts.twisty ? ' chev' + (opts.open ? ' open' : '') : '')} />
      {label}
    </div>
  )

  const f = filter.trim().toLowerCase()
  const out: ReactNode[] = []

  for (const p of profiles) {
    const pk = `p:${p.id}`
    const pOpen = isOpen(pk)
    out.push(
      row(pk, 0, <><span className="ico">🖥</span>{p.name}</>, {
        twisty: true,
        open: pOpen,
        title: `${p.server}${p.database ? ' / ' + p.database : ''} (${p.auth})`,
        onToggle: () => toggleProfile(p.id),
        onClick: () => actions.select(p.id, p.database ?? ''),
        onContext: (e) =>
          menu(e, [
            { label: 'New Query', onClick: () => actions.openQuery(p.id, p.database ?? '') },
            { label: 'New Database…', onClick: () => setNewDbFor(p) },
            { label: 'Refresh', onClick: () => { clearMeta(p.id); loadDbs(p.id) } },
            { separator: true, label: '' },
            { label: 'Edit Connection…', onClick: () => actions.editConnection(p) },
            {
              label: 'Disconnect',
              onClick: async () => {
                await api.disconnect(p.id)
                clearMeta(p.id)
                setDbs(({ [p.id]: _, ...rest }) => rest)
                setOpen(pk, false)
              }
            },
            { label: 'Delete Connection', danger: true, onClick: () => actions.deleteConnection(p) }
          ])
      })
    )
    if (!pOpen) continue
    const st = dbs[p.id]
    if (st === 'loading' || st === undefined) {
      out.push(<div key={pk + ':l'} className="tree-msg" style={{ paddingLeft: 34 }}>Connecting…</div>)
      continue
    }
    if (!Array.isArray(st)) {
      out.push(<div key={pk + ':e'} className="tree-msg err" style={{ paddingLeft: 34 }}>{st.error}</div>)
      continue
    }
    for (const db of st) {
      const dk = `d:${p.id}|${db}`
      const dOpen = isOpen(dk)
      out.push(
        row(dk, 1, <><span className="ico">🛢</span>{db}</>, {
          twisty: true,
          open: dOpen,
          onToggle: () => toggleDb(p.id, db),
          onClick: () => actions.select(p.id, db),
          onContext: (e) =>
            menu(e, [
              { label: 'New Query', onClick: () => actions.openQuery(p.id, db) },
              { label: 'New Table…', onClick: () => actions.design(p.id, db) },
              { label: 'Refresh', onClick: () => ensureMeta(p.id, db, true) }
            ])
        })
      )
      if (!dOpen) continue
      const ms = metaState[`${p.id}|${db}`]
      const meta = getMeta(p.id, db)
      if (ms && ms !== 'loading') {
        out.push(<div key={dk + ':e'} className="tree-msg err" style={{ paddingLeft: 48 }}>{ms}</div>)
        continue
      }
      if (ms === 'loading' || !meta) {
        out.push(<div key={dk + ':l'} className="tree-msg" style={{ paddingLeft: 48 }}>Loading…</div>)
        continue
      }
      for (const folder of FOLDERS) {
        const fk = `f:${p.id}|${db}|${folder.key}`
        const objs = meta.objects.filter(
          (o) => folder.types.includes(o.type) && (!f || `${o.schema}.${o.name}`.toLowerCase().includes(f))
        )
        const fOpen = isOpen(fk) || (!!f && objs.length > 0)
        out.push(
          row(fk, 2, <><span className="ico">📁</span>{folder.label} <span className="muted">({objs.length})</span></>, {
            twisty: true,
            open: fOpen,
            onToggle: () => setOpen(fk, !isOpen(fk)),
            onClick: () => actions.select(p.id, db),
            onContext:
              folder.key === 'tables'
                ? (e) => menu(e, [{ label: 'New Table…', onClick: () => actions.design(p.id, db) }, { label: 'Refresh', onClick: () => ensureMeta(p.id, db, true) }])
                : (e) => menu(e, [{ label: 'Refresh', onClick: () => ensureMeta(p.id, db, true) }])
          })
        )
        if (!fOpen) continue
        for (const o of objs) {
          const ok = `o:${p.id}|${db}|${o.objectId}`
          const hasCols = o.type === 'U' || o.type === 'V'
          const oOpen = isOpen(ok)
          out.push(
            row(ok, 3, <><span className={'ico t-' + o.type}>{ICON[o.type]}</span>{o.schema}.{o.name}</>, {
              twisty: hasCols,
              open: oOpen,
              onToggle: () => setOpen(ok, !oOpen),
              onClick: () => actions.select(p.id, db),
              onDouble: () => (hasCols ? script(p.id, db, o, 'select', true) : script(p.id, db, o, 'alter')),
              onContext: (e) => menu(e, objectMenu(p.id, db, o))
            })
          )
          if (!oOpen || !hasCols) continue
          for (const c of meta.columns.filter((c) => c.objectId === o.objectId)) {
            out.push(
              row(`${ok}|${c.name}`, 4, (
                <>
                  <span className="ico">{c.isPrimaryKey ? '🔑' : '▫'}</span>
                  {c.name} <span className="muted">({c.fullType}{c.isIdentity ? ', identity' : ''}, {c.nullable ? 'null' : 'not null'})</span>
                </>
              ), {
                onContext: (e) => menu(e, [{ label: 'Copy name', onClick: () => navigator.clipboard.writeText(c.name) }])
              })
            )
          }
        }
      }
    }
  }

  return (
    <div className="explorer">
      <div className="explorer-head">
        <span>Object Explorer</span>
        <button className="icon-btn" title="New connection" onClick={actions.newConnection}>
          ＋
        </button>
      </div>
      <input className="explorer-filter" placeholder="Filter objects…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="tree">
        {profiles.length === 0 && (
          <div className="empty">
            No connections yet.
            <br />
            <button className="primary" onClick={actions.newConnection}>
              New Connection
            </button>
          </div>
        )}
        {out}
      </div>
      {newDbFor && (
        <NewDatabaseDialog
          profileId={newDbFor.id}
          serverName={newDbFor.name}
          onClose={() => setNewDbFor(null)}
          onOpenInEditor={(sql) => {
            actions.openQuery(newDbFor.id, 'master', { sql, title: 'New Database' })
            setNewDbFor(null)
          }}
          onCreated={(name) => {
            const pid = newDbFor.id
            setNewDbFor(null)
            setOpen(`p:${pid}`, true)
            setSelected(`d:${pid}|${name}`)
            loadDbs(pid)
          }}
        />
      )}
    </div>
  )
}
