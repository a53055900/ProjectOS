<script setup lang="ts">
/** 玻璃输入框 / 下拉 / 多行文本：统一样式与交互态 */
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue?: string | number
    type?: 'text' | 'number' | 'date' | 'time' | 'password' | 'search' | 'tel' | 'email' | 'textarea'
    placeholder?: string
    /** 字段标签，渲染在输入框上方 */
    label?: string
    accessibleName?:string
    disabled?: boolean
    size?: 'sm' | 'md'
    /** 原生 select 选项（传入后渲染为下拉） */
    options?: { value: string; label: string }[]
    rows?: number
    suffix?: string
    clearable?: boolean
    /** 校验错误：非空时输入框抖动、边框转红，并在下方淡入提示 */
    error?: string
    /** 浮动标签：聚焦或有值时占位文字缩小上移，空且未聚焦时居中显示 */
    floating?: boolean
    /** 浏览器自动填充提示（登录 / 改密表单用，便于密码管理器识别） */
    autocomplete?: string
  }>(),
  { type: 'text', size: 'md', rows: 3 },
)

const emit = defineEmits<{ 'update:modelValue': [value: string | number | undefined]; blur: []; enter: [] }>()

function onBlur() {
  emit('blur')
}

const focused = ref(false)
const shakeKey = ref(0)
const hasValue = computed(() => props.modelValue !== undefined && props.modelValue !== null && String(props.modelValue) !== '')
const floatOn = computed(() => props.floating && !isSelectValue() && !isTextareaValue() && props.type !== 'date' && props.type !== 'time')

function isSelectValue() {
  return Array.isArray(props.options)
}
function isTextareaValue() {
  return props.type === 'textarea'
}

watch(
  () => props.error,
  (v) => {
    if (v) shakeKey.value += 1
  },
)

const isTextarea = computed(() => props.type === 'textarea')
const isSelect = computed(() => Array.isArray(props.options))

/** 原生 select 的当前展示文案：用于 title 兜底，避免长名称被裁后无法查看 */
const selectLabel = computed(() => {
  if (!Array.isArray(props.options)) return ''
  const v = String(props.modelValue ?? '')
  return props.options.find((o) => o.value === v)?.label ?? ''
})

function onInput(e: Event) {
  const el = e.target as HTMLInputElement
  emit('update:modelValue', props.type === 'number' ? (el.value === '' ? undefined : Number(el.value)) : el.value)
}
function onChange(e: Event) {
  const el = e.target as HTMLSelectElement
  emit('update:modelValue', el.value)
}
</script>

<template>
  <div class="w-full">
    <label v-if="label" class="mb-1.5 block text-[12.5px] font-medium text-ink-2">{{ label }}</label>
    <div class="relative w-full">
      <span
        v-if="$slots.icon"
      class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 [&>svg]:h-4 [&>svg]:w-4"
    >
      <slot name="icon" />
    </span>

    <textarea
      v-if="isTextarea"
      :value="modelValue as string"
      :rows="rows"
      :placeholder="placeholder"
      :aria-label="accessibleName || label || undefined"
      :disabled="disabled"
      class="focus-ring w-full resize-none rounded-[14px] border border-glass-line bg-nv-2 px-3.5 py-2.5 text-[13.5px] text-ink-1 placeholder:text-ink-4 transition-colors hover:border-glass-line-2 disabled:opacity-40"
      :class="[$slots.icon && 'pl-9']"
      @input="onInput"
      @blur="onBlur"
    />
    <select
      v-else-if="isSelect"
      :value="modelValue"
      :disabled="disabled"
      :title="selectLabel"
      :aria-label="accessibleName || label || undefined"
      class="focus-ring w-full min-w-0 appearance-none truncate rounded-[14px] border border-glass-line bg-nv-2 bg-[image:none] py-0 pl-3.5 text-[13.5px] leading-[1.45] text-ink-1 transition-colors hover:border-glass-line-2 disabled:opacity-40"
      :class="[size === 'sm' ? 'h-9 pr-7 text-[13px]' : 'h-10.5 pr-9', $slots.icon && 'pl-9']"
      @change="onChange"
      @blur="onBlur"
    >
      <option v-for="o in options" :key="o.value" :value="o.value" class="bg-[var(--dropdown-bg)] text-[var(--dropdown-fg)]">
        {{ o.label }}
      </option>
    </select>
    <input
      v-else
      :key="shakeKey"
      :value="modelValue"
      :type="type" :aria-label="accessibleName || label || undefined"
      :autocomplete="autocomplete"
      :placeholder="floatOn ? ' ' : placeholder"
      :disabled="disabled"
      class="focus-ring w-full rounded-[14px] border bg-nv-2 px-3.5 text-[13.5px] text-ink-1 transition-colors placeholder:text-ink-4 hover:border-glass-line-2 disabled:opacity-40"
      :class="[
        size === 'sm' ? 'h-9' : 'h-10.5',
        $slots.icon && 'pl-9',
        suffix && (size === 'sm' ? 'pr-8' : 'pr-12'),
        error ? 'border-risk/70 m-shake' : 'border-glass-line',
        floatOn && 'pt-4',
        type === 'date' && !focused && 'text-transparent',
      ]"
      @input="onInput"
      @keyup.enter="emit('enter')"
      @focus="focused = true"
      @blur="focused = false; onBlur()"
    />
    <!-- 原生日期控件按浏览器语言显示成 mm/dd/yyyy，这里统一叠一层 YYYY-MM-DD，
         点击与日历弹层的行为仍由原生 input 负责 -->
    <span
      v-if="type === 'date' && !focused"
      class="pointer-events-none absolute top-1/2 -translate-y-1/2 text-[13.5px] whitespace-nowrap"
      :class="[hasValue ? 'text-ink-1' : 'text-ink-4', $slots.icon ? 'left-9' : 'left-3.5']"
    >
      {{ hasValue ? modelValue : '年-月-日' }}
    </span>

    <span
      v-if="floatOn && placeholder"
      class="pointer-events-none absolute left-3.5 origin-left text-ink-4 transition-all duration-200"
      :class="[
        focused || hasValue ? 'top-1.5 text-[12px]' : (size === 'sm' ? 'top-1/2 -translate-y-1/2 text-[13px]' : 'top-1/2 -translate-y-1/2 text-[13.5px]'),
        $slots.icon && 'left-9',
      ]"
      :style="{ transitionTimingFunction: 'var(--ease-out)' }"
    >
      {{ placeholder }}
    </span>

    <span
      v-if="suffix"
      class="pointer-events-none absolute top-1/2 -translate-y-1/2 text-[12px] text-ink-3"
      :class="size === 'sm' ? 'right-2.5' : 'right-3.5'"
    >
      {{ suffix }}
    </span>

    <svg
      v-if="isSelect"
      class="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
      :class="size === 'sm' ? 'right-2' : 'right-3.5'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>

    <button
      v-if="clearable && modelValue !== '' && modelValue !== undefined && !disabled"
      type="button"
      class="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-ink-3 transition-colors hover:bg-nv-5 hover:text-ink-1"
      @click="emit('update:modelValue', undefined)"
    >
      <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
    </div>
    <p v-if="error" class="m-drop mt-1 pl-1 text-[12px] text-risk">{{ error }}</p>
  </div>
</template>
