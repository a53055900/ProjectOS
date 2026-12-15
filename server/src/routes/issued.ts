import type Database from "better-sqlite3";

// 同项目同物料共用领用池；冲销和报工都在过账事务内查净额。
export function unreported(
  db: Database.Database,
  project: string,
  material: string,
) {
  const issued = Number(
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN toWhere='CONSUME' THEN quantity WHEN fromWhere='CONSUME' THEN -quantity ELSE 0 END),0)
    FROM stockTx WHERE projectId=? AND materialId=? AND deletedAt IS NULL`,
      )
      .pluck()
      .get(project, material),
  );
  const done = Number(
    db
      .prepare(
        `SELECT COALESCE(SUM(w.quantity),0) FROM workQty w JOIN bomItems b ON w.bomItemId=b.id
    WHERE w.projectId=? AND b.materialId=? AND w.deletedAt IS NULL`,
      )
      .pluck()
      .get(project, material),
  );
  return issued - done;
}
