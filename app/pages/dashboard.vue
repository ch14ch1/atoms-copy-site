<script setup lang="ts">
import { Home, LayoutGrid } from 'lucide-vue-next'
import type { UploadedTextFile } from '~/components/DashboardComposer.vue'
import { discovered, templates } from '~/data/dashboard'
import { useDashboardStore, type Mode } from '~/stores/dashboard'
useHead({title: '工作台 · Atoms.Copy'})
const recent = ref(true)
const store = useDashboardStore()
const tabs = ['发现','项目','模板'] as const
const active = ref<typeof tabs[number]>('发现')
const mode = ref<Mode>('构建')
const prompt = ref('')
const query = ref('')
const submitting = ref(false)
const submitError = ref('')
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
async function submit(files: UploadedTextFile[] = []) {
  const trimmed = prompt.value.trim()
  const text = trimmed || (files.length ? `请阅读我上传的文件：${files.map(f => f.path).join('、')}` : '')
  if (!text || submitting.value) return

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
<aside class="rail"><NuxtLink to="/dashboard" class="wordmark">◉ Atoms.Copy</NuxtLink>
<div class="workspace-name">🅰　个人工作区</div>
<button class="rail-nav" :class="{chosen:active==='发现'}" @click="select('发现')"><Home :size="16"/><span>首页</span></button>
<button class="rail-nav" :class="{chosen:active==='项目'}" @click="select('项目')"><LayoutGrid :size="16"/><span>项目</span></button>
<button class="recent-title" :aria-expanded="recent" @click="recent=!recent">最近</button><template v-if="recent"><NuxtLink v-for="p in store.data.projects.slice(0,4)" :key="p.id" :to="'/chat/'+p.id" class="rail-link">{{ p.title }}</NuxtLink><small v-if="!store.data.projects.length">暂无项目</small></template><div class="rail-foot"><div>🅰　个人工作区</div></div>
</aside>
<main class="board">
<div class="creation-area"><section class="hero"><h1>输入想法，产出产品。开始构建吧。</h1></section>
<DashboardComposer v-model:prompt="prompt" v-model:mode="mode" :submitting="submitting" @submit="submit"/></div>
<p v-if="store.error || submitError" role="status">{{ store.error || submitError }}</p>
<section class="collection"><div class="toolbar"><div class="tabs"><button v-for="t in tabs" :key="t" :aria-pressed="active===t" @click="select(t)">{{ t }}</button></div><input v-model="query" aria-label="搜索当前列表" placeholder="搜索当前列表"></div>
<template v-if="active==='项目'"><article v-for="p in projects" :key="p.id" class="project"><NuxtLink :to="'/chat/'+p.id">{{ p.title }}</NuxtLink><small>{{ p.mode }} · {{ new Date(p.createdAt).toLocaleString() }}</small></article><p v-if="!projects.length" class="empty">{{ query?'没有匹配的项目':'暂无项目' }}</p></template>
<div v-else class="cards"><NuxtLink v-for="w in cards" :key="w.id" :to="'/works/'+w.id" target="_blank" rel="noopener" class="card"><img v-if="w.image" :src="w.image" alt=""><div class="caption"><div><h2>{{ w.name }}</h2><small>{{ w.category }}</small></div><span>↗</span></div></NuxtLink><p v-if="!cards.length" class="empty">{{ query?'没有匹配的作品':'这里会显示你保存的作品。' }}</p></div></section>
</main></div></template>
