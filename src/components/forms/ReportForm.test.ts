// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import ReportForm from './ReportForm.vue'

describe('ReportForm employee entry', () => {
  it('provides an add-employee action beside the reporter field', async () => {
    setActivePinia(createPinia())
    const wrapper = mount(ReportForm, {
      props: { modelValue: { projectId: 'project-1' }, projectId: 'project-1' },
      global: {
        stubs: {
          GlassInput: true,
          GlassField: { template: '<div><slot /></div>' },
          WorkQtyRows: true,
          GlassSheet: { props: ['open', 'title'], template: '<div v-if="open">{{ title }}<slot /></div>' },
          GlassButton: true,
        },
      },
    })

    expect(wrapper.get("button[aria-label='新增员工']").exists()).toBe(true)
    await wrapper.get("button[aria-label='新增员工']").trigger('click')
    expect(wrapper.text()).toContain('新增员工')
  })
})
