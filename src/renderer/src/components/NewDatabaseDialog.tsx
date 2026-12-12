import { useState } from 'react'
import type { QueryMessage } from '../../../shared/types'
import { api, errMsg } from '../api'
import Modal from './Modal'

interface Props {
  profileId: string
  serverName: string
  onClose: () => void
  onCreated: (name: string) => void
  onOpenInEditor: (sql: string) => void
}

const quote = (s: string): string => `[${s.replace(/]/g, ']]')}]`

export function createDatabaseSql(name: string, collation: string): string {
  const c = collation.trim()
  return `CREATE DATABASE ${quote(name.trim())}${c ? `\n  COLLATE ${c}` : ''};`
}

export default function NewDatabaseDialog({ profileId, serverName, onClose, onCreated, onOpenInEditor }: Props) {
  const [name, setName] = useState('')
  const [collation, setCollation] = useState('')
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<QueryMessage[]>([])

  const valid = name.trim().length > 0 && name.trim().length <= 128 && /^[A-Za-z0-9_]*$/.test(collation.trim())
  const sql = valid ? createDatabaseSql(name, collation) : ''

  const create = async (): Promise<void> => {
    if (!valid || busy) return
    setBusy(true)
    setMessages([])
    try {
      // CREATE DATABASE must run from master on Azure SQL; on-prem it works from anywhere.
      const r = await api.runScript(profileId, 'master', sql)
      if (r.hadError) setMessages(r.messages.filter((m) => m.kind === 'error'))
      else onCreated(name.trim())
    } catch (e) {
      setMessages([{ kind: 'error', text: errMsg(e) }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`New Database · ${serverName}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button onClick={() => onOpenInEditor(sql || createDatabaseSql('NewDatabase', collation))}>Open in query editor</button>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={create} disabled={busy || !valid}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </>
      }
    >
      <div className="form" onKeyDown={(e) => e.key === 'Enter' && create()}>
        <label>Database name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={128} />
        <label>Collation</label>
        <input value={collation} onChange={(e) => setCollation(e.target.value)} placeholder="(server default)" />
      </div>
      {sql && <pre className="status">{sql}</pre>}
      {messages.length > 0 && (
        <div className="messages compact">
          {messages.map((m, i) => (
            <div key={i} className={'msg ' + m.kind}>
              {m.text}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
