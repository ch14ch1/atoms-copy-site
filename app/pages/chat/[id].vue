<script setup lang="ts">
import {
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  LoaderCircle,
  RotateCw,
  Search,
  Square,
  X,
  AlertCircle,
} from 'lucide-vue-next'
import { WORKSPACE_CONFIG } from '#shared/config/workspace'
import type {
  AgentStep,
  ChatMessage,
  ChatSseEvent,
  ProjectMeta,
  ProjectMode,
  ProjectSnapshot,
  WorkspaceFile,
} from '#shared/types/project'
import { useDashboardStore } from '~/stores/dashboard'
import { renderMarkdown } from '~/utils/markdown'
import {
  buildPreviewSrcdoc,
  detectBuildRequirement,
  findMarkdownPreviewFiles,
  findPreviewEntryFile,
} from '~/utils/preview'

interface TreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  children?: TreeNode[]
}

const route = useRoute()
const router = useRouter()
const store = useDashboardStore()

const projectId = computed(() => String(route.params.id ?? ''))
const alexAvatar = 'https://public-frontend-cos.metadl.com/nuxt-mgx/prod/assets/alex.o4qmWOuS.png'

const meta = ref<ProjectMeta>({
  id: projectId.value,
  title: '新建项目',
  mode: '构建',
  createdAt: '',
  updatedAt: '',
})
const messages = ref<ChatMessage[]>([])
const files = ref<WorkspaceFile[]>([])
const openTabs = ref<string[]>([])
const activePath = ref('')
const rightView = ref<'files' | 'preview'>('files')
const previewKey = ref(0)
const selectedPreviewMdPath = ref('')
const fileSearch = ref('')
const collapsedDirs = ref<Record<string, boolean>>({})
const expandedSteps = ref<Record<string, boolean>>({})

const input = ref('')
const loading = ref(true)
const streaming = ref(false)
const streamingText = ref('')
const streamingSteps = ref<AgentStep[]>([])
const errorMsg = ref('')
const copied = ref(false)

const chatListRef = ref<HTMLElement>()
let activeController: AbortController | null = null

useHead({
  title: () => `${meta.value.title || '工作区'} · Atoms.Copy`,
})

const totalBytes = computed(() => files.value.reduce((sum, f) => sum + f.size, 0))
const isAtLimit = computed(() =>
  files.value.length >= WORKSPACE_CONFIG.maxFiles || totalBytes.value >= WORKSPACE_CONFIG.maxTotalBytes,
)
const isNearLimit = computed(() =>
  files.value.length / WORKSPACE_CONFIG.maxFiles >= WORKSPACE_CONFIG.warnThreshold
  || totalBytes.value / WORKSPACE_CONFIG.maxTotalBytes >= WORKSPACE_CONFIG.warnThreshold,
)
const statusTooltip = computed(() => {
  const usage = `${files.value.length}/${WORKSPACE_CONFIG.maxFiles} 文件 · ${formatBytes(totalBytes.value)} / ${formatBytes(WORKSPACE_CONFIG.maxTotalBytes)}`
  if (isAtLimit.value) return `文件数量或大小已达到上限（${usage}）`
  if (isNearLimit.value) return `文件数量或大小接近上限（${usage}）`
  return `当前用量：${usage}`
})
const activeFile = computed(() => files.value.find(f => f.path === activePath.value) ?? null)
const previewHtmlEntry = computed(() => findPreviewEntryFile(files.value))
const previewMdFiles = computed(() => findMarkdownPreviewFiles(files.value))
const previewMdEntry = computed(() => {
  if (!previewMdFiles.value.length) return null
  if (selectedPreviewMdPath.value) {
    const picked = previewMdFiles.value.find(f => f.path === selectedPreviewMdPath.value)
    if (picked) return picked
  }
  if (activeFile.value && activeFile.value.path.toLowerCase().endsWith('.md')) {
    return activeFile.value
  }
  return previewMdFiles.value[0] ?? null
})
const previewMode = computed<'html' | 'markdown' | null>(() => {
  if (previewHtmlEntry.value) return 'html'
  if (previewMdEntry.value) return 'markdown'
  return null
})
const previewTitle = computed(() => {
  if (previewMode.value === 'html' && previewHtmlEntry.value) {
    return `预览 ${previewHtmlEntry.value.path}`
  }
  if (previewMode.value === 'markdown' && previewMdEntry.value) {
    return `预览文档 ${previewMdEntry.value.path}`
  }
  return '项目中暂无可预览的 HTML 或 Markdown 文件'
})
const previewSrcdoc = computed(() =>
  previewHtmlEntry.value ? buildPreviewSrcdoc(previewHtmlEntry.value, files.value) : '',
)
const htmlPreviewWarning = computed(() =>
  previewHtmlEntry.value ? detectBuildRequirement(previewHtmlEntry.value, files.value) : null,
)

