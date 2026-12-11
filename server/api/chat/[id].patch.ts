import { SandboxError, renameProject } from '../../utils/sandbox'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ title?: string }>(event).catch(() => null)
  const title = typeof body?.title === 'string' ? body.title.trim() : ''

  if (!title) {
    throw createError({ statusCode: 400, statusMessage: '项目名称不能为空' })
  }

  try {
    const meta = await renameProject(id, title)
    return { ok: true, meta }
  } catch (err: unknown) {
    if (err instanceof SandboxError) {
      throw createError({ statusCode: 400, statusMessage: err.message })
    }
    throw createError({ statusCode: 500, statusMessage: '重命名项目失败' })
  }
})
