<script setup lang="ts">
/** 项目新建 / 编辑页（P0-1 + P0-2：修复原来跳转 /projects/:id/edit 的死链） */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/common/PageHeader.vue'
import GlassCard from '@/components/glass/GlassCard.vue'
import GlassButton from '@/components/glass/GlassButton.vue'
import GlassSkeleton from '@/components/glass/GlassSkeleton.vue'
import ProjectForm from '@/components/forms/ProjectForm.vue'
import { projectService } from '@/services/projectService'
import { customerService } from '@/services/customerService'
import { templateService, createProjectFromTemplate } from '@/services/templateService'
import { auditService } from '@/services/auditService'
import { useAppStore } from '@/stores/app'
import { useToast } from '@/composables/useToast'
import { useShortcuts, fireSave } from '@/composables/useShortcuts'
import type { Project, ProjectTemplate } from '@/models'
import { ArrowLeft, FileSignature, Save } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const toast = useToast()

const id = computed(() => String(route.params.id ?? ''))
const isNew = computed(() => route.name === 'project-new' || id.value === 'new')

const form = ref<Partial<Project> | null>(null)
const loading = ref(true)
const template = ref<ProjectTemplate | null>(null)
const tplStats = ref<{ tasks: number; bom: number; phases: number } | null>(null)

async function load() {
  loading.value = true
  template.value = null
  tplStats.value = null
  if (isNew.value) {
    form.value = null
    // 模板加载（?template=tpl_xxx）
    const tplId = String(route.query.template ?? '')
    if (tplId) {
      await templateService.ensureBuiltins()
      const tpl = await templateService.get(tplId)
      if (!tpl) toast.warn('模板不存在或已被删除，将按空白项目创建')
      if (tpl) {
        template.value = tpl
        tplStats.value = { tasks: tpl.tasks.length, bom: tpl.bom.length, phases: tpl.phases.length }
        // 预填项目阶段（让 ProjectForm 看到完整数据）
        const startDate = new Date().toISOString().slice(0, 10)
        const totalDays = tpl.phases.reduce((a, p) => a + p.days, 0)
        const endDate = (() => {
          const d = new Date(startDate)
          d.setDate(d.getDate() + totalDays)
          return d.toISOString().slice(0, 10)
        })()
        form.value = {
          name: '',
          startDate,
          endDate,
          contractAmount: 0,
          hourRate: 80,
          phases: tpl.phases.map((p, i) => {
            const start = new Date(startDate)
            start.setDate(start.getDate() + tpl.phases.slice(0, i).reduce((a, x) => a + x.days, 0))
            const end = new Date(start)
            end.setDate(end.getDate() + p.days)
            return {
              id: `phs_${i}`,
              name: p.name,
              start: start.toISOString().slice(0, 10),
              end: end.toISOString().slice(0, 10),
              progress: 0,
              status: 'todo',
              weight: p.weight,
            }
          }),
          tags: tpl.tags,
        }
      }
    }
  } else {
    const p = await projectService.get(id.value)
    form.value = p ? { ...p } : null
    if (!p) toast.error('项目不存在')
  }
  loading.value = false
}
onMounted(load)
useShortcuts({ onSave: () => fireSave() })
// 防重复保存：Ctrl+S（fireSave）和两个「保存项目」按钮共用同一把锁，
// 否则手快连点两次会生成两个同名项目。
let saving = false
function onRequestSave() {
  void save()
}
onMounted(() => window.addEventListener('wb:request-save', onRequestSave))
onBeforeUnmount(() => window.removeEventListener('wb:request-save', onRequestSave))
watch(id, load)

const projectFormRef = ref<InstanceType<typeof ProjectForm> | null>(null)

async function save() {
  if (saving) return
  saving = true
  try {
    await doSave()
  } finally {
    saving = false
  }
}