watch(previewMode, (mode) => {
  if (!mode && rightView.value === 'preview') {
    rightView.value = 'files'
  }
})

watch(previewMdEntry, (entry) => {
  if (entry && selectedPreviewMdPath.value !== entry.path) {
    selectedPreviewMdPath.value = entry.path
  }
})

function refreshPreview() {
  previewKey.value++
}

const codeLines = computed(() => {
  if (!activeFile.value) return []
  return activeFile.value.content.split('\n')
})

const filteredFiles = computed(() => {
  const q = fileSearch.value.trim().toLowerCase()
  if (!q) return files.value
  return files.value.filter(f => f.path.toLowerCase().includes(q))
})

const fileTree = computed<TreeNode[]>(() => {
  const root: TreeNode[] = []
  for (const file of filteredFiles.value) {
    const parts = file.path.split('/')
    let level = root
    let currentPath = ''
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!
      currentPath = currentPath ? `${currentPath}/${part}` : part
      const isFile = i === parts.length - 1
      let node = level.find(n => n.name === part && n.type === (isFile ? 'file' : 'dir'))
      if (!node) {
        node = isFile
          ? { name: part, path: currentPath, type: 'file' }
          : { name: part, path: currentPath, type: 'dir', children: [] }
        level.push(node)
      }
      if (!isFile && node.children) {
        level = node.children
      }
    }
  }
  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
      .map(n => (n.children ? { ...n, children: sortNodes(n.children) } : n))
  return sortNodes(root)
})

