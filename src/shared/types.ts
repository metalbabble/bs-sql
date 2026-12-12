// Types shared between the main process, preload and renderer.

export type AuthType = 'sql' | 'azure-cli' | 'azure-interactive'

export interface ConnectionProfile {
  id: string
  name: string
  server: string
  port?: number
  /** Default database. Empty = server default (usually master). */
  database?: string
  auth: AuthType
  user?: string
  /** Only present in transit / in memory; persisted encrypted. */
  password?: string
  savePassword?: boolean
  tenantId?: string
  encrypt: boolean
  trustServerCertificate: boolean
}

export interface ColumnInfo {
  name: string
  type: string
}

export interface ResultSet {
  columns: ColumnInfo[]
  rows: CellValue[][]
  truncated: boolean
}

export type CellValue = string | number | null

export interface QueryMessage {
  kind: 'info' | 'error' | 'rows'
  text: string
  /** 1-based line within the editor document, if known. */
  line?: number
}

export interface QueryResult {
  resultSets: ResultSet[]
  messages: QueryMessage[]
  elapsedMs: number
  canceled: boolean
  hadError: boolean
}

export interface ExecuteRequest {
  /** Identifies a query tab; each tab gets its own dedicated session. */
  sessionId: string
  profileId: string
  database: string
  sql: string
  /** Line offset of `sql` within the editor (0-based), for error mapping. */
  lineOffset: number
  maxRows?: number
}

export type DbObjectType = 'U' | 'V' | 'P' | 'FN' | 'IF' | 'TF'

export interface DbObject {
  objectId: number
  schema: string
  name: string
  type: DbObjectType
}

export interface DbColumn {
  objectId: number
  name: string
  typeName: string
  /** Full declared type, e.g. nvarchar(50), decimal(18,2). */
  fullType: string
  nullable: boolean
  isIdentity: boolean
  isComputed: boolean
  isPrimaryKey: boolean
}

export interface DatabaseMetadata {
  objects: DbObject[]
  columns: DbColumn[]
}

export interface TableColumnDesign {
  name: string
  /** Full type, e.g. nvarchar(50). */
  type: string
  nullable: boolean
  identity: boolean
  /** Default expression, e.g. (getdate()). Empty for none. */
  defaultExpr: string
  defaultConstraint?: string
  primaryKey: boolean
  isComputed: boolean
}

export interface TableDesign {
  schema: string
  name: string
  columns: TableColumnDesign[]
  pkConstraint?: string
}

export interface EditableTable {
  schema: string
  name: string
  columns: DbColumn[]
  rows: CellValue[][]
}

export interface AzSubscription {
  id: string
  name: string
  tenantId: string
  isDefault: boolean
}

export interface AzSqlServer {
  name: string
  resourceGroup: string
  fqdn: string
  subscriptionId: string
}

export interface AzSqlDatabase {
  name: string
  server: string
}

export interface ScriptKind {
  kind: 'create' | 'alter' | 'drop' | 'select'
}

/** The API exposed on window.bsSql by the preload script. */
export interface BsSqlApi {
  listProfiles(): Promise<ConnectionProfile[]>
  saveProfile(p: ConnectionProfile): Promise<ConnectionProfile>
  deleteProfile(id: string): Promise<void>
  parseConnectionString(cs: string): Promise<Partial<ConnectionProfile>>
  testConnection(p: ConnectionProfile): Promise<string>
  disconnect(profileId: string): Promise<void>

  listDatabases(profileId: string): Promise<string[]>
  getMetadata(profileId: string, database: string): Promise<DatabaseMetadata>
  scriptObject(profileId: string, database: string, obj: DbObject, kind: ScriptKind['kind']): Promise<string>

  execute(req: ExecuteRequest): Promise<QueryResult>
  cancel(sessionId: string): Promise<void>
  closeSession(sessionId: string): Promise<void>

  loadTableDesign(profileId: string, database: string, schema: string, name: string): Promise<TableDesign>
  loadEditableTable(profileId: string, database: string, schema: string, name: string, top: number): Promise<EditableTable>
  runScript(profileId: string, database: string, sql: string): Promise<QueryResult>

  exportCsv(defaultName: string, columns: string[], rows: CellValue[][]): Promise<string | null>

  azAccounts(): Promise<AzSubscription[]>
  azServers(subscriptionId: string): Promise<AzSqlServer[]>
  azDatabases(sub: string, resourceGroup: string, server: string): Promise<AzSqlDatabase[]>
  azLogin(): Promise<void>
}
