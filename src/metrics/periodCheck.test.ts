import { expect, it } from "vitest";
import { periodCheck } from "./periodCheck";
it("跨月分包、到账、扣款按项目分开，付款后产值不会重复计算", () => {
  const r = {
    projectId: "p",
    date: "2026-11-12",
    amount: 100000,
    type: "进度确认" as const,
  };
  const entries = [
    r,
    { ...r, type: "付款" as const, amount: 60000 },
    { ...r, projectId: "q" },
    { ...r, type: "扣款" as const, date: "2026-12-01", amount: 0.01 },
    { ...r, type: "付款" as const, amount: 39999.99, date: "2026-12-02" },
  ];
  const payments = [
    {
      projectId: "p",
      received: 100000,
      receipts: [
        { date: "2026-11-15", id: "r", amount: 30000 },
        { date: "2026-12-01", id: "s", amount: 70000 },
      ],
    },
  ];
  expect(periodCheck("p", "2026-11", entries, [], payments)).toMatchObject({
    confirmed: 100000,
    paid: 60000,
    closing: 40000,
    received: 30000,
    difference: 60000,
  });
  expect(periodCheck("p", "2026-12", entries, [], payments)).toMatchObject({
    opening: 40000,
    confirmed: 0,
    closing: 0,
    received: 70000,
    legacy: 0,
  });
});
