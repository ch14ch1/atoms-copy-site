import type { WorkspaceFile } from '#shared/types/project'

export function findPreviewEntryFile(files: WorkspaceFile[]): WorkspaceFile | null {
  const exactRoot = files.find(f => f.path.toLowerCase() === 'index.html')
  if (exactRoot) return exactRoot
  const nestedIndex = files
    .filter(f => f.path.toLowerCase().endsWith('/index.html'))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]
  if (nestedIndex) return nestedIndex
  const anyHtml = files
    .filter(f => f.path.toLowerCase().endsWith('.html'))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]
  return anyHtml ?? null
}

const MD_PRIORITY = ['plan.md', 'design.md', 'readme.md']

export function findMarkdownPreviewFiles(files: WorkspaceFile[]): WorkspaceFile[] {
  return files
    .filter(f => f.path.toLowerCase().endsWith('.md'))
    .sort((a, b) => {
      const aName = a.path.split('/').pop()?.toLowerCase() ?? ''
      const bName = b.path.split('/').pop()?.toLowerCase() ?? ''
      const aIdx = MD_PRIORITY.indexOf(aName)
      const bIdx = MD_PRIORITY.indexOf(bName)
      if (aIdx !== -1 || bIdx !== -1) {
        if (aIdx === -1) return 1
        if (bIdx === -1) return -1
        if (aIdx !== bIdx) return aIdx - bIdx
      }
      return a.path.localeCompare(b.path)
    })
}

export function detectBuildRequirement(entry: WorkspaceFile, files: WorkspaceFile[]): string | null {
  const reasons = new Set<string>()
  for (const file of files) {
    const lower = file.path.toLowerCase()
    if (lower.endsWith('.vue')) reasons.add('Vue')
    else if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) reasons.add('JSX/TSX')
    else if (lower.endsWith('.ts')) reasons.add('TypeScript')
    else if (lower === 'package.json' || lower.endsWith('/package.json')) reasons.add('package.json')
  }

  if (/\bsrc=["'][^"']+\.(ts|tsx|jsx|vue)(?:[?#][^"']*)?["']/i.test(entry.content)) {
    reasons.add('工程构建入口')
  }
  if (/\bimport\s+[^'"]*from\s+["'](?![./]|https?:\/\/)[a-zA-Z@][^"']*["']/.test(entry.content)) {
    reasons.add('模块依赖导入')
  }

  if (!reasons.size) return null
  return `检测到项目包含需要编译运行的工程内容（${Array.from(reasons).join(' / ')}），当前仅为静态预览、未启动构建服务，页面可能显示空白或异常。`
}

function resolveRelativeAssetPath(baseFilePath: string, refPath: string): string | null {
  const cleaned = refPath.trim().split(/[?#]/)[0] ?? ''
  if (!cleaned || /^(https?:|data:|blob:|\/\/|#)/i.test(cleaned)) return null
  const baseParts = baseFilePath.split('/').slice(0, -1)
  const rawParts = (cleaned.startsWith('/') ? cleaned.slice(1) : [...baseParts, cleaned].join('/')).split('/')
  const stack: string[] = []
  for (const part of rawParts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!stack.length) return null
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  return stack.join('/')
}

export function buildPreviewSrcdoc(entry: WorkspaceFile, files: WorkspaceFile[]): string {
  const fileMap = new Map(files.map(f => [f.path, f.content]))
  let html = entry.content

  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>|<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
    (match, href1?: string, href2?: string) => {
      const href = href1 || href2 || ''
      const resolved = resolveRelativeAssetPath(entry.path, href)
      const css = resolved ? fileMap.get(resolved) : undefined
      return css !== undefined ? `<style>/* ${resolved} */\n${css}</style>` : match
    },
  )

  html = html.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, before: string, src: string, after: string) => {
      const resolved = resolveRelativeAssetPath(entry.path, src)
      const js = resolved ? fileMap.get(resolved) : undefined
      if (js === undefined) return match
      const attrs = `${before} ${after}`.trim()
      const safeJs = js.replace(/<\/script>/gi, '<\\/script>')
      return `<script${attrs ? ' ' + attrs : ''}>/* ${resolved} */\n${safeJs}</script>`
    },
  )

  return html
}
