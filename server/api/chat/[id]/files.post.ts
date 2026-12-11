import type { ProjectMode } from '#shared/types/project'
import {
  SandboxError,
  ensureProject,
  listWorkspaceFiles,
  writeSandboxFile,
} from '../../../utils/sandbox'

interface UploadFileItem {
  path?: string
  content?: string
}

interface UploadBody {
  title?: string
  mode?: ProjectMode
  files?: UploadFileItem[]
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<UploadBody>(event).catch(() => null)
  const items = Array.isArray(body?.files) ? body.files : []

  if (!items.length) {
    throw createError({ statusCode: 400, statusMessage: '上传文件列表不能为空' })
  }

  const mode: ProjectMode = body?.mode === '计划' ? '计划' : '构建'
  try {
    await ensureProject(id, {
      title: body?.title?.trim() || items[0]?.path || '未命名项目',
      mode,
    })

    for (const item of items) {
      const filePath = typeof item.path === 'string' ? item.path : ''
      const content = typeof item.content === 'string' ? item.content : ''
      if (content.includes('\0')) {
        throw new SandboxError(`文件 ${filePath || '(未知)'} 不是纯文本文件，已拒绝上传`)
      }
      await writeSandboxFile(id, filePath, content)
    }

    const files = await listWorkspaceFiles(id)
    return { ok: true, files }
  } catch (err: unknown) {
    if (err instanceof SandboxError) {
      throw createError({ statusCode: 400, statusMessage: err.message })
    }
    throw createError({ statusCode: 500, statusMessage: '上传文件失败' })
  }
})
