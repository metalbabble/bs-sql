import { useEffect, useState } from 'react'
import type { AzSqlDatabase, AzSqlServer, AzSubscription, ConnectionProfile } from '../../../shared/types'
import { api, errMsg } from '../api'
import Modal from './Modal'

interface Props {
  initial?: ConnectionProfile
  onClose: () => void
  onSaved: (p: ConnectionProfile) => void
}

const blank: ConnectionProfile = {
  id: '',
  name: '',
  server: '',
  database: '',
  auth: 'sql',
  user: '',
  password: '',
  savePassword: true,
  encrypt: true,
  trustServerCertificate: false
}

type Tab = 'details' | 'string' | 'azure'

export default function ConnectionDialog({ initial, onClose, onSaved }: Props) {
  const [p, setP] = useState<ConnectionProfile>({ ...blank, ...initial, password: '' })
  const [tab, setTab] = useState<Tab>('details')
  const [cs, setCs] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const set = <K extends keyof ConnectionProfile>(k: K, v: ConnectionProfile[K]): void => setP((x) => ({ ...x, [k]: v }))

  const test = async (): Promise<void> => {
    setBusy(true)
    setStatus(null)
    try {
      setStatus({ ok: true, text: await api.testConnection(p) })
    } catch (e) {
      setStatus({ ok: false, text: errMsg(e) })
    } finally {
      setBusy(false)
    }
  }

  const save = async (): Promise<void> => {
    if (!p.server.trim()) {
      setStatus({ ok: false, text: 'Server is required.' })
      return
    }
    const toSave = { ...p, name: p.name.trim() || (p.database ? `${p.server} / ${p.database}` : p.server) }
    try {
      onSaved(await api.saveProfile(toSave))
    } catch (e) {
      setStatus({ ok: false, text: errMsg(e) })
    }
  }

  const parse = async (): Promise<void> => {
    try {
      const parsed = await api.parseConnectionString(cs)
      setP((x) => ({ ...x, ...parsed, id: x.id }))
      setTab('details')
      setStatus(null)
    } catch (e) {
      setStatus({ ok: false, text: errMsg(e) })
    }
  }

  return (
    <Modal
      title={initial ? 'Edit Connection' : 'New Connection'}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button onClick={test} disabled={busy}>
            {busy ? 'Testing…' : 'Test'}
          </button>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>
            Save &amp; Connect
          </button>
        </>
      }
    >
      <div className="tabs-inline">
        {(['details', 'string', 'azure'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'details' ? 'Details' : t === 'string' ? 'Connection string' : 'Browse Azure'}
          </button>
        ))}
      </div>

      {tab === 'details' && (
        <div className="form">
          <label>Name</label>
          <input value={p.name} onChange={(e) => set('name', e.target.value)} placeholder="(defaults to server / database)" />
          <label>Server</label>
          <input value={p.server} onChange={(e) => set('server', e.target.value)} placeholder="myserver.database.windows.net or localhost" autoFocus />
          <label>Port</label>
          <input
            value={p.port ?? ''}
            onChange={(e) => set('port', e.target.value ? Number(e.target.value.replace(/\D/g, '')) : undefined)}
            placeholder="1433"
          />
          <label>Database</label>
          <input value={p.database ?? ''} onChange={(e) => set('database', e.target.value)} placeholder="(server default)" />
          <label>Authentication</label>
          <select value={p.auth} onChange={(e) => set('auth', e.target.value as ConnectionProfile['auth'])}>
            <option value="sql">SQL login</option>
            <option value="azure-cli">Entra ID – Azure CLI (az login)</option>
            <option value="azure-interactive">Entra ID – Interactive (browser)</option>
          </select>
          {p.auth === 'sql' && (
            <>
              <label>User</label>
              <input value={p.user ?? ''} onChange={(e) => set('user', e.target.value)} />
              <label>Password</label>
              <input
                type="password"
                value={p.password ?? ''}
                onChange={(e) => set('password', e.target.value)}
                placeholder={initial ? '(unchanged)' : ''}
              />
              <span />
              <label className="check">
                <input type="checkbox" checked={!!p.savePassword} onChange={(e) => set('savePassword', e.target.checked)} />
                Remember password (OS keychain encrypted)
              </label>
            </>
          )}
          {p.auth !== 'sql' && (
            <>
              <label>Tenant ID</label>
              <input value={p.tenantId ?? ''} onChange={(e) => set('tenantId', e.target.value)} placeholder="(optional)" />
            </>
          )}
          {p.auth === 'azure-interactive' && (
            <>
              <label>Login hint</label>
              <input value={p.user ?? ''} onChange={(e) => set('user', e.target.value)} placeholder="user@contoso.com (optional)" />
            </>
          )}
          <span />
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={p.encrypt} onChange={(e) => set('encrypt', e.target.checked)} />
              Encrypt
            </label>
            <label className="check">
              <input type="checkbox" checked={p.trustServerCertificate} onChange={(e) => set('trustServerCertificate', e.target.checked)} />
              Trust server certificate
            </label>
          </div>
        </div>
      )}

      {tab === 'string' && (
        <div className="stack">
          <textarea
            rows={6}
            value={cs}
            onChange={(e) => setCs(e.target.value)}
            placeholder="Server=tcp:myserver.database.windows.net,1433;Initial Catalog=mydb;Authentication=Active Directory Default;Encrypt=True;"
          />
          <div className="hint">
            ADO.NET-style strings. <code>Authentication=Active Directory Default/Integrated</code> maps to Azure CLI,{' '}
            <code>Active Directory Interactive</code> to browser sign-in; otherwise SQL login.
          </div>
          <div>
            <button className="primary" onClick={parse} disabled={!cs.trim()}>
              Parse into details
            </button>
          </div>
        </div>
      )}

      {tab === 'azure' && (
        <AzureBrowser
          onPick={(server, db, tenantId) => {
            setP((x) => ({
              ...x,
              server: server.fqdn,
              database: db?.name ?? '',
              auth: x.auth === 'sql' ? 'azure-cli' : x.auth,
              tenantId,
              encrypt: true,
              name: db ? `${server.name} / ${db.name}` : server.name
            }))
            setTab('details')
          }}
        />
      )}

      {status && <pre className={'status ' + (status.ok ? 'ok' : 'err')}>{status.text}</pre>}
    </Modal>
  )
}

