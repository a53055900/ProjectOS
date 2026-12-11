// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import GlassButton from '@/components/glass/GlassButton.vue'

describe('GlassButton', () => {
  it('渲染默认 secondary 变体并透传插槽', () => {
    const w = mount(GlassButton, { slots: { default: '确定' } })
    expect(w.text()).toContain('确定')
    expect(w.classes().join(' ')).toContain('glass')
  })

  it('disabled 时按钮禁用且无 pointer 事件', () => {
    const w = mount(GlassButton, { props: { disabled: true }, slots: { default: 'x' } })
    expect(w.find('button').attributes('disabled')).toBeDefined()
  })

  it('loading 时禁用并显示 spinner', () => {
    const w = mount(GlassButton, { props: { loading: true }, slots: { default: '提交' } })
    expect(w.find('button').attributes('disabled')).toBeDefined()
    expect(w.find('.animate-spin').exists()).toBe(true)
  })

  it('tone 优先级高于 variant（实心语义色）', () => {
    const w = mount(GlassButton, { props: { variant: 'secondary', tone: 'ok' }, slots: { default: '通过' } })
    const cls = w.classes().join(' ')
    // TONE.ok 走 bg-ok 实心色，且不再带 secondary 的玻璃底
    expect(cls).toContain('bg-ok')
    expect(cls).not.toContain('glass')
    // data-solid 标记供样式层做白字/阴影适配
    expect(w.find('button').attributes('data-solid')).toBe('1')
  })

  it('title 透传到原生 tooltip', () => {
    const w = mount(GlassButton, { props: { title: '说明文字' }, slots: { default: '?' } })
    expect(w.find('button').attributes('title')).toBe('说明文字')
  })
})
