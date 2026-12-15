/**
 * 服务层桥（架构设计 4.6 的实现前提）
 *
 * `src/automation/rules.ts` 只从 `@/services/auditService` 取 auditService.log。
 * 该模块在服务端聚合链路上不会被触发——聚合接口只读不写、也不触发写事件。
 * 此处提供同签名的空实现，使前端 metrics/automation 源码无需任何修改即可
 * 在服务端加载，避免为了「复用同一份计算逻辑」而给前端源码打补丁。
 *
 * 写操作产生的审计日志由写入接口链路负责（见 resources.ts 的 audit 约定），
 * 不在此处伪造。
 */
export const auditService = {
  async log(_entry: unknown): Promise<void> {
    /* 服务端聚合链路不写审计；保留签名以兼容前端源码 */
  },
}
