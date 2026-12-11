import crypto from 'node:crypto'
import type { ChatMessage, ChatSseEvent, ProjectMode } from '#shared/types/project'
import { runProjectAgent } from '../../utils/agent'
import {
  SANDBOX_LIMITS,
  SandboxError,
  ensureProject,
  loadProjectMessages,
  saveProjectMessages,
} from '../../utils/sandbox'

interface ChatRequestBody {
  message?: string
  title?: string
  mode?: ProjectMode
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<ChatRequestBody>(event).catch(() => null)
  const text = typeof body?.message === 'string' ? body.message.trim() : ''

  if (!text) {
    throw createError({ statusCode: 400, statusMessage: '消息内容不能为空' })
  }
  if (text.length > 4000) {
    throw createError({ statusCode: 400, statusMessage: '单次消息不能超过 4000 字' })
  }

  const mode: ProjectMode = body?.mode === '计划' ? '计划' : '构建'
  let meta
  try {
    meta = await ensureProject(id, {
      title: body?.title?.trim() || text.split('\n')[0]?.slice(0, 60),
      mode,
    })
  } catch (err: unknown) {
    if (err instanceof SandboxError) {
      throw createError({ statusCode: 400, statusMessage: err.message })
    }
    throw createError({ statusCode: 500, statusMessage: '初始化项目目录失败' })
  }

  const history = await loadProjectMessages(id)
  if (history.length >= SANDBOX_LIMITS.maxMessagesPerProject) {
    throw createError({
      statusCode: 400,
      statusMessage: `当前项目对话记录已达上限（最多 ${SANDBOX_LIMITS.maxMessagesPerProject} 条），请新建项目继续。`,
    })
  }
  const userMessage: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    createdAt: new Date().toISOString(),
  }
  history.push(userMessage)
  await saveProjectMessages(id, history)

  const res = event.node.res
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders?.()

  const controller = new AbortController()
  event.node.req.on('close', () => controller.abort())

  const send = (payload: ChatSseEvent) => {
    if (res.writableEnded) return
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  try {
    const result = await runProjectAgent({
      projectId: id,
      mode: meta.mode,
      history,
      signal: controller.signal,
      onStep: step => send({ type: 'step', step }),
      onText: delta => send({ type: 'text', delta }),
      onFiles: files => send({ type: 'files', files }),
    })

    const assistantMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: result.content,
      steps: result.steps.length ? result.steps : undefined,
      createdAt: new Date().toISOString(),
    }
    history.push(assistantMessage)
    await saveProjectMessages(id, history)

    send({
      type: 'done',
      message: assistantMessage,
      files: result.files,
      meta: { ...meta, updatedAt: assistantMessage.createdAt },
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Agent 执行失败'
    send({ type: 'error', message })
  } finally {
    if (!res.writableEnded) {
      res.end()
    }
  }
})
