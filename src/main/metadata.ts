// Object explorer metadata, scripting, table design and edit-data loading.
import type { CellValue, DatabaseMetadata, DbColumn, DbObject, EditableTable, TableColumnDesign, TableDesign } from '../shared/types'
import { getPool, query, serializeValue } from './db'

export const q = (s: string): string => '[' + s.replace(/]/g, ']]') + ']'
export const lit = (s: string): string => "N'" + s.replace(/'/g, "''") + "'"
const qn = (schema: string, name: string): string => `${q(schema)}.${q(name)}`

// Builds a readable full type from sys.columns-style fields.
const FULL_TYPE_SQL = `
  CASE
    WHEN ty.name IN ('varchar','char','varbinary','binary') THEN ty.name + '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length AS varchar(10)) END + ')'
    WHEN ty.name IN ('nvarchar','nchar') THEN ty.name + '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length / 2 AS varchar(10)) END + ')'
    WHEN ty.name IN ('decimal','numeric') THEN ty.name + '(' + CAST(c.precision AS varchar(10)) + ',' + CAST(c.scale AS varchar(10)) + ')'
    WHEN ty.name IN ('datetime2','time','datetimeoffset') THEN ty.name + '(' + CAST(c.scale AS varchar(10)) + ')'
    ELSE ty.name
  END`

export async function getMetadata(profileId: string, database: string): Promise<DatabaseMetadata> {
  const objects = await query<DbObject>(
    profileId,
    database,
    `SELECT o.object_id AS objectId, s.name AS [schema], o.name, RTRIM(o.type) AS type
     FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
     WHERE o.type IN ('U','V','P','FN','IF','TF') AND o.is_ms_shipped = 0
     ORDER BY s.name, o.name`
  )
  const columns = await query<DbColumn>(
    profileId,
    database,
    `SELECT c.object_id AS objectId, c.name, ty.name AS typeName, ${FULL_TYPE_SQL} AS fullType,
            CAST(c.is_nullable AS bit) AS nullable, CAST(c.is_identity AS bit) AS isIdentity,
            CAST(c.is_computed AS bit) AS isComputed,
            CAST(CASE WHEN pk.column_id IS NULL THEN 0 ELSE 1 END AS bit) AS isPrimaryKey
     FROM sys.columns c
     JOIN sys.objects o ON o.object_id = c.object_id AND o.type IN ('U','V') AND o.is_ms_shipped = 0
     JOIN sys.types ty ON ty.user_type_id = c.user_type_id
     LEFT JOIN (
       SELECT ic.object_id, ic.column_id FROM sys.indexes i
       JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
       WHERE i.is_primary_key = 1
     ) pk ON pk.object_id = c.object_id AND pk.column_id = c.column_id
     ORDER BY c.object_id, c.column_id`
  )
  return { objects, columns }
}

async function tableColumns(profileId: string, database: string, schema: string, name: string): Promise<DbColumn[]> {
  return query<DbColumn>(
    profileId,
    database,
    `SELECT c.object_id AS objectId, c.name, ty.name AS typeName, ${FULL_TYPE_SQL} AS fullType,
            CAST(c.is_nullable AS bit) AS nullable, CAST(c.is_identity AS bit) AS isIdentity,
            CAST(c.is_computed AS bit) AS isComputed,
            CAST(CASE WHEN EXISTS (
              SELECT 1 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
              WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id) THEN 1 ELSE 0 END AS bit) AS isPrimaryKey
     FROM sys.columns c JOIN sys.types ty ON ty.user_type_id = c.user_type_id
     WHERE c.object_id = OBJECT_ID(${lit(qn(schema, name))})
     ORDER BY c.column_id`
  )
}

export async function loadTableDesign(profileId: string, database: string, schema: string, name: string): Promise<TableDesign> {
  const rows = await query<{
    name: string
    fullType: string
    nullable: boolean
    isIdentity: boolean
    isComputed: boolean
    defaultExpr: string | null
    defaultConstraint: string | null
    isPrimaryKey: boolean
    pkConstraint: string | null
    seed: string | null
    incr: string | null
  }>(
    profileId,
    database,
    `SELECT c.name, ${FULL_TYPE_SQL} AS fullType, CAST(c.is_nullable AS bit) AS nullable,
            CAST(c.is_identity AS bit) AS isIdentity, CAST(c.is_computed AS bit) AS isComputed,
            dc.definition AS defaultExpr, dc.name AS defaultConstraint,
            CAST(CASE WHEN pkc.column_id IS NULL THEN 0 ELSE 1 END AS bit) AS isPrimaryKey,
            pki.name AS pkConstraint,
            CAST(idc.seed_value AS varchar(40)) AS seed, CAST(idc.increment_value AS varchar(40)) AS incr
     FROM sys.columns c
     JOIN sys.types ty ON ty.user_type_id = c.user_type_id
     LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
     LEFT JOIN sys.identity_columns idc ON idc.object_id = c.object_id AND idc.column_id = c.column_id
     LEFT JOIN sys.indexes pki ON pki.object_id = c.object_id AND pki.is_primary_key = 1
     LEFT JOIN sys.index_columns pkc ON pkc.object_id = pki.object_id AND pkc.index_id = pki.index_id AND pkc.column_id = c.column_id
     WHERE c.object_id = OBJECT_ID(${lit(qn(schema, name))})
     ORDER BY c.column_id`
  )
  if (!rows.length) throw new Error(`Table ${schema}.${name} not found`)
  const columns: TableColumnDesign[] = rows.map((r) => ({
    name: r.name,
    type: r.fullType,
    nullable: r.nullable,
    identity: r.isIdentity,
    defaultExpr: r.defaultExpr ?? '',
    defaultConstraint: r.defaultConstraint ?? undefined,
    primaryKey: r.isPrimaryKey,
    isComputed: r.isComputed
  }))
  return { schema, name, columns, pkConstraint: rows.find((r) => r.pkConstraint)?.pkConstraint ?? undefined }
}

export async function loadEditableTable(
  profileId: string,
  database: string,
  schema: string,
  name: string,
  top: number
): Promise<EditableTable> {
  const columns = await tableColumns(profileId, database, schema, name)
  const pool = await getPool(profileId, database)
  const req = pool.request()
  req.arrayRowMode = true
  const r = await req.query(`SELECT TOP (${Math.max(1, Math.floor(top))}) ${columns.map((c) => q(c.name)).join(', ')} FROM ${qn(schema, name)}`)
  const decls = columns.map((c) => c.typeName)
  const rows = (r.recordset as unknown as unknown[][]).map((row) => row.map((v, i) => serializeValue(v, decls[i]) as CellValue))
  return { schema, name, columns, rows }
}

// ---------------------------------------------------------------------------
// Scripting

function scriptTable(d: TableDesign, fks: { name: string; cols: string; refTable: string; refCols: string }[]): string {
  const lines = d.columns.map((c) => {
    let s = `    ${q(c.name)} ${c.type}`
    if (c.identity) s += ' IDENTITY(1,1)'
    s += c.nullable ? ' NULL' : ' NOT NULL'
    if (c.defaultExpr) s += `${c.defaultConstraint ? ` CONSTRAINT ${q(c.defaultConstraint)}` : ''} DEFAULT ${c.defaultExpr}`
    return s
  })
  const pk = d.columns.filter((c) => c.primaryKey)
  if (pk.length) {
    lines.push(
      `    CONSTRAINT ${q(d.pkConstraint ?? `PK_${d.name}`)} PRIMARY KEY (${pk.map((c) => q(c.name)).join(', ')})`
    )
  }
  let out = `CREATE TABLE ${qn(d.schema, d.name)}\n(\n${lines.join(',\n')}\n);\nGO\n`
  for (const fk of fks) {
    out += `\nALTER TABLE ${qn(d.schema, d.name)} ADD CONSTRAINT ${q(fk.name)} FOREIGN KEY (${fk.cols}) REFERENCES ${fk.refTable} (${fk.refCols});\nGO\n`
  }
  return out
}

/** Turn the leading CREATE of a module definition into ALTER (or CREATE OR ALTER). */
function toAlter(def: string): string {
  // Skip leading comments/whitespace, then replace the first CREATE keyword.
  const re = /^((?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*)CREATE(\s+OR\s+ALTER)?\b/i
  return def.replace(re, (_m, lead: string) => `${lead}ALTER`)
}

export async function scriptObject(profileId: string, database: string, obj: DbObject, kind: string): Promise<string> {
  const name = qn(obj.schema, obj.name)
  const header = `USE ${q(database)};\nGO\n\n`
  const typeWord: Record<string, string> = { U: 'TABLE', V: 'VIEW', P: 'PROCEDURE', FN: 'FUNCTION', IF: 'FUNCTION', TF: 'FUNCTION' }

  if (kind === 'drop') return `${header}DROP ${typeWord[obj.type]} IF EXISTS ${name};\nGO\n`

  if (kind === 'select') {
    if (obj.type === 'P') {
      const params = await query<{ name: string; t: string }>(
        profileId,
        database,
        `SELECT p.name, TYPE_NAME(p.user_type_id) AS t FROM sys.parameters p WHERE p.object_id = ${obj.objectId} AND p.parameter_id > 0 ORDER BY p.parameter_id`
      )
      const args = params.map((p, i) => `    ${p.name} = NULL${i < params.length - 1 ? ',' : ''}  -- ${p.t}`).join('\n')
      return `${header}EXEC ${name}${args ? '\n' + args : ''}\n;\n`
    }
    if (obj.type === 'FN') return `${header}SELECT ${name}(/* args */);\n`
    if (obj.type === 'IF' || obj.type === 'TF') return `${header}SELECT TOP (1000) * FROM ${name}(/* args */);\n`
    const cols = await tableColumns(profileId, database, obj.schema, obj.name)
    return `${header}SELECT TOP (1000)\n${cols.map((c) => `    ${q(c.name)}`).join(',\n')}\nFROM ${name};\n`
  }

  if (obj.type === 'U') {
    if (kind === 'alter') return `${header}-- Use "Design" to alter a table.\n`
    const d = await loadTableDesign(profileId, database, obj.schema, obj.name)
    const fks = await query<{ name: string; cols: string; refTable: string; refCols: string }>(
      profileId,
      database,
      `SELECT fk.name,
         STUFF((SELECT ', ' + QUOTENAME(COL_NAME(fkc.parent_object_id, fkc.parent_column_id)) FROM sys.foreign_key_columns fkc
                WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id FOR XML PATH('')), 1, 2, '') AS cols,
         QUOTENAME(OBJECT_SCHEMA_NAME(fk.referenced_object_id)) + '.' + QUOTENAME(OBJECT_NAME(fk.referenced_object_id)) AS refTable,
         STUFF((SELECT ', ' + QUOTENAME(COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id)) FROM sys.foreign_key_columns fkc
                WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id FOR XML PATH('')), 1, 2, '') AS refCols
       FROM sys.foreign_keys fk WHERE fk.parent_object_id = ${obj.objectId}`
    )
    return header + scriptTable(d, fks)
  }

  const rows = await query<{ def: string | null }>(profileId, database, `SELECT OBJECT_DEFINITION(${obj.objectId}) AS def`)
  const def = rows[0]?.def
  if (!def) return `${header}-- Definition not available (encrypted, or insufficient permission: VIEW DEFINITION).\n`
  return `${header}${kind === 'alter' ? toAlter(def) : def.replace(/^\s+/, '')}\nGO\n`
}
