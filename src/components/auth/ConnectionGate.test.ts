import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
// @vitest-environment happy-dom
import ConnectionGate from './ConnectionGate.vue'
import { listServerWorkspaces, loginToServer, setServerPassword } from '@/data/serverSession'

vi.mock('@/data/serverSession', () => ({
  activateSession: vi.fn(),
  createServerWorkspace: vi.fn(),
  listServerWorkspaces: vi.fn().mockResolvedValue([]),
  loadServerSession: vi.fn().mockResolvedValue(null),
  loginToServer: vi.fn(),
  setServerPassword: vi.fn(),
}))
vi.mock('@/data/mode', () => ({ setDataMode: vi.fn().mockResolvedValue(undefined) }))

describe('ConnectionGate', () => {
  it('does not expose a local-only data entry point', async () => {
    const wrapper = mount(ConnectionGate)
    expect(wrapper.emitted('ready')).toBeUndefined()
    expect(wrapper.text()).not.toContain('仅使用此设备本地数据')
  })

  it('shows a server login form with account and password fields', () => {
    const wrapper = mount(ConnectionGate)
    expect(wrapper.text()).toContain('登录服务器')
    expect(wrapper.find('input[autocomplete="username"]').exists()).toBe(true)
    expect(wrapper.find('input[autocomplete="current-password"]').exists()).toBe(true)
    // 记住登录是勾选项，不算凭据字段
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(true)
  })

  it('routes an employee first login to password setup without loading workspaces', async () => {
    vi.mocked(loginToServer).mockResolvedValue({
      username: '张三', csrfToken: 'csrf', role: 'worker', employeeId: 'emp-1', workspaceId: 'legacy', mustSetPassword: true,
    })
    const wrapper = mount(ConnectionGate)
    const inputs = wrapper.findAll('input')
    await inputs[0]!.setValue('张三')
    await inputs[1]!.setValue('activation-code')
    await wrapper.find('form').trigger('submit')
    expect(wrapper.text()).toContain('设置登录密码')
    expect(wrapper.text()).not.toContain('选择工作区')
    expect(listServerWorkspaces).not.toHaveBeenCalled()
    expect(setServerPassword).not.toHaveBeenCalled()
  })
})
