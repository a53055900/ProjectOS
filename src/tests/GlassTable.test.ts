// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import GlassTable from '@/components/glass/GlassTable.vue'

/** happy-dom 没有 IntersectionObserver，给个空实现；组件逻辑靠「继续加载」按钮验证 */
beforeAll(() => {
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = IO
})

function rows(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `员工${i + 1}` }))
}

const columns = [
  { key: 'id', label: '编号', width: '80px' },
  { key: 'name', label: '姓名', width: '120px' },
]

describe('GlassTable 渐进式渲染', () => {
  it('默认只渲染首屏一批（chunkSize 行），不把上千行一次性铺进 DOM', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(300), label: '员工表格' },
      attachTo: document.body,
    })
    await flushPromises()
    const trs = w.findAll('tbody tr')
    expect(trs.length).toBe(60)
    expect(w.text()).toContain('还有 240 条')
    w.unmount()
  })

  it('点「继续加载」再追加一批', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(300) },
      attachTo: document.body,
    })
    await flushPromises()
    const btn = w.findAll('button').find((b) => b.text().includes('继续加载'))
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    await flushPromises()
    expect(w.findAll('tbody tr').length).toBe(120)
    w.unmount()
  })

  it('数据少于一批时全部渲染，且不显示继续加载', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(8) },
      attachTo: document.body,
    })
    await flushPromises()
    expect(w.findAll('tbody tr').length).toBe(8)
    expect(w.text()).not.toContain('继续加载')
    w.unmount()
  })

  it('virtual=false 时一次性渲染全部（小数据表格可关掉）', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(200), virtual: false },
      attachTo: document.body,
    })
    await flushPromises()
    expect(w.findAll('tbody tr').length).toBe(200)
    w.unmount()
  })

  it('表头排序按钮可键盘访问，并带 aria-sort 语义', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(5) },
      attachTo: document.body,
    })
    await flushPromises()
    const th = w.findAll('th')[1]!
    expect(th.attributes('aria-sort')).toBe('none')
    const btn = th.find('button')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-label')).toContain('按姓名排序')
    await btn.trigger('click')
    expect(w.findAll('th')[1]!.attributes('aria-sort')).toBe('ascending')
    w.unmount()
  })

  it('3000 行时首屏 DOM 从 3000 行降到 60 行（渐进渲染的实际收益）', async () => {
    const t0 = Date.now()
    const on = mount(GlassTable, { props: { columns, rows: rows(3000) }, attachTo: document.body })
    await flushPromises()
    const onMs = Date.now() - t0
    const onRows = on.findAll('tbody tr').length
    on.unmount()

    const t1 = Date.now()
    const off = mount(GlassTable, { props: { columns, rows: rows(3000), virtual: false }, attachTo: document.body })
    await flushPromises()
    const offMs = Date.now() - t1
    const offRows = off.findAll('tbody tr').length
    off.unmount()

    console.log(`  渐进渲染: ${onRows} 行/${onMs}ms   全量: ${offRows} 行/${offMs}ms`)
    expect(onRows).toBe(60)
    expect(offRows).toBe(3000)
    expect(onRows * 10).toBeLessThan(offRows)
  })
})
