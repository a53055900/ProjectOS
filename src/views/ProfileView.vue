<script setup lang="ts">
/** 个人信息：完善资料 / 修改登录密码 / 账号状态与登录记录 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassInput from '@/components/glass/GlassInput.vue'
import GlassBadge from '@/components/glass/GlassBadge.vue'
import GlassAvatar from '@/components/glass/GlassAvatar.vue'
import GlassModal from '@/components/glass/GlassModal.vue'
import { useToast } from '@/composables/useToast'
import { logoutFromServer } from '@/data/serverSession'
import { deleteBlob, resolveUrl, saveBlob } from '@/database/blob'
import { profileService, type LoginHistoryRow, type ProfileData } from '@/services/profileService'
import { refreshMyAvatar } from '@/composables/useMyAvatar'
import { fmtDate, relativeDay } from '@/utils'
import { PASSWORD_HINT, passwordError } from '@/utils/passwordPolicy'
import { AVATAR_MAX_BYTES, isAvatarFile, makeAvatarBlob } from '@/utils/image'
import { certState } from '@/utils/cert'
import { CalendarClock, Camera, Check, KeyRound, LogOut, ShieldAlert, ShieldCheck, Trash2, UserRound } from '@lucide/vue'

const router = useRouter()
const toast = useToast()

const loading = ref(true)
const loadError = ref('')
const profile = ref<ProfileData | null>(null)
const history = ref<LoginHistoryRow[]>([])

const isAdmin = computed(() => profile.value?.role === 'admin')
const displayName = computed(() => profile.value?.displayName || profile.value?.username || '我')

/* ---------- 基本资料 ---------- */
const form = ref({
  displayName: '',
  phone: '',
  skill: '',
  remark: '',
  avatarHue: 210,
  email: '',
  emergencyContact: '',
  emergencyPhone: '',
  certName: '',
  certExpiry: '',
})
const saving = ref(false)
const dirty = ref(false)
const HUES = [210, 265, 160, 30, 340, 190, 90, 0]

function fillForm(p: ProfileData) {
  const e = p.employee
  form.value = {
    displayName: p.role === 'admin' ? p.displayName : (e?.name ?? p.displayName),
    phone: (p.role === 'admin' ? p.contactPhone : e?.phone) ?? '',
    skill: e?.skill ?? '',
    remark: e?.remark ?? '',
    avatarHue: e?.avatarHue ?? 210,
    email: e?.email ?? '',
    emergencyContact: e?.emergencyContact ?? '',
    emergencyPhone: e?.emergencyPhone ?? '',
    certName: e?.certName ?? '',
    certExpiry: e?.certExpiry ?? '',
  }
  dirty.value = false
}

function onEdit() {
  dirty.value = true
}

const avatarFileId = computed(() => profile.value?.avatarFileId || profile.value?.employee?.avatarFileId || '')

const completeness = computed(() => {
  const p = profile.value
  if (!p) return 0
  if (p.role === 'admin') {
    const items = [p.displayName && p.displayName !== p.username, p.contactPhone, p.avatarFileId]
    return Math.round((items.filter(Boolean).length / items.length) * 100)
  }
  const e = p.employee
  if (!e) return 0
  const items = [
    e.avatarFileId,
    e.phone,
    e.skill,
    e.email,
    e.emergencyContact,
    e.emergencyPhone,
    e.certName,
    e.remark,
  ]
  return Math.round((items.filter(Boolean).length / items.length) * 100)
})

/* ---------- 档案信息（只读，管理员维护） ---------- */
const archive = computed(() => {
  const e = profile.value?.employee
  return [
    { label: '姓名', value: e?.name ?? '' },
    { label: '工号', value: e?.code ?? '' },
    { label: '部门', value: e?.department ?? '' },
    { label: '岗位', value: e?.position ?? '' },
  ]
})

/* ---------- 头像上传 ---------- */
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