const flatTreeRows = computed(() => {
  const rows: Array<{ node: TreeNode; depth: number }> = []
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth })
      if (node.type === 'dir' && node.children && !collapsedDirs.value[node.path]) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(fileTree.value, 0)
  return rows
})

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  const mb = bytes / (1024 * 1024)
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`
}

function openFile(filePath: string, switchToFiles = false) {
  if (!files.value.some(f => f.path === filePath)) return
  if (!openTabs.value.includes(filePath)) {
    openTabs.value.push(filePath)
  }
  activePath.value = filePath
  if (switchToFiles) {
    rightView.value = 'files'
  }
}

function closeTab(filePath: string) {
  const idx = openTabs.value.indexOf(filePath)
  if (idx === -1) return
  openTabs.value.splice(idx, 1)
  if (activePath.value === filePath) {
    activePath.value = openTabs.value[Math.max(0, idx - 1)] ?? ''
  }
}

function toggleDir(dirPath: string) {
  collapsedDirs.value[dirPath] = !collapsedDirs.value[dirPath]
}

function toggleStepPanel(msgId: string) {
  expandedSteps.value[msgId] = !expandedSteps.value[msgId]
}

function syncFiles(nextFiles: WorkspaceFile[], focusPath?: string) {
  const prevPaths = new Set(files.value.map(f => f.path))
  files.value = nextFiles

  openTabs.value = openTabs.value.filter(p => nextFiles.some(f => f.path === p))
  if (focusPath && nextFiles.some(f => f.path === focusPath)) {
    openFile(focusPath)
    return
  }
  const newlyAdded = nextFiles.find(f => !prevPaths.has(f.path))
  if (newlyAdded) {
    openFile(newlyAdded.path)
    return
  }
  if (!activePath.value && nextFiles.length > 0) {
    openFile(nextFiles[0]!.path)
  } else if (activePath.value && !nextFiles.some(f => f.path === activePath.value)) {
    activePath.value = openTabs.value[0] ?? nextFiles[0]?.path ?? ''
  }
}

async function scrollToBottom() {
  await nextTick()
  if (chatListRef.value) {
    chatListRef.value.scrollTop = chatListRef.value.scrollHeight
  }
}

async function copyActiveFile() {
  if (!activeFile.value) return
  try {
    await navigator.clipboard.writeText(activeFile.value.content)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1600)
  } catch {
    errorMsg.value = '复制失败，请手动选中代码复制'
  }
}

function downloadActiveFile() {
  if (!activeFile.value) return
  const blob = new Blob([activeFile.value.content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = activeFile.value.path.split('/').pop() || 'file.txt'
  a.click()
  URL.revokeObjectURL(url)
}

function stopStreaming() {
  activeController?.abort()
}

async function sendMessage(overrideText?: string) {
  const text = (overrideText ?? input.value).trim()
  if (!text || streaming.value) return

  if (!overrideText) input.value = ''
  errorMsg.value = ''
  streaming.value = true
  streamingText.value = ''
  streamingSteps.value = []

  const optimisticUserMsg: ChatMessage = {
    id: `local-${Date.now()}`,
    role: 'user',
    content: text,
    createdAt: new Date().toISOString(),
  }
  messages.value.push(optimisticUserMsg)
  await scrollToBottom()

  activeController = new AbortController()
  let lastWrittenPath = ''

  try {
    const response = await fetch(`/api/chat/${encodeURIComponent(projectId.value)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        title: meta.value.title || text.split('\n')[0]?.slice(0, 60),
        mode: meta.value.mode as ProjectMode,
      }),
      signal: activeController.signal,
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      let parsedMsg = errText
      try {
        const parsed = JSON.parse(errText) as { statusMessage?: string; message?: string }
        parsedMsg = parsed.statusMessage || parsed.message || errText
      } catch {
        // Keep raw response text
      }
      throw new Error(parsedMsg || `请求失败 (${response.status})`)
    }
    if (!response.body) {
      throw new Error('服务端未返回流式响应')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() ?? ''

      for (const chunk of chunks) {
        const line = chunk.split('\n').find(l => l.startsWith('data:'))
        if (!line) continue
        let event: ChatSseEvent
        try {
          event = JSON.parse(line.slice(5).trim()) as ChatSseEvent
        } catch {
          continue
        }

        if (event.type === 'text') {
          streamingText.value += event.delta
          await scrollToBottom()
        } else if (event.type === 'step') {
          const idx = streamingSteps.value.findIndex(s => s.id === event.step.id)
          if (idx === -1) {
            streamingSteps.value.push(event.step)
          } else {
            streamingSteps.value[idx] = event.step
          }
          if (event.step.tool === 'write_file' && event.step.status === 'ok') {
            lastWrittenPath = event.step.path
          }
          await scrollToBottom()
        } else if (event.type === 'files') {
          syncFiles(event.files, lastWrittenPath || undefined)
        } else if (event.type === 'done') {
          messages.value.push(event.message)
          if (event.message.steps?.length) {
            expandedSteps.value[event.message.id] = false
          }
          meta.value = event.meta
          syncFiles(event.files, lastWrittenPath || undefined)
          streamingText.value = ''
          streamingSteps.value = []
          await scrollToBottom()
        } else if (event.type === 'error') {
          errorMsg.value = event.message
        }
      }
    }
  } catch (err: unknown) {
    if ((err as Error)?.name === 'AbortError') {
      if (streamingText.value || streamingSteps.value.length) {
        messages.value.push({
          id: `aborted-${Date.now()}`,
          role: 'assistant',
          content: streamingText.value || '已停止本次生成。',
          steps: streamingSteps.value.length ? [...streamingSteps.value] : undefined,
          createdAt: new Date().toISOString(),
        })
      }
    } else {
      errorMsg.value = err instanceof Error ? err.message : '发送失败，请稍后重试'
    }
  } finally {
    streaming.value = false
    streamingText.value = ''
    streamingSteps.value = []
    activeController = null
  }
}

async function initProject() {
  loading.value = true
  errorMsg.value = ''
  store.load()
  const localDraft = store.findProject(projectId.value)

  try {
    const snapshot = await $fetch<ProjectSnapshot>(`/api/chat/${encodeURIComponent(projectId.value)}`)
    meta.value = {
      ...snapshot.meta,
      title: snapshot.meta.title || localDraft?.title || '未命名项目',
      mode: snapshot.meta.title ? snapshot.meta.mode : (localDraft?.mode ?? snapshot.meta.mode),
    }
    messages.value = snapshot.messages
    syncFiles(snapshot.files)
  } catch (err: unknown) {
    errorMsg.value = err instanceof Error ? err.message : '无法加载项目数据'
  } finally {
    loading.value = false
  }

  await scrollToBottom()

  if (route.query.autostart === '1' && messages.value.length === 0 && localDraft?.title) {
    await router.replace({ path: route.path })
    await sendMessage(localDraft.title)
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    sendMessage()
  }
}

