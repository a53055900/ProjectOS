import { unreported } from "./issued.js";
import type { FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import { defOf, entityToRow, rowToEntity } from "../db/serialize.js";
import { workerAccessFor } from "../auth/permissions.js";
import type {
  BomItem,
  Device,
  ServiceTicket,
  ProjectChange,
  Settlement,
} from "../../../src/models/index.js";

type DB = Database.Database;
type Input = {
  projectId: string;
  bomItemId: string;
  id: string;
  action: string;
  reason: string;
  qty: number;
  expected: number;
  impact: number;
  price: number;
  customer: string;
  note: string;
  oldSN: string;
  newSN: string;
  cost: number;
  handlerId: string;
  materialId: string;
  supplier: string;
  location: string;
  date: string;
  version: string;
};
const valid = (n: number) =>
  Number.isFinite(n) &&
  n >= 0 &&
  Number.isSafeInteger(Math.round(n * 100)) &&
  Math.round(n * 100) / 100 === n;
const round = (n: number) => Math.round(n * 100) / 100;
function check(ok: unknown, msg: string): asserts ok {
  if (!ok)
    throw Object.assign(new Error(msg), {
      statusCode: 409,
      code: "HANDOFF_CONFLICT",
    });
}
function get<T>(db: DB, table: string, id: string): T {
  const row = db
    .prepare(`SELECT * FROM ${table} WHERE id=? AND deletedAt IS NULL`)
    .get(id || "") as Record<string, unknown>;
  check(row, "记录已变动，请刷新页面");
  return rowToEntity(defOf(table)!, row) as T;
}
function insert(db: DB, table: string, fields: Record<string, unknown>) {
  const id = randomUUID(),
    now = new Date().toISOString();
  const row = entityToRow(defOf(table)!, {
      id,
      createdAt: now,
      updatedAt: now,
      ...fields,
    }),
    keys = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${keys.map((k) => '"' + k + '"')}) VALUES (${keys.map((k) => "@" + k)})`,
  ).run(row);
  return id;
}
const paths = [
  "changes/propose",
  "changes/decide",
  "orders/points",
  "orders/decision",
  "work-qty/points",
  "acceptances/points",
  "settlements/submit-points",
  "settlements/review-points",
  "tickets/repair",
];
export function registerDeliveryRoutes(app: FastifyInstance) {
  for (const path of paths)
    app.post<{ Body: Input }>("/api/v1/" + path, async (req) => {
      const db = req.workspace!.db,
        session = req.session!,
        actor = session.username,
        employee = session.employeeId,
        body = req.body,
        now = new Date().toISOString(),
        date = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
      const permitted = (mod: string, edit = false) =>
        session.role === "admin" ||
        (edit
          ? workerAccessFor(session.permissions, mod) === "edit"
          : workerAccessFor(session.permissions, mod) !== "none");
      const key = req.headers["idempotency-key"];
      check(body && typeof key === "string" && key, "请刷新页面后重试");
      const token = "handoff:" + JSON.stringify([actor, path, key]),
        hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
      function audit(entity: string, id: string, text: string) {
        insert(db, "auditLogs", {
          entity,
          entityId: id,
          operatorId: employee,
          operatorName: actor,
          action: "update",
          after: text,
          at: now,
        });
      }
      const pid = body.projectId;
      function run() {
        check(pid, "请选择项目");
        check(
          get<{ status: string }>(db, "projects", pid).status !== "archived",
          "归档项目不可交接",
        );
        if (path === "orders/decision") {
          const o = get<{
            projectId: string;
            pointSource: string;
            status: string;
            applicantId: string;
          }>(db, "orders", body.id);
          check(
            o.projectId === pid &&
              o.pointSource &&
              o.status === "pending" &&
              ["approve", "reject"].includes(body.action),
            "采购申请已处理或项目不符",
          );
          check(
            o.applicantId !== (employee || actor),
            "请由另一名有采购权限的同事审批",
          );
          const approve = body.action === "approve";
          db.prepare(
            "UPDATE orders SET status=?,approver=?,approvedAt=?,updatedAt=? WHERE id=?",
          ).run(approve ? "approved" : "canceled", actor, now, now, body.id);
          audit("order", body.id, approve ? "批准点位采购" : "驳回点位采购");
          return { id: body.id };
        }
        if (path === "tickets/repair") {
          const t = get<ServiceTicket>(db, "tickets", body.id);
          check(
            t.projectId === pid && t.status !== "closed",
            "工单已关闭或项目不符",
          );
          check(
            (t.updatedAt || "") === (body.version || ""),
            "工单已有更新，请重新打开",
          );
          const history = t.serviceLog || [],
            note = body.note?.trim();
          let text = "";
          if (body.action === "take") {
            check(t.status === "open", "工单已接单");
            const handlerId = body.handlerId || employee;
            check(handlerId, "请选择处理人");
            get(db, "employees", handlerId);
            db.prepare(
              "UPDATE tickets SET status='processing',handlerId=? WHERE id=?",
            ).run(handlerId, t.id);
            text = "已接单";
          } else if (body.action === "fix") {
            check(
              t.status === "processing" && note && valid(body.cost),
              "请填写处理结果和实际维修费用",
            );
            let oldId = t.deviceId,
              newId = t.replacementId;
            check(!body.newSN || body.oldSN, "换机须填写原设备 SN");
            if (body.oldSN) {
              check(permitted("device", true), "请由有设备管理权限的人员登记");
              const find = (sn: string) => {
                const rows = db
                  .prepare(
                    "SELECT id FROM devices WHERE UPPER(TRIM(serial))=? AND deletedAt IS NULL",
                  )
                  .all(sn.trim().toUpperCase()) as { id: string }[];
                check(rows.length === 1, "设备 SN 不存在或重复：" + sn);
                return get<Device>(db, "devices", rows[0].id);
              };
              const old = find(body.oldSN);
              check(
                old.projectId === pid &&
                  ["accepted", "installed", "fault"].includes(old.status) &&
                  (!oldId || old.id === oldId),
                "原设备与项目或报修记录不符",
              );
              oldId = old.id;
              if (body.newSN) {
                const replacement = find(body.newSN);
                check(
                  !newId &&
                    old.id !== replacement.id &&
                    replacement.projectId === pid &&
                    replacement.status === "arrived" &&
                    replacement.stockLocation === "CONSUME" &&
                    old.materialId &&
                    replacement.materialId === old.materialId,
                  "请先在本项目领用同物料备机，已换机的工单请勿重复换机",
                );
                newId = replacement.id;
                db.prepare(
                  "UPDATE devices SET status='fault',location=?,lastStockDoc=?,updatedAt=? WHERE id=?",
                ).run("售后待返修 · " + t.code, "ticket:" + t.id, now, old.id);
                db.prepare(
                  "UPDATE devices SET status='installed',location=?,bomItemId=?,installDate=?,installerId=?,updatedAt=? WHERE id=?",
                ).run(
                  old.location || "",
                  old.bomItemId || null,
                  date,
                  t.handlerId || employee || null,
                  now,
                  newId,
                );
                text = `换机 ${old.serial} → ${replacement.serial} · `;
              }
            }
            check(!newId || !!oldId, "请复核设备记录");
            db.prepare(
              "UPDATE tickets SET status='done',deviceId=?,replacementId=?,result=?,cost=?,handleAt=? WHERE id=?",
            ).run(oldId || null, newId || null, note, body.cost, date, t.id);
            const linked = db
              .prepare(
                "SELECT id FROM costs WHERE sourceType='ticket' AND sourceId=? AND deletedAt IS NULL",
              )
              .all(t.id) as { id: string }[];
            check(linked.length <= 1, "存在多笔工单成本，请先核对");
            if (linked.length)
              db.prepare(
                "UPDATE costs SET amount=?,date=?,remark=?,relatedId=?,updatedAt=?,deletedAt=? WHERE id=?",
              ).run(
                body.cost,
                date,
                note,
                newId || oldId || null,
                now,
                body.cost ? null : now,
                linked[0].id,
              );
            else if (body.cost)
              insert(db, "costs", {
                sourceType: "ticket",
                sourceId: t.id,
                origin: "auto",
                category: "other",
                title: "售后 · " + t.code,
                date,
                projectId: pid,
                amount: body.cost,
                remark: note,
                relatedId: newId || oldId || null,
              });
            text += `已维修，待复验 · ${note} · ¥${body.cost}`;
          } else {
            check(
              t.status === "done" &&
                ["pass", "reject"].includes(body.action) &&
                note,
              "请填写复验意见",
            );
            const pass = body.action === "pass";
            if (pass && (t.replacementId || t.deviceId)) {
              const dev = get<Device>(
                db,
                "devices",
                t.replacementId || t.deviceId!,
              );
              check(
                dev.projectId === pid &&
                  ["installed", "accepted", "fault"].includes(dev.status),
                "待复验设备已变动",
              );
              db.prepare(
                "UPDATE devices SET status='accepted',acceptedAt=?,updatedAt=? WHERE id=?",
              ).run(date, now, dev.id);
            }
            db.prepare(
              "UPDATE tickets SET status=?,verification=? WHERE id=?",
            ).run(pass ? "closed" : "processing", note, t.id);
            text = (pass ? "复验通过，已关闭" : "退回重修") + " · " + note;
          }
          db.prepare(
            "UPDATE tickets SET serviceLog=?,updatedAt=? WHERE id=?",
          ).run(
            JSON.stringify([...history, { at: now, actor, text }]),
            now,
            t.id,
          );
          audit("ticket", t.id, text);
          return { id: t.id, text };
        }
        const b = get<BomItem>(db, "bomItems", body.bomItemId);
        check(
          b.projectId === pid &&
            b.planQty > 0 &&
            Number.isInteger(b.planQty) &&
            ["个", "点", "台", "套", "处", "口"].includes(b.unit),
          "请选择本项目按整数计量的清单",
        );
        const pending = db
          .prepare(
            "SELECT id FROM changes WHERE bomItemId=? AND status='pending' AND deletedAt IS NULL",
          )
          .get(b.id);
        const accepted = db
          .prepare(
            "SELECT id,pointQty FROM acceptances WHERE bomItemId=? AND result='pass' AND deletedAt IS NULL",
          )
          .get(b.id) as { id: string; pointQty: number } | undefined;
        const linked = db
          .prepare(
            "SELECT id FROM settlements WHERE bomItemId=? AND deletedAt IS NULL",
          )
          .get(b.id) as { id: string } | undefined;
        const ordered = db
          .prepare(
            "SELECT COALESCE(SUM(l.quantity),0) AS total,COALESCE(SUM(l.receivedQty),0) AS arrived FROM orderItems l JOIN orders o ON l.orderId=o.id WHERE o.projectId=? AND l.bomItemId=? AND o.status NOT IN ('draft','canceled') AND l.deletedAt IS NULL AND o.deletedAt IS NULL",
          )
          .get(pid, b.id) as { total: number; arrived: number };
        const installed = Number(
          db
            .prepare(
              "SELECT COALESCE(SUM(quantity),0) FROM workQty WHERE projectId=? AND bomItemId=? AND deletedAt IS NULL",
            )
            .pluck()
            .get(pid, b.id),
        );
        const line = { projectId: pid, bomItemId: b.id, date };
        if (path === "changes/propose") {
          check(
            !accepted &&
              !pending &&
              b.planQty === body.expected &&
              body.reason?.trim(),
            "请填写原因，核对当前数量及待审变更",
          );
          check(
            Number.isSafeInteger(body.qty) &&
              body.qty !== 0 &&
              b.planQty + body.qty > 0 &&
              valid(Math.abs(body.impact)) &&
              typeof body.impact === "number",
            "请核对增减数量及合同增减额",
          );
          const id = insert(db, "changes", {
            ...line,
            baseQty: b.planQty,
            qtyDelta: body.qty,
            title: `${b.name} · ${body.qty > 0 ? "+" : ""}${body.qty}${b.unit}`,
            type: "quantity",
            status: "pending",
            before: b.planQty + b.unit,
            after: b.planQty + body.qty + b.unit,
            reason: body.reason.trim(),
            applicantId: employee || actor,
            amountImpact: body.impact,
            daysImpact: 0,
            attachmentIds: [],
          });
          audit("change", id, "提交点位变更");
          return { id };
        }
        if (path === "changes/decide") {
          const c = get<ProjectChange>(db, "changes", body.id);
          check(
            c.bomItemId === b.id &&
              c.projectId === pid &&
              c.status === "pending" &&
              ["approve", "reject"].includes(body.action),
            "变更已经处理或项目不符",
          );
          const approve = body.action === "approve";
          if (approve) {
            const qty = b.planQty + c.qtyDelta!;
            check(
              !accepted &&
                b.planQty === c.baseQty &&
                qty > 0 &&
                qty >=
                  Math.max(
                    ordered.total,
                    installed,
                    b.installedQty || 0,
                    b.acceptedQty || 0,
                  ),
              "计划已变动或低于已采购、已施工数量，请先核对",
            );
            const change = db
              .prepare(
                "UPDATE projects SET contractAmount=ROUND(COALESCE(contractAmount,0)+?,2),updatedAt=? WHERE id=? AND COALESCE(contractAmount,0)+?>=0",
              )
              .run(c.amountImpact, now, pid, c.amountImpact);
            check(change.changes, "变更后合同额不能为负");
            db.prepare(
              "UPDATE bomItems SET planQty=?,updatedAt=? WHERE id=?",
            ).run(qty, now, b.id);
          }
          db.prepare(
            "UPDATE changes SET status=?,approver=?,updatedAt=? WHERE id=?",
          ).run(approve ? "approved" : "rejected", actor, now, c.id);
          audit("change", c.id, (approve ? "批准" : "驳回") + c.title);
          return { id: c.id };
        }
        check(!pending, "请先处理待审变更");
        if (path === "orders/points") {
          const m = get<{ name: string; unit: string; spec: string }>(
              db,
              "materials",
              body.materialId,
            ),
            qty = b.planQty - ordered.total;
          check(
            !accepted &&
              qty === body.qty &&
              qty > 0 &&
              m.unit === b.unit &&
              (!b.materialId || b.materialId === body.materialId) &&
              body.supplier?.trim() &&
              valid(body.price),
            "请核对物料、供应商和待采购数量",
          );
          const code =
            "CG-" + date.replaceAll("-", "") + "-" + randomUUID().slice(0, 8);
          const id = insert(db, "orders", {
            projectId: pid,
            code,
            supplierName: body.supplier.trim(),
            status: "pending",
            pointSource: b.id,
            orderDate: date,
            amount: round(qty * body.price),
            applicantId: employee || actor,
            remark: "点位采购 · " + b.name,
          });
          insert(db, "orderItems", {
            orderId: id,
            bomItemId: b.id,
            materialId: body.materialId,
            name: m.name,
            spec: m.spec || "",
            unit: m.unit,
            quantity: qty,
            receivedQty: 0,
            unitPrice: body.price,
          });
          db.prepare(
            "UPDATE bomItems SET materialId=?,updatedAt=? WHERE id=?",
          ).run(body.materialId, now, b.id);
          audit("order", id, code);
          return { id, code };
        }
        check(
          b.materialId &&
            unreported(db, pid, b.materialId) >=
              (path === "work-qty/points" ? body.qty : 0),
          "项目净领用不足，请先由仓管调拨、领用，再核对同物料的其他报工",
        );
        if (path === "work-qty/points") {
          const qty = body.qty,
            who = employee || body.handlerId;
          check(
            who &&
              body.location?.trim() &&
              !accepted &&
              Number.isInteger(qty) &&
              qty > 0 &&
              body.expected === installed &&
              installed + qty <= Math.min(ordered.arrived, b.planQty),
            "请核对已完成数量，到货不足或已验收",
          );
          get(db, "employees", who);
          const id = insert(db, "workQty", {
            ...line,
            employeeId: who,
            location: body.location.trim(),
            target: b.name,
            quantity: qty,
            unit: b.unit,
          });
          db.prepare(
            "UPDATE bomItems SET arrivedQty=?,installedQty=?,updatedAt=? WHERE id=?",
          ).run(ordered.arrived, installed + qty, now, b.id);
          audit("workQty", id, `${b.name} ${qty}${b.unit}`);
          return { id };
        }
        if (path === "acceptances/points") {
          check(
            !accepted &&
              installed === b.planQty &&
              ordered.arrived >= installed &&
              body.qty === installed &&
              body.note?.trim(),
            "计划、到货和实完必须一致，且须填写验收依据",
          );
          const id = insert(db, "acceptances", {
            ...line,
            type: "client",
            pointQty: installed,
            result: "pass",
            memberIds: employee ? [employee] : [],
            rectifications: [],
            opinion: `${b.name} ${installed}${b.unit} · ${body.note}`,
            photoIds: [],
            attachmentIds: [],
          });
          db.prepare(
            "UPDATE bomItems SET arrivedQty=?,installedQty=?,acceptedQty=?,updatedAt=? WHERE id=?",
          ).run(ordered.arrived, installed, installed, now, b.id);
          audit("acceptance", id, body.note);
          return { id };
        }
        check(
          accepted &&
            accepted.pointQty === b.planQty &&
            ordered.arrived >= b.planQty &&
            installed === b.planQty,
          "请核对已验收数量和原始到货、施工凭证",
        );
        if (path === "settlements/submit-points") {
          check(
            !linked &&
              body.customer?.trim() &&
              valid(body.price) &&
              body.price > 0 &&
              body.qty === accepted.pointQty,
            "请核对结算对象、数量、单价和已有结算记录",
          );
          const id = insert(db, "settlements", {
            ...line,
            type: "收入结算",
            period: date.slice(0, 7),
            counterparty: body.customer.trim(),
            submittedAmount: round(accepted.pointQty * body.price),
            approvedAmount: 0,
            status: "送审",
            pointQty: accepted.pointQty,
            pointPrice: body.price,
            acceptanceId: accepted.id,
            remark: `${b.name} · ${accepted.pointQty}${b.unit} × ¥${body.price}`,
          });
          audit("settlement", id, "按验收单送审");
          return { id };
        }
        check(linked?.id === body.id, "结算单不匹配");
        const s = get<Settlement>(db, "settlements", body.id);
        check(
          s.projectId === pid &&
            s.acceptanceId === accepted.id &&
            s.pointQty === accepted.pointQty,
          "请核对送审来源",
        );
        const review = body.action === "review";
        check(
          review
            ? s.status === "送审" &&
                valid(body.price) &&
                body.price > 0 &&
                body.price <= s.submittedAmount
            : body.action === "settle" && s.status === "已审定",
          "请按送审、审定、结算顺序处理，审定金额不能超过送审金额",
        );
        const status = review ? "已审定" : "已结算";
        db.prepare(
          "UPDATE settlements SET status=?,approvedAmount=?,updatedAt=? WHERE id=?",
        ).run(status, review ? body.price : s.approvedAmount, now, s.id);
        audit("settlement", s.id, status);
        return { id: s.id };
      }
      return db
        .transaction(() => {
          const prev = db
            .prepare("SELECT path,body FROM _idempotency WHERE key=?")
            .get(token) as { path: string; body: string } | undefined;
          if (prev) {
            check(prev.path === hash, "本次操作内容已变更，请先核实结果");
            return JSON.parse(prev.body);
          }
          const result = run();
          db.prepare(
            "INSERT INTO _idempotency(key,method,path,status,body,createdAt) VALUES (?,'POST',?,200,?,?)",
          ).run(token, hash, JSON.stringify(result), now);
          return result;
        })
        .immediate();
    });
}
