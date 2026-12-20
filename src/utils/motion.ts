/**
 * 动效公共工具。
 *
 * 只放两件事：
 *   1. reduced-motion 判定（全站唯一入口，避免每个组件各写一遍 media query 判断）；
 *   2. 用 anime.js v4 做「连续数值」动画的统一封装（数字滚动、环形进度）。
 *
 * 边界：这里只处理数值插值，元素位移/透明度仍交给 CSS（motion.css 里的 token 与 keyframes），
 * 因为 CSS 动画跑在合成层，掉帧概率比每帧回写 style 低。
 */
import { animate } from 'animejs'

/** 用户是否要求减少动效（系统辅助功能设置） */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 统一曲线：与 motion.css 的 --ease-out / --spring 对齐，不另造一套 */
export const EASE = {
  out: 'outCubic',
  outExpo: 'outExpo',
  spring: 'outBack',
} as const

export interface TweenNumberOptions {
  /** 起始值，默认取 0（从零滚上来） */
  from?: number
  /** 时长，毫秒 */
  duration?: number
  /** anime 缓动名，默认 outExpo */
  ease?: keyof typeof EASE
  /** 每帧回调：拿到当前值与进度（0~1） */
  onUpdate: (value: number) => void
  onComplete?: () => void
}

/** 数值补间：返回停止函数，组件卸载时调用避免内存泄漏 */
export function tweenNumber(to: number, opts: TweenNumberOptions): () => void {
  const { from = 0, duration = 620, ease = 'outExpo', onUpdate, onComplete } = opts

  // 减动效：一帧到位，不做插值
  if (prefersReducedMotion()) {
    onUpdate(to)
    onComplete?.()
    return () => {}
  }

  const state = { v: from }
  const anim = animate(state, {
    v: to,
    duration,
    ease: EASE[ease],
    onUpdate: () => onUpdate(state.v),
    onComplete: () => onComplete?.(),
  })
  return () => {
    try {
      anim.pause()
    } catch {
      /* 已结束的动画 pause 会静默失败，忽略 */
    }
  }
}