onMounted(initProject)
onUnmounted(() => activeController?.abort())
</script>

<template>
  <div class="ws-shell">
    <header class="ws-topbar">
      <div class="ws-topbar-left">
        <NuxtLink to="/dashboard" class="ws-icon-btn" title="返回工作台">
          <ArrowLeft :size="16" />
        </NuxtLink>
        <span class="ws-title" :title="meta.title">{{ meta.title || '未命名项目' }}</span>
        <span class="ws-mode-pill">{{ meta.mode }}</span>
      </div>

      <div class="ws-topbar-mid">
        <div class="ws-view-switch" role="tablist" aria-label="右侧视图切换">
          <button
            type="button"
            role="tab"
            class="ws-view-btn"
            :class="{ active: rightView === 'files' }"
            :aria-selected="rightView === 'files'"
            @click="rightView = 'files'"
          >
            <Code2 :size="14" />
            文件
          </button>
          <button
            type="button"
            role="tab"
            class="ws-view-btn"
            :class="{ active: rightView === 'preview' }"
            :aria-selected="rightView === 'preview'"
            :disabled="!previewMode"
            :title="previewTitle"
            @click="previewMode && (rightView = 'preview')"
          >
            <Eye :size="14" />
            预览
          </button>
        </div>
      </div>

      <div class="ws-topbar-right ws-status-wrap" :title="statusTooltip">
        <span class="ws-status-dot" :class="{ busy: streaming, warn: !streaming && isNearLimit }" />
        <span class="ws-status-text" :class="{ warn: !streaming && isNearLimit }">{{ streaming ? 'Alex 正在构建…' : '就绪（仅读写）' }}</span>
        <span class="ws-status-tip" role="tooltip">{{ statusTooltip }}</span>
      </div>
    </header>

    <div class="ws-body">
      <section class="ws-chat">
        <div v-if="streaming" class="ws-progress-bar">
          <LoaderCircle :size="14" class="spin" />
          <span>持续构建中 · 已执行 {{ streamingSteps.length }} 步</span>
        </div>

        <div ref="chatListRef" class="ws-messages">
          <p v-if="loading" class="ws-muted">正在加载工作区…</p>

          <div v-else-if="!messages.length && !streaming" class="ws-empty-chat">
            <img :src="alexAvatar" alt="Alex" class="ws-avatar-lg">
            <h2>让 Alex 帮你把想法写成代码文件</h2>
            <p>输入需求后，Alex 会在隔离沙箱目录中创建和修改文件，并在右侧实时展示。</p>
          </div>

          <template v-for="msg in messages" :key="msg.id">
            <div v-if="msg.role === 'user'" class="ws-msg-user">
              <div class="ws-bubble-user">{{ msg.content }}</div>
            </div>

            <div v-else class="ws-msg-assistant">
              <div class="ws-assistant-head">
                <img :src="alexAvatar" alt="Alex" class="ws-avatar">
                <strong>Alex</strong>
                <span class="ws-role-tag">工程师</span>
              </div>

              <div v-if="msg.steps?.length" class="ws-steps-box">
                <button type="button" class="ws-steps-toggle" @click="toggleStepPanel(msg.id)">
                  <CheckCircle2 :size="14" class="ok" />
                  <span>已处理 {{ msg.steps.length }} 步</span>
                  <ChevronDown v-if="expandedSteps[msg.id]" :size="14" />
                  <ChevronRight v-else :size="14" />
                </button>
                <ul v-if="expandedSteps[msg.id]" class="ws-steps-list">
                  <li v-for="step in msg.steps" :key="step.id">
                    <CheckCircle2 v-if="step.status === 'ok'" :size="13" class="ok" />
                    <AlertCircle v-else :size="13" class="err" />
                    <button
                      v-if="step.status === 'ok' && files.some(f => f.path === step.path)"
                      type="button"
                      class="ws-step-link"
                      @click="openFile(step.path, true)"
                    >
                      {{ step.summary }}
                    </button>
                    <span v-else>{{ step.summary }}</span>
                  </li>
                </ul>
              </div>

              <div class="ws-assistant-text ws-md" v-html="renderMarkdown(msg.content)" />
            </div>
          </template>

          <div v-if="streaming" class="ws-msg-assistant">
            <div class="ws-assistant-head">
              <img :src="alexAvatar" alt="Alex" class="ws-avatar">
              <strong>Alex</strong>
              <span class="ws-role-tag">工程师</span>
            </div>

            <div v-if="streamingSteps.length" class="ws-steps-box">
              <ul class="ws-steps-list">
                <li v-for="step in streamingSteps" :key="step.id">
                  <LoaderCircle v-if="step.status === 'running'" :size="13" class="spin" />
                  <CheckCircle2 v-else-if="step.status === 'ok'" :size="13" class="ok" />
                  <AlertCircle v-else :size="13" class="err" />
                  <span>{{ step.summary }}</span>
                </li>
              </ul>
            </div>

            <div v-if="streamingText" class="ws-assistant-text ws-md" v-html="renderMarkdown(streamingText)" />
            <p v-else-if="!streamingSteps.length" class="ws-muted">思考中…</p>
          </div>
        </div>

        <p v-if="errorMsg" class="ws-error" role="alert">
          <AlertCircle :size="14" />
          <span>{{ errorMsg }}</span>
        </p>

        <form class="ws-input-card" @submit.prevent="sendMessage()">
          <textarea
            v-model="input"
            rows="3"
            maxlength="4000"
            :disabled="streaming"
            placeholder="向 Alex 描述需求或要修改的文件（Enter 发送，Shift+Enter 换行）"
            @keydown="handleKeydown"
          />
          <div class="ws-input-foot">
            <button
              v-if="streaming"
              type="button"
              class="ws-stop-btn"
              title="停止生成"
              @click="stopStreaming"
            >
              <Square :size="13" />
              停止
            </button>
            <button
              v-else
              type="submit"
              class="ws-send-btn"
              :disabled="!input.trim()"
              aria-label="发送消息"
            >
              <ArrowUp :size="16" />
            </button>
          </div>
        </form>
      </section>

      <section v-if="rightView === 'files'" class="ws-code-area">
        <aside class="ws-tree-pane">
          <div class="ws-tree-search">
            <Search :size="14" />
            <input v-model="fileSearch" placeholder="搜索文件" aria-label="搜索文件">
          </div>

          <div class="ws-tree-list">
            <p v-if="!files.length" class="ws-tree-empty">暂无文件，向左侧 Alex 发消息即可生成。</p>
            <p v-else-if="!flatTreeRows.length" class="ws-tree-empty">没有匹配的文件</p>

            <button
              v-for="row in flatTreeRows"
              :key="row.node.type + ':' + row.node.path"
              type="button"
              class="ws-tree-row"
              :class="{ active: row.node.type === 'file' && activePath === row.node.path }"
              :style="{ paddingLeft: `${12 + row.depth * 14}px` }"
              @click="row.node.type === 'dir' ? toggleDir(row.node.path) : openFile(row.node.path)"
            >
              <template v-if="row.node.type === 'dir'">
                <ChevronRight v-if="collapsedDirs[row.node.path]" :size="13" />
                <ChevronDown v-else :size="13" />
                <Folder v-if="collapsedDirs[row.node.path]" :size="14" />
                <FolderOpen v-else :size="14" />
              </template>
              <template v-else>
                <FileCode2 :size="14" />
              </template>
              <span class="ws-tree-name">{{ row.node.name }}</span>
            </button>
          </div>

          <div class="ws-tree-foot">
            <span>{{ files.length }} 个文件</span>
            <span>{{ formatBytes(totalBytes) }}</span>
          </div>
        </aside>

        <div class="ws-viewer-pane">
          <div class="ws-tabs-bar">
            <div class="ws-tabs-scroll">
              <div
                v-for="tabPath in openTabs"
                :key="tabPath"
                class="ws-tab"
                :class="{ active: activePath === tabPath }"
              >
                <button type="button" class="ws-tab-label" @click="activePath = tabPath">
                  <FileCode2 :size="13" />
                  <span>{{ tabPath.split('/').pop() }}</span>
                </button>
                <button type="button" class="ws-tab-close" aria-label="关闭标签" @click="closeTab(tabPath)">
                  <X :size="12" />
                </button>
              </div>
            </div>

            <div v-if="activeFile" class="ws-viewer-actions">
              <button type="button" class="ws-action-btn" @click="copyActiveFile">
                <Check v-if="copied" :size="13" />
                <Copy v-else :size="13" />
                <span>{{ copied ? '已复制' : '复制' }}</span>
              </button>
              <button type="button" class="ws-action-btn" @click="downloadActiveFile">
                <Download :size="13" />
                <span>下载</span>
              </button>
            </div>
          </div>

          <div v-if="activeFile" class="ws-code-scroll">
            <div class="ws-filepath-bar">
              <span>{{ activeFile.path }}</span>
              <span>{{ formatBytes(activeFile.size) }} · {{ codeLines.length }} 行</span>
            </div>
            <table class="ws-code-table">
              <tbody>
                <tr v-for="(line, index) in codeLines" :key="index">
                  <td class="ws-ln">{{ index + 1 }}</td>
                  <td class="ws-lc">{{ line || ' ' }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-else class="ws-empty-viewer">
            <Code2 :size="28" />
            <p>{{ files.length ? '从左侧文件树选择一个文件查看代码' : '等待 Alex 在沙箱中写入文件…' }}</p>
          </div>
        </div>
      </section>

      <section v-else class="ws-preview-area">
        <template v-if="previewMode === 'html' && previewHtmlEntry">
          <div class="ws-preview-bar">
            <span class="ws-preview-path">{{ previewHtmlEntry.path }}</span>
            <div class="ws-viewer-actions">
              <span class="ws-preview-note">静态预览</span>
              <button type="button" class="ws-action-btn" @click="refreshPreview">
                <RotateCw :size="13" />
                <span>刷新</span>
              </button>
            </div>
          </div>
          <div v-if="htmlPreviewWarning" class="ws-preview-warn" role="status">
            <AlertCircle :size="14" />
            <span>{{ htmlPreviewWarning }}</span>
          </div>
          <iframe
            :key="previewKey"
            :srcdoc="previewSrcdoc"
            sandbox="allow-scripts allow-forms allow-modals"
            class="ws-preview-frame"
            title="项目预览"
          />
        </template>

        <template v-else-if="previewMode === 'markdown' && previewMdEntry">
          <div class="ws-preview-bar">
            <select
              v-if="previewMdFiles.length > 1"
              v-model="selectedPreviewMdPath"
              class="ws-preview-select"
              aria-label="选择要预览的 Markdown 文件"
            >
              <option v-for="mdFile in previewMdFiles" :key="mdFile.path" :value="mdFile.path">
                {{ mdFile.path }}
              </option>
            </select>
            <span v-else class="ws-preview-path">{{ previewMdEntry.path }}</span>
            <span class="ws-preview-note">Markdown 预览</span>
          </div>
          <div class="ws-md-preview-scroll">
            <article class="ws-md-preview ws-md" v-html="renderMarkdown(previewMdEntry.content)" />
          </div>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped>
.ws-shell {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  max-height: 100dvh;
  background: #f8f8f7;
  color: #20211f;
  font-size: 14px;
  overflow: hidden;
}

.ws-topbar {
  height: 50px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  background: #ffffff;
  border-bottom: 1px solid #e6e6e2;
}

.ws-topbar-left,
.ws-topbar-mid,
.ws-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ws-icon-btn {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  color: #4a4d49;
}

.ws-icon-btn:hover {
  background: #f2f2ef;
}

.ws-title {
  font-weight: 600;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-mode-pill {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #eff0f7;
  color: #304ac8;
}

.ws-view-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: #f2f2ef;
}

.ws-view-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 7px;
  font-size: 13px;
  color: #5e635d;
}

