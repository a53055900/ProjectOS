import { apiPost } from '@/data/remote'
import dayjs from 'dayjs'
import { db } from '@/database'
import { createRepository } from './base'
import { materialService } from './materialService'
import { dispatch } from '@/automation/engine'
import { n2, TODAY } from '@/utils'
import type {
  PurchaseOrder,
  PurchaseOrderItem,
  StockDoc,
  StockDocKind,
  StockDocLine,
  StockTransaction,
  StockTxType,
} from '@/models'

const docRepo = createRepository<StockDoc>(db.stockDocs, 'sdc')
const orderRepo = createRepository<PurchaseOrder>(db.orders, 'po')
const itemRepo = createRepository<PurchaseOrderItem>(db.orderItems, 'poi')

/** 新建单据的入参（单号与金额由服务生成） */
export type StockDocDraft = Omit<StockDoc, 'id' | 'createdAt' | 'updatedAt' | 'code' | 'amount'>

const KIND_PREFIX: Record<StockDocKind, string> = { in: 'RK', out: 'CK', transfer: 'DB', request: 'SQ' }

/**
 * 库存单据（入库单 / 出库单）
 *
 * 设计要点：库存变动不再允许「裸流水」，一律先落一张单据，再由单据明细生成流水，
 * 因此任意一条流水都能反查到：哪张单据 → 来源采购单 / 供应商 / 领用人 / 项目 / 用途。
 */
