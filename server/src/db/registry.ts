/**
 * 表注册表 —— 33 张业务表 + settings + blobs
 *
 * 字段映射四条规则（对齐架构设计 4.5）：
 *   1. 主键 id TEXT PRIMARY KEY，沿用客户端 uid()
 *   2. 标量 string → TEXT，number → REAL，boolean → INTEGER(0/1)
 *   3. 数组 / 嵌套对象 → TEXT（JSON），读写各自序列化
 *   4. Blob 二进制不入库，改 sha256 + path 两列
 *
 * DDL、序列化、API 全部由本文件驱动，避免三处手写不一致。
 */

export type ColType = 'text' | 'real' | 'int' | 'bool' | 'json'

export interface Col {
  name: string
  type: ColType
}

export interface TableDef {
  name: string
  /** 资源路径（kebab-case），与架构设计 4.2 一致 */
  resource: string
  cols: Col[]
  /** 复合索引 */
  indexes?: string[][]
  /** 是否含 BaseEntity 的 createdAt/updatedAt */
  timestamps?: boolean
  /** 迁移层级 T0–T5 */
  tier: 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5'
  /** 迁移默认跳过 */
  skipByDefault?: boolean
}

const t = (name: string): Col => ({ name, type: 'text' })
const r = (name: string): Col => ({ name, type: 'real' })
const i = (name: string): Col => ({ name, type: 'int' })
const b = (name: string): Col => ({ name, type: 'bool' })
const j = (name: string): Col => ({ name, type: 'json' })

