import { promises as fs } from 'node:fs'
import path from 'node:path'
import { WORKSPACE_CONFIG } from '#shared/config/workspace'
import type { ChatMessage, ProjectMeta, ProjectMode, ProjectSnapshot, WorkspaceFile } from '#shared/types/project'

export const SANDBOX_LIMITS = {
  maxProjects: WORKSPACE_CONFIG.maxProjects,
  maxMessagesPerProject: WORKSPACE_CONFIG.maxMessagesPerProject,
  maxFiles: WORKSPACE_CONFIG.maxFiles,
  maxFileBytes: WORKSPACE_CONFIG.maxFileBytes,
  maxTotalBytes: WORKSPACE_CONFIG.maxTotalBytes,
  maxDepth: WORKSPACE_CONFIG.maxDepth,
  allowedExtensions: new Set<string>(WORKSPACE_CONFIG.allowedExtensions),
}

export function formatLimitBytes(bytes: number) {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024)
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)}MB`
  }
  return `${Math.round(bytes / 1024)}KB`
}

const PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export class SandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SandboxError'
  }
}

function getProjectsRoot(baseDir?: string) {
  return path.resolve(baseDir || process.env.ATOMS_COPY_DATA_DIR || path.join(process.cwd(), '.data'), 'projects')
}

export function assertValidProjectId(id: string) {
  if (!id || !PROJECT_ID_RE.test(id)) {
    throw new SandboxError('无效的项目 ID')
  }
}

function getProjectPaths(id: string, baseDir?: string) {
  assertValidProjectId(id)
  const root = getProjectsRoot(baseDir)
  const projectDir = path.resolve(root, id)
  if (!projectDir.startsWith(root + path.sep)) {
    throw new SandboxError('项目路径非法')
  }
  return {
    projectDir,
    metaPath: path.join(projectDir, 'meta.json'),
    messagesPath: path.join(projectDir, 'messages.json'),
    workspaceDir: path.join(projectDir, 'workspace'),
  }
}

async function assertNoSymlinkInHierarchy(rootDir: string, targetPath: string) {
  const rel = path.relative(rootDir, targetPath)
  const parts = rel.split(path.sep).filter(Boolean)
  let current = rootDir
  for (const part of parts) {
    current = path.join(current, part)
    try {
      const stat = await fs.lstat(current)
      if (stat.isSymbolicLink()) {
        throw new SandboxError('不允许访问符号链接路径')
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        break
      }
      throw err
    }
  }
}

export async function resolveWorkspacePath(workspaceDir: string, rawPath: string) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new SandboxError('文件路径不能为空')
  }
  if (rawPath.includes('\0') || rawPath.includes('\\')) {
    throw new SandboxError('文件路径包含非法字符')
  }

  let normalized = rawPath.trim()
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new SandboxError('仅允许使用相对路径')
  }

  const segments = normalized.split('/')
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) {
    throw new SandboxError('路径不允许包含 .. 或空目录段')
  }
  if (segments.length > SANDBOX_LIMITS.maxDepth) {
    throw new SandboxError(`目录层级不能超过 ${SANDBOX_LIMITS.maxDepth} 层`)
  }

  const filename = segments[segments.length - 1] ?? ''
  const ext = path.extname(filename).toLowerCase()
  if (!SANDBOX_LIMITS.allowedExtensions.has(ext)) {
    throw new SandboxError(`不支持的文件扩展名: ${ext || '(无)'}`)
  }

  const cleanRel = segments.join('/')
  const resolvedWorkspace = path.resolve(workspaceDir)
  const absolutePath = path.resolve(resolvedWorkspace, cleanRel)
  if (!absolutePath.startsWith(resolvedWorkspace + path.sep)) {
    throw new SandboxError('路径超出沙箱范围')
  }

  await assertNoSymlinkInHierarchy(resolvedWorkspace, absolutePath)
  return { relativePath: cleanRel, absolutePath }
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const text = await fs.readFile(filePath, 'utf8')
    return JSON.parse(text) as T
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

export async function ensureProject(
  id: string,
  defaults?: { title?: string; mode?: ProjectMode },
  baseDir?: string,
): Promise<ProjectMeta> {
  const { metaPath, workspaceDir } = getProjectPaths(id, baseDir)
  const existing = await readJsonFile<ProjectMeta>(metaPath)
  const now = new Date().toISOString()
  if (existing) {
    await fs.mkdir(workspaceDir, { recursive: true })
    let changed = false
    if (defaults?.title && (!existing.title || existing.title === '未命名项目')) {
      existing.title = defaults.title.slice(0, 120)
      changed = true
    }
    if (defaults?.mode && existing.mode !== defaults.mode) {
      existing.mode = defaults.mode
      changed = true
    }
    if (changed) {
      existing.updatedAt = now
      await fs.writeFile(metaPath, JSON.stringify(existing, null, 2), 'utf8')
    }
    return existing
  }

  const existingProjects = await listProjects(baseDir)
  if (existingProjects.length >= SANDBOX_LIMITS.maxProjects) {
    throw new SandboxError(`项目数量已达上限（最多 ${SANDBOX_LIMITS.maxProjects} 个），请先在工作台删除不需要的项目。`)
  }

  await fs.mkdir(workspaceDir, { recursive: true })
  const meta: ProjectMeta = {
    id,
    title: (defaults?.title || '未命名项目').slice(0, 120),
    mode: defaults?.mode === '计划' ? '计划' : '构建',
    createdAt: now,
    updatedAt: now,
  }
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8')
  return meta
}

export async function touchProjectMeta(id: string, baseDir?: string) {
  const { metaPath } = getProjectPaths(id, baseDir)
  const meta = await readJsonFile<ProjectMeta>(metaPath)
  if (!meta) return null
  meta.updatedAt = new Date().toISOString()
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8')
  return meta
}

async function collectFiles(workspaceDir: string, currentDir: string, prefix = ''): Promise<WorkspaceFile[]> {
  let entries
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true })
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return []
    }
    throw err
  }

  const results: WorkspaceFile[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name
    const absPath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      const nested = await collectFiles(workspaceDir, absPath, relPath)
      results.push(...nested)
    } else if (entry.isFile()) {
      const stat = await fs.stat(absPath)
      const content = await fs.readFile(absPath, 'utf8')
      results.push({
        path: relPath,
        content,
        size: stat.size,
        updatedAt: stat.mtime.toISOString(),
      })
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path))
}

export async function listWorkspaceFiles(id: string, baseDir?: string): Promise<WorkspaceFile[]> {
  const { workspaceDir } = getProjectPaths(id, baseDir)
  return collectFiles(workspaceDir, workspaceDir)
}

export async function readSandboxFile(id: string, rawPath: string, baseDir?: string): Promise<{ path: string; content: string; size: number }> {
  const { workspaceDir } = getProjectPaths(id, baseDir)
  const { relativePath, absolutePath } = await resolveWorkspacePath(workspaceDir, rawPath)
  try {
    const stat = await fs.lstat(absolutePath)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new SandboxError(`目标不是可读文件: ${relativePath}`)
    }
    const content = await fs.readFile(absolutePath, 'utf8')
    return { path: relativePath, content, size: Buffer.byteLength(content, 'utf8') }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new SandboxError(`文件不存在: ${relativePath}`)
    }
    throw err
  }
}

export async function writeSandboxFile(
  id: string,
  rawPath: string,
  content: string,
  baseDir?: string,
): Promise<{ path: string; size: number; created: boolean }> {
  if (typeof content !== 'string') {
    throw new SandboxError('文件内容必须是文本字符串')
  }
  const newBytes = Buffer.byteLength(content, 'utf8')
  if (newBytes > SANDBOX_LIMITS.maxFileBytes) {
    throw new SandboxError(`单文件大小超过上限（${formatLimitBytes(SANDBOX_LIMITS.maxFileBytes)}）`)
  }

  const { workspaceDir } = getProjectPaths(id, baseDir)
  await fs.mkdir(workspaceDir, { recursive: true })
  const { relativePath, absolutePath } = await resolveWorkspacePath(workspaceDir, rawPath)

  const existingFiles = await listWorkspaceFiles(id, baseDir)
  const existing = existingFiles.find(file => file.path === relativePath)
  if (!existing && existingFiles.length >= SANDBOX_LIMITS.maxFiles) {
    throw new SandboxError(`单项目文件数量已达上限（最多 ${SANDBOX_LIMITS.maxFiles} 个文件）`)
  }

  const currentTotalBytes = existingFiles.reduce((sum, file) => sum + file.size, 0)
  const nextTotalBytes = currentTotalBytes - (existing?.size ?? 0) + newBytes
  if (nextTotalBytes > SANDBOX_LIMITS.maxTotalBytes) {
    throw new SandboxError(`单项目总大小超过上限（${formatLimitBytes(SANDBOX_LIMITS.maxTotalBytes)}）`)
  }

  await fs.mkdir(path.dirname(absolutePath), { recursive: true })
  await assertNoSymlinkInHierarchy(path.resolve(workspaceDir), absolutePath)
  await fs.writeFile(absolutePath, content, 'utf8')
  await touchProjectMeta(id, baseDir)

  return { path: relativePath, size: newBytes, created: !existing }
}

export async function loadProjectMessages(id: string, baseDir?: string): Promise<ChatMessage[]> {
  const { messagesPath } = getProjectPaths(id, baseDir)
  const parsed = await readJsonFile<ChatMessage[]>(messagesPath)
  return Array.isArray(parsed) ? parsed : []
}

export async function saveProjectMessages(id: string, messages: ChatMessage[], baseDir?: string) {
  const { projectDir, messagesPath } = getProjectPaths(id, baseDir)
  await fs.mkdir(projectDir, { recursive: true })
  await fs.writeFile(messagesPath, JSON.stringify(messages, null, 2), 'utf8')
  await touchProjectMeta(id, baseDir)
}

export async function renameProject(id: string, title: string, baseDir?: string): Promise<ProjectMeta | null> {
  const trimmed = title.trim().slice(0, 120)
  if (!trimmed) {
    throw new SandboxError('项目名称不能为空')
  }
  const { metaPath } = getProjectPaths(id, baseDir)
  const meta = await readJsonFile<ProjectMeta>(metaPath)
  if (!meta) return null
  meta.title = trimmed
  meta.updatedAt = new Date().toISOString()
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8')
  return meta
}

export async function deleteProject(id: string, baseDir?: string) {
  const { projectDir } = getProjectPaths(id, baseDir)
  await fs.rm(projectDir, { recursive: true, force: true })
  return { ok: true }
}

export async function listProjects(baseDir?: string): Promise<ProjectMeta[]> {
  const root = getProjectsRoot(baseDir)
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return []
    }
    throw err
  }

  const projects: ProjectMeta[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !PROJECT_ID_RE.test(entry.name)) continue
    const meta = await readJsonFile<ProjectMeta>(path.join(root, entry.name, 'meta.json'))
    if (meta && meta.id) {
      projects.push(meta)
    }
  }
  return projects.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt))
}

export async function loadProjectSnapshot(id: string, baseDir?: string): Promise<ProjectSnapshot> {
  const { metaPath } = getProjectPaths(id, baseDir)
  const now = new Date().toISOString()
  const meta = (await readJsonFile<ProjectMeta>(metaPath)) ?? {
    id,
    title: '',
    mode: '构建',
    createdAt: now,
    updatedAt: now,
  }
  const [messages, files] = await Promise.all([
    loadProjectMessages(id, baseDir),
    listWorkspaceFiles(id, baseDir),
  ])
  return { meta, messages, files }
}
