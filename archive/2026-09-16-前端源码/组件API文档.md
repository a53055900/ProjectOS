# 组件 API 文档

> 覆盖核心玻璃组件、通用 CRUD 壳与错误边界。所有组件均 `<script setup lang="ts">` + `withDefaults`，props 含默认值。
> 生成于 P1/P2 加固轮次，以源码 `defineProps` 为准。

---

## GlassButton
通用玻璃按钮，支持语义色 `tone` 与多种变体。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'danger' \| 'plain'` | `'secondary'` | 视觉变体 |
| `tone` | `'accent' \| 'ok' \| 'risk' \| 'warn'` | — | 语义实心色，**优先级高于 variant**（批准/驳回等） |
| `size` | `'xs' \| 'sm' \| 'md' \| 'lg'` | `'md'` | 尺寸 |
| `iconOnly` | `boolean` | `false` | 仅图标（正方形） |
| `disabled` | `boolean` | `false` | 禁用 |
| `loading` | `boolean` | `false` | 加载态（显示 spinner、禁用） |
| `block` | `boolean` | `false` | 撑满宽度 |
| `radius` | `'pill' \| 'md' \| 'lg'` | `'md'` | 圆角 |
| `title` | `string` | — | 原生 tooltip（禁用/条件按钮说明） |

- Slots：`default`（文本）、`icon`（图标，与 `iconOnly` 配合）
- 事件：原生 `click`

---

## GlassInput
表单输入框，支持 `label` 字段标签与多类型。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `modelValue` | `string \| number` | — | v-model |
| `type` | `'text' \| 'number' \| 'date' \| 'time' \| 'password' \| 'search' \| 'tel' \| 'email' \| 'textarea'` | `'text'` | 输入类型 |
| `label` | `string` | — | 字段标签（渲染在输入框上方） |
| `placeholder` | `string` | — | 占位符 |
| `disabled` | `boolean` | `false` | 禁用 |

- Slots：`icon`（前缀图标）
- 事件：`update:modelValue`

---

## GlassCard
所有信息容器的基础玻璃表面。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | `string` | — | 标题 |
| `subtitle` | `string` | — | 副标题 |
| `radius` | `'xs' \| 'sm' \| 'md' \| 'lg' \| 'xl' \| '2xl'` | `'xl'` | 圆角 |
| `padding` | `'none' \| 'sm' \| 'md' \| 'lg'` | `'md'` | 内边距 |
| `hover` | `boolean` | `false` | 悬停高亮 |
| `press` | `boolean` | `false` | 按压态 |
| `glow` | `'none' \| 'accent' \| 'violet' \| 'teal' \| 'risk'` | `'none'` | 强调光晕 |
| `renderAs` | `'div' \| 'section' \| 'article' \| 'li'` | `'div'` | 渲染标签（语义化） |

- Slots：`default`、`header`、`action`

---

## GlassBadge
状态/标签徽标。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `label` | `string` | — | 文本 |
| `tone` | `'accent' \| 'ok' \| 'risk' \| 'warn' \| 'idle' \| 'violet' \| 'teal' \| 'pink' \| 'indigo'` | `'accent'` | 语义色 |
| `size` | `'xs' \| 'sm' \| 'md'` | `'sm'` | 尺寸 |
| `dot` | `boolean` | `false` | 前置状态点 |

---

## GlassSegmented
分段选择器（iOS 风格）。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `options` | `{ label: string; value: string }[]` | — | 选项 |
| `modelValue` | `string` | — | 当前值（v-model） |
| `size` | `'sm' \| 'md'` | `'md'` | 尺寸 |

- 事件：`update:modelValue`

---

## GlassModal
桌面居中 Dialog，移动端自动降级为底部抽屉。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `open` | `boolean` | — | 是否打开 |
| `title` | `string` | — | 标题 |
| `subtitle` | `string` | — | 副标题 |
| `width` | `string` | `'540px'` | 最大宽度 |
| `sheetOnMobile` | `boolean` | `true` | 移动端强制底部抽屉 |

- 事件：`close`（Esc / 遮罩 / 关闭按钮）
- Slots：`default`、`footer`

---

## GlassSheet
底部抽屉，移动端新增/编辑/详情首选容器。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `open` | `boolean` | — | 是否打开 |
| `title` | `string` | `''` | 标题 |
| `subtitle` | `string` | `''` | 副标题 |
| `size` | `'auto' \| 'half' \| 'full'` | `'auto'` | 高度档位 |
| `alwaysSheet` | `boolean` | `false` | 桌面端仍用底部抽屉 |

- 事件：`close`
- Slots：`default`、`footer`

---

## GlassTable
玻璃数据表格，桌面表格 / 移动端卡片列表自动切换，支持列排序与列显示开关。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `columns` | `ColDef[]` | — | 列定义 |
| `rows` | `T[]` | — | 数据行 |
| `loading` | `boolean` | `false` | 加载态 |
| `rowKey` | `string \| ((row) => string)` | `'id'` | 行键 |
| `persistKey` | `string` | — | 隐藏列持久化到 localStorage 的键 |
| `hoverable` | `boolean` | `true` | 行 hover 高亮 |
| `emptyText` | `string` | `'暂无数据'` | 空态文案 |

`ColDef`：`{ key, label, width?, align?, sortBy?, sortType?, defaultHidden?, required? }`

- 事件：`rowClick`
- Slots：`row`（自定义行）、`card`（移动端卡片）

---

## GlassProgress
进度条，细线 + 发光，多语义色。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `value` | `number` | — | 进度 0–100 |
| `color` | `string` | — | 自定义色（覆盖 tone） |
| `size` | `'thin' \| 'md' \| 'lg'` | `'md'` | 尺寸 |
| `showValue` | `boolean` | `false` | 显示百分比 |
| `label` | `string` | — | 左侧标签 |
| `tone` | `'accent' \| 'ok' \| 'warn' \| 'risk' \| 'violet' \| 'teal' \| 'pink' \| 'indigo' \| 'idle'` | `'accent'` | 语义色 |

---

## GlassSkeleton
加载骨架占位。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `lines` | `number` | `3` | 行数 |
| `height` | `number` | `14` | 单行高度(px) |

---

## CrudTable
通用 CRUD 表格壳：封装「工具条（搜索 + 新增）+ 骨架 + 空态 + GlassTable」，消除视图重复样板。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `columns` | `ColDef[]` | — | 列定义 |
| `rows` | `T[]` | — | 数据 |
| `loading` | `boolean` | `false` | 加载态 |
| `rowKey` | `string \| ((row) => string)` | — | 行键 |
| `persistKey` | `string` | — | 列持久化键 |
| `emptyText` | `string` | `'暂无数据'` | 空态文案 |
| `newLabel` | `string` | — | 渲染「+ 新增」按钮；不传则不显示 |
| `searchable` | `boolean` | `false` | 启用内置关键字搜索 |
| `searchPlaceholder` | `string` | `'搜索…'` | 搜索占位 |
| `searchFields` | `(keyof T \| string)[]` | — | 参与搜索字段 |
| `hoverable` | `boolean` | — | 行 hover |

- 事件：`new`（点击新增）、`rowClick`、`update:keyword`
- Slots：`toolbar`（左扩展）、`actions`（右扩展，如导出）、`row`、`card`

---

## ErrorBoundary
错误边界：捕获子树渲染 / 生命周期钩子未捕获错误，显示降级 UI + 重试，**防白屏**。

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `message` | `string` | `'页面渲染出错'` | 出错提示文案 |

- Slots：`default`（被子树包裹的内容）
- 行为：捕获错误后显示 fallback + 「重试」按钮（变更 key 强制重挂载子树）
