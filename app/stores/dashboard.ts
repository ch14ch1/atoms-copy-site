import { defineStore } from 'pinia'

export type Mode = '构建' | '计划'
interface Project { id: string; title: string; mode: Mode; folder: string; createdAt: string; updatedAt?: string }
interface Workspace { projects: Project[]; folders: string[]; saved: string[] }
const empty = (): Workspace => ({ projects: [], folders: [], saved: [] })
const storageKey = 'atoms-copy.workspace.v1'

export const useDashboardStore = defineStore('dashboard', () => {
  const data = ref<Workspace>(empty())
  const error = ref('')
  function load() {
    try {
      const raw = localStorage.getItem(storageKey)
      const parsed = raw ? JSON.parse(raw) : empty()
      if (![parsed.projects, parsed.folders, parsed.saved].every(Array.isArray)) throw Error()
      parsed.saved = parsed.saved.map((id: string) => id === 'calculator' ? '5ea903c2badd4c42bcf58fc9fbb08290' : id)
      data.value = parsed
      error.value = ''
      return true
    } catch {
      error.value = '无法读取本地工作区，请检查浏览器存储权限。'
      return false
    }
  }
  function update(edit: (next: Workspace) => void) {
    if (!load()) return false
    const next: Workspace = JSON.parse(JSON.stringify(data.value))
    edit(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      data.value = next
      return true
    } catch {
      error.value = '保存失败，请检查浏览器存储空间。'
      return false
    }
  }
  function create(title: string, mode: Mode, folder = '', presetId?: string): string | null {
    const trimmed = title.trim()
    if (!trimmed) return null
    const id = presetId || crypto.randomUUID()
    const ok = update(next => next.projects.unshift({ id, title: trimmed, mode, folder, createdAt: new Date().toISOString() }))
    return ok ? id : null
  }
  async function syncFromServer() {
    try {
      const remote = await $fetch<Array<{ id: string; title: string; mode: Mode; createdAt: string; updatedAt: string }>>('/api/chat')
      if (!Array.isArray(remote) || !remote.length) return
      update((next) => {
        const map = new Map<string, Project>()
        for (const p of next.projects) {
          map.set(p.id, p)
        }
        for (const item of remote) {
          const prev = map.get(item.id)
          map.set(item.id, {
            id: item.id,
            title: item.title || prev?.title || '未命名项目',
            mode: item.mode === '计划' ? '计划' : '构建',
            folder: prev?.folder ?? '',
            createdAt: item.createdAt || prev?.createdAt || new Date().toISOString(),
            updatedAt: item.updatedAt || item.createdAt,
          })
        }
        next.projects = Array.from(map.values()).sort((a, b) =>
          (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
        )
      })
    } catch {
      // Keep local list if server is temporarily unavailable
    }
  }
  async function renameProject(id: string, title: string) {
    const trimmed = title.trim().slice(0, 120)
    if (!trimmed) return false
    await $fetch(`/api/chat/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { title: trimmed },
    })
    const now = new Date().toISOString()
    return update((next) => {
      const target = next.projects.find(p => p.id === id)
      if (target) {
        target.title = trimmed
        target.updatedAt = now
      }
      next.projects.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt))
    })
  }
  async function deleteProject(id: string) {
    await $fetch(`/api/chat/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    return update((next) => {
      next.projects = next.projects.filter(p => p.id !== id)
    })
  }
  function findProject(id: string) {
    return data.value.projects.find(p => p.id === id) ?? null
  }
  return { data, error, load, create, findProject, syncFromServer, renameProject, deleteProject, update }
})
