<script setup lang="ts">
import { Check, Home, LayoutGrid, Pencil, Trash2, X } from 'lucide-vue-next'
import { WORKSPACE_CONFIG } from '#shared/config/workspace'
import type { UploadedTextFile } from '~/components/DashboardComposer.vue'
import { discovered, templates } from '~/data/dashboard'
import { useDashboardStore, type Mode } from '~/stores/dashboard'

useHead({ title: '工作台 · Atoms.Copy' })

const recent = ref(true)
const store = useDashboardStore()
const tabs = ['发现', '项目', '模板'] as const
const active = ref<typeof tabs[number]>('发现')
const mode = ref<Mode>('构建')
const prompt = ref('')
const query = ref('')
const submitting = ref(false)
const submitError = ref('')
const editingId = ref('')
const editingScope = ref<'rail' | 'list' | ''>('')
const editingTitle = ref('')
const busyId = ref('')
const route = useRoute()

function refreshWorkspace(event: StorageEvent) {
  if (event.storageArea === localStorage) store.load()
}

onMounted(() => {
  store.load()
  store.syncFromServer()
  if (route.query.tab === 'projects') active.value = '项目'
  window.addEventListener('storage', refreshWorkspace)
})

onUnmounted(() => window.removeEventListener('storage', refreshWorkspace))

function select(tab: typeof active.value) {
  active.value = tab
  query.value = ''
}

function startRename(id: string, currentTitle: string, scope: 'rail' | 'list') {
  editingId.value = id
  editingScope.value = scope
  editingTitle.value = currentTitle
  submitError.value = ''
}

function cancelRename() {
  editingId.value = ''
  editingScope.value = ''
  editingTitle.value = ''
}

async function confirmRename(id: string) {
  const trimmed = editingTitle.value.trim()
  if (!trimmed || busyId.value) return
  busyId.value = id
  submitError.value = ''
  try {
    await store.renameProject(id, trimmed)
    cancelRename()
  } catch (err: unknown) {
    submitError.value = err instanceof Error ? err.message : '重命名失败'
  } finally {
    busyId.value = ''
  }
}

async function handleDelete(id: string, title: string) {
  if (busyId.value) return
  if (!window.confirm(`确定删除项目「${title}」吗？删除后将同时清理对话与文件，不可恢复。`)) {
    return
  }
  busyId.value = id
  submitError.value = ''
  try {
    await store.deleteProject(id)
    if (editingId.value === id) cancelRename()
  } catch (err: unknown) {
    submitError.value = err instanceof Error ? err.message : '删除失败'
  } finally {
    busyId.value = ''
  }
}

async function submit(files: UploadedTextFile[] = []) {
  const trimmed = prompt.value.trim()
  const text = trimmed || (files.length ? `请阅读我上传的文件：${files.map(f => f.path).join('、')}` : '')
  if (!text || submitting.value) return

  if (store.data.projects.length >= WORKSPACE_CONFIG.maxProjects) {
    submitError.value = `项目数量已达上限（最多 ${WORKSPACE_CONFIG.maxProjects} 个），请先删除不需要的项目。`
    return
  }

  submitting.value = true
  submitError.value = ''
  try {
    const id = crypto.randomUUID()
    if (files.length) {
      await $fetch(`/api/chat/${encodeURIComponent(id)}/files`, {
        method: 'POST',
        body: {
          title: text.split('\n')[0]?.slice(0, 60),
          mode: mode.value,
          files: files.map(f => ({ path: f.path, content: f.content })),
        },
      })
    }

    if (!store.create(text, mode.value, '', id)) return
    prompt.value = ''
    await navigateTo({ path: `/chat/${id}`, query: { autostart: '1' } })
  } catch (err: unknown) {
    submitError.value = err instanceof Error ? err.message : '上传文件或创建项目失败'
  } finally {
    submitting.value = false
  }
}

const projects = computed(() => {
  const term = query.value.trim().toLowerCase()
  return store.data.projects.filter(p => p.title.toLowerCase().includes(term))
})

const cards = computed(() => {
  const list = active.value === '模板' ? templates : discovered
  const term = query.value.trim().toLowerCase()
  return list.filter(w => (w.name + w.category).toLowerCase().includes(term))
})
</script>

