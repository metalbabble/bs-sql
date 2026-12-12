// Monaco setup: local bundle (no CDN), worker wiring, and a schema-aware T-SQL completion provider.
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import { loader } from '@monaco-editor/react'
import type { DatabaseMetadata } from '../../shared/types'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
loader.config({ monaco })

monaco.editor.defineTheme('bs-sql-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: { 'editor.background': '#1e1e1e' }
})

/** Model URI -> function returning metadata for that editor's current database. */
const contexts = new Map<string, () => DatabaseMetadata | undefined>()

export function registerCompletionContext(model: monaco.editor.ITextModel, get: () => DatabaseMetadata | undefined): () => void {
  const key = model.uri.toString()
  contexts.set(key, get)
  return () => contexts.delete(key)
}

const KEYWORDS = `SELECT FROM WHERE AND OR NOT IN IS NULL LIKE BETWEEN EXISTS JOIN INNER LEFT RIGHT FULL OUTER CROSS APPLY ON AS
GROUP BY ORDER HAVING DISTINCT TOP PERCENT WITH TIES UNION ALL EXCEPT INTERSECT INSERT INTO VALUES UPDATE SET DELETE MERGE
USING MATCHED THEN WHEN CASE ELSE END CREATE ALTER DROP TABLE VIEW PROCEDURE FUNCTION INDEX TRIGGER SCHEMA DATABASE
DECLARE BEGIN COMMIT ROLLBACK TRANSACTION TRAN TRY CATCH THROW RAISERROR PRINT RETURN RETURNS IF WHILE BREAK CONTINUE
EXEC EXECUTE GO USE NOLOCK OFFSET ROWS FETCH NEXT ONLY OVER PARTITION ROW_NUMBER RANK DENSE_RANK COUNT SUM AVG MIN MAX
CAST CONVERT TRY_CAST TRY_CONVERT COALESCE ISNULL NULLIF IIF GETDATE GETUTCDATE SYSDATETIME DATEADD DATEDIFF FORMAT
LEN SUBSTRING CHARINDEX REPLACE LTRIM RTRIM TRIM UPPER LOWER CONCAT STRING_AGG STRING_SPLIT PRIMARY KEY FOREIGN
REFERENCES CONSTRAINT DEFAULT IDENTITY UNIQUE CHECK NOCOUNT ASC DESC OUTPUT INSERTED DELETED`.split(/\s+/)

const IDENT = String.raw`(?:\[[^\]]+\]|[A-Za-z_@#][\w@#$]*)`
const unq = (s: string): string => s.replace(/^\[|\]$/g, '')

monaco.languages.registerCompletionItemProvider('sql', {
  triggerCharacters: ['.'],
  provideCompletionItems(model, position) {
    const meta = contexts.get(model.uri.toString())?.()
    const word = model.getWordUntilPosition(position)
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
    const K = monaco.languages.CompletionItemKind
    const suggestions: monaco.languages.CompletionItem[] = []
    const before = model.getValueInRange(new monaco.Range(position.lineNumber, 1, position.lineNumber, word.startColumn))
    const dotted = new RegExp(`(${IDENT})\\.(?:(${IDENT})\\.)?$`).exec(before)

    if (meta) {
      const byId = new Map(meta.objects.map((o) => [o.objectId, o]))
      const columnsOf = (objectId: number): void => {
        for (const c of meta.columns)
          if (c.objectId === objectId)
            suggestions.push({ label: c.name, kind: K.Field, detail: c.fullType, insertText: c.name, range, sortText: '0' + c.name })
      }

      if (dotted) {
        const first = unq(dotted[1])
        const second = dotted[2] ? unq(dotted[2]) : undefined
        // schema.  -> objects in schema
        const inSchema = meta.objects.filter((o) => o.schema.toLowerCase() === first.toLowerCase())
        if (!second && inSchema.length) {
          for (const o of inSchema) suggestions.push({ label: o.name, kind: o.type === 'U' ? K.Class : K.Interface, detail: o.type, insertText: o.name, range })
          return { suggestions }
        }
        // alias. / table. / schema.table. -> columns
        const text = model.getValue()
        const target = (second ?? first).toLowerCase()
        let obj = meta.objects.find((o) => o.name.toLowerCase() === target && (!second || o.schema.toLowerCase() === first.toLowerCase()))
        if (!obj) {
          const aliasRe = new RegExp(`(?:FROM|JOIN|UPDATE|INTO)\\s+(?:(${IDENT})\\.)?(${IDENT})\\s+(?:AS\\s+)?(${IDENT})`, 'gi')
          let m: RegExpExecArray | null
          while ((m = aliasRe.exec(text))) {
            if (unq(m[3]).toLowerCase() === target) {
              const n = unq(m[2]).toLowerCase()
              obj = meta.objects.find((o) => o.name.toLowerCase() === n && (!m![1] || o.schema.toLowerCase() === unq(m![1]).toLowerCase()))
              break
            }
          }
        }
        if (obj) columnsOf(obj.objectId)
        return { suggestions }
      }

      // Columns of objects referenced anywhere in the script are ranked first.
      const text = model.getValue().toLowerCase()
      const referenced = new Set<number>()
      for (const o of meta.objects) {
        if (text.includes(o.name.toLowerCase())) referenced.add(o.objectId)
        suggestions.push({
          label: `${o.schema}.${o.name}`,
          kind: o.type === 'U' ? K.Class : o.type === 'V' ? K.Interface : K.Function,
          detail: { U: 'table', V: 'view', P: 'procedure', FN: 'function', IF: 'function', TF: 'function' }[o.type],
          insertText: `${o.schema}.${o.name}`,
          filterText: o.name,
          range,
          sortText: '1' + o.name
        })
      }
      for (const id of referenced) if (byId.has(id)) columnsOf(id)
    }

    for (const k of KEYWORDS) suggestions.push({ label: k, kind: K.Keyword, insertText: k, range, sortText: '2' + k })
    return { suggestions }
  }
})

export { monaco }
