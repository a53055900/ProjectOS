<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { setDataMode } from '@/data/mode'
import { passwordError, PASSWORD_HINT } from '@/utils/passwordPolicy'
import { activateSession, CaptchaRequiredError, createServerWorkspace, listServerWorkspaces, loadServerSession, loginToServer, setServerPassword, type LoginCaptcha, type ServerSession, type ServerWorkspace } from '@/data/serverSession'

const emit = defineEmits<{ ready: [] }>()
const username = ref(localStorage.getItem('projectos.login.account') ?? '')
const remember = ref(true)
const password = ref('')
const workspaces = ref<ServerWorkspace[]>([])
const selected = ref(sessionStorage.getItem('projectos.server.workspace') ?? '')
const newWorkspaceName = ref('')
const loading = ref(false)
const error = ref('')
/** 服务端要求验证码时才有值；题目来自服务端，答案原样回传 */
const captcha = ref<LoginCaptcha | null>(null)
const captchaAnswer = ref('')
const authenticated = ref(false)
const serverSession = ref<ServerSession | null>(null)
const setupPassword = ref('')
const setupSaving = ref(false)
const isWorker = computed(() => serverSession.value?.role === 'worker')
const step = computed(() => !authenticated.value ? 'login' : serverSession.value?.mustSetPassword ? 'password' : 'workspace')

async function enterWorkspace(session: ServerSession, workspaceId: string) {
  if (!workspaceId) return
  loading.value = true
  error.value = ''
  try {
    activateSession(session, workspaceId)
    await setDataMode('remote', false)
    emit('ready')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '服务器连接失败'
    authenticated.value = false
  } finally { loading.value = false }
}

async function continueWithWorkspace() {
  if (!selected.value) return
  try {
    const session = await loadServerSession()
    if (!session || session.mustSetPassword) throw new Error('登录已过期，请重新登录')
    serverSession.value = session
    await enterWorkspace(session, selected.value)
  } catch (e) { error.value = e instanceof Error ? e.message : '服务器连接失败' }
}

async function signIn() {
  loading.value = true
  error.value = ''
  try {
    // 服务端从第 3 次失败起强制验证码；把已有 token 一并发回去，否则永远 400
    const session = await loginToServer(
      username.value,
      password.value,
      captcha.value ? { answer: captchaAnswer.value.trim(), token: captcha.value.token } : undefined,
    )
    captcha.value = null
    captchaAnswer.value = ''
    serverSession.value = session
    authenticated.value = true
    try {
      if (remember.value) localStorage.setItem('projectos.login.account', username.value)
      else localStorage.removeItem('projectos.login.account')
    } catch { /* 隐私模式下写入失败不影响登录 */ }
    password.value = ''
    if (session.role === 'worker') {
      selected.value = session.workspaceId ?? ''
      if (!session.mustSetPassword && session.workspaceId) await enterWorkspace(session, session.workspaceId)
    } else {
      workspaces.value = await listServerWorkspaces()
      /* 账号密码通过后停在工作区选择页：帐套由使用者自己确认。
         以前这里对「只有一个工作区」的账号直接 continueWithWorkspace()，
         登录完看不到选择、直接进了默认帐套，多帐套场景下容易串账。 */
      const remembered = sessionStorage.getItem('projectos.server.workspace')
      selected.value = remembered && workspaces.value.some((workspace) => workspace.id === remembered)
        ? remembered
        : workspaces.value[0]?.id ?? ''
    }
  } catch (e) {
    if (e instanceof CaptchaRequiredError) {
      // 题目与 token 每次刷新都要用最新的：旧 token 用过一次就作废
      captcha.value = e.captcha
      captchaAnswer.value = ''
      error.value = e.message
    } else if (e instanceof Error) {
      error.value = e.message
    } else {
      error.value = '登录失败'
    }
  }
  finally { loading.value = false }
}

