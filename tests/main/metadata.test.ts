import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbObject } from '../../src/shared/types'

const h = vi.hoisted(() => ({
  responses: [] as { match: RegExp; rows: unknown[] }[],
  queries: [] as string[],
  poolQueries: [] as string[],
  poolRows: [] as unknown[][],
  arrayRowMode: false
}))

vi.mock('../../src/main/db', async (orig) => {
  const actual = await orig<typeof import('../../src/main/db')>()
  return {
    serializeValue: actual.serializeValue,
    query: async (_pid: string, _db: string, text: string) => {
      h.queries.push(text)
      const r = h.responses.find((x) => x.match.test(text))
      if (!r) throw new Error('unexpected query: ' + text)
      return r.rows
    },
    getPool: async () => ({
      request: () => {
        const req = {
          arrayRowMode: false,
          query: async (text: string) => {
            h.poolQueries.push(text)
            h.arrayRowMode = req.arrayRowMode
            return { recordset: h.poolRows }
          }
        }
        return req
      }
    })
  }
})

const meta = await import('../../src/main/metadata')

const respond = (match: RegExp, rows: unknown[]): void => void h.responses.push({ match, rows })

beforeEach(() => {
  h.responses = []
  h.queries = []
  h.poolQueries = []
  h.poolRows = []
})

const obj = (type: DbObject['type'], name = 'T', schema = 'dbo'): DbObject => ({ objectId: 42, schema, name, type })

const designRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'Id',
  fullType: 'int',
  nullable: false,
  isIdentity: true,
  isComputed: false,
  defaultExpr: null,
  defaultConstraint: null,
  isPrimaryKey: true,
  pkConstraint: 'PK_T',
  seed: '1',
  incr: '1',
  ...over
})

describe('quoting helpers', () => {
  it('brackets identifiers and escapes N-literals', () => {
    expect(meta.q('a]b')).toBe('[a]]b]')
    expect(meta.lit("o'k")).toBe("N'o''k'")
  })
})

describe('getMetadata [001/FR-030] [001/FR-018]', () => {
  it('loads user objects and their columns', async () => {
    respond(/FROM sys\.objects o JOIN sys\.schemas/, [{ objectId: 1, schema: 'dbo', name: 'T', type: 'U' }])
    respond(/FROM sys\.columns c\s+JOIN sys\.objects/, [{ objectId: 1, name: 'Id' }])
    expect(await meta.getMetadata('p', 'd')).toEqual({
      objects: [{ objectId: 1, schema: 'dbo', name: 'T', type: 'U' }],
      columns: [{ objectId: 1, name: 'Id' }]
    })
    expect(h.queries[0]).toMatch(/o\.type IN \('U','V','P','FN','IF','TF'\) AND o\.is_ms_shipped = 0/)
    expect(h.queries[1]).toMatch(/is_primary_key = 1/)
  })
})

describe('loadTableDesign [001/FR-043]', () => {
  it('maps columns, defaults and the primary key constraint', async () => {
    respond(/sys\.default_constraints/, [
      designRow(),
      designRow({ name: 'Created', fullType: 'datetime2(7)', isIdentity: false, isPrimaryKey: false, pkConstraint: null, defaultExpr: '(getdate())', defaultConstraint: 'DF_T_Created', nullable: true })
    ])
    const d = await meta.loadTableDesign('p', 'd', 'dbo', "O'Brien")
    expect(d).toEqual({
      schema: 'dbo',
      name: "O'Brien",
      pkConstraint: 'PK_T',
      columns: [
        { name: 'Id', type: 'int', nullable: false, identity: true, defaultExpr: '', defaultConstraint: undefined, primaryKey: true, isComputed: false },
        { name: 'Created', type: 'datetime2(7)', nullable: true, identity: false, defaultExpr: '(getdate())', defaultConstraint: 'DF_T_Created', primaryKey: false, isComputed: false }
      ]
    })
    expect(h.queries[0]).toContain("OBJECT_ID(N'[dbo].[O''Brien]')")
  })

  it('handles tables without a primary key', async () => {
    respond(/sys\.default_constraints/, [designRow({ pkConstraint: null, isPrimaryKey: false })])
    expect((await meta.loadTableDesign('p', 'd', 'dbo', 'T')).pkConstraint).toBeUndefined()
  })

  it('throws for a missing table', async () => {
    respond(/sys\.default_constraints/, [])
    await expect(meta.loadTableDesign('p', 'd', 's', 'Nope')).rejects.toThrow('Table s.Nope not found')
  })
})

