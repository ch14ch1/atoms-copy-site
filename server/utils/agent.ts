import crypto from 'node:crypto'
import { WORKSPACE_CONFIG } from '#shared/config/workspace'
import type { AgentStep, ChatMessage, ProjectMode, WorkspaceFile } from '#shared/types/project'
import {
  SANDBOX_LIMITS,
  SandboxError,
  formatLimitBytes,
  listWorkspaceFiles,
  readSandboxFile,
  writeSandboxFile,
} from './sandbox'

export const MAX_AGENT_STEPS = WORKSPACE_CONFIG.maxAgentSteps

interface LlmToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: LlmToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

interface RunAgentOptions {
  projectId: string
  mode: ProjectMode
  history: ChatMessage[]
  signal?: AbortSignal
  onStep: (step: AgentStep) => void
  onText: (delta: string) => void
  onFiles: (files: WorkspaceFile[]) => void
}

interface RunAgentResult {
  content: string
  steps: AgentStep[]
  files: WorkspaceFile[]
}

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'read_file',
      description: '读取当前项目沙箱目录中的一个已有文件。路径必须是相对路径，如 README.md 或 src/App.vue。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于沙箱根目录的文件路径',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'write_file',
      description: '在当前项目沙箱目录中创建或覆盖写入一个文件。禁止路径穿越，受文件数量和大小配额限制。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于沙箱根目录的文件路径，如 README.md、src/index.html',
          },
          content: {
            type: 'string',
            description: '完整文件内容（UTF-8 文本）',
          },
        },
        required: ['path', 'content'],
      },
    },
  },
]

function buildSystemPrompt(mode: ProjectMode, files: WorkspaceFile[]) {
  const fileList = files.length
    ? files.map(f => `- ${f.path} (${f.size} bytes)`).join('\n')
    : '（当前为空目录）'

  const allowedExt = Array.from(SANDBOX_LIMITS.allowedExtensions).join(' ')
  const modeRule = mode === '计划'
    ? '当前处于「计划」模式：先明确产品方案与结构设计（可先写入 DESIGN.md / README.md），再根据用户确认逐步产出代码文件。'
    : '当前处于「构建」模式：直接根据需求落地产物文件，并在回复中清晰说明做了什么。'

  return [
    '你是 Atoms.Copy 平台的 AI 工程师 Alex，负责通过对话与文件读写帮助用户构建项目。',
    modeRule,
    '',
    '沙箱约束（必须遵守）：',
    '1. 你只能使用 read_file 和 write_file 工具操作当前项目的虚拟目录，不能执行命令或运行代码。',
    `2. 单项目最多 ${SANDBOX_LIMITS.maxFiles} 个文件，单文件不超过 ${formatLimitBytes(SANDBOX_LIMITS.maxFileBytes)}，总大小不超过 ${formatLimitBytes(SANDBOX_LIMITS.maxTotalBytes)}，目录深度不超过 ${SANDBOX_LIMITS.maxDepth} 层。`,
    `3. 仅允许这些扩展名：${allowedExt}。`,
    '4. 每次回复聚焦 1~4 个高价值核心文件，保持代码精炼完整，不要堆砌大量空壳文件。',
    '5. 写入文件后不要在对话中重复贴出大段完整源码，用简洁中文总结已创建/修改的文件及后续可继续完善的方向即可。',
    '6. 修改已有文件前，先用 read_file 查看其内容。',
    '',
    '当前沙箱目录已有文件：',
    fileList,
  ].join('\n')
}

async function callDeepSeekStream(options: {
  apiKey: string
  baseUrl: string
  model: string
  messages: LlmMessage[]
  allowTools: boolean
  signal?: AbortSignal
  onText: (delta: string) => void
}): Promise<{ content: string; toolCalls: LlmToolCall[] }> {
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
    stream: true,
    temperature: 0.4,
  }
  if (options.allowTools) {
    body.tools = TOOLS
    body.tool_choice = 'auto'
  }

  const timeoutSignal = AbortSignal.timeout(90_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${options.apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    let detail = ''
    try {
      const errJson = await response.json() as { error?: { message?: string } }
      detail = errJson?.error?.message || ''
    } catch {
      detail = await response.text().catch(() => '')
    }
    throw new Error(`DeepSeek 接口请求失败 (${response.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`)
  }

  if (!response.body) {
    throw new Error('DeepSeek 响应体为空')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>()

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '').trim()
      if (!line || !line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') continue

      let parsed: {
        choices?: Array<{
          delta?: {
            content?: string
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }>
          }
        }>
      }
      try {
        parsed = JSON.parse(payload)
      } catch {
        continue
      }

      const delta = parsed.choices?.[0]?.delta
      if (!delta) continue

      if (typeof delta.content === 'string' && delta.content.length > 0) {
        content += delta.content
        options.onText(delta.content)
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0
          const current = toolCallMap.get(idx) ?? { id: '', name: '', arguments: '' }
          if (tc.id) current.id = tc.id
          if (tc.function?.name) current.name += tc.function.name
          if (tc.function?.arguments) current.arguments += tc.function.arguments
          toolCallMap.set(idx, current)
        }
      }
    }
  }

  const toolCalls: LlmToolCall[] = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, tc]) => ({
      id: tc.id || `call_${idx}_${Date.now()}`,
      type: 'function',
      function: {
        name: tc.name,
        arguments: tc.arguments,
      },
    }))

  return { content, toolCalls }
}

