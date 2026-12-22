import Dexie, { type Table } from 'dexie'
import { createRemoteDatabase } from '@/data/remoteDb'
import type {
  Acceptance,
  AppSettings,
  AuditLog,
  BlobRecord,
  BomItem,
  Contact,
  Contract,
  Customer,
  DailyReport,
  Device,
  Employee,
  Issue,
  LaborEntry,
  Material,
  Payment,
  Photo,
  ProjectDelay,
  ProgressLog,
  ProjectPoint,
  Project,
  ProjectChange,
  Survey,
  ProjectCost,
  ProjectDoc,
  PurchaseOrder,
  PurchaseOrderItem,
  Quote,
  QuoteItem,
  RateItem,
  QuoteTemplate,
  ProjectTemplate,
  Risk,
  ServiceTicket,
  Settlement,
  Subcontractor,
  StockDoc,
  StockTransaction,
  Task,
  Tool,
  ToolLoan,
  WorkQuantity,
  WorkRecord,
  CheckIn,
  SupplierPayment,
  MaterialBarcode,
  OpsIpRecord,
  OpsCredential,
  OpsNote,
  OpsDrawing,
  OpsDrawingPath,
  OpsDrawingSymbol,
} from '@/models'

/**
 * 本地数据库（IndexedDB / Dexie）
 * 仅此文件与 Dexie 耦合；业务一律通过 services 层访问，
 * 后续替换为服务端实现时，UI 无需改动。
 */
export const LEGACY_DATABASE_NAME = 'projectos-construction'
const DATABASE_NAME_KEY = 'projectos.database.name'
export const WORKSPACE_DATABASE_KEY = DATABASE_NAME_KEY
export const WORKSPACE_LIST_KEY = 'projectos.database.workspaces'
export const DATABASE_INITIALIZED_KEY = 'projectos.database.initialized'

function configuredDatabaseName(): string {
  try {
    const name = localStorage.getItem(DATABASE_NAME_KEY)
    return name && /^projectos-construction(?:-[a-z0-9-]+)?$/.test(name)
      ? name
      : LEGACY_DATABASE_NAME
  } catch {
    return LEGACY_DATABASE_NAME
  }
}

export function createWorkspaceDatabase(name: string): AppDatabase {
  return new AppDatabase(name)
}