describe('loadEditableTable [001/FR-040]', () => {
  it('selects the top N rows of the table’s columns and serializes values', async () => {
    respond(/WHERE c\.object_id = OBJECT_ID/, [
      { name: 'Id', typeName: 'int' },
      { name: 'When', typeName: 'date' }
    ])
    h.poolRows = [[1, new Date(Date.UTC(2021, 1, 3))]]
    const t = await meta.loadEditableTable('p', 'd', 'dbo', 'T', 50)
    expect(h.poolQueries[0]).toBe('SELECT TOP (50) [Id], [When] FROM [dbo].[T]')
    expect(h.arrayRowMode).toBe(true)
    expect(t).toEqual({ schema: 'dbo', name: 'T', columns: [{ name: 'Id', typeName: 'int' }, { name: 'When', typeName: 'date' }], rows: [[1, '2021-02-03']] })
  })

  it('clamps N to a positive integer', async () => {
    respond(/WHERE c\.object_id = OBJECT_ID/, [{ name: 'Id', typeName: 'int' }])
    await meta.loadEditableTable('p', 'd', 'dbo', 'T', 0.4)
    expect(h.poolQueries[0]).toBe('SELECT TOP (1) [Id] FROM [dbo].[T]')
  })
})

describe('scriptObject [001/FR-031]', () => {
  const header = 'USE [db];\nGO\n\n'

  it('scripts DROP IF EXISTS for every object type', async () => {
    expect(await meta.scriptObject('p', 'db', obj('U'), 'drop')).toBe(`${header}DROP TABLE IF EXISTS [dbo].[T];\nGO\n`)
    expect(await meta.scriptObject('p', 'db', obj('V'), 'drop')).toContain('DROP VIEW IF EXISTS')
    expect(await meta.scriptObject('p', 'db', obj('P'), 'drop')).toContain('DROP PROCEDURE IF EXISTS')
    expect(await meta.scriptObject('p', 'db', obj('TF'), 'drop')).toContain('DROP FUNCTION IF EXISTS')
  })

  it('scripts SELECT TOP 1000 with columns for tables and views', async () => {
    respond(/WHERE c\.object_id = OBJECT_ID/, [{ name: 'Id' }, { name: 'Na]me' }])
    expect(await meta.scriptObject('p', 'db', obj('V'), 'select')).toBe(`${header}SELECT TOP (1000)\n    [Id],\n    [Na]]me]\nFROM [dbo].[T];\n`)
  })

  it('scripts EXECUTE with one named parameter per line', async () => {
    respond(/sys\.parameters/, [
      { name: '@a', t: 'int' },
      { name: '@b', t: 'nvarchar' }
    ])
    expect(await meta.scriptObject('p', 'db', obj('P'), 'select')).toBe(`${header}EXEC [dbo].[T]\n    @a = NULL,  -- int\n    @b = NULL  -- nvarchar\n;\n`)
    h.responses = []
    respond(/sys\.parameters/, [])
    expect(await meta.scriptObject('p', 'db', obj('P'), 'select')).toBe(`${header}EXEC [dbo].[T]\n;\n`)
  })

  it('scripts SELECT templates for functions', async () => {
    expect(await meta.scriptObject('p', 'db', obj('FN'), 'select')).toBe(`${header}SELECT [dbo].[T](/* args */);\n`)
    expect(await meta.scriptObject('p', 'db', obj('IF'), 'select')).toBe(`${header}SELECT TOP (1000) * FROM [dbo].[T](/* args */);\n`)
    expect(await meta.scriptObject('p', 'db', obj('TF'), 'select')).toContain('SELECT TOP (1000) * FROM [dbo].[T](/* args */)')
  })

  it('points to the designer for ALTER TABLE', async () => {
    expect(await meta.scriptObject('p', 'db', obj('U'), 'alter')).toBe(`${header}-- Use "Design" to alter a table.\n`)
  })

  it('scripts CREATE TABLE with identity, defaults, primary key and foreign keys', async () => {
    respond(/sys\.default_constraints/, [
      designRow(),
      designRow({ name: 'Created', fullType: 'datetime', isIdentity: false, isPrimaryKey: false, defaultExpr: '(getdate())', defaultConstraint: 'DF_T_Created', nullable: true }),
      designRow({ name: 'Flag', fullType: 'bit', isIdentity: false, isPrimaryKey: false, defaultExpr: '((0))', defaultConstraint: null })
    ])
    respond(/sys\.foreign_keys/, [{ name: 'FK_T_U', cols: '[UId]', refTable: '[dbo].[U]', refCols: '[Id]' }])
    expect(await meta.scriptObject('p', 'db', obj('U'), 'create')).toBe(
      header +
        'CREATE TABLE [dbo].[T]\n(\n' +
        '    [Id] int IDENTITY(1,1) NOT NULL,\n' +
        '    [Created] datetime NULL CONSTRAINT [DF_T_Created] DEFAULT (getdate()),\n' +
        '    [Flag] bit NOT NULL DEFAULT ((0)),\n' +
        '    CONSTRAINT [PK_T] PRIMARY KEY ([Id])\n' +
        ');\nGO\n' +
        '\nALTER TABLE [dbo].[T] ADD CONSTRAINT [FK_T_U] FOREIGN KEY ([UId]) REFERENCES [dbo].[U] ([Id]);\nGO\n'
    )
    expect(h.queries[1]).toContain('fk.parent_object_id = 42')
  })

  it('scripts CREATE TABLE without a primary key, or with an unnamed one', async () => {
    respond(/sys\.default_constraints/, [designRow({ isPrimaryKey: false, pkConstraint: null, isIdentity: false })])
    respond(/sys\.foreign_keys/, [])
    expect(await meta.scriptObject('p', 'db', obj('U'), 'create')).toBe(`${header}CREATE TABLE [dbo].[T]\n(\n    [Id] int NOT NULL\n);\nGO\n`)
    h.responses = []
    respond(/sys\.default_constraints/, [designRow({ pkConstraint: null })])
    respond(/sys\.foreign_keys/, [])
    expect(await meta.scriptObject('p', 'db', obj('U'), 'create')).toContain('CONSTRAINT [PK_T] PRIMARY KEY ([Id])')
  })

  it('scripts module definitions as CREATE or ALTER', async () => {
    respond(/OBJECT_DEFINITION\(42\)/, [{ def: '\n\n-- note\n/* c */ CREATE   PROCEDURE dbo.T AS SELECT 1' }])
    expect(await meta.scriptObject('p', 'db', obj('P'), 'create')).toBe(`${header}-- note\n/* c */ CREATE   PROCEDURE dbo.T AS SELECT 1\nGO\n`)
    expect(await meta.scriptObject('p', 'db', obj('P'), 'alter')).toBe(`${header}\n\n-- note\n/* c */ ALTER   PROCEDURE dbo.T AS SELECT 1\nGO\n`)
  })

  it('turns CREATE OR ALTER into ALTER', async () => {
    respond(/OBJECT_DEFINITION/, [{ def: 'create or alter view v as select 1' }])
    expect(await meta.scriptObject('p', 'db', obj('V'), 'alter')).toBe(`${header}ALTER view v as select 1\nGO\n`)
  })

  it('explains when a definition is unavailable [001/FR-031]', async () => {
    respond(/OBJECT_DEFINITION/, [{ def: null }])
    expect(await meta.scriptObject('p', 'db', obj('V'), 'create')).toContain('Definition not available (encrypted, or insufficient permission: VIEW DEFINITION)')
    h.responses = []
    respond(/OBJECT_DEFINITION/, [])
    expect(await meta.scriptObject('p', 'db', obj('FN'), 'alter')).toContain('Definition not available')
  })
})
