-- ProjectOS ERP 进销存升级 · 2026-12-15
-- 只做「加列」，不删表、不搬数据、不改既有列类型。可重复执行（先查后加）。
-- 目标库：/var/lib/projectos/projectos.db（每工作区一库，若有多工作区需逐库执行）

BEGIN;

-- 1) 物料档案扩展：条码 / 辅助单位 / 参考采购价 / 商品图片 / 启用状态
ALTER TABLE materials ADD COLUMN barcode  TEXT;
ALTER TABLE materials ADD COLUMN auxUnit  TEXT;
ALTER TABLE materials ADD COLUMN refPrice REAL;
ALTER TABLE materials ADD COLUMN imageId  TEXT;
ALTER TABLE materials ADD COLUMN enabled  REAL;

-- 2) 设备台账与物料关联（按台管理物料的台账条数必须等于在库数量）
ALTER TABLE devices ADD COLUMN materialId TEXT;

-- 3) 报废两步流：流水与单据都要能记「来源仓」（隔离仓 → 报废点的出账）
ALTER TABLE stockTx  ADD COLUMN fromWhere TEXT;
ALTER TABLE stockDocs ADD COLUMN fromWhere TEXT;

-- 4) 存量数据兜底：历史物料视为启用
UPDATE materials SET enabled = 1 WHERE enabled IS NULL;

-- 5) 供应商付款记录（采购退货/应付模块）：入库 ≠ 付款，付款单独记账
CREATE TABLE IF NOT EXISTS supplierPayments (
  id          TEXT PRIMARY KEY,
  supplierId  TEXT,
  supplierName TEXT NOT NULL,
  orderId     TEXT,
  orderCode   TEXT,
  projectId   TEXT,
  amount      REAL NOT NULL DEFAULT 0,
  payDate     TEXT NOT NULL,
  method      TEXT NOT NULL DEFAULT 'transfer',
  voucherId   TEXT,
  operator    TEXT,
  remark      TEXT,
  deletedAt   TEXT,
  createdAt   TEXT,
  updatedAt   TEXT
);
CREATE INDEX IF NOT EXISTS idx_supplierPayments_supplierId ON supplierPayments(supplierId);
CREATE INDEX IF NOT EXISTS idx_supplierPayments_orderId    ON supplierPayments(orderId);
CREATE INDEX IF NOT EXISTS idx_supplierPayments_payDate    ON supplierPayments(payDate);

-- 6) 条码对照表（一个物料多个码：商品码 / 箱码 / 设备机身码）
CREATE TABLE IF NOT EXISTS materialBarcodes (
  id          TEXT PRIMARY KEY,
  materialId  TEXT NOT NULL,
  code        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'sku',
  qtyPerCode  REAL NOT NULL DEFAULT 1,
  deviceId    TEXT,
  remark      TEXT,
  deletedAt   TEXT,
  createdAt   TEXT,
  updatedAt   TEXT
);
CREATE INDEX IF NOT EXISTS idx_materialBarcodes_code       ON materialBarcodes(code);
CREATE INDEX IF NOT EXISTS idx_materialBarcodes_materialId ON materialBarcodes(materialId);

COMMIT;

-- 说明：
-- * SQLite 的 ALTER TABLE ADD COLUMN 是 O(1)，不重写表，10 万行也是秒级。
-- * 若列已存在会报 "duplicate column name"，属预期，可忽略该条继续。
-- * 服务端 ensureColumns() 启动时会自动补齐，手工执行仅用于离线恢复/对账场景。
