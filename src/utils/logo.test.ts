import { describe, expect, it } from 'vitest'
import { LOGO_MAX_SIDE, dataUrlBytes, fitLogoSize, isImageDataUrl } from '@/utils/logo'

describe('fitLogoSize', () => {
  it('小图不放大，原样返回', () => {
    expect(fitLogoSize(240, 80)).toEqual({ width: 240, height: 80, scale: 1 })
  })

  it('超长边等比缩到上限', () => {
    const r = fitLogoSize(1440, 480)
    expect(r.width).toBe(LOGO_MAX_SIDE)
    expect(r.height).toBe(160)
  })

  it('竖图按高度收敛，长宽比不变', () => {
    const r = fitLogoSize(300, 900)
    expect(r.height).toBe(LOGO_MAX_SIDE)
    expect(r.width).toBe(160)
  })

  it('非法尺寸不产出 0', () => {
    expect(fitLogoSize(0, 0)).toEqual({ width: 1, height: 1, scale: 1 })
  })
})

describe('isImageDataUrl', () => {
  it('识别常见图片 data URL', () => {
    expect(isImageDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(isImageDataUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(true)
    expect(isImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(true)
  })

  it('拒绝外链与空值', () => {
    expect(isImageDataUrl('https://example.com/logo.png')).toBe(false)
    expect(isImageDataUrl('')).toBe(false)
    expect(isImageDataUrl(undefined)).toBe(false)
  })
})

describe('dataUrlBytes', () => {
  it('按 base64 长度估算字节数', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3)
    expect(dataUrlBytes(undefined)).toBe(0)
  })
})