export const stockDocService = {
  ...docRepo,

  async list(): Promise<StockDoc[]> {
    const all = await docRepo.list()
    return all.sort((a, b) => (b.date + b.code).localeCompare(a.date + a.code))
  },

  /** 单据号：RK-20261211-01 / CK-20261211-01，按当天顺序递增 */
  async nextCode(kind: StockDocKind): Promise<string> {
    const prefix = `${KIND_PREFIX[kind]}-${dayjs().format('YYYYMMDD')}-`
    const all = await docRepo.list()
    const used = all
      .map((d) => d.code ?? '')
      .filter((c) => c.startsWith(prefix))
      .map((c) => Number(c.slice(prefix.length)) || 0)
    const seq = (used.length ? Math.max(...used) : 0) + 1
    return `${prefix}${String(seq).padStart(2, '0')}`
  },

  /** 预览下一张单据号（表单上先给用户看） */
  async peekCode(kind: StockDocKind): Promise<string> {
    return this.nextCode(kind)
  },

  /** 建单：写单据头 → 生成流水 → 回写采购到货量，返回单据 */
  async create(draft: StockDocDraft): Promise<StockDoc> {
    const lines = draft.lines
    if(lines.some(l=>!l.materialId || !Number.isFinite(l.quantity) || l.quantity<=0)) throw new Error('请核对每一行物料和数量')
    if (!lines.length) throw new Error('单据至少需要一条有效明细')
    if (docRepo.source.mode !== 'local') return apiPost<StockDoc>('/stock-docs/post', {...draft,lines})
    return db.transaction('rw',db.tables,async()=>this.postLocal({...draft,lines}))
  },
  async postLocal(draft: StockDocDraft):Promise<StockDoc> {
    const lines=draft.lines
    const code = await this.nextCode(draft.kind)
    const amount = n2(lines.reduce((a, l) => a + l.quantity * l.unitPrice, 0))
    const doc = await docRepo.create({ ...draft, lines, code, amount })

    /**
     * 材料申请单只是「需求」，确认出库之前不能动库存 —— 所以申请单不生成任何流水。
     * 真正的数量变动发生在仓库按申请实发时（那时才建 CK 出库单）。
     */
    if (draft.kind === 'request') return doc

    for (const line of lines) {
      await materialService.addTx({
        materialId: line.materialId,
        type: draft.txType,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        toWhere: draft.toWhere,
        fromWhere: draft.fromWhere,
        projectId: draft.projectId,
        employeeId: draft.employeeId,
        employeeName: draft.employeeName,
        supplierId: draft.supplierId,
        purchaseOrderId: draft.sourceType === 'purchase' ? draft.sourceId : undefined,
        purchaseItemId: line.purchaseItemId,
        docId: doc.id,
        docCode: code,
        origin: 'doc',
        date: draft.date,
        operator: draft.operator || '系统',
        remark: draft.remark,
      })
    }

    // 采购导入：回写明细到货量与采购单状态
    if (draft.sourceType === 'purchase' && draft.sourceId) {
      await this.applyReceived(draft.sourceId, lines)
    }
    return doc
  },

  /**
   * 只写单据头、不生成流水（盘点单等需要自己控制流水方向的场景用）。
   * 调用方负责补齐流水与 docId 关联，保证「单据—流水」不脱节。
   */
  async createHeader(
    draft: Omit<StockDoc, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<StockDoc> {
    const lines = draft.lines
    if(lines.some(l=>!l.materialId || !Number.isFinite(l.quantity) || l.quantity<=0)) throw new Error('请核对每一行物料和数量')
    if (!lines.length) throw new Error('单据至少需要一条有效明细')
    return docRepo.create({ ...draft, lines })
  },

  /** 采购到货回写：明细 receivedQty 累加 → 采购单状态（部分到货 / 已到货） */
  async applyReceived(orderId: string, lines: StockDocLine[]): Promise<void> {
    for (const line of lines) {
      if (!line.purchaseItemId) continue
      const it = await itemRepo.get(line.purchaseItemId)
      if (!it) continue
      const received = Math.min(it.quantity, n2((it.receivedQty ?? 0) + line.quantity))
      await itemRepo.update(it.id, { receivedQty: received })
    }
    const order = await orderRepo.get(orderId)
    if (!order) return
    const items = await db.orderItems.where('orderId').equals(orderId).toArray()
    const done = items.length > 0 && items.every((i) => (i.receivedQty ?? 0) >= i.quantity)
    const partial = items.some((i) => (i.receivedQty ?? 0) > 0)
    await orderRepo.update(orderId, { status: done ? 'received' : partial ? 'partial' : order.status })
    await dispatch({ type: 'bom:recalc', projectId: order.projectId })
    await dispatch({ type: 'project:recalc', projectId: order.projectId })
  },

  /**
   * 补挂单据：把早期没有单据的流水归到一张历史单据下（库存不再变动）
   * 返回新建的单据
   */
  async attachLegacy(txs: StockTransaction[], meta: { operator?: string; remark?: string }): Promise<StockDoc> {
    const first = txs[0]
    if (!first) throw new Error('没有需要补挂的流水')
    const kind: StockDocKind = first.type === 'in' || first.type === 'return' ? 'in' : 'out'
    const code = await this.nextCode(kind)
    const lines: StockDocLine[] = txs.map((t) => ({
      materialId: t.materialId,
      materialName: t.remark && t.remark.length < 40 ? t.remark : '历史物料',
      quantity: t.quantity,
      unitPrice: t.unitPrice,
    }))
    const doc = await docRepo.create({
      code,
      kind,
      txType: first.type,
      sourceType: 'legacy',
      projectId: first.projectId,
      employeeId: first.employeeId,
      employeeName: first.employeeName,
      supplierId: first.supplierId,
      toWhere: first.toWhere,
      date: first.date || TODAY(),
      operator: meta.operator || first.operator || '历史补录',
      amount: n2(lines.reduce((a, l) => a + l.quantity * l.unitPrice, 0)),
      remark: meta.remark || '历史流水补挂单据',
      lines,
    })
    for (const t of txs) {
      await db.stockTx.update(t.id, { docId: doc.id, docCode: code, origin: 'doc' })
    }
    return doc
  },

  /**
   * 作废单据：不删除原单据（账要留痕），而是按明细生成反向流水把库存冲平。
   * 例：入库 5 台 → 作废时生成 -5 的 out 流水，origin='void'，remark 标注作废单号。
   */
  async voidDoc(docId: string, meta: { operator?: string; reason?: string } = {}): Promise<StockDoc> {
    if (docRepo.source.mode !== 'local') return apiPost<StockDoc>('/stock-docs/void',{id:docId,...meta})
    return db.transaction('rw',db.tables,async()=>this.voidLocal(docId,meta))
  },
  async voidLocal(docId:string,meta:{operator?:string;reason?:string}):Promise<StockDoc>{
    const doc = await docRepo.get(docId)
    if (!doc) throw new Error('单据不存在')
    if (doc.voidedAt) throw new Error('该单据已作废，无需重复操作')
    // 申请单没有产生过库存流水，作废只需标记状态，否则会凭空生出一批反向流水
    if (doc.kind === 'request') {
      await docRepo.update(doc.id, {
        voidedAt: new Date().toISOString(),
        voidedBy: meta.operator || doc.operator,
        voidReason: meta.reason || '申请作废',
      })
      return (await docRepo.get(doc.id)) ?? doc
    }
    const reverseType: StockTxType =
      doc.kind === 'transfer' ? 'transfer' : doc.txType === 'in' ? 'out' : doc.txType === 'return' ? 'out' : doc.kind === 'out' ? 'return' : 'out'
    // 报废出账（隔离仓 → SCRAP）的冲销不能走 return/out：那会落到大库。
    // 正确姿势是反向「入库」，把货退回原隔离仓（toWhere 用原来源仓）。
    const projectWh = `PROJ:${doc.projectId}`
    const transferFrom = doc.fromWhere || (doc.toWhere === projectWh ? 'MAIN' : projectWh)
    const fromQuarantine = doc.fromWhere && doc.txType === 'out'
    for (const line of doc.lines) {
      await materialService.addTx({
        materialId: line.materialId,
        type: fromQuarantine ? 'in' : reverseType,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        projectId: doc.projectId,
        employeeId: doc.employeeId,
        employeeName: doc.employeeName,
        supplierId: doc.supplierId,
        toWhere: doc.kind==='transfer' ? transferFrom : fromQuarantine ? doc.fromWhere : doc.toWhere,
        fromWhere: doc.kind==='transfer' ? doc.toWhere : fromQuarantine ? doc.toWhere : undefined,
        docId: doc.id,
        docCode: doc.code,
        origin: 'void',
        date: TODAY(),
        operator: meta.operator || doc.operator,
        remark: `作废 ${doc.code}${meta.reason ? '：' + meta.reason : ''}`,
      })
    }
    await docRepo.update(doc.id, {
      voidedAt: new Date().toISOString(),
      voidedBy: meta.operator || doc.operator,
      voidReason: meta.reason || '作废冲账',
    })
    // update 的返回体不保证是完整实体，回读一次再交给 UI
    return (await docRepo.get(doc.id)) ?? doc
  },

  /** 某物料的来源单据（去重） */
  async docsOfMaterial(materialId: string): Promise<StockDoc[]> {
    const [docs, txs] = await Promise.all([docRepo.list(), db.stockTx.where('materialId').equals(materialId).toArray()])
    const ids = new Set(txs.map((t) => t.docId).filter(Boolean) as string[])
    return docs.filter((d) => ids.has(d.id))
  },
}

export type { StockDoc, StockDocLine, StockTxType }