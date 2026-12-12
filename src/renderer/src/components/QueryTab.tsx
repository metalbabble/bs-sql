import { useCallback, useEffect, useRef, useState } from 'react'
import Editor, { type OnMount } from '@monaco-editor/react'
import type { ConnectionProfile, QueryResult } from '../../../shared/types'
import { api, errMsg } from '../api'
import { monaco, registerCompletionContext } from '../monaco'
import { getMeta, loadMeta } from '../metaStore'
import DataGrid, { rangeToTsv } from './DataGrid'

export interface QueryTabState {
  kind: 'query'
  id: string
  title: string
  profileId: string
  database: string
  initialSql?: string
  autoRun?: boolean
}

interface Props {
  tab: QueryTabState
  active: boolean
  profiles: ConnectionProfile[]
  onChange: (patch: Partial<QueryTabState>) => void
}

type Editor = monaco.editor.IStandaloneCodeEditor

export default function QueryTab({ tab, active, profiles, onChange }: Props) {
  const editorRef = useRef<Editor | null>(null)
  const decorations = useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<QueryResult | null>(null)
  const [resultTab, setResultTab] = useState(0) // index into result sets; -1 = messages
  const [dbs, setDbs] = useState<string[]>([tab.database])
  const [resultsH, setResultsH] = useState(320)
  const [started, setStarted] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [toast, setToast] = useState('')
  const [finishedAt, setFinishedAt] = useState<Date | null>(null)
  const tabRef = useRef(tab)
  tabRef.current = tab

  const profile = profiles.find((p) => p.id === tab.profileId)

  useEffect(() => {
    api
      .listDatabases(tab.profileId)
      .then((list) => setDbs(list.includes(tab.database) || !tab.database ? list : [tab.database, ...list]))
      .catch(() => {})
  }, [tab.profileId, tab.database])

  // Load metadata for autocomplete.
  useEffect(() => {
    loadMeta(tab.profileId, tab.database).catch(() => {})
  }, [tab.profileId, tab.database])

  // Close the dedicated server session when the tab goes away.
  useEffect(() => () => void api.closeSession(tab.id), [tab.id])

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [running])

  useEffect(() => {
    if (active) editorRef.current?.focus()
  }, [active])

  const flash = (msg: string): void => {
    setToast(msg)
    setTimeout(() => setToast(''), 2500)
  }

  const run = useCallback(async () => {
    const ed = editorRef.current
    if (!ed || running) return
    const model = ed.getModel()
    if (!model) return
    const selection = ed.getSelection()
    let sql = model.getValue()
    let lineOffset = 0
    if (selection && !selection.isEmpty()) {
      sql = model.getValueInRange(selection)
      lineOffset = selection.startLineNumber - 1
    }
    if (!sql.trim()) return
    decorations.current?.clear()
    setRunning(true)
    setStarted(Date.now())
    setNow(Date.now())
    try {
      const t = tabRef.current
      const r = await api.execute({ sessionId: t.id, profileId: t.profileId, database: t.database, sql, lineOffset })
      setResult(r)
      setResultTab(r.resultSets.length && !r.hadError ? 0 : -1)
      setFinishedAt(new Date())
      const errLines = r.messages.filter((m) => m.kind === 'error' && m.line).map((m) => m.line!)
      decorations.current = ed.createDecorationsCollection(
        errLines.map((l) => ({
          range: new monaco.Range(l, 1, l, 1),
          options: { isWholeLine: true, className: 'err-line', glyphMarginClassName: 'err-glyph' }
        }))
      )
      // Refresh autocomplete metadata after DDL.
      if (/\b(create|alter|drop)\s+(table|view|proc|procedure|function)\b/i.test(sql) || /\bsp_rename\b/i.test(sql)) {
        loadMeta(t.profileId, t.database, true).catch(() => {})
      }
    } catch (e) {
      setResult({ resultSets: [], messages: [{ kind: 'error', text: errMsg(e) }], elapsedMs: 0, canceled: false, hadError: true })
      setResultTab(-1)
    } finally {
      setRunning(false)
      setStarted(null)
    }
  }, [running])

  const runRef = useRef(run)
  runRef.current = run

  const cancel = (): void => {
    api.cancel(tab.id)
  }

  const onMount: OnMount = (ed) => {
    editorRef.current = ed
    const model = ed.getModel()
    if (model) registerCompletionContext(model, () => getMeta(tabRef.current.profileId, tabRef.current.database))
    ed.addCommand(monaco.KeyCode.F5, () => runRef.current())
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current())
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyE, () => runRef.current())
    ed.focus()
    if (tab.autoRun) setTimeout(() => runRef.current(), 0)
  }

  // Only reachable from the Export button, which is shown only for an existing result set.
  const exportCsv = async (i: number): Promise<void> => {
    const rs = result!.resultSets[i]
    try {
      const path = await api.exportCsv(
        `${tab.title.replace(/[^\w.-]+/g, '_')}${result!.resultSets.length > 1 ? `_${i + 1}` : ''}.csv`,
        rs.columns.map((c) => c.name),
        rs.rows
      )
      if (path) flash(`Saved ${rs.rows.length.toLocaleString()} rows to ${path}`)
    } catch (e) {
      flash(errMsg(e))
    }
  }

  const startDrag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startY = e.clientY
    const startH = resultsH
    const move = (ev: MouseEvent): void => setResultsH(Math.max(80, Math.min(window.innerHeight - 200, startH - (ev.clientY - startY))))
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const totalRows = result?.resultSets.reduce((n, r) => n + r.rows.length, 0) ?? 0
  const rs = result && resultTab >= 0 ? result.resultSets[resultTab] : undefined

  return (
    <div className="query-tab" style={{ display: active ? 'flex' : 'none' }}>
      <div className="toolbar">
        <button className="primary" onClick={run} disabled={running} title="Execute (F5 / Ctrl+Enter). Runs the selection if any.">
          ▶ Execute
        </button>
        <button onClick={cancel} disabled={!running} title="Cancel the running query">
          ■ Cancel
        </button>
        <span className="sep" />
        <span className="muted">Database</span>
        <select value={tab.database} onChange={(e) => onChange({ database: e.target.value })} disabled={running}>
          {dbs.map((d) => (
            <option key={d} value={d}>
              {d || '(default)'}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <span className="muted conn-label" title={profile ? `${profile.server} (${profile.auth})` : ''}>
          {profile?.name ?? 'Unknown connection'}
        </span>
      </div>

      <div className="editor-wrap">
        <Editor
          defaultLanguage="sql"
          defaultValue={tab.initialSql ?? ''}
          theme="bs-sql-dark"
          onMount={onMount}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            glyphMargin: true,
            automaticLayout: true,
            scrollBeyondLastLine: false,
            renderWhitespace: 'selection',
            tabSize: 4,
            wordBasedSuggestions: 'off'
          }}
        />
      </div>

      {result && (
        <>
          <div className="hsplit" onMouseDown={startDrag} />
          <div className="results" style={{ height: resultsH }}>
            <div className="results-tabs">
              {result.resultSets.map((r, i) => (
                <button key={i} className={resultTab === i ? 'active' : ''} onClick={() => setResultTab(i)}>
                  Results{result.resultSets.length > 1 ? ` ${i + 1}` : ''} <span className="muted">({r.rows.length.toLocaleString()}{r.truncated ? '+' : ''})</span>
                </button>
              ))}
              <button className={resultTab === -1 ? 'active' : ''} onClick={() => setResultTab(-1)}>
                Messages{result.hadError ? ' ⚠' : ''}
              </button>
              <span className="spacer" />
              {rs && (
                <>
                  <button
                    className="small"
                    onClick={() => {
                      navigator.clipboard.writeText(rangeToTsv(rs.columns, rs.rows, 0, rs.rows.length - 1, 0, rs.columns.length - 1, true))
                      flash('Copied with headers')
                    }}
                  >
                    Copy all
                  </button>
                  <button className="small" onClick={() => exportCsv(resultTab)}>
                    Export CSV
                  </button>
                </>
              )}
            </div>
            {rs && rs.truncated && (
              <div className="banner">Showing first {rs.rows.length.toLocaleString()} rows; the rest were not fetched. Add TOP/WHERE to narrow the result.</div>
            )}
            {rs && <DataGrid key={`${result.elapsedMs}-${resultTab}`} columns={rs.columns} rows={rs.rows} />}
            {resultTab === -1 && (
              <div className="messages">
                {result.messages.length === 0 && <div className="msg">Commands completed successfully.</div>}
                {result.messages.map((m, i) => (
                  <div
                    key={i}
                    className={'msg ' + m.kind + (m.line ? ' link' : '')}
                    onClick={() => {
                      if (!m.line || !editorRef.current) return
                      editorRef.current.revealLineInCenter(m.line)
                      editorRef.current.setPosition({ lineNumber: m.line, column: 1 })
                      editorRef.current.focus()
                    }}
                  >
                    {m.text}
                  </div>
                ))}
                {!result.hadError && !result.canceled && <div className="msg muted">Completion time: {finishedAt?.toLocaleString()}</div>}
              </div>
            )}
          </div>
        </>
      )}

      <div className="statusbar">
        {running ? (
          <span>⏳ Executing… {((now - started!) / 1000).toFixed(1)}s</span>
        ) : result ? (
          <span className={result.hadError ? 'err' : 'ok'}>
            {result.canceled ? 'Canceled' : result.hadError ? 'Completed with errors' : 'Query executed successfully'}
          </span>
        ) : (
          <span className="muted">Ready</span>
        )}
        <span className="spacer" />
        {toast && <span className="toast">{toast}</span>}
        <span className="muted">{profile?.server}</span>
        <span className="muted">{tab.database || '(default)'}</span>
        {result && <span className="muted">{(result.elapsedMs / 1000).toFixed(2)}s</span>}
        {result && <span className="muted">{totalRows.toLocaleString()} rows</span>}
      </div>
    </div>
  )
}
