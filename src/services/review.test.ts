/** 仅供 r71 副本使用。保存到 src/services/review.test.ts，运行 npx vitest run src/services/review.test.ts。
 * 依赖项目原 vitest 配置与 fake-indexeddb。会清理本地测试表，不要在业务应用中导入此文件。
 * 断言代表建议的验收标准，原版预计不通过。A3 假定退货已获抵款确认，不含换货。
 */
import { describe, it, expect, beforeEach } from "vitest";
import { inventoryService } from "./inventoryService";
import { materialService } from "./materialService";
import { db } from "@/database";
import type { Material, Project } from "@/models";

const PID = "prj_stock_test";

async function seedProject() {
  await db.projects.put({
    id: PID,
    name: "进销存测试项目",
    code: "PRJ-STK",
    customer: "某局",
    contractor: "天讯未来",
    ownerId: "e1",
    contactIds: [],
    category: "monitor",
    status: "building",
    progress: 0,
    startDate: "2026-01-01",
    endDate: "2026-03-01",
    contractAmount: 100_000,
    address: "绥化",
    hourRate: 50,
  } as Project);
}

async function seedMaterial(price = 100): Promise<Material> {
  return materialService.create({
    code: "MAT-STK",
    name: "摄像机",
    category: "设备",
    unit: "台",
    stock: 0,
    safeStock: 0,
    unitPrice: price,
    barcode: "6900000000001",
    enabled: true,
  } as Omit<Material, "id" | "createdAt" | "updatedAt">);
}

const qty = (wh: string, mid: string) => inventoryService.qtyIn(wh, mid);

