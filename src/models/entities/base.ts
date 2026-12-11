// 自动拆分自 models/index.ts —— 领域模型按实体分文件，统一经 ../index.ts 桶导出
/**
 * 弱电项目工作台 · 统一领域模型
 * 所有业务实体均在此定义，UI / Service / DB 共用同一套类型。
 * 后续接入服务端时只需替换 services 层实现，类型层保持不变。
 */

export interface BaseEntity {
  id: string
  createdAt: string
  updatedAt: string
}
