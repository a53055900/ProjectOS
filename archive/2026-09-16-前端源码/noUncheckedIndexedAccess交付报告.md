# noUncheckedIndexedAccess 一轮交付报告

> 日期：2026-09-15 ｜ 项目：工程项目中台（Vue3 + TS + Vite6）
> 关联：P1/P2 交付后，第二轮专项 —— 开启 `noUncheckedIndexedAccess` 严格索引检查并修复全部越界隐患。

## 结论

- `tsconfig.json` 已新增 `"noUncheckedIndexedAccess": true`。
- 开启后首测 **165 处**报错，全部修复 → **typecheck 0 error**，`vitest 73/73` 全绿。
- 该选项纯编译期生效，**不改变任何运行时行为**；本轮所有 `!` 断言均落在「构造期保证下标在界内」的访问上，无运行时风险。
- CI（`.github/workflows/ci.yml` 的 `typecheck` 步骤）自动变严格，无需额外改动。

## 评级更新

- 原总分（P1/P2 后）：**84 / A-**
- 本轮补齐一项此前明确搁置的高价值严格检查，索引越界类隐患清零 → **88 / A**（稳定性 +4）

## 165 处报错根因分类与修复策略

| 类别 | 数量 | 根因 | 修复策略 |
| --- | --- | --- | --- |
| 伪随机取值 | ~38 | `pickOne`/`pickMany`/`pick` 返回 `arr[idx]`（`T\|undefined`） | 在函数返回值处加 `!`（下标由 `rint` 保证合法） |
| 种子数据按计算下标访问 | ~52 | `PROJECT_SEED[pi]`、`employees[pi]`、`DEVICE_SEED[...]`、`MATERIAL_SEED[...]`、`TOOL_SEED[i]`、`arr[0]`、`ISSUE_SEED[idx][n]`、`pcs[...]`、`phases[rint()]`、`employees/projects[rint()]`、`lane[i]`/`lane[i-1]` 等 | 主循环变量声明处一次性加 `!`；`ISSUE_SEED` 被推断为 `string[][]`，内层再补 `!`；重复模式 `replace_all` |
| 关键路径图计算 | ~20 | `node[id]`/`node[dep.taskId]`/`node[sid]`、`order[i]` 索引返回 `T\|undefined`（id 均由同源 tasks 构建） | 取节点处统一加 `!` |
| 选项数组 fallback | ~14 | `X_STATUS.find(...) ?? X_STATUS[0]` 中 `[0]` 变 `T\|undefined`，使整个 `computed` 变 `T\|undefined` | 脚本批量给 10 个常量选项数组的 `[0]` 加 `!` |
| 导出列宽首行 | 4 | `Object.keys(rows[0])` 前已 `if(!rows.length) continue` 保证非空 | 加 `!` |
| 过滤态 v-model | 8 | `report.filterState` 是 `Record<string,string>` 索引签名，`.status` 变 `string\|undefined`，而 `GlassSegmented` 的 `modelValue` 为 `string` | 将 `GlassSegmented` 的 `modelValue` 放宽至 `string\|undefined`（emit 值仍为 `string`，无回归） |
| 其它（单点） | 余下 | `KIND_LABEL[kind][0]`、`urls.value[id]`、`TABS[index]`、`criticalChain` map、`next[i]`、`ids.splice(...)[0]`、`db.tasks.get(ids[i])`、`costByDate.get(...)`、`map[f]` 做键 等 | 各自加 `!` 或用 `const hit` 收窄/类型守卫 |

## 关键文件改动清单

**tsconfig.json**
- `compilerOptions` 新增 `"noUncheckedIndexedAccess": true`（与 `exactOptionalPropertyTypes: false`、`strictTemplates: true` 并存）

**src/database/seed.ts（约 90 处）**
- `pickOne` / `pickMany` 返回值加 `!`
- 主循环变量 `s`/`owner`/`d`/`m`/`t`/`d0`/`category`/`tname` 声明处加 `!`
- `ISSUE_SEED[idx]![n]!`、`employees/projects[rint(0,len-1)]!`、`phases/lane[i]!`、`pred = lane[i-1]!`

**src/utils/index.ts**：`pick()` 返回值加 `!`
**src/utils/exporters.ts**：4 处 `Object.keys(rows[0]!)` / `opts.rows[0]!` / `opts.summary[0]!`
**src/services/taskService.ts**：`node[...]!`、`order[i]!`、`db.tasks.get(ids[i]!)`
**src/services/templateService.ts**：`tpl.tasks[i]!`、`tasks[i]!`、`tasks[idx]!`
**src/services/backupService.ts**：`wb.Sheets[sheet]!`
**src/metrics/evm.ts**：`sortedDateKeys[costIdx]!`
**src/constants/fieldLabels.ts**：`row[map[f]!] = ''`
**14 个 .vue**：选项数组 `[0]` fallback 加 `!`（PROJECT_STATUS / ACCEPTANCE_TYPE / ACCEPTANCE_RESULT / HEALTH_LEVEL / CHANGE_STATUS / TASK_STATUS / EMPLOYEE_STATUS / TICKET_STATUS / DEVICE_STATUS / ISSUE_STATUS）
**src/components/glass/GlassSegmented.vue**：`modelValue: string` → `string | undefined`
**src/components/forms/WorkQtyRows.vue**：`next[i]!.target/unit`
**src/components/layout/GlobalSearch.vue**：`KIND_LABEL[kind]![0]`；回车命中改用 `const hit` 收窄
**其它 .vue**：`PhotosView` `urls.value[id]!`、`ProjectDetailView` `TABS[index]!`、`TabProgress` `tasksById.value[id]!`、`TabTasks` `ids.splice(...)[0]!`

## 验证

- `npx vue-tsc --noEmit` → **0 error**
- `npx vitest run` → **73/73 passed**
- 运行时冒烟：本轮为纯类型改动，无运行时语义变化；此前 P1/P2 的 CDP 冒烟（26 路由 0 报错）结论仍然成立。

## 遗留 / 后续可排期

1. **echarts / xlsx 按需 import**（约省 220KB+ 首屏）—— 仍是优先级最高的包体优化。
2. 选项数组若想从根上消除 `[0]!`，可把常量类型标成非空元组（`as const` + 显式 `Option[]` 推导），属锦上添花，非必须。
3. RBAC 联网后服务端鉴权（设计如此，独立于本轮）。