function pickAvatar() {
  if (uploading.value) return
  fileInput.value?.click()
}

async function onAvatarChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!isAvatarFile(file)) {
    toast.err('格式不支持', '支持 JPG、PNG、WebP、GIF')
    return
  }
  if (file.size > AVATAR_MAX_BYTES) {
    toast.err('图片太大', '请选择 5MB 以内的图片，会自动裁成方形')
    return
  }
  uploading.value = true
  try {
    const blob = await makeAvatarBlob(file)
    const name = `avatar-${profile.value?.username ?? 'me'}-${Date.now()}.jpg`
    const fileId = await saveBlob(new File([blob], name, { type: 'image/jpeg' }), name)
    const old = avatarFileId.value
    await profileService.update({ avatarFileId: fileId })
    await resolveUrl(fileId)
    if (old && old !== fileId) void deleteBlob(old)
    await load()
    refreshMyAvatar()
    toast.ok('头像已更新', '侧边栏和人员卡片都会同步')
  } catch (e) {
    toast.err('头像上传失败', (e as Error).message)
  } finally {
    uploading.value = false
  }
}

async function removeAvatar() {
  const old = avatarFileId.value
  if (!old) return
  uploading.value = true
  try {
    await profileService.update({ avatarFileId: '' })
    void deleteBlob(old)
    await load()
    refreshMyAvatar()
    toast.ok('已移除头像', '改用姓名首字母 + 渐变底色')
  } catch (e) {
    toast.err('移除失败', (e as Error).message)
  } finally {
    uploading.value = false
  }
}

/* ---------- 证书到期提示 ---------- */
const certStatus = computed(() => certState(form.value.certExpiry))

function phoneInvalid(v: string) {
  return Boolean(v) && !/^[0-9+\-\s()]{5,32}$/.test(v.trim())
}
function emailInvalid(v: string) {
  return Boolean(v) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
}

async function saveProfile() {
  const p = profile.value
  if (!p) return
  if (phoneInvalid(form.value.phone)) {
    toast.err('手机号格式不对', '只填数字、空格、+、- 和括号')
    return
  }
  if (phoneInvalid(form.value.emergencyPhone)) {
    toast.err('紧急联系电话格式不对', '只填数字、空格、+、- 和括号')
    return
  }
  if (emailInvalid(form.value.email)) {
    toast.err('邮箱格式不对', '比如 name@company.com')
    return
  }
  saving.value = true
  try {
    if (p.role === 'admin') {
      await profileService.update({
        displayName: form.value.displayName.trim(),
        phone: form.value.phone.trim(),
      })
    } else {
      await profileService.update({
        phone: form.value.phone.trim(),
        skill: form.value.skill.trim(),
        remark: form.value.remark.trim(),
        avatarHue: form.value.avatarHue,
        email: form.value.email.trim(),
        emergencyContact: form.value.emergencyContact.trim(),
        emergencyPhone: form.value.emergencyPhone.trim(),
        certName: form.value.certName.trim(),
        certExpiry: form.value.certExpiry,
      })
    }
    await load()
    refreshMyAvatar()
    toast.ok('资料已保存')
  } catch (e) {
    toast.err('保存失败', (e as Error).message)
  } finally {
    saving.value = false
  }
}

/* ---------- 修改密码 ---------- */
const pwd = ref({ current: '', next: '', confirm: '' })
const pwdError = ref('')
const pwdSaving = ref(false)
const showPwd = ref(false)

const canSubmitPwd = computed(
  () => Boolean(pwd.value.current && pwd.value.next && pwd.value.confirm) && !pwdSaving.value,
)

function resetPwd() {
  pwd.value = { current: '', next: '', confirm: '' }
  pwdError.value = ''
}