async function finishPasswordSetup() {
  const bad = passwordError(setupPassword.value, username.value)
  if (bad) { error.value = bad; return }
  setupSaving.value = true
  error.value = ''
  try {
    const session = await setServerPassword(setupPassword.value)
    setupPassword.value = ''
    serverSession.value = session
    selected.value = session.workspaceId ?? ''
    if (!session.workspaceId) throw new Error('员工账号未绑定工作区，请联系管理员')
    await enterWorkspace(session, session.workspaceId)
  } catch (e) { error.value = e instanceof Error ? e.message : '首次设密失败' }
  finally { setupSaving.value = false }
}

async function createWorkspace() {
  const name = newWorkspaceName.value.trim()
  if (!name) return
  loading.value = true
  error.value = ''
  try {
    const workspace = await createServerWorkspace(name)
    workspaces.value.push(workspace)
    selected.value = workspace.id
    newWorkspaceName.value = ''
  } catch (e) { error.value = e instanceof Error ? e.message : '创建失败' }
  finally { loading.value = false }
}

onMounted(async () => {
  /* 服务端会话才是真源：手机端新建标签页/从主屏打开时 sessionStorage 往往是空的，
     以前这里直接 return，导致「明明还登录着，却被要求重新登录」。
     现在只要 cookie 还有效就自动进工作区，没有会话再显示登录框。 */
  try {
    const session = await loadServerSession()
    if (!session) return
    serverSession.value = session
    authenticated.value = true
    if (session.role === 'worker') {
      selected.value = session.workspaceId ?? ''
      if (!session.mustSetPassword && session.workspaceId) await enterWorkspace(session, session.workspaceId)
      return
    }
    workspaces.value = await listServerWorkspaces()
    /* 只有「本标签页此前已选过工作区」（刷新、前进后退）才直接恢复原帐套；
       新开标签页或刚登录一律停在选择页，避免不声不响进了默认帐套。 */
    if (selected.value && workspaces.value.some((workspace) => workspace.id === selected.value)) {
      await continueWithWorkspace()
      return
    }
    selected.value = workspaces.value.length === 1 ? (workspaces.value[0]?.id ?? '') : ''
  } catch { /* remain at the explicit connection gate */ }
})
</script>

<template>
  <main class="connection-gate">
    <div class="connection-orb connection-orb--one" aria-hidden="true" />
    <div class="connection-orb connection-orb--two" aria-hidden="true" />
    <section class="connection-card glass">
      <div class="connection-header">
        <div class="brand-mark" aria-hidden="true">⌁</div>
        <div class="brand-copy">
          <p class="brand-name">PROJECTOS</p>
          <p class="brand-caption">弱电项目工作台</p>
        </div>
        <span class="secure-pill"><span class="secure-dot" /> 安全连接</span>
      </div>
      <div class="connection-intro">
        <p class="eyebrow">欢迎登录</p>
        <h1>{{ step === 'login' ? '连接服务器' : step === 'password' ? '设置登录密码' : '选择工作区' }}</h1>
        <p class="intro-copy">{{ step === 'password' ? '首次登录请设置自己的密码：4 位以上即可，之后用姓名与密码登录' : step === 'login' ? '统一管理项目、设备、工单与网络资产' : '请选择要进入的工作区，或新建一个' }}</p>
      </div>
      <form v-if="!authenticated" class="connection-form" @submit.prevent="signIn">
        <label class="field-label">账号
          <span class="input-wrap"><span class="field-icon">⌁</span><input v-model="username" autocomplete="username" required placeholder="请输入账号" /></span>
        </label>
        <label class="field-label">密码
          <span class="input-wrap"><span class="field-icon">●</span><input v-model="password" type="password" autocomplete="current-password" required placeholder="请输入密码" /></span>
        </label>
        <label v-if="captcha" class="field-label">验证码 · <strong class="captcha-q">{{ captcha.q }}</strong>
          <span class="input-wrap"><span class="field-icon">✓</span><input v-model="captchaAnswer" inputmode="numeric" autocomplete="off" required placeholder="填写上面算式的答案" /></span>
        </label>
        <label class="remember-row"><input v-model="remember" type="checkbox" /> 记住登录状态</label>
        <button :disabled="loading" class="connect-button">{{ loading ? '连接中…' : '登录服务器' }}<span>→</span></button>
        <p class="login-help">忘记密码？请联系管理员重置（管理员可重新发放激活码）；没有账号请联系管理员开通。</p>
      </form>
      <form v-else-if="step === 'password'" class="connection-form" @submit.prevent="finishPasswordSetup">
        <label class="field-label">新密码
          <span class="input-wrap"><span class="field-icon">●</span><input v-model="setupPassword" type="password" autocomplete="new-password" required :placeholder="PASSWORD_HINT" /></span>
        </label>
        <p class="setup-hint">账号：{{ serverSession?.username }} · 管理员已绑定工作区</p>
        <button :disabled="setupSaving" class="connect-button">{{ setupSaving ? '保存中…' : '保存密码并进入项目' }}<span>→</span></button>
      </form>
      <div v-else class="connection-form">
        <label class="field-label">工作区
          <span class="input-wrap"><span class="field-icon">▦</span><select v-model="selected">
            <option value="" disabled>选择工作区</option>
            <option v-for="workspace in workspaces" :key="workspace.id" :value="workspace.id">{{ workspace.name }}</option>
          </select></span>
        </label>
        <button :disabled="loading || !selected" class="connect-button" @click="continueWithWorkspace">进入工作区 <span>→</span></button>
        <div v-if="!isWorker" class="new-workspace"><input v-model="newWorkspaceName" maxlength="80" placeholder="新工作区名称" /><button :disabled="loading || !newWorkspaceName.trim()" @click="createWorkspace">新建</button>
        </div>
      </div>
      <p v-if="error" role="alert" class="connection-error">{{ error }}</p>
      <footer class="connection-footer"><span class="footer-icon">↗</span><span>数据加密传输 · 仅保存于服务器</span></footer>
    </section>
    <p class="connection-meta">弱电项目工作台 <span>•</span> 点位到交付一屏管完</p>
  </main>
