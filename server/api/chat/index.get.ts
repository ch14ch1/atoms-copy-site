import { listProjects } from '../../utils/sandbox'

export default defineEventHandler(async () => {
  return await listProjects()
})
