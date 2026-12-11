import { SandboxError, loadProjectSnapshot } from '../../utils/sandbox'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  try {
    return await loadProjectSnapshot(id)
  } catch (err: unknown) {
    if (err instanceof SandboxError) {
      throw createError({ statusCode: 400, statusMessage: err.message })
    }
    throw createError({ statusCode: 500, statusMessage: '读取项目数据失败' })
  }
})
