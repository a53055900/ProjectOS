import { registerDeliveryRoutes } from "../src/routes/delivery";
import { beforeEach, afterEach, it, expect } from "vitest";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { SCHEMA_SQL } from "../src/db/schema";
import { registerStockRoutes } from "../src/routes/stock";
import { registerOpsRoutes } from "../src/routes/ops";
let db: Database.Database;
let app: ReturnType<typeof Fastify>;
const send = (
  body: object,
  key = randomUUID() as string,
  op = "stock-docs/post",
) =>
  app.inject({
    method: "POST",
    url: "/api/v1/" + op,
    payload: body,
    headers: { "idempotency-key": key },
  });
const get = (q: string) => db.prepare(q).pluck().get();
const line = (quantity: number, materialId = "m") => ({
  materialId,
  quantity,
  unitPrice: 300,
});
const draft = {
  kind: "in",
  txType: "in",
  sourceType: "manual",
  date: "2026-12-15",
  lines: [line(10)],
};
const transfer = {
  ...draft,
  kind: "transfer",
  txType: "transfer",
  toWhere: "PROJ:p",
  projectId: "p",
  lines: [line(6)],
};
beforeEach(async () => {
  db = new Database(":memory:");
  db.exec(SCHEMA_SQL);
  db.exec(
    `INSERT INTO materials (id,code,name,unit,stock,unitPrice) VALUES ('m','CAM','相机','台',0,300);INSERT INTO projects (id,name) VALUES ('p','现场');`,
  );
  app = Fastify();
  app.addHook("onRequest", async (req) => {
    const actor = req.headers["test-worker"];
    const session = actor
      ? {
          username: actor,
          role: "worker",
          permissions: { view: ["material"], edit: ["material"] },
        }
      : { username: "local", role: "admin" };
    Object.assign(req, { workspace: { db }, session });
  });
  registerStockRoutes(app);
  registerDeliveryRoutes(app);
  await registerOpsRoutes(app);
});
afterEach(async () => {
  await app.close();
  db.close();
});
it("同一请求重放一次，不重复入库和建档", async () => {
  const a = await send(draft, "1");
  expect(a.statusCode, a.body).toBe(200);
  expect((await send(draft, "1")).json().id).toBe(a.json().id);
  expect(get("SELECT stock FROM materials")).toBe(10);
  expect(get("SELECT COUNT(*) FROM devices")).toBe(10);
});
it("两次竞争调拨只接受一次；作废保持总量", async () => {
  await send(draft);
  const results = await Promise.all([send(transfer), send(transfer)]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  const rev = await send(
    { id: results.find((r) => r.statusCode === 200)!.json().id },
    "rev",
    "stock-docs/void",
  );
  expect(rev.statusCode, rev.body).toBe(200);
  expect(get("SELECT stock FROM materials")).toBe(10);
  expect(get("SELECT toWhere FROM stockTx ORDER BY rowid DESC LIMIT 1")).toBe(
    "MAIN",
  );
});
it("第二条不合法不留单头、设备、库存和流水", async () => {
  expect(
    (await send({ ...draft, lines: [line(1), line(2, "missing")] })).statusCode,
  ).toBe(409);
  for (const t of ["stockDocs", "stockTx", "devices"])
    expect(get("SELECT COUNT(*) FROM " + t)).toBe(0);
  expect(get("SELECT stock FROM materials")).toBe(0);
});
it("未用余料退仓保留已耗成本", async () => {
  await send(draft);
  await send(transfer);
  await send({
    ...transfer,
    kind: "out",
    txType: "issue",
    toWhere: "CONSUME",
    lines: [line(5)],
  });
  await send({ ...transfer, toWhere: "MAIN", lines: [line(1)] });
  expect(get("SELECT SUM(amount) FROM costs")).toBe(1500);
  expect(get("SELECT stock FROM materials")).toBe(5);
});
it("采购入库更新原采购明细且阻止超收，作废复原", async () => {
  db.exec(
    `INSERT INTO orders(id,status) VALUES ('o','ordered');INSERT INTO orderItems (id,materialId,orderId,quantity,receivedQty) VALUES ('l','m','o',10,0)`,
  );
  const x = {
    ...draft,
    sourceType: "purchase",
    sourceId: "o",
    lines: [{ ...line(10), purchaseItemId: "l" }],
  };
  const r = await send(x);
  expect(r.statusCode, r.body).toBe(200);
  expect((await send(x)).statusCode).toBe(409);
  expect(get("SELECT receivedQty FROM orderItems")).toBe(10);
  const undo = await send({ id: r.json().id }, "v", "stock-docs/void");
  expect(undo.statusCode, undo.body).toBe(200);
  expect(get("SELECT receivedQty FROM orderItems")).toBe(0);
});
it("跨月收款分笔保留，重放后实收仍为十万", async () => {
  db.exec(
    `INSERT INTO payments(id,projectId,amount,received) VALUES ('a','p',100000,0)`,
  );
  const op = "payments/a/receive";
  for (const x of [3, 3, 7]) {
    const r = await send(
      { date: x === 3 ? "2026-11-15" : "2026-12-01", amount: x * 10000 },
      String(x),
      op,
    );
    expect(r.statusCode, r.body).toBe(200);
  }
  expect(
    JSON.parse(String(get("SELECT receipts FROM payments"))).map(
      (v: { amount: number }) => v.amount,
    ),
  ).toEqual([30000, 70000]);
  expect(get("SELECT paidAmount FROM projects")).toBe(100000);
});
it("同单重复行合计超过来源仓，原账不变", async () => {
  await send(draft);
  expect(
    (await send({ ...transfer, lines: [line(6), line(6)] })).statusCode,
  ).toBe(409);
  expect(get("SELECT COUNT(*) FROM stockTx")).toBe(1);
});
it("采购明细名称错绑阻止入库", async () => {
  db.exec(
    `INSERT INTO orders(id,status) VALUES ('o','ordered');INSERT INTO orderItems (id,materialId,orderId,name,quantity,receivedQty) VALUES ('l','m','o','录像机',10,0)`,
  );
  const r = await send({
    ...draft,
    sourceType: "purchase",
    sourceId: "o",
    lines: [{ ...line(10), purchaseItemId: "l" }],
  });
  expect(r.statusCode).toBe(409);
  expect(get("SELECT receivedQty FROM orderItems")).toBe(0);
});
it("采购退货原单抵款600，重复超额拒绝，作废恢复库存", async () => {
  db.exec(
    `INSERT INTO orders(id,status,supplierName,amount) VALUES ('o','ordered','厂商',3000);INSERT INTO orderItems (id,materialId,orderId,quantity,receivedQty) VALUES ('l','m','o',10,0)`,
  );
  await send({
    ...draft,
    sourceType: "purchase",
    sourceId: "o",
    lines: [{ ...line(10), purchaseItemId: "l" }],
  });
  const ret = {
    ...draft,
    kind: "out",
    txType: "out",
    sourceId: "o",
    toWhere: "SUPPLIER",
    supplierName: "厂商",
    purpose: "采购退货抵款",
    lines: [line(2)],
  };
  const r = await send(ret);
  expect(r.statusCode, r.body).toBe(200);
  expect(get("SELECT stock FROM materials")).toBe(8);
  expect(r.json().amount).toBe(600);
  expect(
    (await send({ ...ret, lines: [{ ...line(8), unitPrice: 350 }] }))
      .statusCode,
  ).toBe(409);
  expect(
    (await send({ id: r.json().id }, "undo", "stock-docs/void")).statusCode,
  ).toBe(200);
  expect(get("SELECT stock FROM materials")).toBe(10);
  expect(get("SELECT COUNT(*) FROM devices WHERE deletedAt IS NULL")).toBe(10);
});
it("盘点按账面复核，旧盘点重提不覆盖新账", async () => {
  await send(draft);
  const body = {
    ...draft,
    kind: "out",
    txType: "out",
    purpose: "盘点调整",
    toWhere: "MAIN",
    lines: [{ ...line(2), bookQty: 10, realQty: 12 }],
  };
  const r = await send(body);
  expect(r.statusCode, r.body).toBe(200);
  expect(r.json().code.startsWith("PD-")).toBe(true);
  // 同一实盘数重提：账面已等于实盘，判为账实一致，不重复出账也不报错
  const again = await send(body);
  expect(again.statusCode, again.body).toBe(200);
  expect(again.json().code).toBe("");
  expect(again.json().lines.length).toBe(0);
  expect(get("SELECT stock FROM materials")).toBe(12);
  expect(get("SELECT COUNT(*) FROM stockDocs WHERE code LIKE 'PD-%'")).toBe(1);
});
it("核对实物：错仓拒绝，领用后不得撤调拨，逐级作废按原SN恢复", async () => {
  const inbound = await send({
    ...draft,
    lines: [{ ...line(2), serials: ["编号A", "编号B"] }],
  });
  expect(inbound.statusCode, inbound.body).toBe(200);
  const move = await send({
    ...transfer,
    lines: [{ ...line(1), serials: ["编号B"] }],
  });
  expect(move.statusCode, move.body).toBe(200);
  const consume = {
    ...transfer,
    kind: "out",
    txType: "issue",
    toWhere: "CONSUME",
  };
  expect(
    (await send({ ...consume, lines: [{ ...line(1), serials: ["编号A"] }] }))
      .statusCode,
  ).toBe(409);
  const issued = await send({
    ...consume,
    lines: [{ ...line(1), serials: ["编号B"] }],
  });
  expect(issued.statusCode, issued.body).toBe(200);
  expect(get("SELECT stockLocation FROM devices WHERE serial='编号B'")).toBe(
    "CONSUME",
  );
  expect(
    (await send({ id: move.json().id }, "denied", "stock-docs/void"))
      .statusCode,
  ).toBe(409);
  for (const doc of [issued, move]) {
    const rev = await send(
      { id: doc.json().id },
      randomUUID(),
      "stock-docs/void",
    );
    expect(rev.statusCode, rev.body).toBe(200);
  }
  expect(
    get(
      "SELECT COUNT(*) FROM devices WHERE stockLocation='MAIN' AND status='stock' AND deletedAt IS NULL",
    ),
  ).toBe(2);
});
it("厂家序号去重，拒收整张重复入库单", async () => {
  const result = await send({
    ...draft,
    lines: [
      { ...line(1), serials: ["AbC"] },
      { ...line(1), serials: ["abc"] },
    ],
  });
  expect(result.statusCode).toBe(409);
  expect(get("SELECT COUNT(*) FROM devices")).toBe(0);
  expect(get("SELECT stock FROM materials")).toBe(0);
});

it("两名仓管同时从项目仓各领六台，仅成功者记为经办人并产生成本", async () => {
  expect((await send(draft)).statusCode).toBe(200);
  expect((await send({ ...transfer, lines: [line(10)] })).statusCode).toBe(200);
  const actors = ["store-A", "store-B"];
  const res = await Promise.all(
    actors.map((actor) =>
      app.inject({
        method: "POST",
        url: "/api/v1/stock-docs/post",
        payload: {
          ...transfer,
          kind: "out",
          txType: "issue",
          toWhere: "CONSUME",
        },
        headers: { "idempotency-key": randomUUID(), "test-worker": actor },
      }),
    ),
  );
  expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  const winner = actors[res.findIndex((r) => r.statusCode === 200)];
  expect(get("SELECT operator FROM stockTx WHERE toWhere='CONSUME'")).toBe(
    winner,
  );
  expect(get("SELECT COUNT(*) FROM stockDocs")).toBe(3);
  expect(get("SELECT stock FROM materials")).toBe(4);
  expect(get("SELECT COUNT(*) FROM devices WHERE stockLocation='PROJ:p'")).toBe(
    4,
  );
  expect(get("SELECT SUM(amount) FROM costs")).toBe(1800);
});
function pointSetup() {
  db.exec(`INSERT INTO projects(id,name) VALUES('q','其他项目');
    INSERT INTO employees(id,name) VALUES('e','工人');
    INSERT INTO bomItems(id,projectId,unit,name,planQty,materialId) VALUES('b','p','台','摄像机',10,'m');`);
}
const requestPoint = (op: string, fields: object, key?: string) =>
  send({ projectId: "p", bomItemId: "b", ...fields }, key, op);
it("待审、重复审批及同操作号篡改不重复累计数量及合同额", async () => {
  pointSetup();
  const body = { qty: 2, expected: 10, impact: 400, reason: "签证01" };
  const propose = (fields: object, key?: string) =>
    requestPoint("changes/propose", fields, key);
  const r = await propose(body, "one");
  expect(r.statusCode, r.body).toBe(200);
  expect((await propose(body, "one")).json()).toEqual(r.json());
  expect((await propose({ ...body, impact: 500 }, "one")).statusCode).toBe(409);
  expect((await propose(body)).statusCode).toBe(409);
  const decide = () =>
    requestPoint("changes/decide", { id: r.json().id, action: "approve" });
  expect((await decide()).statusCode).toBe(200);
  expect((await decide()).statusCode).toBe(409);
  expect((await propose(body)).statusCode).toBe(409);
  expect(get("select planQty from bomItems")).toBe(12);
  expect(get("select contractAmount from projects where id='p'")).toBe(400);
});
it("跨项目、未经验收结算和超额报工全部拒绝；已报工领用不可冲销", async () => {
  pointSetup();
  const order = { supplier: "测试", price: 300, qty: 10, materialId: "m" };
  expect(
    (await requestPoint("orders/points", { ...order, projectId: "q" }))
      .statusCode,
  ).toBe(409);
  const r = await requestPoint("orders/points", order);
  expect(r.statusCode, r.body).toBe(200);
  expect((await requestPoint("orders/points", order)).statusCode).toBe(409);
  expect(
    (
      await requestPoint("orders/decision", {
        id: r.json().id,
        action: "approve",
      })
    ).statusCode,
  ).toBe(409);
  const receive = await send({
    ...draft,
    projectId: "p",
    sourceType: "purchase",
    sourceId: r.json().id,
    lines: [{ ...line(10), purchaseItemId: get("select id from orderItems") }],
  });
  expect(receive.statusCode).toBe(409);
  db.exec("UPDATE orders SET applicantId='other'");
  expect(
    (
      await requestPoint("orders/decision", {
        id: r.json().id,
        action: "approve",
      })
    ).statusCode,
  ).toBe(200);
  db.exec("UPDATE orderItems SET receivedQty=10");
  const report = (qty: number) =>
    requestPoint("work-qty/points", {
      qty,
      expected: 0,
      handlerId: "e",
      location: "一层",
    });
  expect((await report(1)).statusCode).toBe(409);
  await send(draft);
  await send(transfer);
  const issued = await send({ ...transfer, kind: "out", txType: "issue" });
  expect(issued.statusCode, issued.body).toBe(200);
  expect((await report(7)).statusCode).toBe(409);
  expect((await report(6)).statusCode).toBe(200);
  expect(
    (await send({ id: issued.json().id }, undefined, "stock-docs/void"))
      .statusCode,
  ).toBe(409);
  expect(
    (await requestPoint("acceptances/points", { qty: 6, note: "不足" }))
      .statusCode,
  ).toBe(409);
  expect(
    (
      await requestPoint("settlements/submit-points", {
        qty: 10,
        price: 100,
        customer: "甲",
      })
    ).statusCode,
  ).toBe(409);
  expect(get("select sum(quantity) from workQty")).toBe(6);
  expect(get("select count(*) from settlements")).toBe(0);
  expect(get("select stock from materials")).toBe(4);
});
it("故障换机拒绝错误编号，返工只改一笔成本，关闭后禁止改写", async () => {
  pointSetup();
  db.exec(`INSERT INTO devices(id,code,name,projectId,materialId,status,serial,stockLocation) VALUES('old','a','旧机','p','m','accepted','SN-A','CONSUME'),('new','b','备机','p','m','arrived','SN-B','CONSUME');
    INSERT INTO tickets(id,projectId,code,status,deviceId) VALUES('t','p','01','open','old')`);
  const step = (action: string, props: object = {}) =>
    requestPoint("tickets/repair", {
      id: "t",
      handlerId: "e",
      note: "复核",
      version: get("select updatedAt from tickets"),
      action,
      ...props,
    });
  expect((await step("take")).statusCode).toBe(200);
  expect(
    (await step("fix", { oldSN: "SN-A", newSN: "错号", cost: 80 })).statusCode,
  ).toBe(409);
  expect(get("select count(*) from costs")).toBe(0);
  expect(
    (await step("fix", { oldSN: "SN-A", newSN: "SN-B", cost: 80 })).statusCode,
  ).toBe(200);
  expect((await step("reject")).statusCode).toBe(200);
  expect((await step("fix", { cost: 95 })).statusCode).toBe(200);
  expect((await step("pass")).statusCode).toBe(200);
  expect((await step("reject")).statusCode).toBe(409);
  expect(get("select count(*) from costs")).toBe(1);
  expect(get("select amount from costs")).toBe(95);
  expect(get("select status from devices where id='new'")).toBe("accepted");
});
it("申请不动账，依申请发货、限量、撤销再发及盘点逐项核对", async () => {
  await send(draft);
  const req = await send({ ...transfer, kind: "request", txType: "out" });
  expect(req.statusCode, req.body).toBe(200);
  expect(get("select count(*) from stockTx")).toBe(1);
  const issue = { ...transfer, sourceType: "request", sourceId: req.json().id };
  const ok = await send(issue);
  expect(ok.statusCode, ok.body).toBe(200);
  expect((await send({ ...issue, lines: [line(1)] })).statusCode).toBe(409);
  expect(
    (await send({ id: ok.json().id }, undefined, "stock-docs/void")).statusCode,
  ).toBe(200);
  expect((await send(issue)).statusCode).toBe(200);
  expect(
    (await send({ ...transfer, kind: "out", txType: "issue" })).statusCode,
  ).toBe(200);
  const count = await send({
    ...draft,
    kind: "out",
    txType: "out",
    purpose: "盘点调整",
    toWhere: "MAIN",
    lines: [{ ...line(1), bookQty: 4, realQty: 5 }],
  });
  expect(count.statusCode, count.body).toBe(200);
  expect(get("select stock from materials")).toBe(5);
  expect(get("select sum(amount) from costs where deletedAt is null")).toBe(
    1800,
  );
});
