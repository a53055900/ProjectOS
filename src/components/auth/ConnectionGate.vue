<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { setDataMode } from '@/data/mode'
import { activateSession, createServerWorkspace, listServerWorkspaces, loadServerSession, loginToServer, type ServerWorkspace } from '@/data/serverSession'

const emit = defineEmits<{ ready: [] }>()
const username = ref('')
const password = ref('')
const workspaces = ref<ServerWorkspace[]>([])
const selected = ref(sessionStorage.getItem('projectos.server.workspace') ?? '')
const newWorkspaceName = ref('')
const loading = ref(false)
const error = ref('')
const authenticated = ref(false)
const step = computed(() => authenticated.value ? 'workspace' : 'login')

async function continueWithWorkspace() {
  if (!selected.value) return
  loading.value = true
  error.value = ''
  try {
    const session = await loadServerSession()
    if (!session) throw new Error('登录已过期，请重新登录')
    activateSession(session.csrfToken, selected.value)
    await setDataMode('remote', false)
    emit('ready')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '服务器连接失败'
    authenticated.value = false
  } finally { loading.value = false }
}

async function signIn() {
  loading.value = true
  error.value = ''
  try {
    const session = await loginToServer(username.value, password.value)
    password.value = ''
    workspaces.value = await listServerWorkspaces()
    authenticated.value = true
    selected.value = sessionStorage.getItem('projectos.server.workspace') ?? workspaces.value[0]?.id ?? ''
    sessionStorage.setItem('projectos.server.csrf', session.csrfToken)
    if (workspaces.value.length === 1) await continueWithWorkspace()
  } catch (e) { error.value = e instanceof Error ? e.message : '登录失败' }
  finally { loading.value = false }
}

async function useLocal() {
  await setDataMode('local', false)
  emit('ready')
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
  if (!selected.value) return
  try {
    const session = await loadServerSession()
    if (session) {
      workspaces.value = await listServerWorkspaces()
      authenticated.value = true
      if (workspaces.value.some((workspace) => workspace.id === selected.value)) await continueWithWorkspace()
      else selected.value = ''
    }
  } catch { /* remain at the explicit connection gate */ }
})
</script>

<template>
  <main class="min-h-screen bg-bg-base px-4 py-10 text-ink-1">
    <section class="mx-auto mt-12 w-full max-w-md border border-glass-line bg-glass p-6 shadow-glass">
      <div class="mb-6 flex items-center justify-between">
        <div>
          <p class="text-xs font-medium uppercase tracking-wide text-accent">ProjectOS</p>
          <h1 class="mt-1 text-xl font-semibold">{{ step === 'login' ? '连接服务器' : '选择服务器工作区' }}</h1>
        </div>
        <span class="rounded-full border border-glass-line px-2.5 py-1 text-xs text-ink-3">SSH 隧道访问</span>
      </div>
      <form v-if="!authenticated" class="space-y-4" @submit.prevent="signIn">
        <label class="block text-sm text-ink-2">用户名
          <input v-model="username" autocomplete="username" required class="mt-1.5 w-full rounded-lg border border-glass-line bg-bg-raise px-3 py-2.5 text-ink-1" />
        </label>
        <label class="block text-sm text-ink-2">密码
          <input v-model="password" type="password" autocomplete="current-password" required class="mt-1.5 w-full rounded-lg border border-glass-line bg-bg-raise px-3 py-2.5 text-ink-1" />
        </label>
        <button :disabled="loading" class="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">{{ loading ? '连接中…' : '登录服务器' }}</button>
      </form>
      <div v-else class="space-y-4">
        <label class="block text-sm text-ink-2">工作区
          <select v-model="selected" class="mt-1.5 w-full rounded-lg border border-glass-line bg-bg-raise px-3 py-2.5 text-ink-1">
            <option value="" disabled>选择工作区</option>
            <option v-for="workspace in workspaces" :key="workspace.id" :value="workspace.id">{{ workspace.name }}</option>
          </select>
        </label>
        <button :disabled="loading || !selected" class="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50" @click="continueWithWorkspace">进入服务器工作区</button>
        <div class="flex gap-2 border-t border-glass-line pt-4">
          <input v-model="newWorkspaceName" maxlength="80" placeholder="新工作区名称" class="min-w-0 flex-1 rounded-lg border border-glass-line bg-bg-raise px-3 py-2 text-sm text-ink-1" />
          <button :disabled="loading || !newWorkspaceName.trim()" class="rounded-lg border border-glass-line px-3 py-2 text-sm disabled:opacity-50" @click="createWorkspace">新建</button>
        </div>
      </div>
      <p v-if="error" role="alert" class="mt-4 text-sm text-risk">{{ error }}</p>
      <div class="mt-6 border-t border-glass-line pt-4">
        <button class="text-sm text-ink-3 underline decoration-ink-4 underline-offset-4" @click="useLocal">仅使用此设备本地数据</button>
      </div>
    </section>
  </main>
</template>
