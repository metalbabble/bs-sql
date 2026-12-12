// Generates T-SQL for data edits and table design changes.
import type { CellValue, DbColumn, TableColumnDesign } from '../../shared/types'

export const q = (s: string): string => '[' + s.replace(/]/g, ']]') + ']'
export const qn = (schema: string, name: string): string => `${q(schema)}.${q(name)}`
const str = (s: string): string => "N'" + s.replace(/'/g, "''") + "'"

const NUMERIC = new Set(['int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney', 'bit'])
const BINARY = new Set(['binary', 'varbinary', 'image', 'timestamp', 'rowversion'])
const DATETIME_AMBIGUOUS = new Set(['datetime', 'smalldatetime'])

/** Render a grid value as a T-SQL literal appropriate for the column type. */
export function literal(v: CellValue, typeName: string): string {
  if (v === null) return 'NULL'
  const s = String(v)
  const t = typeName.toLowerCase()
  if (NUMERIC.has(t) && /^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$/.test(s)) return s.trim()
  if (BINARY.has(t) && /^0x[0-9a-f]*$/i.test(s)) return s
  // ISO 8601 with 'T' is unambiguous for datetime regardless of DATEFORMAT/language.
  if (DATETIME_AMBIGUOUS.has(t) && /^\d{4}-\d{2}-\d{2} \d/.test(s)) return str(s.replace(' ', 'T'))
  return str(s)
}

export interface DataChanges {
  updates: { row: CellValue[]; changes: Map<number, CellValue> }[]
  deletes: CellValue[][]
  inserts: Map<number, CellValue>[]
}

export function dataEditScript(schema: string, name: string, columns: DbColumn[], ch: DataChanges): string {
  const table = qn(schema, name)
  const pk = columns.map((c, i) => ({ c, i })).filter((x) => x.c.isPrimaryKey)
  if (!pk.length) throw new Error('Table has no primary key; rows cannot be identified safely.')
  const where = (row: CellValue[]): string =>
    pk.map(({ c, i }) => (row[i] === null ? `${q(c.name)} IS NULL` : `${q(c.name)} = ${literal(row[i], c.typeName)}`)).join(' AND ')
  const guard = "IF @@ROWCOUNT <> 1 THROW 50000, 'Expected exactly 1 row to be affected; the row may have changed. Rolled back.', 1;"

  const out: string[] = ['SET XACT_ABORT ON;', 'BEGIN TRANSACTION;', '']
  for (const row of ch.deletes) {
    out.push(`DELETE FROM ${table} WHERE ${where(row)};`, guard)
  }
  for (const u of ch.updates) {
    if (!u.changes.size) continue
    const sets = [...u.changes].map(([i, v]) => `${q(columns[i].name)} = ${literal(v, columns[i].typeName)}`).join(', ')
    out.push(`UPDATE ${table} SET ${sets} WHERE ${where(u.row)};`, guard)
  }
  const hasIdentityInsert = ch.inserts.some((ins) => [...ins.keys()].some((i) => columns[i].isIdentity))
  if (hasIdentityInsert) out.push(`SET IDENTITY_INSERT ${table} ON;`)
  for (const ins of ch.inserts) {
    if (!ins.size) {
      out.push(`INSERT INTO ${table} DEFAULT VALUES;`)
      continue
    }
    const idx = [...ins.keys()].sort((a, b) => a - b)
    out.push(
      `INSERT INTO ${table} (${idx.map((i) => q(columns[i].name)).join(', ')}) VALUES (${idx
        .map((i) => literal(ins.get(i)!, columns[i].typeName))
        .join(', ')});`
    )
  }
  if (hasIdentityInsert) out.push(`SET IDENTITY_INSERT ${table} OFF;`)
  out.push('', 'COMMIT TRANSACTION;')
  return out.join('\n')
}

// ---------------------------------------------------------------------------
// Table designer

export interface DesignColumn extends TableColumnDesign {
  key: string
  /** Name in the database; undefined for new columns. */
  origName?: string
}

function colDef(c: DesignColumn, withDefault: boolean, table: string): string {
  let s = `${q(c.name)} ${c.type}`
  if (c.identity) s += ' IDENTITY(1,1)'
  s += c.nullable ? ' NULL' : ' NOT NULL'
  if (withDefault && c.defaultExpr.trim()) s += ` CONSTRAINT ${q(`DF_${table}_${c.name}`)} DEFAULT ${wrapDefault(c.defaultExpr)}`
  return s
}

const wrapDefault = (e: string): string => {
  const t = e.trim()
  return t.startsWith('(') && t.endsWith(')') ? t : `(${t})`
}

export interface DesignInput {
  schema: string
  name: string
  origSchema?: string
  origName?: string
  columns: DesignColumn[]
  original: DesignColumn[]
  pkConstraint?: string
}

/** Produce a CREATE (new table) or a sequence of ALTERs (existing table). */
export function designScript(d: DesignInput): string {
  for (const c of d.columns) {
    if (!c.name.trim()) throw new Error('Every column needs a name.')
    if (!c.type.trim()) throw new Error(`Column ${c.name} needs a type.`)
  }
  const names = d.columns.map((c) => c.name.toLowerCase())
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup) throw new Error(`Duplicate column name: ${dup}`)
  if (!d.name.trim()) throw new Error('Table name is required.')

  const pkCols = d.columns.filter((c) => c.primaryKey)

  if (!d.origName) {
    const lines = d.columns.map((c) => '    ' + colDef(c, true, d.name))
    if (pkCols.length) lines.push(`    CONSTRAINT ${q(`PK_${d.name}`)} PRIMARY KEY (${pkCols.map((c) => q(c.name)).join(', ')})`)
    return `CREATE TABLE ${qn(d.schema, d.name)}\n(\n${lines.join(',\n')}\n);\n`
  }

  const table = qn(d.origSchema ?? d.schema, d.origName)
  const out: string[] = []
  const origByName = new Map(d.original.map((c) => [c.name, c]))
  const kept = d.columns.filter((c) => c.origName && origByName.has(c.origName))
  const keptOrig = new Set(kept.map((c) => c.origName!))
  const dropped = d.original.filter((c) => !keptOrig.has(c.name))
  const added = d.columns.filter((c) => !c.origName)

  const origPk = d.original.filter((c) => c.primaryKey).map((c) => c.name)
  const newPkByOrig = pkCols.map((c) => c.origName ?? '\u0000' + c.name)
  const pkChanged = origPk.length !== newPkByOrig.length || origPk.some((n, i) => n !== newPkByOrig[i])

  // 1. Drop PK if it changes (it may block column changes).
  if (pkChanged && d.pkConstraint) out.push(`ALTER TABLE ${table} DROP CONSTRAINT ${q(d.pkConstraint)};`)

  // 2. Drop defaults that are removed/changed, and defaults on dropped columns.
  for (const o of d.original) {
    const n = kept.find((c) => c.origName === o.name)
    const defaultChanged = !n || n.defaultExpr.trim() !== o.defaultExpr.trim()
    if (o.defaultConstraint && defaultChanged) out.push(`ALTER TABLE ${table} DROP CONSTRAINT ${q(o.defaultConstraint)};`)
  }

  // 3. Drop columns.
  for (const o of dropped) out.push(`ALTER TABLE ${table} DROP COLUMN ${q(o.name)};`)

  // 4. Renames.
  const schemaTable = `${d.origSchema ?? d.schema}.${d.origName}`
  for (const c of kept) {
    if (c.name !== c.origName) out.push(`EXEC sp_rename ${str(`${schemaTable}.${c.origName}`)}, ${str(c.name)}, 'COLUMN';`)
  }

  // 5. Type / nullability changes.
  for (const c of kept) {
    const o = origByName.get(c.origName!)!
    if (c.isComputed) continue
    if (o.type.toLowerCase() !== c.type.toLowerCase() || o.nullable !== c.nullable) {
      out.push(`ALTER TABLE ${table} ALTER COLUMN ${q(c.name)} ${c.type} ${c.nullable ? 'NULL' : 'NOT NULL'};`)
    }
    if (o.identity !== c.identity) out.push(`-- NOTE: changing IDENTITY on existing column ${q(c.name)} is not supported; recreate the column or table.`)
  }

  // 6. New columns.
  for (const c of added) {
    out.push(`ALTER TABLE ${table} ADD ${colDef(c, true, d.origName)};`)
  }

  // 7. New/changed defaults on existing columns.
  for (const c of kept) {
    const o = origByName.get(c.origName!)!
    if (c.defaultExpr.trim() && c.defaultExpr.trim() !== o.defaultExpr.trim()) {
      out.push(`ALTER TABLE ${table} ADD CONSTRAINT ${q(`DF_${d.origName}_${c.name}`)} DEFAULT ${wrapDefault(c.defaultExpr)} FOR ${q(c.name)};`)
    }
  }

  // 8. Re-create PK.
  if (pkChanged && pkCols.length) {
    out.push(`ALTER TABLE ${table} ADD CONSTRAINT ${q(d.pkConstraint ?? `PK_${d.origName}`)} PRIMARY KEY (${pkCols.map((c) => q(c.name)).join(', ')});`)
  }

  // 9. Rename / move table last.
  if (d.name !== d.origName) out.push(`EXEC sp_rename ${str(schemaTable)}, ${str(d.name)};`)
  if (d.schema !== (d.origSchema ?? d.schema)) out.push(`ALTER SCHEMA ${q(d.schema)} TRANSFER ${qn(d.origSchema!, d.name)};`)

  if (!out.length) return ''
  return ['SET XACT_ABORT ON;', 'BEGIN TRANSACTION;', '', ...out, '', 'COMMIT TRANSACTION;'].join('\n')
}

export const COMMON_TYPES = [
  'int', 'bigint', 'smallint', 'tinyint', 'bit', 'decimal(18,2)', 'numeric(18,0)', 'money', 'float', 'real',
  'nvarchar(50)', 'nvarchar(255)', 'nvarchar(max)', 'varchar(50)', 'varchar(255)', 'varchar(max)', 'nchar(10)', 'char(10)',
  'date', 'datetime', 'datetime2(7)', 'datetimeoffset(7)', 'time(7)', 'smalldatetime',
  'uniqueidentifier', 'varbinary(max)', 'xml'
]
