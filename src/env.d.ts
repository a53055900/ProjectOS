/**
 * 全局模板类型增强
 * ----------------------------------------------------------------------------
 * strictTemplates 开启后，原生元素上的 data-* 属性会被类型检查拦截。
 * 项目中 data-* 被 querySelector 用作 DOM 钩子（如 GlassSegmented 的
 * [data-seg]、TabProgress 的 [data-label]/[data-plot]），属合理用法，
 * 故在此统一放开 data-${string} 索引签名。
 */
import 'vue'

declare module '@vue/runtime-dom' {
  interface HTMLAttributes {
    [key: `data-${string}`]: unknown
  }
}

// Type declarations for third-party modules are in src/shims-*.d.ts

/** 构建时注入的版本标识（vite define），用于在设置页显示"线上是哪一版" */
declare global {
  const __BUILD_ID__: string
}
