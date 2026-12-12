// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { defineComponent, h, onMounted, nextTick, shallowRef, type Component } from 'vue'
import { mount } from '@vue/test-utils'
import ErrorBoundary from '@/components/common/ErrorBoundary.vue'

// 在生命周期钩子里抛错（而非 render 期），确保被父级 onErrorCaptured 捕获
const Boom = defineComponent({
  setup() {
    onMounted(() => {
      throw new Error('boom')
    })
    return () => h('div', 'child')
  },
})

describe('ErrorBoundary', () => {
  it('捕获子树错误并显示降级 UI（防白屏）', async () => {
    const w = mount(ErrorBoundary, { slots: { default: () => h(Boom) } })
    // onErrorCaptured 捕获后 error.value 变更，触发下一 tick 重渲染为 fallback
    await nextTick()
    expect(w.text()).toContain('页面渲染出错')
    expect(w.text()).toContain('boom')
  })

  it('点击重试后重新挂载子树', async () => {
    let attempts = 0
    const Child = defineComponent({
      setup() {
        attempts += 1
        onMounted(() => {
          if (attempts < 2) throw new Error('fail-' + attempts)
        })
        return () => h('div', 'ok')
      },
    })
    const w = mount(ErrorBoundary, { slots: { default: () => h(Child) } })
    await nextTick()
    expect(w.text()).toContain('fail-1')
    await w.find('button').trigger('click')
    await nextTick()
    expect(w.text()).toContain('ok')
  })

  it('路由切换调用 reset() 后不再停留在错误页', async () => {
    // 线上问题：结算页数据 404 后边界锁死，切到其它页面仍然只有「页面渲染出错」
    const current = shallowRef<Component>(Boom)
    const Host = defineComponent({
      setup: () => () => h(ErrorBoundary, null, { default: () => h(current.value) }),
    })
    const w = mount(Host)
    await nextTick()
    expect(w.text()).toContain('页面渲染出错')

    current.value = defineComponent({ setup: () => () => h('div', '另一个页面') })
    ;(w.findComponent(ErrorBoundary).vm as unknown as { reset: () => void }).reset()
    await nextTick()
    expect(w.text()).toContain('另一个页面')
    expect(w.text()).not.toContain('页面渲染出错')
  })
})