async function submitPassword() {
  pwdError.value = ''
  const min = profile.value?.passwordRule.min ?? 4
  if (!pwd.value.current) { pwdError.value = '请输入当前密码'; return }
  const bad = passwordError(pwd.value.next, profile.value?.username)
  if (bad) { pwdError.value = bad; return }
  if (pwd.value.next.length < min) { pwdError.value = `新密码至少 ${min} 位`; return }
  if (pwd.value.next !== pwd.value.confirm) { pwdError.value = '两次输入的新密码不一致'; return }
  pwdSaving.value = true
  try {
    await profileService.changePassword(pwd.value.current, pwd.value.next)
    resetPwd()
    toast.ok('登录密码已更新', '下次登录请用新密码')
  } catch (e) {
    pwdError.value = (e as Error).message
  } finally {
    pwdSaving.value = false
  }
}

/* ---------- 登录记录 ---------- */
const logoutOpen = ref(false)
const loggingOut = ref(false)

async function doLogout() {
  loggingOut.value = true
  try {
    await logoutFromServer()
    window.location.replace('/login.html')
  } catch {
    window.location.replace('/login.html')
  } finally {
    loggingOut.value = false
  }
}

function fmtTime(at: number | null | undefined) {
  if (!at) return '暂无记录'
  return new Date(at).toLocaleString('zh-CN', { hour12: false })
}

