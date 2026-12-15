// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import GlassInput from '@/components/glass/GlassInput.vue'

describe('GlassInput', () => {
  it('渲染文本输入并支持 v-model', async () => {
    const w = mount(GlassInput, {
      props: {
        modelValue: 'hi',
        'onUpdate:modelValue': (v: string) => w.setProps({ modelValue: v }),
      },
    })
    const input = w.find('input')
    expect(input.exists()).toBe(true)
    await input.setValue('hello')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['hello'])
  })

  it('label 渲染字段标签（修复前的真实 UX bug）', () => {
    const w = mount(GlassInput, { props: { label: '项目名称', modelValue: '' } })
    expect(w.text()).toContain('项目名称')
  })

  it('textarea 类型渲染多行输入框', () => {
    const w = mount(GlassInput, { props: { modelValue: '', type: 'textarea' } })
    expect(w.find('textarea').exists()).toBe(true)
  })
})
