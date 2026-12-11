import { SandboxError, deleteProject } from '../../utils/sandbox'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  try {
    return await deleteProject(id)
  } catch (err: unknown) {
    if (err instanceof SandboxError) {
      throw createError({ statusCode: 400, statusMessage: err.message })
    }
    throw createError({ statusCode: 500, statusMessage: '删除项目失败' })
  }
})