</template>

<style scoped>
.connection-gate{min-height:100vh;position:relative;overflow:hidden;display:grid;place-items:center;padding:32px 20px;background:var(--ambient-bg);color:var(--color-ink-1)}
.connection-gate:before{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(135deg,rgba(255,255,255,.18),transparent 42%),radial-gradient(circle at 50% 8%,rgba(255,255,255,.24),transparent 32%)}
.connection-orb{position:absolute;width:320px;height:320px;border-radius:50%;filter:blur(4px);opacity:.35;pointer-events:none}.connection-orb--one{top:-150px;left:-100px;background:radial-gradient(circle,rgba(10,132,255,.34),transparent 68%)}.connection-orb--two{right:-130px;bottom:-140px;background:radial-gradient(circle,rgba(191,90,242,.24),transparent 68%)}
.connection-card{position:relative;z-index:1;width:min(100%,430px);padding:30px;border-radius:28px;box-shadow:var(--shadow-float),0 0 0 1px rgba(255,255,255,.12) inset;animation:card-in .55s cubic-bezier(.22,.8,.25,1) both}
.connection-header{display:flex;align-items:center;gap:12px}.brand-mark{width:42px;height:42px;display:grid;place-items:center;border-radius:14px;color:#fff;font-size:28px;background:linear-gradient(145deg,#0a84ff,#5e5ce6);box-shadow:0 8px 20px rgba(10,132,255,.28)}.brand-copy{flex:1}.brand-name{margin:0;font-size:13px;font-weight:750;letter-spacing:.16em;color:var(--color-accent)}.brand-caption{margin:3px 0 0;color:var(--color-ink-3);font-size:12px}.secure-pill{display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border:1px solid var(--color-glass-line);border-radius:999px;color:var(--color-ink-3);font-size: 12px;white-space:nowrap}.secure-dot{width:6px;height:6px;border-radius:50%;background:var(--color-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--color-ok) 16%,transparent)}
.connection-intro{margin:38px 0 25px}.eyebrow{margin:0 0 7px;color:var(--color-accent);font-size:13px;font-weight:650}.connection-intro h1{margin:0;font-size:clamp(26px,4vw,32px);letter-spacing:-.04em}.intro-copy{margin:8px 0 0;color:var(--color-ink-3);font-size:13px}.connection-form{display:grid;gap:17px}.field-label{display:grid;gap:7px;color:var(--color-ink-2);font-size:12px;font-weight:600}.input-wrap{position:relative;display:flex;align-items:center}.field-icon{position:absolute;left:15px;color:var(--color-ink-3);font-size:17px;pointer-events:none}.input-wrap input,.input-wrap select,.new-workspace input{width:100%;box-sizing:border-box;border:1px solid var(--color-glass-line);border-radius:14px;background:var(--color-nv-2);color:var(--color-ink-1);outline:none;transition:border-color .2s,box-shadow .2s,background .2s}.input-wrap input,.input-wrap select{height:50px;padding:0 14px 0 46px;font:inherit}.input-wrap input::placeholder,.new-workspace input::placeholder{color:var(--color-ink-4)}.input-wrap input:focus,.input-wrap select:focus,.new-workspace input:focus{border-color:var(--color-accent);background:var(--color-accent-soft);box-shadow:0 0 0 4px color-mix(in srgb,var(--color-accent) 15%,transparent)}.select-wrap select{appearance:none}
.setup-hint{margin:-6px 0 0;padding:10px 12px;border:1px solid var(--color-glass-line);border-radius:12px;background:var(--color-nv-2);color:var(--color-ink-3);font-size:12px}
.connect-button{display:flex;align-items:center;justify-content:center;gap:10px;min-height:50px;margin-top:4px;border:0;border-radius:14px;background:linear-gradient(135deg,#0a84ff,#5e5ce6);color:#fff;font:inherit;font-weight:650;cursor:pointer;box-shadow:0 10px 24px rgba(10,132,255,.22);transition:transform .2s,box-shadow .2s,filter .2s}.connect-button span{font-size:20px;line-height:1;transition:transform .2s}.connect-button:hover:not(:disabled){filter:brightness(1.06);box-shadow:0 14px 30px rgba(10,132,255,.3);transform:translateY(-1px)}.connect-button:hover:not(:disabled) span{transform:translateX(3px)}.connect-button:active:not(:disabled){transform:scale(.98)}.connect-button:disabled{cursor:not-allowed;opacity:.48}.new-workspace{display:flex;gap:8px;margin-top:2px}.new-workspace input{height:42px;padding:0 13px;font:inherit;font-size:13px}.new-workspace button{border:1px solid var(--color-glass-line);border-radius:12px;padding:0 15px;background:var(--color-nv-2);color:var(--color-ink-2);font:inherit;font-size:12px;cursor:pointer}.new-workspace button:disabled{opacity:.45;cursor:not-allowed}.connection-error{margin:2px 0 0;padding:10px 12px;border:1px solid color-mix(in srgb,var(--color-risk) 24%,transparent);border-radius:12px;background:color-mix(in srgb,var(--color-risk) 9%,transparent);color:var(--color-risk);font-size:12px}.remember-row{display:flex;align-items:center;gap:7px;margin-top:-4px;color:var(--color-ink-3);font-size:12px;cursor:pointer}
.captcha-q{color:var(--color-ink-1);font-size:14px;letter-spacing:.06em;font-variant-numeric:tabular-nums}.remember-row input{width:15px;height:15px;accent-color:#0a84ff}.login-help{margin:0;color:var(--color-ink-4);font-size: 12px;line-height:1.7}.connection-footer{display:flex;align-items:center;gap:7px;margin-top:26px;padding-top:17px;border-top:1px solid var(--color-glass-line);color:var(--color-ink-4);font-size: 12px}.footer-icon{color:var(--color-ok);font-size:15px}.connection-meta{position:absolute;bottom:18px;z-index:1;margin:0;color:var(--color-ink-4);font-size: 12px}.connection-meta span{padding:0 5px}@keyframes card-in{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:none}}@media (max-width:520px){.connection-gate{padding:18px 14px 48px}.connection-card{padding:23px 20px;border-radius:24px}.secure-pill{padding:6px 8px;font-size: 12px}.connection-intro{margin-top:30px}.connection-meta{bottom:12px}}@media (prefers-reduced-motion:reduce){.connection-card,.connect-button,.connect-button span{animation:none;transition:none}}
</style>
