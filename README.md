# 灵枢 · AgentNexus

<div align="center">

**个人全域 AI 智能体中枢（Personal Multi-Agent Command Center）**

100% 本地运行 · 零云端上传 · 自动凭据脱敏 · 独立桌面应用窗口

![Python](https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=flat-square&logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)

</div>

---

## 为什么做 AgentNexus？

如果你同时使用 **Antigravity、Codex、Claude Code、OpenClaw、CC-Switch** 等多个 AI 编程与智能体工具，大概率会遇到 4 个隐形痛点：
1. **记忆割裂**：历史对话散落在不同工具的 SQLite 与 JSONL（含 `.jsonl.zst` 压缩存档）里，换个工具就失忆。
2. **Skill 碎片化**：同一套 Skill 要在 `.claude/skills`、`.codex/skills`、`.agents/skills`、`.openclaw/skills` 反复安装，久而久之版本各不相同。
3. **5 小时限额切换摩擦大**：一个模型的滚动窗口快见底时，既难直观把握各平台刷新节奏，又得手工把前情提要重新写一遍给新 AI。
4. **本地进程与缓存黑盒**：多个 AI 客户端、语言服务器与缓存目录悄悄吃掉数 GB 内存与磁盘空间，缺少统一透视面板。

**灵枢 · AgentNexus** 把这些能力缝合为一座开箱即用的本地中枢。

---

## 核心特性

- **灵枢总控台（Dashboard）**：一屏聚合跨 AI 会话总量、Token 与缓存命中率、180 天协作热力图、各智能体占比、5 小时配额节奏条与实时 AI 进程内存。
- **跨 AI 记忆库 & `Ctrl+K` 全局瞬搜**：
  - 只读索引本机 Antigravity (`transcript.jsonl`)、Codex (`.jsonl` / `.jsonl.zst`)、Claude Code 与 OpenClaw 历史会话。
  - SQLite WAL + FTS5 中文双字分词引擎，中英文混合毫秒级检索。
- **跨 AI 交接胶囊工坊（Handoff Capsule）**：
  - 选中 1 条或**多条跨平台历史会话**，一键提炼结构化交接 Markdown（可选附带实时 Git 快照与目录树），支持精简 / 标准 / 深度三种密度与实时 Token 预估。
- **全域 Skill 同步矩阵（Skill Matrix）**：
  - 四端覆盖矩阵 + SHA 内容差异标示 + Unified Diff 对比 + 一键跨端对齐 + 在线编辑/新建 `SKILL.md` + GitHub 仓库批量克隆安装。
  - 每次覆盖或编辑前自动创建本地快照备份，随时一键回滚。
- **活的项目宇宙（Project Universe）**：自动聚合本地项目目录与 AI 会话关联记录、Git 分支/未提交改动与项目级 Skill，一键唤起 IDE / 资源管理器 / 终端。
- **5 小时配额节奏器 & Mini HUD**：多模型滚动限额倒计时、满血刷新桌面提醒、24 小时创作时段分布与 30 天趋势；支持弹出紧凑独立 Mini HUD 悬浮窗（`/?hud=1`）。
- **上下文保险箱（Context Vault）**：内置高频协作模板，支持 `{{变量名}}` 动态交互表单实时装配复制，并支持从任意对话一键摘录收藏。
- **AI 生态体检 & 安全空间清理（AI Doctor）**：实时监控 CPU / 内存 / 磁盘与 AI 进程内存占用、CC-Switch 路由状态与磁盘缓存透视；缓存清理严格受白名单保护并仅移入系统回收站。

---

## 安全与隐私设计

- **100% 本地闭环**：仅监听 `127.0.0.1`，不向任何第三方服务器上传聊天记录、代码、路径或配置。
- **只读扫描外部数据库**：读取 Antigravity / Codex 等外部 SQLite 时先复制临时快照只读，绝不锁死正在运行的宿主工具。
- **DNS Rebinding & CSRF 防护**：内置本地安全中间件，校验 `Host` 必须为回环地址，所有写请求校验 `Origin` / `Referer` 防止跨站调用，并附加 `X-Frame-Options: DENY` / `X-Content-Type-Options: nosniff`。
- **自动凭据脱敏引擎**：索引对话与生成交接胶囊时自动拦截常见 API Key、GitHub Token、Bearer 凭据与 JWT，替换为 `[REDACTED_SECRET]`。
- **文件系统纵深防护**：Skill 同步/编辑/回滚强制校验路径边界与禁用符号链接逃逸；GitHub 克隆采用严格 URL 正则与 `-c core.symlinks=false`；缓存清理严格限制在可安全重建的缓存白名单内，且一律通过 Windows 回收站（`SHFileOperationW`）移出。

---

## 快速开始（Windows 10/11）

### 环境要求
- Python 3.11+
- Node.js 18+（推荐使用 `pnpm`）
- Git

### 一键初始化与构建
```powershell
git clone https://github.com/marCHRain325/AgentNexus.git
cd AgentNexus
.\setup.ps1
```

### 启动方式
- **独立桌面应用窗口（推荐，零黑框）**：双击生成的 `灵枢 AgentNexus.lnk` 或 `启动灵枢.vbs`
- **命令行启动**：
  ```powershell
  .\start.ps1
  ```
- **固定到系统桌面**：
  ```powershell
  .\安装桌面快捷方式.ps1 -Desktop
  ```
- 启动后默认服务地址：`http://127.0.0.1:18420`（迷你配额条：`http://127.0.0.1:18420/?hud=1`）

### 自定义扫描目录（可选）
默认会自动从你本机所有 AI 会话的工作目录以及常见开发目录（`~/Projects`、`~/Code`、`~/Workspace` 等）发现项目。如需追加自定义项目根目录，可通过以下任一方式配置（不会提交到 Git）：
- 设置环境变量：`AGENT_NEXUS_PROJECT_ROOTS="D:\MyProjects;E:\Work"`
- 或在本地新建 `data/project_roots.local.json`：
  ```json
  ["D:\\MyProjects", "E:\\Work"]
  ```

---

## 开发与测试

```powershell
# 运行后端全量单元测试与安全审计测试
$env:PYTHONPATH = "."
.\.venv\Scripts\pytest.exe -v

# 前端热更新开发模式
cd frontend
pnpm dev
```

---

## License

本项目采用 [MIT License](LICENSE) 开源。
