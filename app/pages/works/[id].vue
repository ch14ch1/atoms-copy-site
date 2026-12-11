<script setup lang="ts">
import { works } from '~/data/dashboard'
import { useDashboardStore } from '~/stores/dashboard'
const route = useRoute()
const work = computed(() => works.find(w => w.id === route.params.id))
if (!work.value) throw createError({statusCode:404,statusMessage:'Work not found'})
useHead({title: () => work.value?.name + ' · Atoms.Copy'})
const store = useDashboardStore()
onMounted(store.load)
const message = ref('')
const saved = computed(() => store.data.saved.includes(String(route.params.id)))
function save() {
  const id = String(route.params.id)
  store.update(data => { data.saved = data.saved.includes(id) ? data.saved.filter(s=>s!==id) : [...data.saved,id] })
}
async function copy() {
  try { await navigator.clipboard.writeText(location.href); message.value='链接已复制' }
  catch { message.value='请从地址栏复制当前链接' }
}
async function clone() {
  if (work.value && store.create(work.value.prompt,'构建')) await navigateTo('/dashboard?tab=projects')
}
</script>
<template><main v-if="work" class="detail"><NuxtLink to="/dashboard">← 返回工作台</NuxtLink><p>{{ work.sourceUrl ? "创作者 · " : "" }}{{ work.category }} <a v-if="work.sourceUrl" :href="work.sourceUrl" target="_blank" rel="noopener"> · Atoms 原作品 ↗</a></p><h1>{{ work.name }}</h1><p>{{ work.description }}</p>
<div class="tools"><a v-if="work.previewUrl" :href="work.previewUrl" target="_blank" rel="noopener">独立打开 ↗</a><button @click="copy">复制链接</button><button :aria-pressed="saved" @click="save">{{ saved?'取消收藏':'收藏' }}</button><a v-if="work.category==='官网模板'" :href="work.sourceUrl" target="_blank" rel="noopener">编辑官网模板 ↗</a><button v-else @click="clone">从示例创建草稿</button></div><p role="status">{{ store.error || message }}</p>
<iframe v-if="work.previewUrl" :src="work.previewUrl" :title="work.name" sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock" allowfullscreen></iframe></main></template>
