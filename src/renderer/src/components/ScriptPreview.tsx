import { useState } from 'react'
import Editor from '@monaco-editor/react'
import type { QueryMessage } from '../../../shared/types'
import { api, errMsg } from '../api'
import Modal from './Modal'

interface Props {
  title: string
  script: string
  profileId: string
  database: string
  onClose: () => void
  onOpenInEditor: () => void
  onSuccess: () => void
}

export default function ScriptPreview({ title, script, profileId, database, onClose, onOpenInEditor, onSuccess }: Props) {
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<QueryMessage[]>([])

  const execute = async (): Promise<void> => {
    setBusy(true)
    setMessages([])
    try {
      const r = await api.runScript(profileId, database, script)
      if (r.hadError) setMessages(r.messages)
      else onSuccess()
    } catch (e) {
      setMessages([{ kind: 'error', text: errMsg(e) }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      width={860}
      footer={
        <>
          <button onClick={onOpenInEditor}>Open in query editor</button>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={execute} disabled={busy || !script}>
            {busy ? 'Executing…' : 'Execute'}
          </button>
        </>
      }
    >
      <div className="script-preview">
        <Editor
          defaultLanguage="sql"
          value={script || '-- No changes'}
          theme="bs-sql-dark"
          options={{ readOnly: true, minimap: { enabled: false }, fontSize: 12, scrollBeyondLastLine: false, automaticLayout: true }}
        />
      </div>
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
