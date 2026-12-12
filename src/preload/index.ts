import { contextBridge, ipcRenderer } from 'electron'
import type { BsSqlApi } from '../shared/types'

const inv =
  (ch: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(ch, ...args)

const api: BsSqlApi = {
  listProfiles: inv('profiles:list'),
  saveProfile: inv('profiles:save'),
  deleteProfile: inv('profiles:delete'),
  parseConnectionString: inv('profiles:parse'),
  testConnection: inv('profiles:test'),
  disconnect: inv('profiles:disconnect'),
  listDatabases: inv('db:list'),
  getMetadata: inv('db:metadata'),
  scriptObject: inv('db:script'),
  execute: inv('query:execute'),
  cancel: inv('query:cancel'),
  closeSession: inv('query:close'),
  loadTableDesign: inv('db:design'),
  loadEditableTable: inv('db:editable'),
  runScript: inv('db:runScript'),
  exportCsv: inv('export:csv'),
  azAccounts: inv('az:accounts'),
  azServers: inv('az:servers'),
  azDatabases: inv('az:databases'),
  azLogin: inv('az:login')
} as BsSqlApi

contextBridge.exposeInMainWorld('bsSql', api)
