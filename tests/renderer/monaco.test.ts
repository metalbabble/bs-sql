import { describe, expect, it } from 'vitest'
import type { DatabaseMetadata } from '../../src/shared/types'
import { providers, themes } from './fakes/monaco-editor'
import FakeEditorWorker from './fakes/worker'
import { registerCompletionContext } from '../../src/renderer/src/monaco'

const provider = providers.find((p) => p.language === 'sql')!.provider

const meta: DatabaseMetadata = {
  objects: [
    { objectId: 1, schema: 'dbo', name: 'Orders', type: 'U' },
    { objectId: 2, schema: 'sales', name: 'Customers', type: 'V' },
    { objectId: 3, schema: 'dbo', name: 'GetStuff', type: 'P' },
    { objectId: 4, schema: 'dbo', name: 'fn', type: 'IF' }
  ],
  columns: [
    { objectId: 1, name: 'OrderId', typeName: 'int', fullType: 'int', nullable: false, isIdentity: true, isComputed: false, isPrimaryKey: true },
    { objectId: 2, name: 'Email', typeName: 'nvarchar', fullType: 'nvarchar(100)', nullable: true, isIdentity: false, isComputed: false, isPrimaryKey: false }
  ]
}

let n = 0
/** Ask for completions with the cursor at `|` in `text`. */
function complete(text: string, m: DatabaseMetadata | 'empty' | null = meta): { label: string; kind: number; detail?: string }[] {
  const id = `test://${++n}`
  const uri = { toString: () => id }
  const lines = text.split('\n')
  const lineNumber = lines.findIndex((l) => l.includes('|')) + 1
  const line = lines[lineNumber - 1]
  const column = line.indexOf('|') + 1
  const clean = text.replace('|', '')
  const wordStart = column - (/[\w]*$/.exec(line.slice(0, column - 1))?.[0].length ?? 0)
  const model = {
    uri,
    getValue: () => clean,
    getWordUntilPosition: () => ({ startColumn: wordStart, endColumn: column }),
    getValueInRange: (r: { startColumn: number; endColumn: number }) => line.slice(r.startColumn - 1, r.endColumn - 1)
  }
  let dispose = (): boolean => true
  if (m !== null) dispose = registerCompletionContext(model as never, () => (m === 'empty' ? undefined : m)) as () => boolean
  const out = provider.provideCompletionItems(model, { lineNumber, column }).suggestions
  dispose()
  return out
}

const labels = (s: { label: string }[]): string[] => s.map((x) => x.label)

describe('monaco setup', () => {
  it('registers a dark theme, a local worker and a "." trigger', () => {
    expect(themes['bs-sql-dark']).toMatchObject({ base: 'vs-dark' })
    expect((self as unknown as { MonacoEnvironment: { getWorker: () => unknown } }).MonacoEnvironment.getWorker()).toBeInstanceOf(FakeEditorWorker)
    expect(provider.triggerCharacters).toEqual(['.'])
  })
})

describe('T-SQL completion [001/FR-018]', () => {
  it('offers keywords only when the editor has no metadata', () => {
    const s = complete('sel|', null)
    expect(labels(s)).toContain('SELECT')
    expect(s.every((x) => x.kind === 5)).toBe(true)
    expect(labels(complete('sel|', 'empty'))).not.toContain('dbo.Orders')
  })

  it('offers schema-qualified objects, then keywords, and ranks columns of referenced objects', () => {
    const s = complete('select | from Orders')
    expect(labels(s).slice(0, 4)).toEqual(['dbo.Orders', 'sales.Customers', 'dbo.GetStuff', 'dbo.fn'])
    expect(s.find((x) => x.label === 'dbo.Orders')).toMatchObject({ kind: 2, detail: 'table' })
    expect(s.find((x) => x.label === 'sales.Customers')).toMatchObject({ kind: 3, detail: 'view' })
    expect(s.find((x) => x.label === 'dbo.GetStuff')).toMatchObject({ kind: 4, detail: 'procedure' })
    expect(s.find((x) => x.label === 'dbo.fn')).toMatchObject({ kind: 4, detail: 'function' })
    expect(s.find((x) => x.label === 'OrderId')).toMatchObject({ kind: 1, detail: 'int' })
    expect(labels(s)).not.toContain('Email')
  })

  it('schema. lists that schema’s objects', () => {
    const s = complete('select * from sales.|')
    expect(s).toEqual([expect.objectContaining({ label: 'Customers', kind: 3 })])
    expect(complete('select * from dbo.Ord|').map((x) => x.kind)).toEqual([2, 3, 3])
  })

  it('alias. lists the aliased table’s columns [001/FR-018]', () => {
    expect(labels(complete('select o.| from Orders o'))).toEqual(['OrderId'])
    expect(labels(complete('select c.| from dbo.Orders x join [sales].[Customers] AS c on 1=1'))).toEqual(['Email'])
    expect(labels(complete('update c set c.| from sales.Customers c'))).toEqual(['Email'])
  })

  it('table. and schema.table. list columns', () => {
    expect(labels(complete('select Orders.| from Orders'))).toEqual(['OrderId'])
    expect(labels(complete('select sales.Customers.|'))).toEqual(['Email'])
  })

  it('returns nothing for unknown qualifiers', () => {
    expect(complete('select z.| from Orders o')).toEqual([])
    expect(complete('select x.| from other.Orders x')).toEqual([])
    expect(complete('select dbo.Customers.|')).toEqual([])
  })
})
