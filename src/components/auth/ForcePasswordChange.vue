<script setup lang="ts">
/**
 * 强制改密弹窗
 *
 * 触发条件：后端返回 weakPassword=true（当前密码命中 1234 / 123456 / admin 等初始弱口令）。
 * 此时除会话查询、改密、退出外，后端会 403 一切业务接口，所以这个弹窗不可关闭——
 * 不点「修改并重新登录」就进不了系统。
 */
import { computed, ref, watch } from 'vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import GlassField from '@/components/glass/GlassField.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import { changeServerPassword } from '@/data/serverSession'
import { ShieldAlert } from '@lucide/vue'

const props = defineProps<{ open: boolean }>()

const current = ref('')
const next = ref('')
const confirm = ref('')
const busy = ref(false)
const error = ref('')
const strength = ref(0)

/** 与后端 checkPasswordStrength 保持一致的本地提示，避免提交后才报错 */
function checkPassword(pwd: string): string | null {
  if (!pwd) return '新密码不能为空'
  if (pwd.length < 10) return '新密码至少 10 位'
  if (pwd.length > 128) return '新密码不能超过 128 位'
  if (/^\d+$/.test(pwd)) return '新密码不能是纯数字'
  if (/^(.)\1+$/.test(pwd)) return '新密码不能是同一个字符重复'
  const lower = pwd.toLowerCase()
  const weak = ['1234', '12345', '123456', '1234567', '12345678', '123456789', '1234567890', 'password', 'password1', 'password123', 'admin123', 'admin1234', 'administrator', 'qwertyuiop', 'qwerty123', 'abc123456', 'aa123456', 'a123456789', 'iloveyou', 'welcome123', 'projectos', 'projectos123']
  if (weak.includes(lower)) return '这个密码太常见了，换一个'
  if (lower.includes('password') || lower.includes('admin') || lower.includes('123456')) return '这个密码含有常见词根，换一个'
  if (!/[a-zA-Z]/.test(pwd) || !/\d/.test(pwd)) return '新密码需同时包含字母和数字'
  return null
}

const nextHint = computed(() => (next.value ? checkPassword(next.value) : null))

/** 强度：长度 + 大小写 + 数字 + 符号，四档 */
watch(next, (v) => {
  let score = 0
  if (v.length >= 10) score++
  if (v.length >= 14) score++
  if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++
  if (/\d/.test(v)) score++
  if (/[^A-Za-z0-9]/.test(v)) score++
  strength.value = Math.min(4, score)
})

const strengthLabel = computed(() => ['太弱', '偏弱', '中等', '较强', '很强'][strength.value] ?? '')
const strengthTone = computed(() => (strength.value <= 1 ? 'bg-risk' : strength.value === 2 ? 'bg-warn' : 'bg-ok'))

async function submit() {
  error.value = ''
  if (!current.value) {
    error.value = '请输入当前使用的密码'
    return
  }
  const hint = checkPassword(next.value)
  if (hint) {
    error.value = hint
    return
  }
  if (next.value !== confirm.value) {
    error.value = '两次输入的新密码不一致'
    return
  }
  if (next.value === current.value) {
    error.value = '新密码不能与当前密码相同'
    return
  }
  busy.value = true
  try {
    await changeServerPassword(current.value, next.value)
    // 后端已吊销会话，跳回登录页用新密码登录
    window.location.replace('/login.html?changed=1')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '修改密码失败'
  } finally {
    busy.value = false
  }
}

watch(
  () => props.open,
  (v) => {
    if (v) {
      current.value = ''
      next.value = ''
      confirm.value = ''
      error.value = ''
      strength.value = 0
    }
  },
)
</script>

<template>
  <GlassModal
    :open="open"
    :dismissible="false"
    title="请先修改初始密码"
    subtitle="检测到当前账号还在使用初始弱口令，改完才能进入系统"
    width="480px"
  >
    <div class="mb-4 flex items-start gap-2.5 rounded-2xl border border-warn/30 bg-warn/10 px-3.5 py-3">
      <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
      <p class="text-[12.5px] leading-relaxed text-ink-2">
        初始密码（如 1234）人人皆知，别人可以随意登录看到项目、成本、工资。为了数据和钱的安全，这一步必须改，不能跳过。
      </p>
    </div>

    <form class="grid gap-3.5" novalidate @submit.prevent="submit">
      <GlassField label="当前密码" required>
        <GlassInput v-model="current" type="password" placeholder="现在登录用的密码" autocomplete="current-password" />
      </GlassField>

      <GlassField label="新密码" required :error="nextHint ?? undefined" hint="至少 10 位，同时包含字母和数字，别用 password / admin 这类词">
        <GlassInput v-model="next" type="password" placeholder="设置一个新的登录密码" autocomplete="new-password" />
      </GlassField>

      <div v-if="next" class="-mt-1 flex items-center gap-2" aria-hidden="true">
        <div class="flex flex-1 gap-1">
          <span
            v-for="i in 4"
            :key="i"
            class="h-1 flex-1 rounded-full transition-colors"
            :class="i <= strength ? strengthTone : 'bg-nv-4'"
          />
        </div>
        <span class="w-10 text-right text-[11px] text-ink-3">{{ strengthLabel }}</span>
      </div>

      <GlassField label="确认新密码" required>
        <GlassInput v-model="confirm" type="password" placeholder="再输一次" autocomplete="new-password" />
      </GlassField>

      <p v-if="error" class="rounded-xl bg-risk/10 px-3 py-2 text-[12px] text-risk" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <GlassButton variant="primary" block :loading="busy" @click="submit">修改并重新登录</GlassButton>
    </template>
  </GlassModal>
</template>