.ws-view-btn.active {
  background: #ffffff;
  color: #20211f;
  font-weight: 500;
  box-shadow: 0 1px 2px #00000012;
}

.ws-view-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ws-status-wrap {
  position: relative;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: default;
}

.ws-status-wrap:hover {
  background: #f5f5f2;
}

.ws-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #22a06b;
}

.ws-status-dot.busy {
  background: #304ac8;
}

.ws-status-dot.warn {
  background: #f59e0b;
}

.ws-status-text {
  font-size: 12px;
  color: #5e635d;
}

.ws-status-text.warn {
  color: #c25e00;
  font-weight: 500;
}

.ws-status-tip {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  padding: 6px 10px;
  border-radius: 8px;
  background: #20211f;
  color: #ffffff;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transform: translateY(-2px);
  transition: opacity 0.15s ease, transform 0.15s ease;
  box-shadow: 0 4px 12px #00000026;
}

.ws-status-wrap:hover .ws-status-tip {
  opacity: 1;
  transform: translateY(0);
}

.ws-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(320px, 400px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
}

.ws-chat {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: #fafaf8;
  border-right: 1px solid #e6e6e2;
  padding: 12px;
  gap: 10px;
}

.ws-progress-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #e6e6e2;
  font-size: 13px;
  color: #304ac8;
}

