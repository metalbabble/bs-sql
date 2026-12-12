import { describe, expect, it } from 'vitest'
import type { DbColumn } from '../../src/shared/types'
import { COMMON_TYPES, dataEditScript, designScript, literal, q, qn, type DesignColumn, type DesignInput } from '../../src/renderer/src/sqlgen'

const col = (name: string, typeName: string, over: Partial<DbColumn> = {}): DbColumn => ({
  objectId: 1,
  name,
  typeName,
  fullType: typeName,
  nullable: true,
  isIdentity: false,
  isComputed: false,
  isPrimaryKey: false,
  ...over
})

describe('quoting', () => {
  it('brackets identifiers and qualified names', () => {
    expect(q('a]b')).toBe('[a]]b]')
    expect(qn('s', 't')).toBe('[s].[t]')
  })
})

describe('literal', () => {
  it('renders NULL, numbers, binary, datetimes and strings safely', () => {
    expect(literal(null, 'int')).toBe('NULL')
    expect(literal(' 42 ', 'int')).toBe('42')
    expect(literal('-1.5e3', 'float')).toBe('-1.5e3')
    expect(literal('12abc', 'int')).toBe("N'12abc'")
    expect(literal(7, 'BIT')).toBe('7')
    expect(literal('0xDEADbeef', 'varbinary')).toBe('0xDEADbeef')
    expect(literal('nothex', 'varbinary')).toBe("N'nothex'")
    expect(literal('2024-01-02 03:04:05.006', 'datetime')).toBe("N'2024-01-02T03:04:05.006'")
    expect(literal('2024-01-02', 'datetime')).toBe("N'2024-01-02'")
    expect(literal("O'Brien; DROP TABLE x--", 'nvarchar')).toBe("N'O''Brien; DROP TABLE x--'")
  })
})

describe('dataEditScript [001/FR-040] [001/FR-041] [001/FR-042]', () => {
  const columns = [col('Id', 'int', { isPrimaryKey: true, isIdentity: true }), col('Name', 'nvarchar'), col('Born', 'date')]

  it('wraps deletes, updates and inserts in one XACT_ABORT transaction with one-row guards', () => {
    const s = dataEditScript('dbo', 'People', columns, {
      deletes: [[1, 'a', null]],
      updates: [
        { row: [2, 'b', null], changes: new Map([[1, "B'"], [2, null]]) },
        { row: [3, 'c', null], changes: new Map() }
      ],
      inserts: [new Map([[2, '2000-01-01'], [1, 'new']])]
    })
    const guard = "IF @@ROWCOUNT <> 1 THROW 50000, 'Expected exactly 1 row to be affected; the row may have changed. Rolled back.', 1;"
    expect(s.split('\n')).toEqual([
      'SET XACT_ABORT ON;',
      'BEGIN TRANSACTION;',
      '',
      'DELETE FROM [dbo].[People] WHERE [Id] = 1;',
      guard,
      "UPDATE [dbo].[People] SET [Name] = N'B''', [Born] = NULL WHERE [Id] = 2;",
      guard,
      "INSERT INTO [dbo].[People] ([Name], [Born]) VALUES (N'new', N'2000-01-01');",
      '',
      'COMMIT TRANSACTION;'
    ])
  })

  it('uses IS NULL for null key parts and composite keys', () => {
    const cols = [col('A', 'int', { isPrimaryKey: true }), col('B', 'nvarchar', { isPrimaryKey: true }), col('V', 'int')]
    const s = dataEditScript('s', 't', cols, { deletes: [[1, null, 9]], updates: [], inserts: [] })
    expect(s).toContain('DELETE FROM [s].[t] WHERE [A] = 1 AND [B] IS NULL;')
  })

  it('enables IDENTITY_INSERT only when an identity value is supplied, and supports DEFAULT VALUES', () => {
    const s = dataEditScript('dbo', 'P', columns, { deletes: [], updates: [], inserts: [new Map(), new Map([[0, '10']])] })
    expect(s).toContain('SET IDENTITY_INSERT [dbo].[P] ON;\nINSERT INTO [dbo].[P] DEFAULT VALUES;\nINSERT INTO [dbo].[P] ([Id]) VALUES (10);\nSET IDENTITY_INSERT [dbo].[P] OFF;')
  })

  it('refuses tables without a primary key', () => {
    expect(() => dataEditScript('dbo', 'H', [col('A', 'int')], { deletes: [], updates: [], inserts: [] })).toThrow(
      'Table has no primary key; rows cannot be identified safely.'
    )
  })
})

