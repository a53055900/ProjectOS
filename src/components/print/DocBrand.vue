<script setup lang="ts">
/**
 * 单据抬头品牌块：公司 logo + 公司名（可选副标题）。
 *
 * 为什么单独抽一个组件：
 * 1) 所有单据/打印页共用一处，以后加新单据不用再抄一遍 img + 名字；
 * 2) 打印页不在 MainLayout 里，不会走 app.init()，这里统一做一次配置补水，
 *    否则改完公司名/logo，单据上还是默认值。
 */
import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'

const props = withDefaults(
  defineProps<{
    /** 不传则用设置里的公司名 */
    // eslint-disable-next-line vue/require-default-prop
    orgName?: string
    /** 不传则用设置里上传的 logo（故意不给默认值，undefined 才有「回落到设置」的语义） */
    // eslint-disable-next-line vue/require-default-prop
    orgLogo?: string
    /** 公司名下方的说明（如「工程结算书」「月度报表」） */
    // eslint-disable-next-line vue/require-default-prop
    subtitle?: string
    /** 纸张内嵌时用更小的尺寸 */
    size?: 'sm' | 'md'
  }>(),
  { size: 'md' },
)

const settings = useSettingsStore()
// 打印/单据页独立入口，主动把服务端配置取回来（全局只跑一次）
void settings.hydrateOnce()

const name = computed(() => props.orgName || settings.settings.orgName)
const logo = computed(() => props.orgLogo ?? settings.settings.orgLogo)
</script>

<template>
  <div class="doc-brand" :class="size === 'sm' ? 'doc-brand-sm' : ''">
    <img v-if="logo" :src="logo" :alt="`${name} Logo`" class="doc-brand-logo" />
    <p class="doc-brand-name">{{ name }}</p>
    <p v-if="subtitle" class="doc-brand-sub">{{ subtitle }}</p>
  </div>
</template>

<style scoped>
/* 打印用色一律走纯灰阶，避免深色主题把抬头染黑 */
.doc-brand-logo {
  display: block;
  height: 34px;
  width: auto;
  max-width: 180px;
  object-fit: contain;
  margin-bottom: 6px;
}
.doc-brand-sm .doc-brand-logo {
  height: 26px;
  max-width: 140px;
  margin-bottom: 4px;
}
.doc-brand-name {
  font-size: 13px;
  letter-spacing: 0.08em;
  color: #333;
  line-height: 1.35;
}
.doc-brand-sm .doc-brand-name {
  font-size: 12px;
}
.doc-brand-sub {
  margin-top: 2px;
  font-size: 11px;
  color: #777;
}
</style>