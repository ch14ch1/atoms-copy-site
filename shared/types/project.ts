export type ProjectMode = '构建' | '计划'

export interface ProjectMeta {
  id: string
  title: string
  mode: ProjectMode
  createdAt: string
  updatedAt: string
}

export interface AgentStep {
  id: string
  tool: 'read_file' | 'write_file'
  path: string
  status: 'running' | 'ok' | 'error'
  summary: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  steps?: AgentStep[]
  createdAt: string
}

export interface WorkspaceFile {
  path: string
  content: string
  size: number
  updatedAt: string
}

export interface ProjectSnapshot {
  meta: ProjectMeta
  messages: ChatMessage[]
  files: WorkspaceFile[]
}

export type ChatSseEvent =
  | { type: 'step'; step: AgentStep }
  | { type: 'text'; delta: string }
  | { type: 'files'; files: WorkspaceFile[] }
  | { type: 'done'; message: ChatMessage; files: WorkspaceFile[]; meta: ProjectMeta }
  | { type: 'error'; message: string }
