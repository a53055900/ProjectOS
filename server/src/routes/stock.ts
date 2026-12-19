import { unreported } from './issued.js'
import type { FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import { entityToRow, rowToEntity, defOf } from "../db/serialize.js";
import { workerAccessFor } from "../auth/permissions.js";
import type {
  StockDoc,
  StockDocLine,
  StockTransaction,
  Material,
  PurchaseOrderItem,
  PurchaseOrder,
} from "../../../src/models/index.js";

type DB = Database.Database;
type Draft = StockDoc & { deviceIds?: string[]; reason?: string };
const round = (v: number) => Math.round(v * 100) / 100;
const uid = () => randomUUID();
const now = () => new Date().toISOString();
/** 收货允许超收的百分比（默认 5，0–50 之间；0 = 严格按订单数量） */
const RECEIVE_TOLERANCE_PERCENT = (() => {
  const raw = Number(process.env.RECEIVE_TOLERANCE_PERCENT ?? 5)
  return Number.isFinite(raw) && raw >= 0 && raw <= 50 ? raw : 5
})();
function ensure(ok: unknown, message: string): asserts ok {
  if (!ok)
    throw Object.assign(new Error(message), {
      statusCode: 409,
      code: "POSTING_REJECTED",
    });
}
function read<T>(db: DB, name: string, id: string) {
  const row = db
    .prepare(`SELECT * FROM ${name} WHERE id=? AND deletedAt IS NULL`)
    .get(id || "") as Record<string, unknown>;
  ensure(row, "记录不存在，请刷新后重试");
  return rowToEntity(defOf(name)!, row) as T;
}
function add(db: DB, name: string, value: Record<string, unknown>) {
  const row = entityToRow(defOf(name)!, value);
  const keys = Object.keys(row);
  db.prepare(
    `INSERT INTO ${name} (${keys.map((k) => '"' + k + '"')}) VALUES (${keys.map((k) => "@" + k)})`,
  ).run(row);
}
const inside = (w: string) =>
  ["MAIN", "DAMAGED", "REPAIR"].includes(w) || w.startsWith("PROJ:");
function path(
  tx: Pick<StockTransaction, "type" | "toWhere" | "fromWhere" | "projectId">,
) {
  const project = tx.projectId ? "PROJ:" + tx.projectId : "";
  const to = tx.toWhere || "";
  const from =
    tx.fromWhere ||
    (tx.type === "in"
      ? "SUPPLIER"
      : tx.type === "transfer" && to.startsWith("PROJ:")
        ? "MAIN"
        : project || "MAIN");
  return { from, to };
}
function available(db: DB, id: string, warehouse: string) {
  const txs = db
    .prepare(
      "SELECT type, projectId,fromWhere,toWhere,quantity FROM stockTx WHERE materialId=? AND deletedAt IS NULL",
    )
    .all(id) as StockTransaction[];
  return round(
    txs.reduce((s, t) => {
      if (!t.toWhere) return s;
      const r = path(t);
      return (
        s +
        (r.to === warehouse ? t.quantity : 0) -
        (r.from === warehouse ? t.quantity : 0)
      );
    }, 0),
  );
}
function receiveOrder(db: DB, d: Draft, l: StockDocLine, sign: number) {
  const o = read<PurchaseOrder>(db, "orders", d.sourceId!);
  const it = read<PurchaseOrderItem>(db, "orderItems", l.purchaseItemId!);
  ensure(
    it.orderId === o.id &&
      it.materialId === l.materialId &&
      !["canceled", "draft", "pending"].includes(o.status) && (!o.pointSource || (o.projectId===d.projectId && it.bomItemId===o.pointSource)),
    "请核对采购单、物料和订单状态",
  );
  if (sign > 0) {
    const mat = read<Material>(db, "materials", it.materialId!);
    const clean = (v?: string) => v?.replace(/\s/g, "").toLowerCase();
    for (const k of ["name", "spec", "unit"] as const)
      ensure(
        !clean(it[k]) || !clean(mat[k]) || clean(it[k]) === clean(mat[k]),
        "采购名称、型号或单位与物料不符，请核对原订单",
      );
    ensure(
      it.unitPrice == null || it.unitPrice === l.unitPrice,
      "采购价格有变动，请刷新订单",
    );
  }
  if(sign<0&&it.bomItemId)ensure(!db.prepare('SELECT id FROM workQty WHERE bomItemId=? AND deletedAt IS NULL UNION SELECT id FROM acceptances WHERE bomItemId=? AND deletedAt IS NULL').get(it.bomItemId,it.bomItemId),'已关联报工或验收，无法撤销到货')
  const qty = round((it.receivedQty || 0) + sign * l.quantity);
  /**
   * 收货容差：供应商实际发货经常比订单多几件（整箱/整袋），硬卡「不能超一分」
   * 会让仓库在门口改成少收货、账实不符。默认允许超 5%，可用
   * RECEIVE_TOLERANCE_PERCENT 调整（0 表示严格按订单）。
   */
  const maxQty = round(it.quantity * (1 + RECEIVE_TOLERANCE_PERCENT / 100));
  ensure(
    qty >= 0 && qty <= maxQty,
    `到货数量超出容差：订 ${it.quantity}${it.unit || ""}，含 ${RECEIVE_TOLERANCE_PERCENT}% 容差最多可收 ${maxQty}，本次实收后为 ${qty}`,
  );
  db.prepare("UPDATE orderItems SET receivedQty=?,updatedAt=? WHERE id=?").run(
    qty,
    now(),
    it.id,
  );
  const rows = db
    .prepare(
      "SELECT quantity,receivedQty FROM orderItems WHERE orderId=? AND deletedAt IS NULL",
    )
    .all(o.id) as PurchaseOrderItem[];
  const status = rows.every((i) => i.receivedQty >= i.quantity)
    ? "received"
    : rows.some((i) => i.receivedQty > 0)
      ? "partial"
      : "ordered";
  db.prepare("UPDATE orders SET status=?,updatedAt=? WHERE id=?").run(
    status,
    now(),
    o.id,
  );
}
function lineDevices(
  db: DB,
  m: Material,
  d: Draft,
  l: StockDocLine,
  from: string,
  to: string,
  reverse: boolean,
) {
  if (!["台", "套"].includes(m.unit)) return;
  ensure(
    Number.isInteger(l.quantity) && l.quantity <= 5000 && m.code?.trim(),
    "按台设备需要物料编码、整数数量，单次不超过 5000 台",
  );
  const serials = (l.serials || []).map((sn) => sn.trim().toUpperCase());
  ensure(
    !serials.length ||
      (serials.length === l.quantity &&
        new Set(serials).size === serials.length &&
        serials.every((sn) => sn && sn.length <= 128)),
    "厂家 SN 数量需与设备数量一致，不能重复",
  );
  if (reverse) {
    ensure(
      l.assets && l.assets.length === l.quantity,
      "原单没有逐台记录，请先核对实物",
    );
    for (const asset of l.assets) {
      const rec = db
        .prepare(
          "SELECT lastStockDoc,status FROM devices WHERE id=? AND materialId=?",
        )
        .get(asset.id, m.id) as
        { lastStockDoc: string; status: string } | undefined;
      ensure(
        rec?.lastStockDoc === d.id &&
          !["accepted", "installed", "debugging"].includes(rec.status),
        "设备已有后续操作，先核对或撤销下游单据",
      );
      db.prepare(
        "UPDATE devices SET stockLocation=?,projectId=?,status=?,lastStockDoc=?,deletedAt=?,updatedAt=? WHERE id=?",
      ).run(
        to,
        asset.project || null,
        asset.status,
        asset.previous || null,
        d.txType === "in" ? now() : null,
        now(),
        asset.id,
      );
    }
    return;
  }
  l.assets = [];
  l.serials = serials;
  if (d.txType === "in") {
    const used = new Set(
      (db.prepare("SELECT code FROM devices").all() as { code: string }[]).map(
        (i) => i.code,
      ),
    );
    let seq = 0;
    for (let i = 0; i < l.quantity; i++) {
      const sn = serials[i];
      if (sn)
        ensure(
          !db
            .prepare(
              "SELECT id FROM devices WHERE UPPER(TRIM(serial))=? AND deletedAt IS NULL",
            )
            .get(sn),
          "厂家 SN 已登记：" + sn,
        );
      let code: string;
      do {
        code = m.code + "-SN" + String(++seq).padStart(3, "0");
      } while (used.has(code));
      const id = uid();
      add(db, "devices", {
        id,
        materialId: m.id,
        serial: sn,
        code,
        name: m.name,
        model: m.spec,
        brand: m.brand,
        status: "stock",
        price: l.unitPrice,
        category: m.category,
        stockLocation: to,
        projectId: to.startsWith("PROJ:") ? to.slice(5) : undefined,
        lastStockDoc: d.id,
        remark: "入库单 " + d.id,
      });
      l.assets.push({ id, status: "stock" });
    }
    return;
  }
  const available = db
    .prepare(
      `SELECT id,serial,status,projectId,lastStockDoc FROM devices WHERE materialId=? AND deletedAt IS NULL AND status='stock' AND COALESCE(stockLocation,CASE WHEN COALESCE(projectId,'')='' THEN 'MAIN' ELSE 'PROJ:'||projectId END)=? ORDER BY code`,
    )
    .all(m.id, from) as {
    id: string;
    serial?: string;
    status: string;
    projectId?: string;
    lastStockDoc?: string;
  }[];
  const bySN = new Map<string, typeof available>();
  for (const row of available) {
    const key = row.serial?.trim().toUpperCase();
    if (key) bySN.set(key, [...(bySN.get(key) || []), row]);
  }
  const picked = serials.length
    ? serials.map((sn) => {
        const rows = bySN.get(sn);
        ensure(rows?.length === 1, `序列号 ${sn} 不在来源仓或不唯一`);
        return rows[0];
      })
    : available.filter((row) => !row.serial?.trim()).slice(0, l.quantity);
  ensure(
    picked.length === l.quantity,
    "请按来源仓实物填写厂家 SN，或核对未录 SN 的库存数量",
  );
  for (const row of picked) {
    l.assets.push({
      id: row.id,
      previous: row.lastStockDoc,
      status: row.status,
      project: row.projectId,
    });
    const status =
      to === "CONSUME" ? "arrived" : inside(to) ? "stock" : "scrapped";
    const pid = to.startsWith("PROJ:")
      ? to.slice(5)
      : to === "CONSUME"
        ? d.projectId
        : null;
    db.prepare(
      "UPDATE devices SET stockLocation=?,projectId=?,status=?,lastStockDoc=?,deletedAt=?,updatedAt=? WHERE id=?",
    ).run(
      to,
      pid || null,
      status,
      d.id,
      to === "SUPPLIER" ? now() : null,
      now(),
      row.id,
    );
  }
}
function postLine(
  db: DB,
  d: Draft,
  l: StockDocLine,
  reverse: boolean,
  original?: StockTransaction,
) {
  const m = read<Material>(db, "materials", l.materialId);
  ensure(
    Number.isFinite(l.quantity) &&
      l.quantity > 0 &&
      round(l.quantity) === l.quantity &&
      Number.isFinite(l.unitPrice) &&
      l.unitPrice >= 0,
    "数量或单价不正确",
  );
  if (d.kind === "request") return;
  if (d.sourceType === "purchase") receiveOrder(db, d, l, reverse ? -1 : 1);
  const orig = original ? path(original) : path({ ...d, type: d.txType });
  const { from, to } = reverse ? { from: orig.to, to: orig.from } : orig;
  ensure(from !== to && (inside(from) || inside(to)), "请检查仓库方向");
  if (from === "CONSUME" && d.projectId)
    ensure(unreported(db,d.projectId,m.id) >= l.quantity, "已用于施工报工，不能撤销该笔领用");
  if (inside(from))
    ensure(
      available(db, m.id, from) >= l.quantity,
      `${m.name} 来源仓库存不足，整单未入账`,
    );
  const delta = (Number(inside(to)) - Number(inside(from))) * l.quantity;
  const stock = round((m.stock || 0) + delta);
  ensure(stock >= 0, "库存不足，请先对账");
  const type =
    delta === 0
      ? "transfer"
      : delta > 0
        ? "in"
        : to === "CONSUME"
          ? "issue"
          : "out";
  if (!reverse && type === "issue") l.unitPrice = m.unitPrice ?? l.unitPrice;
  const avg =
    stock > 0 && d.txType === "in"
      ? round(
          ((m.stock || 0) * (m.unitPrice || 0) + delta * l.unitPrice) / stock,
        )
      : m.unitPrice || 0;
  ensure(avg >= 0, "请先核对库存成本");
  db.prepare(
    "UPDATE materials SET stock=?,unitPrice=?,updatedAt=? WHERE id=?",
  ).run(stock, avg, now(), m.id);
  const id = uid(),
    date = reverse
      ? new Date(Date.now() + 28800000).toISOString().slice(0, 10)
      : d.date;
  add(db, "stockTx", {
    id,
    docId: d.id,
    docCode: d.code,
    type,
    materialId: m.id,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    fromWhere: from,
    toWhere: to,
    projectId: d.projectId,
    employeeId: d.employeeId,
    employeeName: d.employeeName,
    supplierId: d.supplierId,
    purchaseOrderId: d.sourceType === "purchase" ? d.sourceId : undefined,
    purchaseItemId: l.purchaseItemId,
    origin: reverse ? "void" : "doc",
    date,
    operator: reverse ? d.voidedBy : d.operator,
    remark: reverse ? "作废 " + d.code : d.remark,
  });
  if (reverse) {
    db.prepare(
      "UPDATE costs SET deletedAt=?,updatedAt=? WHERE sourceType='stockTx' AND sourceId=? AND origin='auto'",
    ).run(now(), now(), original!.id);
  } else if (delta < 0 && to !== "SUPPLIER" && d.projectId) {
    add(db, "costs", {
      id: uid(),
      sourceType: "stockTx",
      sourceId: id,
      projectId: d.projectId,
      category: "material",
      date,
      origin: "auto",
      title: `材料${type === "issue" ? "领用" : "出库"}：${m.name} ${l.quantity}${m.unit}`,
      amount: round(l.quantity * l.unitPrice),
      remark: d.code,
    });
  }
  lineDevices(db, m, d, l, from, to, reverse);
}
export function postDocument(
  db: DB,
  body: Draft,
  reverse: boolean,
  key: string,
  user: string,
  allowPurchase = true,
) {
  const operation = reverse ? "void" : "post",
    pathKey = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return db
    .transaction(() => {
      const token = `stock:${user}:${operation}:${key}`;
      ensure(key, "缺少操作编号，请刷新");
      const cached = db
        .prepare("SELECT path,body FROM _idempotency WHERE key=?")
        .get(token) as { path: string; body: string } | undefined;
      if (cached) {
        ensure(cached.path === pathKey, "操作编号重复，请刷新后核对");
        return JSON.parse(cached.body) as Draft;
      }
      const d = reverse
        ? read<Draft>(db, "stockDocs", body.id)
        : {
            ...body,
            id: uid(),
            createdAt: now(),
            updatedAt: now(),
            voidedAt: undefined,
            voidedBy: undefined,
            voidReason: undefined,
          };
      ensure(!d.voidedAt, "单据已作废");
      ensure(
        d &&
          Array.isArray(d.lines) &&
          d.lines.length > 0 &&
          d.lines.length <= 500,
        "明细数量应为 1 至 500 行",
      );
      if (d.projectId) {
        const p = read<{ status: string }>(db, "projects", d.projectId);
        ensure(p.status !== "archived", "归档项目不可过账");
      }
      if (d.sourceType === "purchase" || d.toWhere === "SUPPLIER")
        ensure(allowPurchase, "请由采购权限人员确认");
      let originals: StockTransaction[] = [];
      if (reverse) {
        ensure(
          !d.code.startsWith("PD-") && d.sourceType !== "legacy",
          "历史单据或盘点请使用复盘调整",
        );
        ensure(
          !db
            .prepare(
              "SELECT id FROM stockDocs WHERE sourceId=? AND voidedAt IS NULL AND deletedAt IS NULL",
            )
            .get(d.id),
          "请先撤销关联单据",
        );
        originals = db
          .prepare(
            "SELECT * FROM stockTx WHERE docId=? AND deletedAt IS NULL AND origin='doc' ORDER BY rowid",
          )
          .all(d.id) as StockTransaction[];
        ensure(
          d.kind === "request" ||
            (originals.length === d.lines.length &&
              originals.every(
                (t, i) =>
                  t.materialId === d.lines[i].materialId &&
                  t.quantity === d.lines[i].quantity &&
                  t.toWhere,
              )),
          "原单据与流水不一致，请先核对",
        );
        d.voidedAt = now();
        d.voidedBy = user;
        d.voidReason = body.reason || "作废冲账";
        d.updatedAt = now();
      } else {
        const counting = d.purpose === "盘点调整";
        if (counting)
          ensure(
            d.kind === "out" &&
              d.sourceType === "manual" &&
              (d.toWhere === "MAIN" ||
                (d.projectId && d.toWhere === "PROJ:" + d.projectId)) &&
              new Set(d.lines.map((l) => l.materialId)).size === d.lines.length,
            "请检查盘点仓位和重复物料",
          );
        const prefix = counting
          ? "PD"
          : { in: "RK", out: "CK", transfer: "DB", request: "SQ" }[d.kind];
        ensure(
          typeof prefix === "string" && /^\d{4}-\d\d-\d\d$/.test(d.date),
          "请检查单据类型和日期",
        );
        const pre = prefix + "-" + d.date.replaceAll("-", "") + "-";
        const seq = db
          .prepare(
            "SELECT MAX(CAST(substr(code,?) AS INTEGER)) AS n FROM stockDocs WHERE code LIKE ?",
          )
          .get(pre.length + 1, pre + "%") as { n: number };
        d.code = pre + String((seq.n || 0) + 1).padStart(2, "0");
        d.operator = user;
        const proj = d.projectId ? "PROJ:" + d.projectId : "";
        if (d.kind === "in") {
          ensure(d.txType === "in", "入库类型不符");
          d.fromWhere = "SUPPLIER";
          d.toWhere = "MAIN";
        }
        if (d.kind === "transfer") {
          ensure(
            d.txType === "transfer" &&
              !!d.toWhere &&
              (["MAIN", "DAMAGED", "REPAIR"].includes(d.toWhere) ||
                d.toWhere === proj),
            "调拨目的仓不正确",
          );
          d.fromWhere = d.toWhere === proj ? "MAIN" : proj || "MAIN";
        }
        if (d.kind === "out" && !counting) {
          ensure(["out", "issue"].includes(d.txType), "请使用余料退回入口");
          if (d.txType === "issue") {
            ensure(proj, "请选择领用项目");
            d.fromWhere = proj;
            d.toWhere = "CONSUME";
          } else if (d.toWhere === "SCRAP") {
            ensure(
              ["DAMAGED", "REPAIR"].includes(d.fromWhere || ""),
              "仅从隔离仓报废",
            );
          } else {
            d.fromWhere = "MAIN";
            if (d.toWhere !== "SUPPLIER") d.toWhere = "LOSS";
          }
        }
        if (d.sourceType === "purchase")
          ensure(d.kind === "in", "采购入库方向不正确");
        if (d.sourceType === "request") {
          const req = read<Draft>(db, "stockDocs", d.sourceId!);
          ensure(
            req.kind === "request" &&
              req.projectId === d.projectId &&
              !req.voidedAt &&
              d.kind === "transfer" &&
              d.toWhere === proj,
            "请核对申请单",
          );
          const linked = db
            .prepare(
              "SELECT lines FROM stockDocs WHERE sourceId=? AND voidedAt IS NULL AND deletedAt IS NULL",
            )
            .all(req.id) as { lines: string }[];
          const used: StockDocLine[] = [
            ...d.lines,
            ...linked.flatMap((r) => JSON.parse(r.lines)),
          ];
          for (const l of d.lines) {
            const total = (lines: StockDocLine[]) =>
              round(
                lines.reduce(
                  (n, v) =>
                    v.materialId === l.materialId ? n + v.quantity : n,
                  0,
                ),
              );
            ensure(total(used) <= total(req.lines), "超出申请数量");
          }
        }
      }
      let postedLines = 0;
      d.lines.forEach((l, i) => {
        if (d.purpose !== "盘点调整")
          return postLine(db, d, l, reverse, originals[i]);
        const wh = d.toWhere!;
        ensure(
          typeof l.realQty === "number" &&
            l.realQty >= 0 &&
            round(l.realQty) === l.realQty,
          "实盘数不正确，请重新填写",
        );
        // 账面以服务端实时余额为准：前端本地镜像可能滞后（刚做完调拨/退料就盘点），
        // 用本地账面做乐观锁会把「账实一致」也判成冲突，盘点直接卡死。
        const book = available(db, l.materialId, wh);
        const diff = round(l.realQty - book);
        if (diff === 0) return;
        const mat = read<Material>(db, "materials", l.materialId);
        l.unitPrice = mat.unitPrice || 0;
        l.bookQty = book;
        l.quantity = Math.abs(diff);
        const row: Draft =
          diff > 0
            ? { ...d, kind: "in", txType: "in", fromWhere: "COUNT", toWhere: wh }
            : { ...d, kind: "out", txType: "out", fromWhere: wh, toWhere: "LOSS" };
        postLine(db, row, l, false);
        postedLines += 1;
      });
      // 盘点全部账实一致：不落单、不冲账，直接告诉前端「无需调整」
      if (d.purpose === "盘点调整" && !reverse && postedLines === 0) {
        return { ...d, code: "", lines: [], amount: 0 } as Draft;
      }
      if (reverse)
        db.prepare(
          "UPDATE stockDocs SET voidedAt=?,voidedBy=?,voidReason=?,updatedAt=? WHERE id=?",
        ).run(d.voidedAt, d.voidedBy, d.voidReason, d.updatedAt, d.id);
      else {
        d.amount = round(
          d.lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0),
        );
        if (d.purpose === "采购退货抵款") {
          const order = read<PurchaseOrder>(db, "orders", d.sourceId!);
          ensure(
            d.toWhere === "SUPPLIER" &&
              d.kind === "out" &&
              (order.supplierId
                ? order.supplierId === d.supplierId
                : !!order.supplierName &&
                  order.supplierName === d.supplierName),
            "核对原订单和供应商",
          );
          ensure(
            !["draft", "canceled"].includes(order.status),
            "采购单不是有效订单",
          );
          const bought = db
            .prepare(
              "SELECT materialId,receivedQty FROM orderItems WHERE orderId=? AND deletedAt IS NULL",
            )
            .all(order.id) as PurchaseOrderItem[];
          const returned = db
            .prepare(
              "SELECT lines FROM stockDocs WHERE sourceId=? AND toWhere='SUPPLIER' AND deletedAt IS NULL AND voidedAt IS NULL",
            )
            .all(order.id) as { lines: string }[];
          const all: StockDocLine[] = [
            ...d.lines,
            ...returned.flatMap((r) => JSON.parse(r.lines)),
          ];
          for (const l of d.lines) {
            const total = round(
              all.reduce(
                (n, v) => (v.materialId === l.materialId ? n + v.quantity : n),
                0,
              ),
            );
            const received = round(
              bought.reduce(
                (n, v) =>
                  v.materialId === l.materialId ? n + (v.receivedQty || 0) : n,
                0,
              ),
            );
            ensure(
              total <= received,
              "退货数量超过原采购单实收，请核对订单与物料",
            );
          }
          const prior = db
            .prepare(
              "SELECT COALESCE(SUM(amount),0) n FROM stockDocs WHERE sourceId=? AND purpose='采购退货抵款' AND deletedAt IS NULL AND voidedAt IS NULL",
            )
            .get(order.id) as { n: number };
          ensure(
            d.amount > 0 && round(prior.n + d.amount) <= order.amount,
            "请核对原订单可抵金额",
          );
        }
        add(db, "stockDocs", { ...d });
      }
      db.prepare(
        "INSERT INTO _idempotency (key,method,path,status,body,createdAt) VALUES (?,?,?,?,?,?)",
      ).run(token, "POST", pathKey, 200, JSON.stringify(d), now());
      return d;
    })
    .immediate();
}
export function registerStockRoutes(app: FastifyInstance) {
  for (const action of ["post", "void"])
    app.post<{ Body: Draft }>(`/api/v1/stock-docs/${action}`, async (req) => {
      const session = req.session!;
      const allow = (mod: string) =>
        session.role === "admin" ||
        workerAccessFor(session.permissions, mod) === "edit";
      ensure(allow("material"), "请由仓管过账");
      return postDocument(
        req.workspace!.db,
        req.body,
        action === "void",
        String(req.headers["idempotency-key"] || ""),
        session.username,
        allow("purchase"),
      );
    });
}
