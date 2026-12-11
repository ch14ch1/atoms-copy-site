export const WORKSPACE_CONFIG = {
  /** 单项目允许的最大文件数 */
  maxFiles: 20,
  /** 单个文件最大字节数（512 KB） */
  maxFileBytes: 512 * 1024,
  /** 单个项目文件夹最大总字节数（10 MB = 20 × 512 KB） */
  maxTotalBytes: 10 * 1024 * 1024,
  /** 允许的最大目录嵌套深度 */
  maxDepth: 4,
  /** 文件数量或总大小达到该比例时状态灯变橙预警 */
  warnThreshold: 0.8,
  /** 单次提问允许的最大工具调用轮数 */
  maxAgentSteps: 6,
  /** 允许读写的文本文件后缀白名单 */
  allowedExtensions: [
    '.md',
    '.txt',
    '.html',
    '.css',
    '.js',
    '.ts',
    '.vue',
    '.tsx',
    '.jsx',
    '.json',
  ],
} as const