export const TABLES: TableDef[] = [
  // ---------- T0 独立维表 ----------
  {
    name: 'settings',
    resource: 'settings',
    tier: 'T0',
    indexes: [['key']],
    cols: [t('key'), j('value')],
  },
  {
    name: 'templates',
    resource: 'templates',
    tier: 'T0',
    indexes: [['category'], ['name']],
    cols: [t('category'), t('name'), t('description'), b('builtin'), j('phases'), j('tasks'), j('bom'), j('tags')],
  },
  {
    name: 'contacts',
    resource: 'contacts',
    tier: 'T0',
    indexes: [['category'], ['name'], ['updatedAt']],
    cols: [t('name'), t('category'), t('company'), t('position'), t('phone'), t('email'), t('wechat'), j('projectIds'), t('remark')],
  },

  // ---------- T1 主数据 ----------
  {
    name: 'employees',
    resource: 'employees',
    tier: 'T1',
    indexes: [['code'], ['name'], ['department'], ['status'], ['updatedAt']],
    cols: [
      t('name'), t('code'), t('department'), t('position'), t('phone'), t('skill'),
      t('hireDate'), t('status'), r('hourRate'), j('projectIds'), r('avatarHue'), t('remark'),
      t('avatarFileId'), t('email'), t('emergencyContact'), t('emergencyPhone'), t('certName'), t('certExpiry'),
    ],
  },
  {
    name: 'customers',
    resource: 'customers',
    tier: 'T1',
    indexes: [['name'], ['updatedAt']],
    cols: [t('name'), t('taxNo'), t('industry'), t('address'), j('contactIds'), t('ownerId'), t('remark')],
  },

  // ---------- T2 项目主表 ----------
  {
    name: 'projects',
    resource: 'projects',
    tier: 'T2',
    indexes: [['code'], ['name'], ['status'], ['ownerId'], ['startDate'], ['endDate'], ['updatedAt'], ['deletedAt']],
    cols: [
      t('name'), t('code'), t('customer'), t('customerId'), t('contractor'), t('ownerId'),
      j('contactIds'), j('memberIds'), t('category'), t('status'), r('progress'),
      r('autoProgress'), r('manualProgress'), t('manualReason'), t('progressMode'),
      t('startDate'), t('endDate'), t('baselineEndDate'), t('actualStart'), t('actualEnd'),
      r('contractAmount'), r('paidAmount'), r('budgetCost'), t('address'), t('description'),
      j('phases'), r('hourRate'), j('tags'), t('deletedAt'),
    ],
  },

  // ---------- T3 业务明细（18） ----------
  {
    name: 'tasks',
    resource: 'tasks',
    tier: 'T3',
    indexes: [['projectId'], ['ownerId'], ['status'], ['priority'], ['dueDate'], ['startDate'], ['updatedAt'], ['order']],
    cols: [
      t('projectId'), t('name'), t('ownerId'), j('memberIds'), t('startDate'), t('dueDate'),
      t('actualEndDate'), t('status'), r('progress'), t('priority'), t('description'), r('order'),
      t('phaseId'), j('dependencies'), t('kind'), b('milestone'), r('weight'), r('budgetHours'), j('bomItemIds'),
    ],
  },
  {
    name: 'surveys',
    resource: 'surveys',
    tier: 'T3',
    indexes: [['projectId'], ['date'], ['status']],
    cols: [
      t('projectId'), t('date'), t('surveyors'), t('customerNeeds'), t('siteEnv'), t('power'),
      t('network'), t('conditions'), t('risks'), r('pointCount'), t('conclusions'),
      j('materials'), j('photoIds'), j('attachmentIds'), t('status'), b('generated'),
    ],
  },
  {
    // 表名不用 points：生产库已有同名历史表（早期示例数据，列结构不同），
    // CREATE TABLE IF NOT EXISTS 会跳过建表、随后建索引失败导致起不来。
    name: 'projectPoints',
    resource: 'project-points',
    tier: 'T3',
    indexes: [['projectId'], ['surveyId'], ['system'], ['status']],
    cols: [
      t('projectId'), t('surveyId'), t('system'), t('code'), t('name'), t('location'),
      r('quantity'), t('unit'), t('deviceSpec'), t('wireSpec'), r('cableLength'),
      t('status'), t('remark'),
    ],
  },
  {
    name: 'delays',
    resource: 'delays',
    tier: 'T3',
    indexes: [['projectId'], ['status'], ['planEndDate'], ['expectEndDate'], ['createdAt']],
    cols: [
      t('projectId'), t('planEndDate'), t('expectEndDate'), i('days'), t('reason'), t('responsible'),
      t('description'), t('applicantId'), t('applicantName'), t('status'), t('approver'),
      t('approvedAt'), t('approveNote'), t('revokedAt'), t('revokeNote'), j('attachmentIds'),
    ],
  },
  {
    name: 'contracts',
    resource: 'contracts',
    tier: 'T3',
    indexes: [['projectId'], ['code'], ['customerId'], ['status'], ['signDate']],
    cols: [
      t('projectId'), t('code'), t('name'), t('customerId'), t('customerName'), r('amount'),
      t('signDate'), t('startDate'), t('endDate'), t('status'), t('paymentTerms'), i('warrantyMonths'),
      j('attachmentIds'), t('remark'),
    ],
  },
  {
    name: 'orders',
    resource: 'orders',
    tier: 'T3',
    indexes: [['code'], ['projectId'], ['supplierId'], ['status'], ['orderDate']],
    cols: [
      t('code'), t('projectId'), t('supplierId'), t('supplierName'), t('status'), t('orderDate'),
      t('expectDate'), t('pointSource'), r('amount'), t('applicantId'), t('approver'), t('approvedAt'), t('remark'),
    ],
  },
  {
    name: 'orderItems',
    resource: 'order-items',
    tier: 'T3',
    indexes: [['orderId'], ['bomItemId'], ['materialId']],
    cols: [
      t('orderId'), t('bomItemId'), t('materialId'), t('name'), t('spec'), t('unit'),
      r('quantity'), r('receivedQty'), r('unitPrice'), t('remark'),
    ],
  },
  {
    name: 'bomItems',
    resource: 'bom-items',
    tier: 'T3',
    indexes: [['projectId'], ['kind'], ['name'], ['critical']],
    cols: [
      t('projectId'), t('kind'), t('name'), t('brand'), t('model'), t('spec'), t('unit'),
      r('planQty'), r('planPrice'), r('arrivedQty'), r('installedQty'), r('debuggedQty'), r('acceptedQty'),
      t('materialId'), t('supplierId'), b('critical'), t('remark'),
    ],
  },
  {
    name: 'quotes',
    resource: 'quotes',
    tier: 'T3',
    indexes: [['code'], ['customerId'], ['projectId'], ['status'], ['date']],
    cols: [
      t('code'), t('customerId'), t('customerName'), t('projectName'), t('projectId'), t('ownerId'),
      t('date'), t('validUntil'), t('status'), b('taxFree'), r('totalAmount'), r('costAmount'),
      t('remark'), t('contractId'),
    ],
  },
  {
    name: 'quoteItems',
    resource: 'quote-items',
    tier: 'T3',
    indexes: [['quoteId'], ['kind'], ['materialId']],
    cols: [
      t('quoteId'), t('kind'), t('materialId'), t('rateItemId'), t('name'), t('spec'), t('brand'),
      t('unit'), r('qty'), r('price'), r('installFee'), r('cost'), r('discount'), r('taxRate'), t('remark'),
    ],
  },
  {
    name: 'rateItems',
    resource: 'rate-items',
    tier: 'T0',
    indexes: [['category'], ['name']],
    cols: [t('category'), t('name'), t('unit'), r('hours'), r('price'), b('builtin'), t('remark')],
  },
  {
    // 施工工费模板：整张表（分项 + 取费 + 税金 + 条款）作为一个实体存 JSON 列，
    // 因为取费基数、条款只对整张表成立，拆成行会丢失它们之间的关系。
    name: 'quoteTemplates',
    resource: 'quote-templates',
    tier: 'T1',
    indexes: [['name'], ['kind']],
    cols: [t('name'), t('kind'), t('company'), j('lines'), j('fees'), r('taxRate'), j('terms'), t('remark'), b('builtin')],
  },
  {
    name: 'issues',
    resource: 'issues',
    tier: 'T3',
    indexes: [['projectId'], ['status'], ['priority'], ['foundAt'], ['ownerId'], ['updatedAt'], ['dueDate']],
    cols: [
      t('title'), t('projectId'), t('finderId'), t('ownerId'), t('priority'), t('status'), t('foundAt'),
      t('description'), t('solution'), t('solvedAt'), j('photoIds'), j('attachmentIds'), t('taskId'),
      t('category'), t('dueDate'), t('closedAt'), t('verifierId'), t('verifyResult'), r('rectifyCost'),
    ],
  },
  {
    name: 'changes',
    resource: 'changes',
    tier: 'T3',
    indexes: [['projectId'], ['type'], ['status'], ['date']],
    cols: [
      t('projectId'), t('type'), t('title'), t('before'), t('after'), t('reason'),
      r('amountImpact'), i('daysImpact'), t('applicantId'), t('approver'), t('status'),
      t('date'), j('attachmentIds'), t('bomItemId'), i('qtyDelta'), i('baseQty'),
    ],
  },
  {
    name: 'acceptances',
    resource: 'acceptances',
    tier: 'T3',
    indexes: [['projectId'], ['type'], ['result'], ['date']],
    cols: [
      t('projectId'), t('type'), t('date'), j('memberIds'), t('result'),
      t('bomItemId'), i('pointQty'), j('rectifications'), t('opinion'), j('photoIds'), j('attachmentIds'),
    ],
  },
  {
    name: 'tickets',
    resource: 'tickets',
    tier: 'T3',
    indexes: [['code'], ['projectId'], ['status'], ['reportedAt'], ['handlerId']],
    cols: [
      t('code'), t('projectId'), t('contactId'), t('customerName'), t('problem'), t('deviceId'),
      t('handlerId'), t('handleAt'), t('result'), t('materials'), r('cost'), t('status'),
      t('reportedAt'), j('attachmentIds'), t('replacementId'), t('verification'), j('serviceLog'),
    ],
  },
  {
    name: 'costs',
    resource: 'costs',
    tier: 'T3',
    indexes: [['projectId'], ['category'], ['date'], ['sourceId']],
    cols: [
      t('projectId'), t('category'), r('amount'), t('date'), t('title'), t('remark'),
      t('sourceId'), t('sourceType'), t('origin'), t('relatedId'),
    ],
  },
  {
    name: 'progressLogs',
    resource: 'progress-logs',
    tier: 'T3',
    indexes: [['projectId'], ['at']],
    cols: [
      t('projectId'), r('autoValue'), r('manualValue'), t('reason'), t('operatorId'), t('operatorName'), t('at'),
    ],
  },
  {
    name: 'risks',
    resource: 'risks',
    tier: 'T3',
    indexes: [['projectId'], ['level'], ['status'], ['dueDate']],
    cols: [
      t('projectId'), t('title'), t('category'), t('level'), t('status'), t('ownerId'),
      t('foundAt'), t('measure'), t('dueDate'), t('closedAt'), t('description'),
    ],
  },
  {
    name: 'materials',
    resource: 'materials',
    tier: 'T3',
    indexes: [['code'], ['name'], ['category'], ['supplierId'], ['projectId'], ['updatedAt']],
    cols: [
      t('code'), t('name'), t('category'), t('spec'), t('unit'), t('brand'), t('supplierId'),
      r('stock'), r('safeStock'), r('unitPrice'), t('projectId'), r('planQty'), t('location'), t('remark'),
      t('barcode'), t('auxUnit'), r('refPrice'), t('imageId'), r('enabled'),
    ],
  },
  {
    name: 'stockTx',
    resource: 'stock-tx',
    tier: 'T3',
    indexes: [['materialId'], ['type'], ['projectId'], ['date'], ['materialId', 'date']],
    cols: [
      t('materialId'), t('type'), r('quantity'), r('unitPrice'), t('toWhere'), t('fromWhere'), t('projectId'),
      t('employeeId'), t('employeeName'), t('supplierId'), t('purchaseOrderId'), t('purchaseItemId'),
      t('docId'), t('docCode'), t('origin'),
      t('date'), t('operator'), t('remark'),
    ],
  },
  {
    name: 'stockDocs',
    resource: 'stock-docs',
    tier: 'T3',
    indexes: [['code'], ['kind'], ['sourceId'], ['projectId'], ['employeeId'], ['date'], ['supplierId']],
    cols: [
      t('code'), t('kind'), t('txType'), t('sourceType'), t('sourceId'), t('sourceCode'),
      t('supplierId'), t('supplierName'), t('projectId'), t('employeeId'), t('employeeName'),
      t('taskId'), t('taskName'), t('purpose'), t('toWhere'), t('fromWhere'), t('date'), t('operator'),
      r('amount'), t('remark'), j('lines'), t('voidedAt'), t('voidedBy'), t('voidReason'),
    ],
  },
  {
    name: 'materialBarcodes',
    resource: 'material-barcodes',
    tier: 'T3',
    indexes: [['code'], ['materialId'], ['kind']],
    cols: [t('materialId'), t('code'), t('kind'), r('qtyPerCode'), t('deviceId'), t('remark')],
  },
  {
    name: 'supplierPayments',
    resource: 'supplier-payments',
    tier: 'T3',
    indexes: [['supplierId'], ['orderId'], ['projectId'], ['payDate']],
    cols: [
      t('supplierId'), t('supplierName'), t('orderId'), t('orderCode'), t('projectId'),
      r('amount'), t('payDate'), t('method'), t('voucherId'), t('operator'), t('remark'),
    ],
  },
  {
    name: 'devices',
    resource: 'devices',
    tier: 'T3',
    indexes: [['code'], ['name'], ['projectId'], ['status'], ['ip'], ['serial'], ['updatedAt']],
    cols: [
      t('code'), t('name'), t('brand'), t('model'), t('serial'), t('stockLocation'), t('lastStockDoc'), t('mac'), t('ip'), t('projectId'),
      t('location'), t('installDate'), t('installerId'), t('status'), t('warrantyUntil'), r('price'),
      t('category'), t('remark'), t('arrivedAt'), t('configuredAt'), t('debuggedAt'), t('acceptedAt'),
      t('system'), t('bomItemId'), t('supplierId'), t('orderId'), t('macAddress'), t('materialId'),
    ],
  },
  {
    name: 'tools',
    resource: 'tools',
    tier: 'T3',
    indexes: [['code'], ['name'], ['status'], ['keeperId'], ['updatedAt']],
    cols: [
      t('code'), t('name'), t('brand'), t('model'), t('category'), t('purchaseDate'), r('price'),
      t('status'), t('keeperId'), t('location'), t('remark'),
    ],
  },

  // ---------- T4 执行记录（7） ----------
  {
    name: 'reports',
    resource: 'reports',
    tier: 'T4',
    indexes: [['projectId'], ['employeeId'], ['date'], ['updatedAt'], ['projectId', 'date']],
    cols: [
      t('projectId'), t('employeeId'), t('date'), t('location'), t('content'), j('taskIds'),
      t('startTime'), t('endTime'), r('hours'), t('problems'), t('planTomorrow'), j('photoIds'), t('weather'),
    ],
  },
  {
    name: 'workQty',
    resource: 'work-qty',
    tier: 'T4',
    indexes: [['projectId'], ['reportId'], ['employeeId'], ['date'], ['bomItemId'], ['projectId', 'date']],
    cols: [
      t('projectId'), t('reportId'), t('employeeId'), t('date'), t('bomItemId'),
      t('target'), t('unit'), r('quantity'), t('taskId'), t('location'), t('remark'),
    ],
  },
  {
    name: 'workRecords',
    resource: 'work-records',
    tier: 'T4',
    indexes: [['projectId'], ['type'], ['date']],
    cols: [
      t('projectId'), t('type'), t('title'), t('date'), t('location'), j('memberIds'),
      t('content'), t('conclusion'), j('photoIds'), j('attachmentIds'),
    ],
  },
  {
    name: 'payments',
    resource: 'payments',
    tier: 'T4',
    indexes: [['contractId'], ['projectId'], ['kind'], ['planDate'], ['receivedAt']],
    cols: [
      t('contractId'), t('projectId'), t('kind'), r('amount'), r('received'), t('planDate'),
      t('receivedAt'), j('receipts'), t('invoiceNo'), t('remark'),
    ],
  },
  {
    name: 'settlements',
    resource: 'settlements',
    tier: 'T4',
    indexes: [['projectId'], ['type'], ['status'], ['date']],
    cols: [
      t('projectId'), t('type'), t('counterparty'), t('period'), r('submittedAmount'),
      r('approvedAmount'), t('status'), t('date'), t('remark'), t('acceptanceId'), t('bomItemId'), i('pointQty'), r('pointPrice'),
    ],
  },
  {
    name: 'subcontractors',
    resource: 'subcontractors',
    tier: 'T4',
    indexes: [['projectId'], ['kind'], ['status'], ['name']],
    cols: [
      t('name'), t('kind'), t('trade'), t('contact'), t('phone'), t('projectId'),
      t('settleMode'), r('unitPrice'), r('contractAmount'), t('startDate'), t('status'), t('remark'),
    ],
  },
  {
    name: 'laborEntries',
    resource: 'labor-entries',
    tier: 'T4',
    indexes: [['subcontractorId'], ['projectId'], ['type'], ['date']],
    cols: [
      t('subcontractorId'), t('projectId'), t('type'), t('date'), r('amount'),
      // 工日数：日结工按「工日 × 单价」算金额，金额仍落 amount，days 只作溯源与出勤统计
      r('days'),
      t('method'), t('progress'), t('voucher'), t('voucherFileId'), t('voucherName'), t('remark'),
      // 作废不是删除：原单保留，标人、标时间、标原因，成本另行走冲销（95+ 方案 C3）
      t('voidedAt'), t('voidedBy'), t('voidReason'),
    ],
  },
  {
    name: 'photos',
    resource: 'photos',
    tier: 'T4',
    indexes: [['projectId'], ['category'], ['date'], ['employeeId'], ['fileId']],
    cols: [
      t('projectId'), t('name'), t('category'), t('fileId'), t('date'), t('employeeId'),
      t('taskId'), r('size'), t('remark'),
      r('latitude'), r('longitude'), r('accuracy'),
    ],
  },
  {
    name: 'checkins',
    resource: 'checkins',
    tier: 'T4',
    indexes: [['employeeId'], ['kind'], ['date'], ['projectId'], ['at']],
    cols: [
      t('employeeId'), t('kind'), t('projectId'), t('date'), t('at'), r('latitude'),
      r('longitude'), r('accuracy'), t('address'), t('photoId'), t('remark'), t('device'),
    ],
  },
  {
    name: 'docs',
    resource: 'docs',
    tier: 'T4',
    indexes: [['projectId'], ['category'], ['uploadedAt'], ['name']],
    cols: [
      t('projectId'), t('name'), t('category'), t('fileId'), r('size'), t('mime'),
      t('uploadedBy'), t('uploadedAt'), t('version'), t('remark'),
    ],
  },
  {
    name: 'toolLoans',
    resource: 'tool-loans',
    tier: 'T4',
    indexes: [['toolId'], ['employeeId'], ['projectId'], ['status'], ['borrowAt'], ['expectReturnAt']],
    cols: [
      t('toolId'), t('employeeId'), t('projectId'), t('borrowAt'), t('expectReturnAt'),
      t('actualReturnAt'), t('status'), t('remark'),
    ],
  },

  // ---------- T5 文件与审计（2） ----------
  {
    name: 'blobs',
    resource: 'blobs',
    tier: 'T5',
    indexes: [['name'], ['createdAt'], ['sha256']],
    cols: [t('name'), t('mime'), r('size'), t('sha256'), t('path')],
  },
  {
    name: 'auditLogs',
    resource: 'audit-logs',
    tier: 'T5',
    skipByDefault: true,
    indexes: [['entity'], ['entityId'], ['at']],
    cols: [t('entity'), t('entityId'), t('action'), t('before'), t('after'), t('operatorId'), t('operatorName'), t('at')],
  },
  /* ---------- 运维中心（并入自「运维杂记」） ---------- */
  {
    name: 'opsIpRecords',
    resource: 'ops-ip-records',
    tier: 'T3',
    indexes: [['projectId'], ['ip'], ['status'], ['vlan']],
    cols: [
      t('projectId'), t('ip'), t('deviceName'), t('assetNo'), t('owner'), t('vlan'), t('subnet'),
      t('deviceType'), t('status'), t('applyDate'), t('mac'), t('gateway'), t('switchName'),
      t('switchPort'), t('secret'), t('remark'),
    ],
  },
  {
    name: 'opsCredentials',
    resource: 'ops-credentials',
    tier: 'T3',
    indexes: [['projectId'], ['category'], ['deviceName']],
    cols: [t('projectId'), t('deviceName'), t('category'), t('address'), t('username'), t('secret'), t('note'), t('rotatedAt')],
  },
  {
    name: 'opsNotes',
    resource: 'ops-notes',
    tier: 'T3',
    indexes: [['projectId'], ['pinned']],
    cols: [t('projectId'), t('title'), t('content'), t('color'), b('pinned'), b('desktopPin')],
  },
  {
    name: 'opsDrawings',
    resource: 'ops-drawings',
    tier: 'T3',
    indexes: [['projectId'], ['name']],
    cols: [
      t('projectId'), t('name'), t('fileId'), t('fileName'), t('fileKind'), i('pageCount'),
      t('unit'), r('unitFactor'), i('width'), i('height'),
      r('scalePx'), r('scaleM'), r('wastePercent'), r('boxMeters'), t('note'),
    ],
  },
  {
    name: 'opsDrawingPaths',
    resource: 'ops-drawing-paths',
    tier: 'T3',
    indexes: [['drawingId'], ['kind']],
    cols: [t('drawingId'), i('page'), t('kind'), t('name'), j('points'), t('color'), r('lengthPx'), r('lengthM')],
  },
  {
    name: 'opsDrawingSymbols',
    resource: 'ops-drawing-symbols',
    tier: 'T3',
    indexes: [['drawingId'], ['system'], ['code']],
    cols: [t('drawingId'), i('page'), t('system'), t('code'), t('name'), r('x'), r('y'), r('rotation'), t('remark')],
  },
]

export const TABLE_BY_NAME = new Map(TABLES.map((d) => [d.name, d]))
export const TABLE_BY_RESOURCE = new Map(TABLES.map((d) => [d.resource, d]))

/** 迁移分层的表顺序（架构设计 6.4） */
export function tablesByTier(): TableDef[] {
  const order: Array<TableDef['tier']> = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5']
  return order.flatMap((tier) => TABLES.filter((d) => d.tier === tier))
}

/** employees / contacts 的多值索引投影表（架构设计 4.5） */
export const MULTIVALUE_TABLES = [
  { table: 'employees', field: 'projectIds' },
  { table: 'contacts', field: 'projectIds' },
] as const

export const SYSTEM_TABLES = ['_migration_checkpoint', '_migration_report', '_idempotency'] as const