<template>
  <div class="desk">
    <aside class="rail">
      <NuxtLink to="/dashboard" class="wordmark">◉ Atoms.Copy</NuxtLink>
      <div class="workspace-name">🅰　个人工作区</div>
      <button class="rail-nav" :class="{ chosen: active === '发现' }" @click="select('发现')">
        <Home :size="16" /><span>首页</span>
      </button>
      <button class="rail-nav" :class="{ chosen: active === '项目' }" @click="select('项目')">
        <LayoutGrid :size="16" /><span>项目</span>
      </button>
      <button class="recent-title" :aria-expanded="recent" @click="recent = !recent">最近</button>
      <template v-if="recent">
        <div v-for="p in store.data.projects.slice(0, 4)" :key="p.id" class="rail-project-row">
          <form
            v-if="editingId === p.id && editingScope === 'rail'"
            class="rail-rename-form"
            @submit.prevent="confirmRename(p.id)"
          >
            <input
              v-model="editingTitle"
              class="rename-input"
              aria-label="重命名项目"
              maxlength="120"
              autofocus
              @keydown.esc.prevent="cancelRename"
            >
            <button type="submit" class="icon-op" title="确认" aria-label="确认重命名" :disabled="busyId === p.id">
              <Check :size="13" />
            </button>
            <button type="button" class="icon-op" title="取消" aria-label="取消重命名" @click="cancelRename">
              <X :size="13" />
            </button>
          </form>
          <template v-else>
            <NuxtLink :to="'/chat/' + p.id" class="rail-link rail-project-link" :title="p.title">
              {{ p.title }}
            </NuxtLink>
            <div class="rail-project-ops">
              <button
                type="button"
                class="icon-op"
                title="重命名"
                aria-label="重命名项目"
                :disabled="busyId === p.id"
                @click="startRename(p.id, p.title, 'rail')"
              >
                <Pencil :size="13" />
              </button>
              <button
                type="button"
                class="icon-op danger"
                title="删除"
                aria-label="删除项目"
                :disabled="busyId === p.id"
                @click="handleDelete(p.id, p.title)"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </template>
        </div>
        <small v-if="!store.data.projects.length">暂无项目</small>
      </template>
      <div class="rail-foot"><div>🅰　个人工作区</div></div>
    </aside>

    <main class="board">
      <div class="creation-area">
        <section class="hero"><h1>输入想法，产出产品。开始构建吧。</h1></section>
        <DashboardComposer v-model:prompt="prompt" v-model:mode="mode" :submitting="submitting" @submit="submit" />
      </div>
      <p v-if="store.error || submitError" role="status">{{ store.error || submitError }}</p>
      <section class="collection">
        <div class="toolbar">
          <div class="tabs">
            <button v-for="t in tabs" :key="t" :aria-pressed="active === t" @click="select(t)">{{ t }}</button>
          </div>
          <input v-model="query" aria-label="搜索当前列表" placeholder="搜索当前列表">
        </div>

        <template v-if="active === '项目'">
          <article v-for="p in projects" :key="p.id" class="project project-row">
            <form
              v-if="editingId === p.id && editingScope === 'list'"
              class="list-rename-form"
              @submit.prevent="confirmRename(p.id)"
            >
              <input
                v-model="editingTitle"
                class="rename-input"
                aria-label="重命名项目"
                maxlength="120"
                autofocus
                @keydown.esc.prevent="cancelRename"
              >
              <button type="submit" class="icon-op" title="保存" aria-label="确认重命名" :disabled="busyId === p.id">
                <Check :size="14" />
              </button>
              <button type="button" class="icon-op" title="取消" aria-label="取消重命名" @click="cancelRename">
                <X :size="14" />
              </button>
            </form>
            <template v-else>
              <div class="project-info">
                <NuxtLink :to="'/chat/' + p.id" class="project-link">{{ p.title }}</NuxtLink>
                <small>{{ p.mode }} · {{ new Date(p.updatedAt || p.createdAt).toLocaleString() }}</small>
              </div>
              <div class="project-ops">
                <button
                  type="button"
                  class="icon-op"
                  title="重命名"
                  aria-label="重命名项目"
                  :disabled="busyId === p.id"
                  @click="startRename(p.id, p.title, 'list')"
                >
                  <Pencil :size="14" />
                </button>
                <button
                  type="button"
                  class="icon-op danger"
                  title="删除"
                  aria-label="删除项目"
                  :disabled="busyId === p.id"
                  @click="handleDelete(p.id, p.title)"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </template>
          </article>
          <p v-if="!projects.length" class="empty">{{ query ? '没有匹配的项目' : '暂无项目' }}</p>
        </template>

        <div v-else class="cards">
          <NuxtLink
            v-for="w in cards"
            :key="w.id"
            :to="'/works/' + w.id"
            target="_blank"
            rel="noopener"
            class="card"
          >
            <img v-if="w.image" :src="w.image" alt="">
            <div class="caption">
              <div><h2>{{ w.name }}</h2><small>{{ w.category }}</small></div>
              <span>↗</span>
            </div>
          </NuxtLink>
          <p v-if="!cards.length" class="empty">{{ query ? '没有匹配的作品' : '这里会显示你保存的作品。' }}</p>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.rail-project-row {
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 8px;
}

.rail-project-row:hover {
  background: #ffffff;
}

.rail-project-link {
  flex: 1;
  min-width: 0;
}

.rail-project-link:hover {
  background: transparent;
}

.rail-project-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.rail-project-row:hover .rail-project-ops,
.rail-project-row:focus-within .rail-project-ops {
  opacity: 1;
}

.rail-rename-form {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 6px;
}

.icon-op {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: #5e635d;
  flex-shrink: 0;
}

.icon-op:hover {
  background: #ecece8;
  color: #20211f;
}

.icon-op.danger:hover {
  background: #fee2e2;
  color: #b91c1c;
}

.project-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.project-info {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 0;
  min-width: 0;
  flex: 1;
}

.project-link {
  font-weight: 500;
}

.project-link:hover {
  color: var(--accent);
}

.project-ops {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.list-rename-form {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.rename-input {
  flex: 1;
  min-width: 0;
  padding: 5px 9px;
  border: 1px solid #cfd3cb;
  border-radius: 7px;
  background: #ffffff;
  font-size: 13px;
}

@media (max-width: 620px) {
  .rail-project-ops {
    opacity: 1;
  }

  .project-row {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