function shortUa(ua: string) {
  const s = ua || ''
  if (/Edg\//.test(s)) return 'Edge'
  if (/Chrome\//.test(s) && !/Edg\//.test(s)) return 'Chrome'
  if (/Safari\//.test(s) && !/Chrome\//.test(s)) return 'Safari'
  if (/Firefox\//.test(s)) return 'Firefox'
  if (/curl/i.test(s)) return '命令行'
  return '其他客户端'
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [p, h] = await Promise.all([
      profileService.get(),
      profileService.myLoginHistory(6).catch(() => [] as LoginHistoryRow[]),
    ])
    profile.value = p
    history.value = h
    fillForm(p)
  } catch (e) {
    loadError.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="page-surface anim-in">
    <PageHeader title="个人信息" subtitle="完善自己的联系方式、查看账号状态、修改登录密码">
      <template #actions>
        <GlassButton variant="ghost" size="sm" @click="router.push('/')">回到工作台</GlassButton>
      </template>
    </PageHeader>

    <div v-if="loading" class="grid gap-3 lg:grid-cols-3">
      <div class="glass h-64 animate-pulse rounded-[22px] lg:col-span-2" />
      <div class="glass h-64 animate-pulse rounded-[22px]" />
    </div>

    <GlassCard v-else-if="loadError" title="个人信息加载失败" :subtitle="loadError">
      <div class="flex items-center gap-3">
        <GlassBadge label="连不上服务器" tone="risk" />
        <GlassButton variant="secondary" size="sm" @click="load">重试</GlassButton>
      </div>
    </GlassCard>

    <div v-else-if="profile" class="grid gap-3 lg:grid-cols-3">
      <!-- 左：资料 + 密码 -->
      <div class="grid content-start gap-3 lg:col-span-2">
        <GlassCard title="基本资料" subtitle="手机号、工种和备注由你自己维护；姓名、部门、岗位由管理员在人员管理里改">
          <div class="mb-4 flex flex-wrap items-center gap-3">
            <!-- 头像：点一下就换，拖不了也没关系 -->
            <button
              type="button"
              class="group focus-ring relative shrink-0 rounded-full"
              :title="avatarFileId ? '更换头像' : '上传头像'"
              :disabled="uploading"
              @click="pickAvatar"
            >
              <GlassAvatar :name="displayName" :hue="form.avatarHue" :file-id="avatarFileId" :size="64" />
              <span
                class="absolute inset-0 grid place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                :class="uploading ? 'opacity-100' : ''"
              >
                <span v-if="uploading" class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                <Camera v-else class="h-5 w-5" />
              </span>
            </button>
            <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onAvatarChange" />

            <div class="min-w-0 flex-1 leading-tight">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[15px] font-medium text-ink-1">{{ displayName }}</span>
                <GlassBadge :label="isAdmin ? '管理员' : (profile.employee?.position || '一线员工')" tone="accent" size="xs" :dot="false" />
                <GlassBadge v-if="profile.account.needsActivation" label="待激活" tone="warn" size="xs" />
              </div>
              <p class="mt-0.5 text-[11.5px] text-ink-3">
                登录账号 {{ profile.account.username }}<span v-if="profile.employee?.code"> · 工号 {{ profile.employee.code }}</span>
              </p>
              <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                <button type="button" class="text-accent hover:opacity-70" :disabled="uploading" @click="pickAvatar">
                  {{ avatarFileId ? '更换头像' : '上传头像' }}
                </button>
                <button
                  v-if="avatarFileId"
                  type="button"
                  class="inline-flex items-center gap-1 text-ink-4 hover:text-risk"
                  :disabled="uploading"
                  @click="removeAvatar"
                >
                  <Trash2 class="h-3 w-3" /> 移除
                </button>
                <span class="text-ink-4">JPG / PNG / WebP，5MB 内自动裁方</span>
              </div>
            </div>
            <div class="w-full sm:w-40">
              <div class="mb-1 flex items-center justify-between text-[11px] text-ink-3">
                <span>资料完整度</span>
                <span class="t-num">{{ completeness }}%</span>
              </div>
              <div class="h-1.5 overflow-hidden rounded-full bg-nv-4">
                <div
                  class="h-full rounded-full transition-[width] duration-500"
                  :style="{ width: completeness + '%', background: 'linear-gradient(90deg,#0A84FF,#5E5CE6)' }"
                />
              </div>
            </div>
          </div>

          <!-- 档案信息：管理员维护，只读展示 -->
          <div v-if="!isAdmin" class="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div v-for="kv in archive" :key="kv.label" class="rounded-[12px] bg-nv-2/60 px-2.5 py-1.5 leading-tight">
              <p class="text-[10.5px] text-ink-4">{{ kv.label }}</p>
              <p class="truncate text-[12.5px] text-ink-2" :title="kv.value">{{ kv.value || '—' }}</p>
            </div>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <template v-if="isAdmin">
              <GlassInput v-model="form.displayName" label="显示名" placeholder="比如 孙显峰" @update:model-value="onEdit" />
              <GlassInput v-model="form.phone" type="tel" label="联系电话" placeholder="选填" @update:model-value="onEdit" />
            </template>
            <template v-else>
              <GlassInput v-model="form.phone" type="tel" label="手机号" placeholder="现场联系用" @update:model-value="onEdit" />
              <GlassInput v-model="form.email" type="email" label="邮箱（选填）" placeholder="name@company.com" @update:model-value="onEdit" />
              <GlassInput v-model="form.skill" label="工种 / 技能" placeholder="比如 弱电、光缆、监控调试" @update:model-value="onEdit" />
              <GlassInput :model-value="profile.employee?.hireDate ? fmtDate(profile.employee.hireDate) : ''" label="入职日期" disabled />

              <GlassInput
                v-model="form.emergencyContact"
                label="紧急联系人"
                placeholder="姓名 / 关系，比如 张敏（配偶）"
                @update:model-value="onEdit"
              />
              <GlassInput
                v-model="form.emergencyPhone"
                type="tel"
                label="紧急联系电话"
                placeholder="现场出事先打这个"
                @update:model-value="onEdit"
              />

              <div>
                <GlassInput v-model="form.certName" label="主要证书" placeholder="比如 高压电工证 / 登高证" @update:model-value="onEdit" />
                <p v-if="certStatus" class="mt-1.5 flex items-center gap-1 text-[11px]" :class="{
                  'text-risk': certStatus.tone === 'risk',
                  'text-warn': certStatus.tone === 'warn',
                  'text-ink-4': certStatus.tone === 'ok',
                }">
                  <ShieldAlert v-if="certStatus.tone !== 'ok'" class="h-3 w-3" />
                  <ShieldCheck v-else class="h-3 w-3" />
                  {{ certStatus.text }}
                </p>
              </div>
              <div>
                <GlassInput v-model="form.certExpiry" type="date" label="证书有效期至" @update:model-value="onEdit" />
                <p class="mt-1.5 flex items-center gap-1 text-[11px] text-ink-4">
                  <CalendarClock class="h-3 w-3" /> 到期前 30 天会在这里标红提醒
                </p>
              </div>

              <div class="sm:col-span-2">
                <GlassInput v-model="form.remark" type="textarea" :rows="2" label="备注" placeholder="比如 可出工区域、擅长的系统" @update:model-value="onEdit" />
              </div>
            </template>
          </div>

          <div v-if="!isAdmin" class="mt-3">
            <p class="mb-1.5 text-[12.5px] font-medium text-ink-2">头像底色<span class="ml-1 text-[11px] text-ink-4">（没上传照片时用这个）</span></p>
            <div class="flex flex-wrap items-center gap-2">
              <button
                v-for="h in HUES"
                :key="h"
                type="button"
                class="focus-ring h-7 w-7 rounded-full ring-offset-2 ring-offset-transparent transition-transform hover:scale-110"
                :class="form.avatarHue === h ? 'ring-2 ring-accent' : 'ring-1 ring-white/25'"
                :style="{ background: `linear-gradient(145deg, hsl(${h} 72% 58%), hsl(${(h + 42) % 360} 68% 42%))` }"
                :title="`头像色 ${h}`"
                @click="form.avatarHue = h; onEdit()"
              />
            </div>
          </div>

          <div class="mt-4 flex items-center gap-2">
            <GlassButton variant="primary" size="sm" :loading="saving" :disabled="!dirty || saving" @click="saveProfile">
              保存资料
            </GlassButton>
            <GlassButton v-if="dirty" variant="ghost" size="sm" @click="fillForm(profile)">放弃修改</GlassButton>
            <span v-if="!dirty" class="text-[11.5px] text-ink-4">改动后点「保存资料」才会生效</span>
          </div>
        </GlassCard>

        <GlassCard title="修改登录密码" subtitle="只需 4 位以上，不用凑符号">
          <div class="grid gap-3 sm:grid-cols-3">
            <GlassInput v-model="pwd.current" :type="showPwd ? 'text' : 'password'" label="当前密码" placeholder="登录时用的密码" />
            <GlassInput v-model="pwd.next" :type="showPwd ? 'text' : 'password'" label="新密码" placeholder="至少 4 位" />
            <GlassInput v-model="pwd.confirm" :type="showPwd ? 'text' : 'password'" label="再输一次" placeholder="和新密码一致" />
          </div>
          <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p class="text-[11.5px] text-ink-4">{{ PASSWORD_HINT }}</p>
            <button type="button" class="text-[11.5px] text-accent hover:opacity-70" @click="showPwd = !showPwd">
              {{ showPwd ? '隐藏密码' : '显示密码' }}
            </button>
          </div>
          <p v-if="pwdError" class="mt-2 rounded-[12px] bg-risk/10 px-3 py-2 text-[12px] text-risk">{{ pwdError }}</p>
          <div class="mt-3 flex items-center gap-2">
            <GlassButton variant="primary" size="sm" :loading="pwdSaving" :disabled="!canSubmitPwd" @click="submitPassword">
              <KeyRound class="mr-1 h-3.5 w-3.5" /> 保存新密码
            </GlassButton>
            <GlassButton v-if="pwd.current || pwd.next || pwd.confirm" variant="ghost" size="sm" @click="resetPwd">清空</GlassButton>
          </div>
          <p class="mt-3 text-[11.5px] text-ink-4">
            改完密码不会踢掉当前登录，8 小时内仍有效；别的设备下次登录需要用新密码。
          </p>
        </GlassCard>
      </div>

      <!-- 右：账号状态 + 登录记录 + 快捷 -->
      <div class="grid gap-3 content-start">
        <GlassCard title="账号状态">
          <dl class="grid gap-2.5 text-[12.5px]">
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">账号</dt>
              <dd class="truncate font-medium text-ink-1">{{ profile.account.username }}</dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">身份</dt>
              <dd><GlassBadge :label="isAdmin ? '管理员' : '一线员工'" tone="accent" size="xs" :dot="false" /></dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">密码</dt>
              <dd class="flex items-center gap-1.5 text-ink-1">
                <ShieldCheck class="h-3.5 w-3.5 text-ok" />
                {{ profile.account.hasPassword ? '已设置' : '未设置' }}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">上次登录</dt>
              <dd class="text-right text-ink-1">
                {{ profile.login.lastAt ? relativeDay(new Date(profile.login.lastAt).toISOString()) : '暂无' }}
                <span v-if="profile.login.lastIp" class="block text-[10.5px] text-ink-4">{{ profile.login.lastIp }}</span>
              </dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">近 30 天登录</dt>
              <dd class="t-num text-ink-1">{{ profile.login.count30 }} 次</dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-ink-3">会话时长</dt>
              <dd class="text-ink-1">8 小时</dd>
            </div>
          </dl>
        </GlassCard>

        <GlassCard title="最近登录" subtitle="只显示自己的账号">
          <div v-if="!history.length" class="text-[12px] text-ink-4">暂无记录</div>
          <ul v-else class="grid gap-2">
            <li v-for="(h, i) in history" :key="i" class="flex items-start gap-2 text-[11.5px]">
              <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" :class="h.ok ? 'bg-ok' : 'bg-risk'" />
              <div class="min-w-0 flex-1 leading-tight">
                <p class="text-ink-2">{{ fmtTime(h.at) }}</p>
                <p class="mt-0.5 text-ink-4">{{ shortUa(h.ua) }}<span v-if="h.ip"> · {{ h.ip }}</span></p>
              </div>
              <GlassBadge :label="h.ok ? '成功' : '失败'" :tone="h.ok ? 'ok' : 'risk'" size="xs" :dot="false" />
            </li>
          </ul>
        </GlassCard>

        <GlassCard title="快捷操作">
          <div class="grid gap-2">
            <GlassButton variant="ghost" size="sm" block @click="router.push('/')">
              <UserRound class="mr-1.5 h-4 w-4" /> 回到工作台
            </GlassButton>
            <GlassButton v-if="isAdmin" variant="ghost" size="sm" block @click="router.push('/settings')">
              <Check class="mr-1.5 h-4 w-4" /> 系统设置
            </GlassButton>
            <GlassButton variant="ghost" size="sm" block @click="logoutOpen = true">
              <LogOut class="mr-1.5 h-4 w-4" /> 退出登录 / 切换账号
            </GlassButton>
          </div>
        </GlassCard>
      </div>
    </div>

    <GlassModal :open="logoutOpen" title="退出登录" subtitle="退出后需要重新输入账号和密码；换人用也走这里。" width="420px" @close="logoutOpen = false">
      <p class="text-[13px] text-ink-2">当前账号：<b class="text-ink-1">{{ profile?.account.username }}</b>（{{ isAdmin ? '管理员' : '一线员工' }}）</p>
      <template #footer>
        <GlassButton variant="ghost" :disabled="loggingOut" @click="logoutOpen = false">取消</GlassButton>
        <GlassButton variant="primary" :disabled="loggingOut" @click="doLogout">{{ loggingOut ? '正在退出…' : '退出登录' }}</GlassButton>
      </template>
    </GlassModal>
  </div>
</template>