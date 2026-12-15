import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
// @vitest-environment happy-dom
import ConnectionGate from './ConnectionGate.vue'

vi.mock('@/data/serverSession', () => ({
  activateSession: vi.fn(),
  createServerWorkspace: vi.fn(),
  listServerWorkspaces: vi.fn().mockResolvedValue([]),
  loadServerSession: vi.fn().mockResolvedValue(null),
  loginToServer: vi.fn(),
}))
vi.mock('@/data/mode', () => ({ setDataMode: vi.fn().mockResolvedValue(undefined) }))

describe('ConnectionGate', () => {
  it('waits for an explicit local choice before entering the app', async () => {
    const wrapper = mount(ConnectionGate)
    expect(wrapper.emitted('ready')).toBeUndefined()
    await wrapper.findAll('button')[1]!.trigger('click')
    expect(wrapper.emitted('ready')).toHaveLength(1)
  })

  it('shows a server login and an explicit local-data choice', () => {
    const wrapper = mount(ConnectionGate)
    expect(wrapper.text()).toContain('登录服务器')
    expect(wrapper.text()).toContain('仅使用此设备本地数据')
    expect(wrapper.findAll('input')).toHaveLength(2)
  })
})
