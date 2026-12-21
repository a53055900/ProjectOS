import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// @vitest-environment happy-dom
import ConnectionGate from './ConnectionGate.vue'
import { listServerWorkspaces, loadServerSession, loginToServer, setServerPassword } from '@/data/serverSession'

vi.mock('@/data/serverSession', () => ({
  activateSession: vi.fn(),
  createServerWorkspace: vi.fn(),
  listServerWorkspaces: vi.fn().mockResolvedValue([]),
  loadServerSession: vi.fn().mockResolvedValue(null),
  loginToServer: vi.fn(),
  setServerPassword: vi.fn(),
}))
vi.mock('@/data/mode', () => ({ setDataMode: vi.fn().mockResolvedValue(undefined) }))

const adminSession = {
  username: 'admin',
  csrfToken: 'csrf',
  role: 'admin' as const,
  employeeId: null,
  workspaceId: null,
  mustSetPassword: false,
  weakPassword: false,
  permissions: null,
}

const defaultWorkspace = { id: 'ws-1', name: '默认工作区', status: 'active' }

async function signInAsAdmin(wrapper: ReturnType<typeof mount>) {
  const inputs = wrapper.findAll('input')
  await inputs[0]!.setValue('admin')
  await inputs[1]!.setValue('Xm@2026#Gc')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
}

/**
 * 模拟真实时序：进页面时还没有会话（显示登录框），登录成功后 cookie 有效。
 * 关键点——如果代码里还留着「登录后自动进默认帐套」，
 * continueWithWorkspace 能真的成功并 emit('ready')，断言才会失败；
 * 若这里始终返回 null，旧逻辑会因取不到会话而静默失败，测试就成了摆设。
 */
function sessionAvailableAfterLogin() {
  let calls = 0
  vi.mocked(loadServerSession).mockImplementation(async () => {
    calls += 1
    return calls === 1 ? null : adminSession
  })
}

beforeEach(() => {
  sessionStorage.clear()
  vi.mocked(loadServerSession).mockResolvedValue(null)
  vi.mocked(listServerWorkspaces).mockResolvedValue([])
  vi.mocked(loginToServer).mockReset()
})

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
      weakPassword: false, permissions: null,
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

  /* 2026-12-21：账号密码通过后不再自动进默认帐套，必须由使用者自己确认工作区 */
  it('stops at the workspace picker after login even when only one workspace exists', async () => {
    vi.mocked(loginToServer).mockResolvedValue(adminSession)
    vi.mocked(listServerWorkspaces).mockResolvedValue([defaultWorkspace])
    sessionAvailableAfterLogin()
    const wrapper = mount(ConnectionGate)
    await signInAsAdmin(wrapper)
    expect(wrapper.text()).toContain('选择工作区')
    expect(wrapper.emitted('ready')).toBeUndefined()
    // 下拉里已预选唯一工作区，但不代表可以替用户做主
    expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('ws-1')
  })

  it('enters the workspace only after the user clicks 进入工作区', async () => {
    vi.mocked(loginToServer).mockResolvedValue(adminSession)
    vi.mocked(listServerWorkspaces).mockResolvedValue([defaultWorkspace])
    sessionAvailableAfterLogin()
    const wrapper = mount(ConnectionGate)
    await signInAsAdmin(wrapper)
    expect(wrapper.emitted('ready')).toBeUndefined()
    await wrapper.find('.connect-button').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('ready')).toHaveLength(1)
  })

  /* 刷新 / 前进后退属于「已在这个帐套里」，不该打断；新开标签页才需要重选 */
  it('restores the workspace silently when this tab already picked one', async () => {
    sessionStorage.setItem('projectos.server.workspace', 'ws-1')
    vi.mocked(loadServerSession).mockResolvedValue(adminSession)
    vi.mocked(listServerWorkspaces).mockResolvedValue([defaultWorkspace])
    const wrapper = mount(ConnectionGate)
    await flushPromises()
    expect(wrapper.emitted('ready')).toHaveLength(1)
  })

  it('shows the picker when this tab has no workspace choice yet', async () => {
    vi.mocked(loadServerSession).mockResolvedValue(adminSession)
    vi.mocked(listServerWorkspaces).mockResolvedValue([defaultWorkspace])
    const wrapper = mount(ConnectionGate)
    await flushPromises()
    expect(wrapper.text()).toContain('选择工作区')
    expect(wrapper.emitted('ready')).toBeUndefined()
  })
})