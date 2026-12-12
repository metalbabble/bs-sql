import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectionProfile, DbObject } from '../../shared/types'
import { api, newId } from './api'
import { clearMeta, loadMeta } from './metaStore'
import ObjectExplorer, { type ExplorerActions } from './components/ObjectExplorer'
import QueryTab, { type QueryTabState } from './components/QueryTab'
import EditDataTab, { type EditTabState } from './components/EditDataTab'
import TableDesigner, { type DesignTabState } from './components/TableDesigner'
import ConnectionDialog from './components/ConnectionDialog'
import ContextMenu, { type MenuState } from './components/ContextMenu'

type Tab = QueryTabState | EditTabState | DesignTabState

export default function App() {
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([])
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState('')
  const [dialog, setDialog] = useState<{ initial?: ConnectionProfile } | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [current, setCurrent] = useState<{ pid: string; db: string } | null>(null)
  const [sidebarW, setSidebarW] = useState(300)
  const [error, setError] = useState('')
  const queryCount = useRef(0)

  useEffect(() => {
    api.listProfiles().then((ps) => {
      setProfiles(ps)
      if (!ps.length) setDialog({})
    })
  }, [])

  const addTab = useCallback((t: Tab) => {
    setTabs((ts) => [...ts, t])
    setActiveId(t.id)
  }, [])

  const openQuery = useCallback(
    (pid: string, db: string, opts?: { sql?: string; autoRun?: boolean; title?: string }) => {
      const title = opts?.title ?? `Query ${++queryCount.current}`
      addTab({ kind: 'query', id: newId(), title, profileId: pid, database: db, initialSql: opts?.sql, autoRun: opts?.autoRun })
    },
    [addTab]
  )

  const closeTab = (id: string): void => {
    setTabs((ts) => {
      const i = ts.findIndex((t) => t.id === id)
      const next = ts.filter((t) => t.id !== id)
      if (id === activeId) setActiveId(next[Math.min(i, next.length - 1)]?.id ?? '')
      return next
    })
  }

  const patchTab = (id: string, patch: Partial<Tab>): void => setTabs((ts) => ts.map((t) => (t.id === id ? ({ ...t, ...patch } as Tab) : t)))

  const active = tabs.find((t) => t.id === activeId)
  const queryTarget = (): { pid: string; db: string } | null => {
    if (active) return { pid: active.profileId, db: active.database }
    if (current) return current
    if (profiles.length) return { pid: profiles[0].id, db: profiles[0].database ?? '' }
    return null
  }

  const newQuery = (): void => {
    const t = queryTarget()
    if (t) openQuery(t.pid, t.db)
    else setDialog({})
  }

  // Global shortcuts.
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        newQuery()
      } else if (mod && e.key.toLowerCase() === 'w' && activeId) {
        e.preventDefault()
        closeTab(activeId)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const actions: ExplorerActions = useMemo(
    () => ({
      openQuery,
      editData: (pid: string, db: string, o: DbObject) =>
        addTab({ kind: 'edit', id: newId(), title: `${o.name} · Edit`, profileId: pid, database: db, schema: o.schema, name: o.name }),
      design: (pid: string, db: string, o?: DbObject) =>
        addTab({
          kind: 'design',
          id: newId(),
          title: o ? `${o.name} · Design` : 'New Table',
          profileId: pid,
          database: db,
          schema: o?.schema,
          name: o?.name
        }),
      newConnection: () => setDialog({}),
      editConnection: (p: ConnectionProfile) => setDialog({ initial: p }),
      deleteConnection: async (p: ConnectionProfile) => {
        if (!confirm(`Delete connection "${p.name}"?`)) return
        await api.deleteProfile(p.id)
        clearMeta(p.id)
        setProfiles((ps) => ps.filter((x) => x.id !== p.id))
        setTabs((ts) => ts.filter((t) => t.profileId !== p.id))
      },
      select: (pid: string, db: string) => setCurrent({ pid, db }),
      showMenu: setMenu,
      error: setError
    }),
    [openQuery, addTab]
  )

  const startSidebarDrag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarW
    const move = (ev: MouseEvent): void => setSidebarW(Math.max(180, Math.min(700, startW + ev.clientX - startX)))
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">bs-sql</span>
        <button onClick={() => setDialog({})}>＋ Connection</button>
        <button onClick={newQuery} title="New query (Ctrl/Cmd+N)">
          📝 New Query
        </button>
        {error && (
          <span className="topbar-error" onClick={() => setError('')} title="Click to dismiss">
            ⚠ {error}
          </span>
        )}
      </div>
      <div className="body">
        <aside style={{ width: sidebarW }}>
          <ObjectExplorer profiles={profiles} actions={actions} />
        </aside>
        <div className="vsplit" onMouseDown={startSidebarDrag} />
        <main>
          <div className="tabstrip">
            {tabs.map((t) => (
              <div
                key={t.id}
                className={'tab' + (t.id === activeId ? ' active' : '')}
                onClick={() => setActiveId(t.id)}
                onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
                // v8 ignore next -- defensive: deleting a connection closes its tabs in the same update
                title={`${profiles.find((p) => p.id === t.profileId)?.name ?? ''} / ${t.database}`}
              >
                <span className={'tab-kind k-' + t.kind}>{t.kind === 'query' ? 'SQL' : t.kind === 'edit' ? 'EDIT' : 'DSGN'}</span>
                <span className="tab-title">{t.title}</span>
                <button
                  className="tab-close"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(t.id)
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <div className="tab-body">
            {tabs.length === 0 && (
              <div className="welcome">
                <h2>bs-sql</h2>
                <p>A minimal SQL Server studio.</p>
                <ul>
                  <li>Add a connection with a connection string, a server form, or by browsing Azure (az CLI).</li>
                  <li>Expand a connection in the Object Explorer; right-click objects for scripting, editing and design.</li>
                  <li>
                    <kbd>F5</kbd> / <kbd>Ctrl/Cmd+Enter</kbd> runs the query (or just the selection). <kbd>Ctrl/Cmd+N</kbd> opens a new query.
                  </li>
                </ul>
                <div className="row">
                  <button className="primary" onClick={() => setDialog({})}>
                    New Connection
                  </button>
                  {profiles.length > 0 && <button onClick={newQuery}>New Query</button>}
                </div>
              </div>
            )}
            {tabs.map((t) =>
              t.kind === 'query' ? (
                <QueryTab key={t.id} tab={t} active={t.id === activeId} profiles={profiles} onChange={(p) => patchTab(t.id, p)} />
              ) : t.kind === 'edit' ? (
                <EditDataTab key={t.id} tab={t} active={t.id === activeId} onOpenQuery={(sql) => openQuery(t.profileId, t.database, { sql })} />
              ) : (
                <TableDesigner
                  key={t.id}
                  tab={t}
                  active={t.id === activeId}
                  onOpenQuery={(sql) => openQuery(t.profileId, t.database, { sql })}
                  onSaved={(_schema, name) => {
                    patchTab(t.id, { title: `${name} · Design` })
                    loadMeta(t.profileId, t.database, true).catch(() => {})
                  }}
                />
              )
            )}
          </div>
        </main>
      </div>

      {dialog && (
        <ConnectionDialog
          initial={dialog.initial}
          onClose={() => setDialog(null)}
          onSaved={(p) => {
            setProfiles((ps) => (ps.some((x) => x.id === p.id) ? ps.map((x) => (x.id === p.id ? p : x)) : [...ps, p]))
            clearMeta(p.id)
            setCurrent({ pid: p.id, db: p.database ?? '' })
            setDialog(null)
            if (!dialog.initial) openQuery(p.id, p.database ?? '')
          }}
        />
      )}
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

