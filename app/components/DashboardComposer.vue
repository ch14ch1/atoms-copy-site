<script setup lang="ts">
import { Plus, X, ChevronDown, ArrowUp, Check, FileText } from 'lucide-vue-next'
import { WORKSPACE_CONFIG } from '#shared/config/workspace'
import type { Mode } from '~/stores/dashboard'

export interface UploadedTextFile {
  path: string
  content: string
  size: number
}

const prompt = defineModel<string>('prompt', { required: true })
const mode = defineModel<Mode>('mode', { required: true })
const props = withDefaults(defineProps<{ submitting?: boolean }>(), { submitting: false })
const emit = defineEmits<{ submit: [files: UploadedTextFile[]] }>()

const modeOpen = ref(false)
const root = ref<HTMLElement>()
const picker = ref<HTMLInputElement>()
const uploadedFiles = ref<UploadedTextFile[]>([])
const uploadError = ref('')

const acceptAttr = WORKSPACE_CONFIG.allowedExtensions.join(',')
const allowedExtSet = new Set<string>(WORKSPACE_CONFIG.allowedExtensions)

function closeMode() {
  modeOpen.value = false
}

function outside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) closeMode()
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

function getExt(name: string) {
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx).toLowerCase() : ''
}

function removeFile(path: string) {
  uploadedFiles.value = uploadedFiles.value.filter(f => f.path !== path)
  uploadError.value = ''
}

async function handleFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = Array.from(input.files ?? [])
  input.value = ''
  uploadError.value = ''
  if (!selected.length) return

  const errors: string[] = []
  const next = [...uploadedFiles.value]

  for (const file of selected) {
    const ext = getExt(file.name)
    if (!allowedExtSet.has(ext)) {
      errors.push(`仅支持文本文件（${file.name} 不在允许列表）`)
      continue
    }
    if (file.size > WORKSPACE_CONFIG.maxFileBytes) {
      errors.push(`${file.name} 超过单文件上限（${Math.round(WORKSPACE_CONFIG.maxFileBytes / 1024)}KB）`)
      continue
    }

    let content = ''
    try {
      content = await file.text()
    } catch {
      errors.push(`无法读取 ${file.name}`)
      continue
    }
    if (content.includes('\0')) {
      errors.push(`${file.name} 包含二进制内容，仅支持纯文本文件`)
      continue
    }

    const bytes = new TextEncoder().encode(content).byteLength
    const existingIdx = next.findIndex(f => f.path === file.name)
    if (existingIdx === -1 && next.length >= WORKSPACE_CONFIG.maxFiles) {
      errors.push(`最多上传 ${WORKSPACE_CONFIG.maxFiles} 个文件`)
      break
    }

    const existingSize = existingIdx >= 0 ? next[existingIdx]!.size : 0
    const nextTotal = next.reduce((sum, f) => sum + f.size, 0) - existingSize + bytes
    if (nextTotal > WORKSPACE_CONFIG.maxTotalBytes) {
      errors.push(`文件总大小超过上限（${Math.round(WORKSPACE_CONFIG.maxTotalBytes / (1024 * 1024))}MB）`)
      break
    }

    const record: UploadedTextFile = { path: file.name, content, size: bytes }
    if (existingIdx >= 0) {
      next[existingIdx] = record
    } else {
      next.push(record)
    }
  }

  uploadedFiles.value = next
  if (errors.length) {
    uploadError.value = errors[0]!
  }
}

const canSubmit = computed(() =>
  !props.submitting && (Boolean(prompt.value.trim()) || uploadedFiles.value.length > 0),
)

function submit() {
  if (!canSubmit.value) return
  const payload = uploadedFiles.value.map(f => ({ ...f }))
  uploadError.value = ''
  emit('submit', payload)
  closeMode()
}

onMounted(() => document.addEventListener('pointerdown', outside))
onUnmounted(() => document.removeEventListener('pointerdown', outside))
</script>

<template>
  <div ref="root" class="compose-wrap" @keydown.esc.stop="closeMode">
    <form class="composer" @submit.prevent="submit">
      <textarea
        v-model="prompt"
        aria-label="项目需求"
        placeholder="请 Alex 构建一个应用…"
        maxlength="4000"
        :disabled="submitting"
        @keydown.meta.enter.prevent="submit"
        @keydown.ctrl.enter.prevent="submit"
      />

      <div v-if="uploadedFiles.length" class="upload-chips">
        <span v-for="file in uploadedFiles" :key="file.path" class="upload-chip">
          <FileText :size="13" />
          <span class="upload-chip-name">{{ file.path }}</span>
          <small>{{ formatSize(file.size) }}</small>
          <button type="button" aria-label="移除文件" @click="removeFile(file.path)">
            <X :size="12" />
          </button>
        </span>
      </div>

      <p v-if="uploadError" class="upload-error" role="alert">{{ uploadError }}</p>

      <div class="compose-row">
        <button
          class="square"
          type="button"
          title="上传文本文件"
          aria-label="上传文本文件"
          :disabled="submitting"
          @click="picker?.click()"
        >
          <Plus :size="18" />
        </button>

        <div class="right-controls">
          <div class="pop-anchor">
            <button
              type="button"
              aria-label="选择构建模式"
              :aria-expanded="modeOpen"
              :disabled="submitting"
              @click="modeOpen = !modeOpen"
            >
              {{ mode }} <ChevronDown :size="13" />
            </button>
            <div v-if="modeOpen" class="pop mode-pop">
              <button
                v-for="m in (['构建', '计划'] as const)"
                :key="m"
                type="button"
                :aria-pressed="mode === m"
                @click="mode = m; closeMode()"
              >
                <span>
                  {{ m }} <b v-if="m === '计划'">新增</b>
                  <small>{{ m === '构建' ? '通用构建模式' : 'Mike 规划并分配构建任务' }}</small>
                </span>
                <Check v-if="mode === m" />
              </button>
            </div>
          </div>
          <button class="send" aria-label="创建并发送" :disabled="!canSubmit">
            <ArrowUp :size="18" />
          </button>
        </div>
      </div>
    </form>

    <input
      ref="picker"
      type="file"
      :accept="acceptAttr"
      multiple
      hidden
      @change="handleFiles"
    >
  </div>
</template>

<style scoped>
.upload-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0 8px;
}

.upload-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 3px 8px;
  border: 1px solid #e2e3de;
  border-radius: 8px;
  background: #f6f6f3;
  font-size: 12px;
  color: #3a3e39;
}

.upload-chip-name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upload-chip small {
  color: #7c817b;
  font-size: 11px;
}

.upload-chip button {
  display: inline-flex;
  padding: 2px;
  border-radius: 4px;
  color: #7c817b;
}

.upload-chip button:hover {
  background: #e6e6e2;
  color: #20211f;
}

.upload-error {
  margin: 4px 0 6px;
  font-size: 12px;
  color: #b91c1c;
}
</style>
