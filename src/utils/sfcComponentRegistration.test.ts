import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

/**
 * 守卫：SFC 模板里用到的组件，必须在 script 中真的注册过。
 *
 * 为什么需要这条测试：
 * Vue 对「模板使用了未注册组件」是**静默降级**——编译成无效标签、什么都不渲染，
 * 且生产构建会移除 Vue 的运行时警告。结果是 `vue-tsc` 和 `vite build` 全绿，
 * 但页面上那一块 UI（工具栏、弹窗按钮、筛选器）凭空消失。
 * 本项目已经踩过一次（缺少 import 导致列表整块不渲染），故用测试锁死。
 */

const SRC_ROOT = join(process.cwd(), 'src')

/** Vue / Router 内置组件，无需 import */
const BUILTIN = new Set([
  'Template',
  'Slot',
  'Component',
  'Transition',
  'TransitionGroup',
  'KeepAlive',
  'Teleport',
  'Suspense',
  'Fragment',
  'Text',
  'Comment',
  'RouterView',
  'RouterLink',
])

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (extname(p) === '.vue') out.push(p)
  }
  return out
}

/** 收集 script 里可用的组件标识符：import、局部声明、显式 components 注册 */
function scriptScope(src: string): Set<string> {
  const names = new Set<string>()

  // import X from '...'
  for (const m of src.matchAll(/^\s*import\s+([A-Za-z_$][\w$]*)\s*(?:,|from)/gm)) names.add(m[1])
  // import { A, B as C } from '...'
  for (const m of src.matchAll(/^\s*import\s*\{([^}]*)\}\s*from/gm)) {
    for (const part of m[1].split(',')) {
      const t = part.trim()
      if (!t) continue
      const asM = t.match(/\bas\s+([A-Za-z_$][\w$]*)$/)
      names.add(asM ? asM[1] : t)
    }
  }
  // 局部声明：const Xxx = defineAsyncComponent(...) / function Xxx() / let Xxx
  for (const m of src.matchAll(/\b(?:const|let|function)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1])
  // 显式注册 components: { Xxx }
  for (const m of src.matchAll(/components\s*:\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim().split(':').pop()?.trim() ?? ''
      if (/^[A-Za-z_$][\w$]*$/.test(t)) names.add(t)
    }
  }

  return names
}

/** 取最后一个顶级 <template> 区块（SFC 只有一个） */
function templateOf(src: string): string {
  const m = src.match(/<template[^>]*>([\s\S]*)<\/template>\s*$/)
  return m ? m[1] : src
}

/**
 * 列出模板中使用的组件标签。
 * 负向后顾排除 `Option<Priority>` 这类 TS 泛型注解（`<` 前是标识符字符）。
 */
function usedComponents(tpl: string): Set<string> {
  const used = new Set<string>()
  for (const m of tpl.matchAll(/(?<![\w$])<([A-Z][\w.]*)[\s/>]/g)) used.add(m[1])
  return used
}

describe('SFC 组件注册完整性', () => {
  const files = walk(SRC_ROOT)

  it('能遍历到 SFC 文件（防止 glob 失效导致测试空跑）', () => {
    expect(files.length).toBeGreaterThan(30)
  })

  it('模板中用到的每个组件都已在 script 中注册', () => {
    const problems: string[] = []

    for (const file of files) {
      const src = readFileSync(file, 'utf8')
      const scope = scriptScope(src)
      const missing = [...usedComponents(templateOf(src))].filter(
        (name) => !scope.has(name) && !BUILTIN.has(name),
      )
      if (missing.length) {
        problems.push(`${relative(SRC_ROOT, file)} → 未注册: ${missing.join(', ')}`)
      }
    }

    expect(problems, `以下文件存在「模板使用但未注册」的组件：\n${problems.join('\n')}`).toEqual([])
  })
})
