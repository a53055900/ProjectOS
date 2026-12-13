// @vitest-environment happy-dom
import { describe, it, expect, beforeAll } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import GlassTable from '@/components/glass/GlassTable.vue'
import GlassPager from '@/components/glass/GlassPager.vue'
import MobileFilterGroup from '@/components/glass/MobileFilterGroup.vue'

beforeAll(() => {
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = IO
})

function rows(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `员工${String(i + 1).padStart(3, '0')}` }))
}
const columns = [
  { key: 'id', label: '编号', width: '80px' },
  { key: 'name', label: '姓名', width: '120px' },
]

describe('GlassTable 客户端分页', () => {
  it('超过一页时只渲染一页，并显示总数与页码', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(120), paginate: true, perPage: 50 },
      attachTo: document.body,
    })
    await flushPromises()
    expect(w.findAll('tbody tr').length).toBe(50)
    expect(w.text()).toContain('共 120')
    expect(w.text()).toContain('第 1 / 3 页')
    w.unmount()
  })

  it('下一页切到第 2 页，末页条数正确', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(120), paginate: true, perPage: 50 },
      attachTo: document.body,
    })
    await flushPromises()
    const next = w.findAll('button').find((b) => b.text() === '下一页')!
    await next.trigger('click')
    await flushPromises()
    expect(w.text()).toContain('第 2 / 3 页')
    await w.findAll('button').find((b) => b.text() === '下一页')!.trigger('click')
    await flushPromises()
    expect(w.findAll('tbody tr').length).toBe(20)
    expect(w.findAll('button').find((b) => b.text() === '下一页')!.attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('排序对全量生效，不是只排当前页', async () => {
    const w = mount(GlassTable, {
      props: { columns, rows: rows(120), paginate: true, perPage: 50 },
      attachTo: document.body,
    })
    await flushPromises()
    const nameTh = w.findAll('th')[1]!
    await nameTh.find('button').trigger('click')
    await flushPromises()
    const first = w.findAll('tbody tr')[0]!.text()
    expect(first).toContain('员工001')
    await nameTh.find('button').trigger('click')
    await flushPromises()
    expect(w.findAll('tbody tr')[0]!.text()).toContain('员工120')
    w.unmount()
  })

  it('行数不足一页时不出现分页条', async () => {
    const w = mount(GlassTable, { props: { columns, rows: rows(12), paginate: true, perPage: 50 }, attachTo: document.body })
    await flushPromises()
    expect(w.text()).not.toContain('条/页')
    expect(w.findAll('tbody tr').length).toBe(12)
    w.unmount()
  })
})

describe('GlassPager', () => {
  it('总数不超过一页时整体不渲染', () => {
    const w = mount(GlassPager, { props: { total: 10, page: 1, per: 20 } })
    expect(w.text()).toBe('')
    w.unmount()
  })

  it('翻页与切换每页条数都会上抛事件', async () => {
    const w = mount(GlassPager, { props: { total: 100, page: 2, per: 20 } })
    expect(w.text()).toContain('第 2 / 5 页')
    await w.findAll('button').find((b) => b.text() === '下一页')!.trigger('click')
    expect(w.emitted('update:page')?.[0]).toEqual([3])
    await w.find('select').setValue('50')
    expect(w.emitted('update:per')?.[0]).toEqual([50])
    w.unmount()
  })
})

describe('MobileFilterGroup 抽屉', () => {
  it('桌面形态直接平铺插槽内容，不渲染弹层', () => {
    const w = mount(MobileFilterGroup, {
      props: { count: 2 },
      slots: { default: '<input class="probe" />' },
      attachTo: document.body,
    })
    expect(w.find('.probe').exists()).toBe(true)
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    w.unmount()
  })

  it('点「筛选」打开抽屉，重置按钮上抛 reset', async () => {
    const w = mount(MobileFilterGroup, {
      props: { count: 3 },
      slots: { default: '<input class="probe" />' },
      attachTo: document.body,
    })
    const trigger = w.findAll('button').find((b) => b.text().includes('筛选'))!
    await trigger.trigger('click')
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).toBeTruthy()
    expect(dialog!.textContent).toContain('筛选条件')
    const reset = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('重置'))!
    reset.click()
    expect(w.emitted('reset')).toBeTruthy()
    w.unmount()
  })
})