const dcol = (name: string, over: Partial<DesignColumn> = {}): DesignColumn => ({
  key: name,
  name,
  type: 'int',
  nullable: true,
  identity: false,
  defaultExpr: '',
  primaryKey: false,
  isComputed: false,
  ...over
})

/** An existing column (origName set) */
const ecol = (name: string, over: Partial<DesignColumn> = {}): DesignColumn => dcol(name, { origName: name, ...over })

describe('designScript: new tables [001/FR-043]', () => {
  it('creates a table with identity, defaults and a primary key', () => {
    const s = designScript({
      schema: 'dbo',
      name: 'T',
      columns: [dcol('Id', { identity: true, nullable: false, primaryKey: true }), dcol('At', { type: 'datetime2(7)', defaultExpr: 'getdate()' }), dcol('F', { type: 'bit', nullable: false, defaultExpr: '(0)' })],
      original: []
    })
    expect(s).toBe(
      'CREATE TABLE [dbo].[T]\n(\n' +
        '    [Id] int IDENTITY(1,1) NOT NULL,\n' +
        '    [At] datetime2(7) NULL CONSTRAINT [DF_T_At] DEFAULT (getdate()),\n' +
        '    [F] bit NOT NULL CONSTRAINT [DF_T_F] DEFAULT (0),\n' +
        '    CONSTRAINT [PK_T] PRIMARY KEY ([Id])\n' +
        ');\n'
    )
  })

  it('creates a heap without a primary key', () => {
    expect(designScript({ schema: 's', name: 'H', columns: [dcol('A')], original: [] })).toBe('CREATE TABLE [s].[H]\n(\n    [A] int NULL\n);\n')
  })

  it('validates names, types and duplicates [001/FR-043]', () => {
    const base: DesignInput = { schema: 'dbo', name: 'T', columns: [], original: [] }
    expect(() => designScript({ ...base, columns: [dcol(' ')] })).toThrow('Every column needs a name.')
    expect(() => designScript({ ...base, columns: [dcol('A', { type: ' ' })] })).toThrow('Column A needs a type.')
    expect(() => designScript({ ...base, columns: [dcol('A'), dcol('a')] })).toThrow('Duplicate column name: a')
    expect(() => designScript({ ...base, name: ' ', columns: [dcol('A')] })).toThrow('Table name is required.')
  })
})

