// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

/** 头像组件依赖 blob 解析，测试里直接打桩，避免真的走网络 */
vi.mock('@/database/blob', () => ({
  resolveUrl: vi.fn(async (id?: string) => (id ? `blob:mock-${id}` : undefined)),
}))

const GlassAvatar = (await import('@/components/glass/GlassAvatar.vue')).default

describe('GlassAvatar', () => {
  it('没有头像图片时回退到姓名首字母', async () => {
    const w = mount(GlassAvatar, { props: { name: '王安全', hue: 210, size: 40 } })
    await flushPromises()
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('安全')
  })

  it('给了 fileId 就渲染图片并解析出地址', async () => {
    const w = mount(GlassAvatar, { props: { name: '王安全', fileId: 'file_abc' } })
    await flushPromises()
    const img = w.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('blob:mock-file_abc')
    expect(w.text()).not.toContain('安全')
  })

  it('图片加载失败时回到首字母兜底', async () => {
    const w = mount(GlassAvatar, { props: { name: '王安全', src: '/broken.png' } })
    const img = w.find('img')
    expect(img.exists()).toBe(true)
    await img.trigger('error')
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('安全')
  })

  it('src 优先于 fileId', async () => {
    const w = mount(GlassAvatar, { props: { name: '王安全', src: '/direct.png', fileId: 'file_abc' } })
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe('/direct.png')
  })
})
import { certState, certAlert } from '@/utils/cert'

describe('证书有效期判定', () => {
  const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

  it('没有填写有效期时返回 null', () => {
    expect(certState('')).toBeNull()
    expect(certAlert(undefined)).toBeNull()
  })

  it('30 天内算临期，已过期算风险，远期算正常', () => {
    expect(certState(iso(120))?.tone).toBe('ok')
    expect(certState(iso(10))?.tone).toBe('warn')
    expect(certState(iso(-5))?.tone).toBe('risk')
  })

  it('只有临期和过期才返回提醒（列表里只显示需要关注的）', () => {
    expect(certAlert(iso(120))).toBeNull()
    expect(certAlert(iso(7))?.text).toContain('天后到期')
    expect(certAlert(iso(-3))?.text).toContain('已过期')
  })
})