.ws-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 2px;
}

.ws-empty-chat {
  margin: auto;
  text-align: center;
  max-width: 280px;
  color: #636862;
}

.ws-empty-chat h2 {
  font-size: 16px;
  margin: 12px 0 6px;
  color: #20211f;
}

.ws-empty-chat p {
  margin: 0;
  font-size: 13px;
}

.ws-avatar-lg {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  object-fit: contain;
}

.ws-msg-user {
  display: flex;
  justify-content: flex-end;
}

.ws-bubble-user {
  max-width: 88%;
  padding: 10px 14px;
  border-radius: 14px;
  background: #ecece8;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.55;
}

.ws-msg-assistant {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ws-assistant-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ws-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  object-fit: contain;
}

.ws-role-tag {
  font-size: 12px;
  color: #777b75;
}

.ws-steps-box {
  border: 1px solid #e6e6e2;
  border-radius: 10px;
  background: #ffffff;
  padding: 6px 10px;
}

.ws-steps-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #4f544e;
  padding: 2px 0;
}

.ws-steps-list {
  list-style: none;
  margin: 6px 0 2px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: #555a54;
}

.ws-steps-list li {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ws-step-link {
  text-align: left;
  color: #304ac8;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.ws-assistant-text {
  word-break: break-word;
  line-height: 1.65;
  color: #20211f;
}

.ws-md :deep(*:first-child) {
  margin-top: 0;
}

.ws-md :deep(*:last-child) {
  margin-bottom: 0;
}

.ws-md :deep(p) {
  margin: 0.5em 0;
}

.ws-md :deep(h1),
.ws-md :deep(h2),
.ws-md :deep(h3),
.ws-md :deep(h4) {
  margin: 0.9em 0 0.4em;
  line-height: 1.35;
  font-weight: 600;
}

.ws-md :deep(h1) {
  font-size: 1.2em;
}

.ws-md :deep(h2) {
  font-size: 1.1em;
}

.ws-md :deep(h3),
.ws-md :deep(h4) {
  font-size: 1em;
}

.ws-md :deep(ul),
.ws-md :deep(ol) {
  margin: 0.45em 0;
  padding-left: 1.4em;
}

.ws-md :deep(li) {
  margin: 0.2em 0;
}

.ws-md :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  padding: 1px 5px;
  border-radius: 5px;
  background: #efefeb;
}

