# atoms-copy-site

本项目以 Atoms 网站为蓝本进行功能复制，品牌统一使用 `Atoms.Copy`。

## 路由与命名约定

- 页面路由：`/`（重定向至 `/dashboard`）、`/dashboard`（工作台）、`/chat/[id]`（对话工作页）、`/works/[id]`（作品预览页）。
- 对话路由与服务端接口统一使用 `chat`（`/chat/[id]`、`/api/chat/*`），不使用 `projects`。

## 文件说明

- 技术栈为 Nuxt 4、Vue 3、TypeScript 和 Pinia。
- 页面入口：`app/pages/`；作品数据：`app/data/`；工作台状态：`app/stores/dashboard.ts`。
- 服务端接口：`server/api/chat/*`；核心工具：`server/utils/sandbox.ts`（受限目录读写与项目列表）、`server/utils/agent.ts`（DeepSeek 流式 Tool Calling 循环）。
- 共享类型与配置：`shared/types/project.ts`、`shared/config/workspace.ts`（前后端共用工作区配额与 Agent 限制）。
- Dashboard 项目列表结合本机 `localStorage` 与服务端 `.data/projects/`；`.data/projects/` 存放本地持久化项目数据。
- `ROADMAP.md` 记录交付范围、当前边界与后续规划。

## 环境配置与常用命令

- 启动对话功能前，需在项目根目录创建 `.env`（参考 `.env.example`）并配置 `DEEPSEEK_API_KEY`；可选环境变量包括 `DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`、`ATOMS_COPY_DATA_DIR`。
- 常用命令：`npm install`、`npm run dev`、`npm run typecheck`、`npm run build`。
- 已知现象：运行 `npm run typecheck` 时控制台会提示 `vue-router/volar/sfc-route-blocks` 未导出警告，属依赖已知问题，不影响类型检查通过。