describe("ProjectOS 业务验收 · 本地隔离库", () => {
  beforeEach(async () => {
    await Promise.all([
      db.stockTx.clear(),
      db.stockDocs.clear(),
      db.materials.clear(),
      db.devices.clear(),
      db.costs.clear(),
      db.projects.clear(),
      db.orders.clear(),
      db.orderItems.clear(),
      db.supplierPayments.clear(),
      db.payments.clear(),
    ]);
    await seedProject();
  });

  it("A1 未领用余料回仓不得冲减已耗成本", async () => {
    const m = await seedMaterial();
    const lines = (n: number) => [
      { materialId: m.id, quantity: n, unitPrice: 300 },
    ];
    await inventoryService.receive({ lines: lines(10) });
    await inventoryService.transfer({ projectId: PID, lines: lines(8) });
    await inventoryService.issue({ projectId: PID, lines: lines(5) });
    const sum = async () =>
      (await db.costs.toArray())
        .filter((x) => !x.deletedAt)
        .reduce((a, b) => a + b.amount, 0);
    console.log("COST BEFORE", await sum());
    await inventoryService.returnToMain({ projectId: PID, lines: lines(3) });
    console.log(
      "COST AFTER",
      await sum(),
      await qty("MAIN", m.id),
      await qty(`PROJ:${PID}`, m.id),
    );
    expect(await sum()).toBe(1500);
  });
  it("A2 作废调拨需恢复两仓且公司总量不变", async () => {
    const m = await seedMaterial();
    const lines = (n: number) => [
      { materialId: m.id, quantity: n, unitPrice: 300 },
    ];
    await inventoryService.receive({ lines: lines(10) });
    const d = await inventoryService.transfer({
      projectId: PID,
      lines: lines(4),
    });
    const { stockDocService } = await import("./stockDocService");
    await stockDocService.voidDoc(d.id);
    const r = [
      (await db.materials.get(m.id))?.stock,
      await qty("MAIN", m.id),
      await qty(`PROJ:${PID}`, m.id),
    ];
    console.log("VOID", r);
    expect(r).toEqual([10, 10, 0]);
  });
  it("A3 采购退货按已确认原价抵扣供应商未付", async () => {
    const m = await seedMaterial();
    const lines = (n: number) => [
      { materialId: m.id, quantity: n, unitPrice: 300 },
    ];
    await inventoryService.receive({ lines: lines(10) });
    await db.orders.put({
      id: "testO",
      code: "O1",
      supplierName: "Vendor",
      status: "received",
      amount: 3000,
      orderDate: "2026-12-15",
    } as any);
    await inventoryService.purchaseReturn({
      supplierName: "Vendor",
      orderId: "testO",
      orderCode: "O1",
      lines: lines(2),
    });
    const { supplierPaymentService } = await import("./supplierPaymentService");
    const r = await supplierPaymentService.payables();
    console.log("AP", r[0]?.unpaidAmount, await qty("MAIN", m.id));
    expect(r[0]?.unpaidAmount).toEqual(2400);
  });

  it("A4 采购到货应建入库单并计入可调拨数", async () => {
    const { purchaseService } = await import("./purchaseService");
    const m = await seedMaterial();
    const order = await purchaseService.createWithItems(
      {
        code: "ARR",
        projectId: PID,
        status: "ordered",
        orderDate: "2026-12-15",
      } as any,
      [
        {
          materialId: m.id,
          quantity: 10,
          unitPrice: 300,
          receivedQty: 0,
        } as any,
      ],
    );
    const [it] = await purchaseService.items(order.id);
    await purchaseService.receive(order.id, it.id, 10);
    const result = [
      (await db.materials.get(m.id))?.stock,
      (await inventoryService.mainBalances())[0]?.qty,
      await qty("MAIN", m.id),
      await db.stockDocs.count(),
    ];
    console.log("ARR", result);
    expect(result).toEqual([10, 10, 10, 1]);
  });
  it("A5 同单同物料合计超仓应整单拒绝", async () => {
    const m = await seedMaterial();
    const l = (n: number) => ({
      materialId: m.id,
      quantity: n,
      unitPrice: 300,
    });
    await inventoryService.receive({ lines: [l(10)] });
    try {
      await inventoryService.transfer({ projectId: PID, lines: [l(6), l(6)] });
    } catch { /* 下方核对失败后库存、单头与流水 */ }
    const a = await qty("MAIN", m.id);
    console.log("SAME", a);
    expect(a).toBe(10);
  });
  it("A6 第二条流水失败不得留下半张单", async () => {
    const { vi } = await import("vitest");
    const m = await seedMaterial();
    const b = await materialService.create({
      ...m,
      id: "MAT-B",
      code: "MAT-B",
      barcode: "6900000000002",
    } as any);
    const l = (id: string) => ({ materialId: id, quantity: 1, unitPrice: 300 });
    const original = materialService.addTx.bind(materialService);
    const spy = vi
      .spyOn(materialService, "addTx")
      .mockImplementationOnce(original)
      .mockRejectedValueOnce(new Error("test interruption"));
    try {
      await inventoryService.receive({ lines: [l(m.id), l(b.id)] });
    } catch (error) {
      expect(String(error)).toContain("test interruption");
    } finally {
      spy.mockRestore();
    }
    const r = [
      await db.stockDocs.count(),
      await db.stockTx.count(),
      (await db.materials.get(m.id))?.stock,
    ];
    console.log("FAIL", r);
    expect(r).toEqual([0, 0, 0]);
  });

  it("A7 分次回款不得改写上月实收", async () => {
    const { paymentService } = await import("./contractService");
    const { buildMonthlyReport } = await import("@/metrics/monthlySummary");
    await db.payments.clear();
    await db.payments.put({
      id: "PAY",
      projectId: PID,
      contractId: "C",
      amount: 100000,
      received: 0,
      planDate: "2026-11-15",
    } as any);
    await paymentService.receive("PAY", 30000, "2026-11-15");
    await paymentService.receive("PAY", 70000, "2026-12-01");
    const result = await Promise.all(
      ["2026-11", "2026-12"].map(
        async (m) =>
          (await buildMonthlyReport(PID, m))?.contract.receivedAmount,
      ),
    );
    console.log("MONTH", result);
    expect(result).toEqual([30000, 70000]);
  });
});