function AzureBrowser({ onPick }: { onPick: (s: AzSqlServer, db: AzSqlDatabase | undefined, tenantId: string) => void }) {
  const [subs, setSubs] = useState<AzSubscription[] | null>(null)
  const [sub, setSub] = useState('')
  const [servers, setServers] = useState<AzSqlServer[] | null>(null)
  const [open, setOpen] = useState<Record<string, AzSqlDatabase[] | 'loading'>>({})
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState('')

  const loadSubs = async (): Promise<void> => {
    setErr('')
    setLoading('Loading subscriptions…')
    try {
      const s = await api.azAccounts()
      setSubs(s)
      if (s.length) setSub((cur) => cur || s[0].id)
    } catch (e) {
      setErr(errMsg(e))
    } finally {
      setLoading('')
    }
  }

  useEffect(() => {
    loadSubs()
  }, [])

  useEffect(() => {
    if (!sub) return
    setServers(null)
    setOpen({})
    setErr('')
    setLoading('Loading servers…')
    api
      .azServers(sub)
      .then(setServers)
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(''))
  }, [sub])

  const toggle = async (s: AzSqlServer): Promise<void> => {
    if (open[s.name]) {
      setOpen(({ [s.name]: _, ...rest }) => rest)
      return
    }
    setOpen((o) => ({ ...o, [s.name]: 'loading' }))
    try {
      const dbs = await api.azDatabases(s.subscriptionId, s.resourceGroup, s.name)
      setOpen((o) => ({ ...o, [s.name]: dbs }))
    } catch (e) {
      setErr(errMsg(e))
      setOpen(({ [s.name]: _, ...rest }) => rest)
    }
  }

  const tenant = subs?.find((x) => x.id === sub)?.tenantId ?? ''

  return (
    <div className="stack">
      <div className="row">
        <select value={sub} onChange={(e) => setSub(e.target.value)} style={{ flex: 1 }} disabled={!subs?.length}>
          {subs?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button onClick={loadSubs}>Refresh</button>
        <button
          onClick={async () => {
            setLoading('Waiting for az login in your browser…')
            try {
              await api.azLogin()
              await loadSubs()
            } catch (e) {
              setErr(errMsg(e))
            } finally {
              setLoading('')
            }
          }}
        >
          az login
        </button>
      </div>
      {loading && <div className="hint">{loading}</div>}
      {err && <pre className="status err">{err}</pre>}
      <div className="az-list">
        {servers?.length === 0 && <div className="hint">No SQL servers in this subscription.</div>}
        {servers?.map((s) => {
          const o = open[s.name]
          return (
            <div key={s.name}>
              <div className="az-server">
                <span
                  className={'twisty chev' + (o ? ' open' : '')}
                  role="button"
                  aria-label={(o ? 'Collapse ' : 'Expand ') + s.name}
                  aria-expanded={!!o}
                  onClick={() => toggle(s)}
                />
                <span onClick={() => toggle(s)} className="grow">
                  🖥 {s.name} <span className="muted">({s.resourceGroup})</span>
                </span>
                <button className="small" onClick={() => onPick(s, undefined, tenant)}>
                  Use server
                </button>
              </div>
              {o === 'loading' && <div className="az-db muted">Loading…</div>}
              {Array.isArray(o) &&
                o.map((d) => (
                  <div key={d.name} className="az-db" onDoubleClick={() => onPick(s, d, tenant)}>
                    <span className="grow">🛢 {d.name}</span>
                    <button className="small" onClick={() => onPick(s, d, tenant)}>
                      Use
                    </button>
                  </div>
                ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