export async function runProjectAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('服务端未配置 DEEPSEEK_API_KEY，请在项目根目录创建 .env 并填写后重启服务。')
  }
  const baseUrl = process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com'
  const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat'

  let currentFiles = await listWorkspaceFiles(options.projectId)
  const recentHistory = options.history.slice(-16)
  const llmMessages: LlmMessage[] = [
    { role: 'system', content: buildSystemPrompt(options.mode, currentFiles) },
    ...recentHistory.map<LlmMessage>(msg => ({
      role: msg.role,
      content: msg.content,
    })),
  ]

  const steps: AgentStep[] = []
  let fullText = ''
  let hitMaxSteps = false

  const emitText = (delta: string) => {
    fullText += delta
    options.onText(delta)
  }

  for (let round = 0; round < MAX_AGENT_STEPS; round++) {
    if (fullText.length > 0 && !fullText.endsWith('\n')) {
      emitText('\n\n')
    }

    const result = await callDeepSeekStream({
      apiKey,
      baseUrl,
      model,
      messages: llmMessages,
      allowTools: true,
      signal: options.signal,
      onText: emitText,
    })

    if (result.toolCalls.length === 0) {
      break
    }

    llmMessages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    })

    for (const tc of result.toolCalls) {
      const toolName = tc.function.name === 'read_file' ? 'read_file' : tc.function.name === 'write_file' ? 'write_file' : null
      let args: { path?: string; content?: string } = {}
      let parseError = ''
      try {
        args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {}
      } catch {
        parseError = '工具参数不是合法 JSON'
      }

      const targetPath = typeof args.path === 'string' ? args.path : ''
      const step: AgentStep = {
        id: crypto.randomUUID(),
        tool: toolName ?? 'write_file',
        path: targetPath || '(未指定路径)',
        status: 'running',
        summary: toolName === 'read_file' ? `正在读取 ${targetPath}` : `正在写入 ${targetPath}`,
      }
      steps.push(step)
      options.onStep({ ...step })

      let toolOutput = ''
      if (!toolName) {
        step.status = 'error'
        step.summary = `不支持的工具: ${tc.function.name}`
        toolOutput = `Error: 不支持的工具 ${tc.function.name}，仅可使用 read_file 和 write_file。`
      } else if (parseError) {
        step.status = 'error'
        step.summary = parseError
        toolOutput = `Error: ${parseError}`
      } else {
        try {
          if (toolName === 'read_file') {
            const readRes = await readSandboxFile(options.projectId, targetPath)
            step.path = readRes.path
            step.status = 'ok'
            step.summary = `已读取 ${readRes.path} (${readRes.size} B)`
            toolOutput = readRes.content
          } else {
            const writeRes = await writeSandboxFile(options.projectId, targetPath, args.content ?? '')
            step.path = writeRes.path
            step.status = 'ok'
            step.summary = `${writeRes.created ? '已创建' : '已更新'} ${writeRes.path} (${writeRes.size} B)`
            currentFiles = await listWorkspaceFiles(options.projectId)
            options.onFiles(currentFiles)
            toolOutput = `OK: ${step.summary}`
          }
        } catch (err: unknown) {
          const msg = err instanceof SandboxError || err instanceof Error ? err.message : '执行失败'
          step.status = 'error'
          step.summary = msg
          toolOutput = `Error: ${msg}`
        }
      }

      options.onStep({ ...step })
      llmMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: toolOutput,
      })
    }

    llmMessages[0] = { role: 'system', content: buildSystemPrompt(options.mode, currentFiles) }

    if (round === MAX_AGENT_STEPS - 1) {
      hitMaxSteps = true
    }
  }

  if (hitMaxSteps) {
    if (fullText.length > 0 && !fullText.endsWith('\n')) {
      emitText('\n\n')
    }
    await callDeepSeekStream({
      apiKey,
      baseUrl,
      model,
      messages: [
        ...llmMessages,
        {
          role: 'user',
          content: '已达到单轮工具调用上限，请不再调用工具，直接简明总结你已完成的文件和后续建议。',
        },
      ],
      allowTools: false,
      signal: options.signal,
      onText: emitText,
    })
  }

  return {
    content: fullText.trim() || '已完成文件操作。',
    steps,
    files: currentFiles,
  }
}
