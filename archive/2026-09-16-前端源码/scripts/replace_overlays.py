#!/usr/bin/env python3
"""将硬编码的白色叠层（表面着色）替换为可主题化的中性色调工具类。
深色主题下 --color-nv-* 为白半透明，浅色下为黑半透明，从而保持双主题观感一致。
保留：纯色按钮/头像/进度填充上的 text-white、bg-white（实心）、bg-white/25 等内容色。
跳过 GlassButton.vue（其 border-white 在彩色按钮上，需保持白色）。
"""
import os
import re

ROOT = '/Users/sunxianfeng/WorkBuddy/2026-09-01-18-27-48/src'
SKIP = {'GlassButton.vue'}

bg_map = {
    'bg-white/[0.035]': 'bg-nv-1',
    'bg-white/[0.02]': 'bg-nv-1',
    'bg-white/[0.03]': 'bg-nv-1',
    'bg-white/[0.045]': 'bg-nv-2',
    'bg-white/[0.04]': 'bg-nv-2',
    'bg-white/[0.05]': 'bg-nv-2',
    'bg-white/[0.055]': 'bg-nv-3',
    'bg-white/[0.06]': 'bg-nv-3',
    'bg-white/[0.07]': 'bg-nv-4',
    'bg-white/[0.08]': 'bg-nv-4',
    'bg-white/[0.09]': 'bg-nv-4',
    'bg-white/[0.1]': 'bg-nv-5',
    'bg-white/[0.11]': 'bg-nv-5',
    'bg-white/[0.12]': 'bg-nv-5',
    'bg-white/[0.13]': 'bg-nv-5',
    'bg-white/[0.15]': 'bg-nv-5',
    'bg-white/10': 'bg-nv-5',
    'bg-white/12': 'bg-nv-5',
    'bg-white/15': 'bg-nv-5',
}
border_map = {
    'border-white/[0.04]': 'border-nv-line',
    'border-white/[0.06]': 'border-nv-line',
    'border-white/[0.08]': 'border-nv-line',
    'border-white/12': 'border-nv-line',
    'border-white/15': 'border-nv-line',
    'border-white/2': 'border-nv-line',
}
ring_map = {
    'ring-white/[0.06]': 'ring-nv-line',
}

# 排序：长键优先，避免短键误匹配
bg_items = sorted(bg_map.items(), key=lambda kv: len(kv[0]), reverse=True)
border_items = sorted(border_map.items(), key=lambda kv: len(kv[0]), reverse=True)
ring_items = sorted(ring_map.items(), key=lambda kv: len(kv[0]), reverse=True)


def apply_replace(text):
    for k, v in bg_items:
        text = text.replace(k, v)
    for k, v in border_items:
        text = text.replace(k, v)
    for k, v in ring_items:
        text = text.replace(k, v)
    return text


changed = []
for dirpath, _, files in os.walk(ROOT):
    for fn in files:
        if not fn.endswith('.vue'):
            continue
        if fn in SKIP:
            continue
        p = os.path.join(dirpath, fn)
        with open(p, 'r', encoding='utf-8') as f:
            src = f.read()
        out = apply_replace(src)
        if out != src:
            with open(p, 'w', encoding='utf-8') as f:
                f.write(out)
            changed.append(fn)

print('changed files:', len(changed))
for c in changed:
    print(' -', c)