.ws-md :deep(pre) {
  margin: 0.6em 0;
  padding: 10px 12px;
  border-radius: 9px;
  background: #f2f2ef;
  overflow-x: auto;
}

.ws-md :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 12.5px;
  line-height: 1.55;
}

.ws-md :deep(blockquote) {
  margin: 0.5em 0;
  padding: 2px 0 2px 10px;
  border-left: 3px solid #d5d7d0;
  color: #555a54;
}

.ws-md :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.6em 0;
  font-size: 13px;
}

.ws-md :deep(th),
.ws-md :deep(td) {
  border: 1px solid #e2e3de;
  padding: 5px 8px;
  text-align: left;
}

.ws-md :deep(th) {
  background: #f5f5f2;
  font-weight: 600;
}

.ws-md :deep(a) {
  color: #304ac8;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.ws-md :deep(hr) {
  border: 0;
  border-top: 1px solid #e6e6e2;
  margin: 0.8em 0;
}

.ws-muted {
  color: #777b75;
  font-size: 13px;
  margin: 4px 0;
}

.ws-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.45;
}

.ws-input-card {
  background: #ffffff;
  border: 1px solid #dadbd7;
  border-radius: 16px;
  padding: 10px 12px 8px;
}

.ws-input-card textarea {
  width: 100%;
  border: 0;
  resize: none;
  background: transparent;
  outline: none;
  font-size: 14px;
  line-height: 1.5;
}

.ws-input-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: 6px;
}

.ws-send-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: #272725;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ws-send-btn:disabled {
  background: #b5b7b2;
}

