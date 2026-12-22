/**
 * 表名 → 服务端资源名映射。
 * 与 server/src/db/registry.ts 的 `resource` 字段一一对应，
 * 两端同源，改动需同步（server/test/api.contract.test.ts 会做一致性校验）。
 */
export const TABLE_RESOURCE: Record<string, string> = {
  settings: 'settings',
  templates: 'templates',
  contacts: 'contacts',
  employees: 'employees',
  customers: 'customers',
  projects: 'projects',
  tasks: 'tasks',
  surveys: 'surveys',
  points: 'project-points',
  delays: 'delays',
  contracts: 'contracts',
  orders: 'orders',
  orderItems: 'order-items',
  quotes: 'quotes',
  quoteItems: 'quote-items',
  rateItems: 'rate-items',
  quoteTemplates: 'quote-templates',
  bomItems: 'bom-items',
  issues: 'issues',
  changes: 'changes',
  acceptances: 'acceptances',
  tickets: 'tickets',
  costs: 'costs',
  settlements: 'settlements',
  progressLogs: 'progress-logs',
  risks: 'risks',
  materials: 'materials',
  stockTx: 'stock-tx',
  stockDocs: 'stock-docs',
  supplierPayments: 'supplier-payments',
  materialBarcodes: 'material-barcodes',
  devices: 'devices',
  tools: 'tools',
  reports: 'reports',
  workQty: 'work-qty',
  workRecords: 'work-records',
  payments: 'payments',
  photos: 'photos',
  docs: 'docs',
  toolLoans: 'tool-loans',
  blobs: 'blobs',
  auditLogs: 'audit-logs',
  checkins: 'checkins',
  subcontractors: 'subcontractors',
  laborEntries: 'labor-entries',
  opsIpRecords: 'ops-ip-records',
  opsCredentials: 'ops-credentials',
  opsNotes: 'ops-notes',
  opsDrawings: 'ops-drawings',
  opsDrawingPaths: 'ops-drawing-paths',
  opsDrawingSymbols: 'ops-drawing-symbols',
}

export type TableName = keyof typeof TABLE_RESOURCE

export function tableResource(name: string): string {
  return TABLE_RESOURCE[name] ?? name
}
