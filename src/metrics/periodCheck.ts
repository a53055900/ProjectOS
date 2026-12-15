import type { LaborEntry, ProjectCost, Payment } from "@/models";
export function periodCheck(
  project: string,
  month: string,
  entries: Pick<LaborEntry, "projectId" | "type" | "amount" | "date">[],
  costs: Pick<
    ProjectCost,
    "projectId" | "amount" | "date" | "sourceType" | "category"
  >[],
  payments: Pick<Payment, "projectId" | "receipts" | "received">[],
) {
  const cents = (v: number) => Math.round(v * 100);
  let opening = 0,
    confirmed = 0,
    paid = 0,
    deducted = 0,
    cost = 0,
    posted = 0,
    received = 0,
    legacy = 0,
    manual = 0;
  for (const e of entries) {
    if (e.projectId !== project || !e.date || e.date.slice(0, 7) > month)
      continue;
    const n = cents(e.amount);
    if (e.date.slice(0, 7) < month)
      opening += ["付款", "扣款"].includes(e.type) ? -n : n;
    else if (e.type === "付款") paid += n;
    else if (e.type === "扣款") deducted += n;
    else confirmed += n;
  }
  for (const e of costs) {
    if (e.projectId !== project || e.date?.slice(0, 7) !== month) continue;
    cost += cents(e.amount);
    if (e.sourceType === "laborEntry") posted += cents(e.amount);
    else if (["labor", "subcontract"].includes(e.category)) manual++;
  }
  for (const p of payments) {
    if (p.projectId !== project) continue;
    let known = 0;
    for (const r of p.receipts || []) {
      if (!r.date || r.legacy) continue;
      known += cents(r.amount);
      if (r.date.slice(0, 7) === month) received += cents(r.amount);
    }
    if (known !== cents(p.received || 0)) legacy++;
  }
  return {
    opening: opening / 100,
    confirmed: confirmed / 100,
    paid: paid / 100,
    deducted: deducted / 100,
    closing: (opening + confirmed - paid - deducted) / 100,
    cost: cost / 100,
    posted: posted / 100,
    received: received / 100,
    legacy,
    manual,
    difference: (paid - posted) / 100,
  };
}