.ws-stop-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 8px;
  background: #f3f4f6;
  color: #20211f;
  font-size: 12px;
}

.ws-code-area {
  display: grid;
  grid-template-columns: 230px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  overflow: hidden;
  background: #ffffff;
}

.ws-tree-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid #e6e6e2;
  background: #fbfbfa;
}

.ws-tree-search {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px;
  padding: 6px 9px;
  background: #ffffff;
  border: 1px solid #e2e3de;
  border-radius: 8px;
  color: #777b75;
}

.ws-tree-search input {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 13px;
  color: #20211f;
}

.ws-tree-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 6px 12px;
}

.ws-tree-empty {
  padding: 18px 12px;
  color: #828780;
  font-size: 12px;
  margin: 0;
}

.ws-tree-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 7px;
  color: #3f433e;
  font-size: 13px;
  text-align: left;
}

.ws-tree-row:hover {
  background: #efefeb;
}

.ws-tree-row.active {
  background: #e9ecff;
  color: #304ac8;
  font-weight: 500;
}

.ws-tree-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-tree-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-top: 1px solid #e6e6e2;
  font-size: 12px;
  color: #777b75;
}

.ws-viewer-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.ws-tabs-bar {
  height: 40px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid #e6e6e2;
  background: #fafaf9;
}

.ws-tabs-scroll {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  min-width: 0;
}

.ws-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 7px;
  color: #5e635d;
  font-size: 13px;
  white-space: nowrap;
}

.ws-tab.active {
  background: #ffffff;
  color: #20211f;
  box-shadow: 0 1px 2px #00000012;
  font-weight: 500;
}

.ws-tab-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.ws-tab-close {
  display: inline-flex;
  padding: 2px;
  border-radius: 4px;
  color: #828780;
}

.ws-tab-close:hover {
  background: #ecece8;
  color: #20211f;
}

.ws-viewer-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ws-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 1px solid #e2e3de;
  border-radius: 7px;
  background: #ffffff;
  font-size: 12px;
  color: #3f433e;
}

.ws-action-btn:hover {
  background: #f2f2ef;
}

.ws-code-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.ws-filepath-bar {
  position: sticky;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 14px;
  background: #ffffff;
  border-bottom: 1px solid #f0f0ec;
  font-size: 12px;
  color: #777b75;
}

.ws-code-table {
  width: 100%;
  border-collapse: collapse;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.6;
}

.ws-ln {
  width: 44px;
  padding: 0 12px 0 10px;
  text-align: right;
  user-select: none;
  color: #a0a49e;
  vertical-align: top;
}

.ws-lc {
  padding: 0 16px 0 4px;
  white-space: pre;
  color: #1f2328;
}

.ws-empty-viewer {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: #8a8f88;
}

.ws-empty-viewer p {
  margin: 0;
  font-size: 13px;
}

.ws-preview-area {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: #ffffff;
}

.ws-preview-bar {
  height: 40px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid #e6e6e2;
  background: #fafaf9;
}

.ws-preview-path {
  font-size: 13px;
  color: #3f433e;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.ws-preview-note {
  font-size: 12px;
  color: #777b75;
}

.ws-preview-frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: 0;
  background: #ffffff;
}

.ws-preview-warn {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  color: #92400e;
  font-size: 12px;
  line-height: 1.45;
}

.ws-preview-select {
  padding: 3px 8px;
  border: 1px solid #e2e3de;
  border-radius: 7px;
  background: #ffffff;
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: #20211f;
}

.ws-md-preview-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px clamp(20px, 4vw, 48px) 48px;
}

.ws-md-preview {
  max-width: 780px;
  margin: 0 auto;
  font-size: 14.5px;
  line-height: 1.75;
  color: #20211f;
}

.ok {
  color: #1f9d55;
  flex-shrink: 0;
}

.err {
  color: #dc2626;
  flex-shrink: 0;
}

.spin {
  animation: spin 1s linear infinite;
  flex-shrink: 0;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@media (max-width: 960px) {
  .ws-body {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  }

  .ws-chat {
    border-right: 0;
    border-bottom: 1px solid #e6e6e2;
  }

  .ws-code-area {
    grid-template-columns: 180px minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .ws-code-area {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .ws-tree-pane {
    max-height: 160px;
    border-right: 0;
    border-bottom: 1px solid #e6e6e2;
  }
}
</style>