async function doSave() {
  const v = form.value
  // 提交时点亮行内必填错误（与下方守卫互补，不重复拦截）
  projectFormRef.value?.validate()
  if (!v?.name?.trim()) return toast.warn('请填写项目名称')
  if (!v.ownerId) return toast.warn('请选择项目负责人')
  if (!v.startDate || !v.endDate) return toast.warn('请填写项目周期')

  try {
    if (isNew.value) {
      // 沉淀客户实体：直接输入甲方名称时自动建库，保证客户单一数据源（P1-13）
      let customerId = v.customerId
      if (!customerId && v.customer?.trim()) {
        customerId = (await customerService.ensureByName(v.customer.trim())).id
      }
      // 从模板建项目：把模板的阶段/任务/BOM 一次性写入
      if (template.value) {
        const res = await createProjectFromTemplate(template.value.id, {
          name: v.name.trim(),
          code: v.code || '',
          category: v.category,
          customer: v.customer || '',
          customerId,
          ownerId: v.ownerId,
          startDate: v.startDate,
          endDate: v.endDate,
          address: v.address || '',
          contractAmount: Number(v.contractAmount ?? 0),
          hourRate: Number(v.hourRate ?? 0),
        })
        await auditService.log({ entity: 'project', entityId: res.project.id, action: 'create', after: res.project.name })
        toast.ok('项目已创建', `含 ${res.tasks.length} 任务 · ${res.bomCount} 物料`)
        // 建完必须刷新全局项目列表：侧栏「当前项目」和概览都读 app.projects，
        // 只改 currentProjectId 而不重载，新项目在概览里会「消失」（历史 bug）。
        await app.reloadProjects()
        await app.setCurrentProject(res.project.id)
        router.push(`/projects/${res.project.id}`)
        return
      }
      const rec = await projectService.create({
        name: v.name.trim(),
        code: v.code || '',
        customer: v.customer || '',
        customerId,
        contractor: v.contractor || '',
        ownerId: v.ownerId,
        contactIds: v.contactIds ?? [],
        category: v.category ?? 'other',
        status: v.status ?? 'planning',
        progress: 0,
        progressMode: v.progressMode ?? 'auto',
        startDate: v.startDate,
        endDate: v.endDate,
        contractAmount: Number(v.contractAmount ?? 0),
        budgetCost: Number(v.budgetCost ?? 0),
        address: v.address || '',
        description: v.description,
        phases: v.phases ?? [],
        hourRate: Number(v.hourRate ?? 0),
        tags: v.tags ?? [],
      } as Omit<Project, 'id' | 'createdAt' | 'updatedAt'>)
      await auditService.log({ entity: 'project', entityId: rec.id, action: 'create', after: rec.name })
      toast.ok('项目已创建', rec.name)
      await app.reloadProjects()
      await app.setCurrentProject(rec.id)
      router.push(`/projects/${rec.id}`)
    } else {
      await projectService.update(id.value, v as Partial<Project>)
      await auditService.log({ entity: 'project', entityId: id.value, action: 'update', after: v.name })
      toast.ok('项目已保存')
      router.push(`/projects/${id.value}`)
    }
  } catch (e) {
    toast.error('保存失败：' + (e instanceof Error ? e.message : String(e)))
  }
}
</script>

<template>
  <div class="anim-in mx-auto w-full max-w-[1100px] px-3 pb-6 sm:px-1">
    <button
      type="button"
      class="focus-ring mb-3 inline-flex items-center gap-1.5 text-[12.5px] text-ink-3 transition-colors hover:text-ink-1"
      @click="router.push('/projects')"
    >
      <ArrowLeft class="h-4 w-4" />项目管理
    </button>

    <PageHeader :title="isNew ? '新建项目' : '编辑项目'" :subtitle="template ? `使用「${template.name}」模板` : '阶段权重决定自动进度的计算口径'">
      <template #actions>
        <GlassButton variant="primary" size="sm" @click="save"><Save class="h-4 w-4" />保存项目</GlassButton>
      </template>
    </PageHeader>

    <GlassCard v-if="template && tplStats" padding="md" class="mb-3">
      <div class="flex flex-wrap items-center gap-4">
        <div class="flex items-center gap-2.5">
          <div class="grid h-9 w-9 place-items-center rounded-xl bg-accent/15 text-accent"><FileSignature class="h-5 w-5" /></div>
          <div>
            <p class="text-[14px] font-semibold text-ink-1">{{ template.name }}</p>
            <p class="text-[12px] text-ink-3">{{ template.description }}</p>
          </div>
        </div>
        <div class="ml-auto flex items-center gap-3 text-[12.5px] text-ink-2">
          <span><b class="text-ink-1">{{ tplStats.phases }}</b> 阶段</span>
          <span class="text-hairline">·</span>
          <span><b class="text-ink-1">{{ tplStats.tasks }}</b> 任务</span>
          <span class="text-hairline">·</span>
          <span><b class="text-ink-1">{{ tplStats.bom }}</b> 物料</span>
          <span class="text-hairline">·</span>
          <span class="text-accent">保存后自动写入</span>
        </div>
      </div>
    </GlassCard>

    <GlassCard v-if="loading" padding="lg"><GlassSkeleton :lines="8" /></GlassCard>
    <GlassCard v-else padding="lg">
      <ProjectForm ref="projectFormRef" v-model="form" />
      <div class="hairline-t mt-5 flex justify-end gap-2.5 pt-4">
        <GlassButton variant="ghost" @click="router.push('/projects')">取消</GlassButton>
        <GlassButton variant="primary" @click="save">保存项目</GlassButton>
      </div>
    </GlassCard>
  </div>
</template>