export function createWorkspaceName(): string {
  return `${LEGACY_DATABASE_NAME}-workspace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export class AppDatabase extends Dexie {
  projects!: Table<Project, string>
  employees!: Table<Employee, string>
  tasks!: Table<Task, string>
  reports!: Table<DailyReport, string>
  materials!: Table<Material, string>
  stockTx!: Table<StockTransaction, string>
  stockDocs!: Table<StockDoc, string>
  devices!: Table<Device, string>
  tools!: Table<Tool, string>
  toolLoans!: Table<ToolLoan, string>
  contacts!: Table<Contact, string>
  issues!: Table<Issue, string>
  changes!: Table<ProjectChange, string>
  docs!: Table<ProjectDoc, string>
  photos!: Table<Photo, string>
  blobs!: Table<BlobRecord, string>
  acceptances!: Table<Acceptance, string>
  tickets!: Table<ServiceTicket, string>
  costs!: Table<ProjectCost, string>
  settlements!: Table<Settlement, string>
  settings!: Table<AppSettings, string>
  /* ---- v2 新增：自动化 / 业务闭环 ---- */
  bomItems!: Table<BomItem, string>
  workQty!: Table<WorkQuantity, string>
  progressLogs!: Table<ProgressLog, string>
  customers!: Table<Customer, string>
  contracts!: Table<Contract, string>
  payments!: Table<Payment, string>
  orders!: Table<PurchaseOrder, string>
  orderItems!: Table<PurchaseOrderItem, string>
  workRecords!: Table<WorkRecord, string>
  risks!: Table<Risk, string>
  auditLogs!: Table<AuditLog, string>
  /* ---- v3 新增：项目模板 ---- */
  templates!: Table<ProjectTemplate, string>
  /* ---- v4 新增：现场勘察 ---- */
  surveys!: Table<Survey, string>
  points!: Table<ProjectPoint, string>
  /* ---- v5 新增：项目延期台账 ---- */
  delays!: Table<ProjectDelay, string>
  /* ---- v7 新增：现场签到 ---- */
  checkins!: Table<CheckIn, string>
  /* ---- v9 新增：分包用工台账 ---- */
  subcontractors!: Table<Subcontractor, string>
  laborEntries!: Table<LaborEntry, string>
  /* ---- v10 新增：供应商付款记录 ---- */
  supplierPayments!: Table<SupplierPayment, string>
  materialBarcodes!: Table<MaterialBarcode, string>
  /* ---- v12 新增：报价单 / 计件标准 ---- */
  quotes!: Table<Quote, string>
  quoteItems!: Table<QuoteItem, string>
  rateItems!: Table<RateItem, string>
  /* ---- v14 新增：运维中心 ---- */
  opsIpRecords!: Table<OpsIpRecord, string>
  opsCredentials!: Table<OpsCredential, string>
  opsNotes!: Table<OpsNote, string>
  opsDrawings!: Table<OpsDrawing, string>
  opsDrawingPaths!: Table<OpsDrawingPath, string>

  opsDrawingSymbols!: Table<OpsDrawingSymbol, string>
  /* ---- v16 新增：施工工费模板（防爆工费等整表模板） ---- */
  quoteTemplates!: Table<QuoteTemplate, string>

  constructor(name = LEGACY_DATABASE_NAME) {
    super(name)
    this.version(1).stores({
      projects: 'id, code, name, status, ownerId, startDate, endDate, updatedAt',
      employees: 'id, code, name, department, status, updatedAt, *projectIds',
      tasks: 'id, projectId, ownerId, status, priority, dueDate, startDate, order, updatedAt',
      reports: 'id, projectId, employeeId, date, updatedAt, [projectId+date]',
      materials: 'id, code, name, category, supplierId, projectId, updatedAt',
      stockTx: 'id, materialId, type, projectId, date, [materialId+date]',
      devices: 'id, code, name, projectId, status, ip, serial, updatedAt',
      tools: 'id, code, name, status, keeperId, updatedAt',
      toolLoans: 'id, toolId, employeeId, projectId, status, borrowAt, expectReturnAt',
      contacts: 'id, name, category, phone, updatedAt, *projectIds',
      issues: 'id, projectId, status, priority, foundAt, ownerId, updatedAt',
      changes: 'id, projectId, type, status, date',
      docs: 'id, projectId, category, uploadedAt, name',
      photos: 'id, projectId, category, date, employeeId, fileId',
      blobs: 'id, name, mime, createdAt',
      acceptances: 'id, projectId, type, result, date',
      tickets: 'id, code, projectId, status, reportedAt, handlerId',
      costs: 'id, projectId, category, date, sourceId',
      settings: 'id',
    })
    // v2：新增自动化与业务闭环表（v1 数据原样保留，不迁移不删除）
    this.version(2).stores({
      bomItems: 'id, projectId, kind, name, critical, updatedAt',
      workQty: 'id, projectId, reportId, employeeId, date, bomItemId, [projectId+date]',
      progressLogs: 'id, projectId, at',
      customers: 'id, name, updatedAt',
      contracts: 'id, projectId, code, customerId, status, signDate',
      payments: 'id, contractId, projectId, kind, planDate, receivedAt',
      orders: 'id, code, projectId, supplierId, status, orderDate',
      orderItems: 'id, orderId, bomItemId, materialId',
      workRecords: 'id, projectId, type, date',
      risks: 'id, projectId, level, status, dueDate',
      auditLogs: 'id, entity, entityId, at',
    })
    // v3：项目模板
    this.version(3).stores({
      templates: 'id, category, name, builtin, updatedAt',
    })
    // v4：现场勘察
    this.version(4).stores({
      surveys: 'id, projectId, date, status',
    })
    // v5：项目延期台账
    this.version(5).stores({
      delays: 'id, projectId, status, planEndDate, expectEndDate, createdAt',
    })
    // v6：结算台账（送审—审定—结算）
    this.version(6).stores({
      settlements: 'id, projectId, type, status, date',
    })
    // v7：现场签到（定位 + 带水印照片）
    this.version(7).stores({
      checkins: 'id, employeeId, kind, date, at, projectId, [employeeId+date]',
    })
    // v8：库存单据（入库单 / 出库单），流水挂 docId 实现「货从哪来」追溯
    this.version(8).stores({
      stockDocs: 'id, code, kind, sourceId, projectId, employeeId, date',
    })
    // v9：分包用工台账（应付 — 已付 — 欠款）
    this.version(9).stores({
      subcontractors: 'id, name, kind, projectId, status, updatedAt',
      laborEntries: 'id, subcontractorId, projectId, type, date',
    })
    // v10：供应商付款记录（采购应付款 —— 实际付款分开记）
    this.version(10).stores({
      supplierPayments: 'id, supplierId, orderId, projectId, payDate',
    })
    // v11：条码对照表（一个物料多个码：商品码 / 箱码 / 设备机身码）
    this.version(11).stores({
      materialBarcodes: 'id, materialId, code, kind',
    })
    // v12：报价单（商业侧第一环）+ 计件标准（报价与结算共用的工量口径）
    this.version(12).stores({
      quotes: 'id, code, customerId, projectId, status, date',
      quoteItems: 'id, quoteId, kind',
      rateItems: 'id, category, name',
    })
    // v13：点位明细（勘察录入 → 任务 / 报价 / 验收共用）
    this.version(13).stores({
      points: 'id, projectId, surveyId, system, status',
    })
    // v14：运维中心（IP 台账 / 密码库 / 便签 / 图纸算量）
    this.version(14).stores({
      opsIpRecords: 'id, projectId, ip, status, vlan',
      opsCredentials: 'id, projectId, category, deviceName',
      opsNotes: 'id, projectId, pinned',
      opsDrawings: 'id, projectId, name',
      opsDrawingPaths: 'id, drawingId, kind',
    })
    this.version(15).stores({
      opsDrawingSymbols: 'id, drawingId, system, code',
    })
    // v16：施工工费模板（整表：分项 + 取费 + 税金 + 条款）
    this.version(16).stores({
      quoteTemplates: 'id, name, kind',
    })
  }
}

const localDb = new AppDatabase(configuredDatabaseName())
// Browser production uses the server table adapter; Vitest keeps Dexie for isolated data tests.
export const db = (typeof window !== 'undefined' && import.meta.env.MODE !== 'test' ? createRemoteDatabase() : localDb) as AppDatabase

/** 表清单，供导入导出 / 清空数据统一遍历 */
export const TABLE_NAMES = [
  'projects',
  'employees',
  'tasks',
  'reports',
  'materials',
  'stockTx',
  'stockDocs',
  'devices',
  'tools',
  'toolLoans',
  'contacts',
  'issues',
  'changes',
  'docs',
  'photos',
  'checkins',
  'acceptances',
  'tickets',
  'costs',
  /* v2 新增 */
  'bomItems',
  'workQty',
  'progressLogs',
  'customers',
  'contracts',
  'payments',
  'orders',
  'orderItems',
  'workRecords',
  'risks',
  'auditLogs',
  /* v3 新增 */
  'templates',
  /* v4 新增 */
  'surveys',
  /* v5 新增 */
  'delays',
  /* v6 新增 */
  'settlements',
  /* v9 新增 */
  'subcontractors',
  'laborEntries',
  /* v10 新增 */
  'supplierPayments',
  'materialBarcodes',
  /* v12 新增 */
  'quotes',
  'quoteItems',
  'rateItems',
  /* v14 新增：运维中心 */
  'opsIpRecords',
  'opsCredentials',
  'opsNotes',
  'opsDrawings',
  'opsDrawingPaths',
  'opsDrawingSymbols',
  /* v16 新增：施工工费模板 */
  'quoteTemplates',
] as const

export type TableName = (typeof TABLE_NAMES)[number]

export function table(name: TableName) {
  return (db as unknown as Record<TableName, Table<unknown, string>>)[name]
}