describe('designScript: altering tables [001/FR-043]', () => {
  const original = [
    ecol('Id', { nullable: false, primaryKey: true, identity: true }),
    ecol('Name', { type: 'nvarchar(50)', defaultExpr: "('x')", defaultConstraint: 'DF_Name' }),
    ecol('Old', { defaultExpr: '((1))', defaultConstraint: 'DF_Old' }),
    ecol('Calc', { isComputed: true, type: 'int' }),
    ecol('Kept', { defaultExpr: '((5))', defaultConstraint: 'DF_Kept' })
  ]
  const alter = (columns: DesignColumn[], over: Partial<DesignInput> = {}): string =>
    designScript({ schema: 'dbo', name: 'T', origSchema: 'dbo', origName: 'T', columns, original, pkConstraint: 'PK_T', ...over })

  it('returns an empty script when nothing changed', () => {
    expect(alter(original.map((c) => ({ ...c })))).toBe('')
  })

  it('orders drops, renames, alters, adds, defaults, primary key and table rename in one transaction', () => {
    const s = alter(
      [
        ecol('Id', { nullable: false, primaryKey: true, identity: true }),
        ecol('Name', { name: 'FullName', type: 'nvarchar(100)', nullable: false, defaultExpr: 'N"y"', primaryKey: true }),
        ecol('Calc', { isComputed: true, type: 'bigint' }),
        ecol('Kept', { defaultExpr: '((5))', defaultConstraint: 'DF_Kept' }),
        dcol('NewCol', { type: 'bit', defaultExpr: '0' })
      ],
      { name: 'T2', schema: 'app' }
    )
    expect(s.split('\n')).toEqual([
      'SET XACT_ABORT ON;',
      'BEGIN TRANSACTION;',
      '',
      'ALTER TABLE [dbo].[T] DROP CONSTRAINT [PK_T];',
      'ALTER TABLE [dbo].[T] DROP CONSTRAINT [DF_Name];',
      'ALTER TABLE [dbo].[T] DROP CONSTRAINT [DF_Old];',
      'ALTER TABLE [dbo].[T] DROP COLUMN [Old];',
      "EXEC sp_rename N'dbo.T.Name', N'FullName', 'COLUMN';",
      'ALTER TABLE [dbo].[T] ALTER COLUMN [FullName] nvarchar(100) NOT NULL;',
      'ALTER TABLE [dbo].[T] ADD [NewCol] bit NULL CONSTRAINT [DF_T_NewCol] DEFAULT (0);',
      'ALTER TABLE [dbo].[T] ADD CONSTRAINT [DF_T_FullName] DEFAULT (N"y") FOR [FullName];',
      'ALTER TABLE [dbo].[T] ADD CONSTRAINT [PK_T] PRIMARY KEY ([Id], [FullName]);',
      "EXEC sp_rename N'dbo.T', N'T2';",
      'ALTER SCHEMA [app] TRANSFER [dbo].[T2];',
      '',
      'COMMIT TRANSACTION;'
    ])
  })

  it('changes nullability alone and notes unsupported IDENTITY changes', () => {
    const cols = original.map((c) => ({ ...c }))
    cols[2] = { ...cols[2], nullable: false }
    cols[0] = { ...cols[0], identity: false }
    cols[4] = { ...cols[4], type: 'BIGINT' }
    const s = alter(cols)
    expect(s).toContain('ALTER TABLE [dbo].[T] ALTER COLUMN [Kept] BIGINT NULL;')
    expect(s).toContain('ALTER TABLE [dbo].[T] ALTER COLUMN [Old] int NOT NULL;')
    expect(s).toContain('-- NOTE: changing IDENTITY on existing column [Id] is not supported; recreate the column or table.')
  })

  it('removes a default without adding a new one', () => {
    const cols = original.map((c) => ({ ...c }))
    cols[4] = { ...cols[4], defaultExpr: '' }
    const s = alter(cols)
    expect(s).toContain('DROP CONSTRAINT [DF_Kept];')
    expect(s).not.toContain('ADD CONSTRAINT')
  })

  it('drops a primary key entirely, and names a new one after the table when none existed', () => {
    const noPk = original.map((c) => ({ ...c, primaryKey: false }))
    const dropOnly = alter(noPk)
    expect(dropOnly).toContain('DROP CONSTRAINT [PK_T];')
    expect(dropOnly).not.toContain('PRIMARY KEY')

    const s = designScript({ schema: 'dbo', name: 'T', origName: 'T', columns: original.map((c) => ({ ...c })), original: noPk })
    expect(s).toContain('ADD CONSTRAINT [PK_T] PRIMARY KEY ([Id]);')
    expect(s).not.toContain('DROP CONSTRAINT [PK_')
  })

  it('treats a new column in the key as a key change', () => {
    const cols = [...original.map((c) => ({ ...c })), dcol('K', { primaryKey: true, nullable: false })]
    expect(alter(cols)).toContain('ADD CONSTRAINT [PK_T] PRIMARY KEY ([Id], [K]);')
  })

  it('uses the new schema when the original schema is unknown', () => {
    const cols = original.map((c) => ({ ...c }))
    cols[2] = { ...cols[2], nullable: false }
    const s = designScript({ schema: 'x', name: 'T2', origName: 'T', columns: cols, original })
    expect(s).toContain("EXEC sp_rename N'x.T', N'T2';")
    expect(s).toContain('ALTER TABLE [x].[T] ALTER COLUMN [Old] int NOT NULL;')
    expect(s).not.toContain('TRANSFER')
  })
})

describe('COMMON_TYPES', () => {
  it('offers common SQL Server types', () => {
    expect(COMMON_TYPES).toContain('nvarchar(50)')
    expect(COMMON_TYPES).toContain('datetime2(7)')
  })
})
