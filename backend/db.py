from __future__ import annotations

import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from backend.config import DB_PATH, ensure_data_dirs

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS scan_state (
    file_path TEXT PRIMARY KEY,
    mtime REAL NOT NULL,
    size INTEGER NOT NULL,
    source TEXT NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    source_session_id TEXT NOT NULL,
    title TEXT NOT NULL,
    preview TEXT NOT NULL DEFAULT '',
    cwd TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    user_msg_count INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    raw_path TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    starred INTEGER NOT NULL DEFAULT 0,
    tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_source ON sessions(source);
CREATE INDEX IF NOT EXISTS idx_sessions_cwd ON sessions(cwd);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thinking TEXT NOT NULL DEFAULT '',
    tool_summary TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    timestamp REAL NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq);

CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts USING fts5(
    session_id UNINDEXED,
    source UNINDEXED,
    title_idx,
    body_idx,
    cwd_idx,
    tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS quota_windows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    color TEXT NOT NULL,
    window_hours REAL NOT NULL DEFAULT 5.0,
    remaining_pct REAL NOT NULL DEFAULT 100.0,
    weekly_pct REAL NOT NULL DEFAULT 100.0,
    reset_at REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vault_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    variables_json TEXT NOT NULL DEFAULT '[]',
    pinned INTEGER NOT NULL DEFAULT 0,
    usage_count INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS skill_backups (
    id TEXT PRIMARY KEY,
    skill_name TEXT NOT NULL,
    target_agent TEXT NOT NULL,
    target_path TEXT NOT NULL,
    backup_path TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    ensure_data_dirs()
    path = db_path or DB_PATH
    conn = sqlite3.connect(str(path), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


@contextmanager
def db_session(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | None = None) -> None:
    with db_session(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        _seed_defaults(conn)


def _seed_defaults(conn: sqlite3.Connection) -> None:
    now = time.time()

    # Seed default 5-hour quota radar windows if empty
    q_count = conn.execute("SELECT COUNT(*) FROM quota_windows").fetchone()[0]
    if q_count == 0:
        default_quotas = [
            (
                "agy-gemini-5h",
                "Antigravity · Gemini 模型",
                "Antigravity",
                "#38BDF8",
                5.0,
                100.0,
                100.0,
                0.0,
                "主力架构推理与长上下文任务（5小时滚动窗口）",
                1,
                now,
            ),
            (
                "agy-claude-gpt-5h",
                "Antigravity · Claude / GPT 模型",
                "Antigravity",
                "#F59E0B",
                5.0,
                100.0,
                100.0,
                0.0,
                "满血待命：适合复杂代码重构、审美打磨与疑难调试",
                2,
                now,
            ),
            (
                "codex-5h",
                "Codex · GPT 编程窗口",
                "Codex",
                "#10B981",
                5.0,
                100.0,
                100.0,
                0.0,
                "VSCode / CLI 自动化编码与批量文档工程",
                3,
                now,
            ),
            (
                "claude-code-5h",
                "Claude Code · 终端窗口",
                "Claude Code",
                "#FB923C",
                5.0,
                100.0,
                100.0,
                0.0,
                "深度代码审查、架构规划与多文件编辑",
                4,
                now,
            ),
            (
                "openclaw-gateway",
                "OpenClaw / 本地模型备用",
                "OpenClaw",
                "#A78BFA",
                24.0,
                100.0,
                100.0,
                0.0,
                "日常自动化、检索总结与本地 Ollama 兜底",
                5,
                now,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO quota_windows
            (id, name, provider, color, window_hours, remaining_pct, weekly_pct, reset_at, notes, sort_order, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            default_quotas,
        )

    # Seed practical generic Context Vault cards if empty
    v_count = conn.execute("SELECT COUNT(*) FROM vault_items").fetchone()[0]
    if v_count == 0:
        default_vault = [
            (
                str(uuid.uuid4()),
                "persona",
                "个人偏好与中文交付规范卡",
                "开新 AI 对话或切换工具时一键粘贴，立刻统一语言与工程标准",
                (
                    "# 协作偏好与交付标准\n\n"
                    "1. **语言要求**：全程使用简体中文沟通（代码、命令、路径及专有名词保留原文）。\n"
                    "2. **结果导向**：先给结论和可执行步骤，减少客套废话；涉及修改文件时直接落地并验证通过。\n"
                    "3. **变更原则**：保持最小化精准改动，不破坏现有未涉及模块与配置。\n"
                    "4. **验收底线**：每次改动后必须执行真实编译或测试，禁止仅凭猜测宣称完成。\n"
                ),
                json.dumps(["通用", "偏好", "效率"], ensure_ascii=False),
                json.dumps([], ensure_ascii=False),
                1,
                0,
                now,
                now,
            ),
            (
                str(uuid.uuid4()),
                "handoff",
                "跨 AI 切换额度 · 无缝任务接力模板",
                "当一个模型 5 小时配额耗尽，切换到另一个 AI 时快速传递项目状态",
                (
                    "# 任务接力上下文\n\n"
                    "- **项目目录**：`{{project_path}}`\n"
                    "- **当前目标**：{{goal}}\n"
                    "- **已完成进展**：\n  - {{completed}}\n"
                    "- **待完成与阻塞点**：\n  - {{remaining}}\n\n"
                    "请先只读核对上述目录与关键文件现状，确认无误后直接从「待完成」第一项继续推进，不要推倒重做已有成果。"
                ),
                json.dumps(["交接", "多模型", "提效"], ensure_ascii=False),
                json.dumps(["project_path", "goal", "completed", "remaining"], ensure_ascii=False),
                1,
                0,
                now,
                now,
            ),
            (
                str(uuid.uuid4()),
                "academic",
                "技术报告与文档 · 保留原格式精准改写指令",
                "处理 docx 技术报告与规范文档时，防止排版错乱、样式丢失与模板被改坏",
                (
                    "# 技术报告完善要求\n\n"
                    "- **目标文档**：`{{doc_path}}`\n"
                    "- **对应代码目录**：`{{code_path}}`\n"
                    "- **硬性约束**：\n"
                    "  1. **严禁破坏原文档样式**：保持原有字体、字号、页眉页脚、表格边框与标题级别不变。\n"
                    "  2. **先备份再修改**：修改前在同目录创建 `backup/` 副本。\n"
                    "  3. **内容真实对应代码**：实现步骤、核心代码片段与分析必须与 `{{code_path}}` 实际代码一致。\n"
                    "  4. **配图留位**：需要手工截图的位置保留清晰占位说明，不伪造运行结果。\n"
                    "  5. **总结务实专业**：最后附一段 200-300 字不空洞的复盘总结与后续改进建议。"
                ),
                json.dumps(["技术报告", "Word", "文档"], ensure_ascii=False),
                json.dumps(["doc_path", "code_path"], ensure_ascii=False),
                0,
                0,
                now,
                now,
            ),
            (
                str(uuid.uuid4()),
                "engineering",
                "项目完成度体检 + 通俗技术文档生成",
                "快速梳理任意陌生或刚完成的代码仓库，输出团队评审与交接都能直接用的中文手册",
                (
                    "请深度扫描项目 `{{project_path}}`：\n\n"
                    "1. **完成度审计**：逐项核对核心功能、依赖、边界条件与潜在 Bug，给出客观完成度百分比与待修清单。\n"
                    "2. **通俗技术教程**：在项目根目录生成 `项目架构与实现详解.md`，用通俗易懂的语言讲清：\n"
                    "   - 整体架构与数据流向\n"
                    "   - 每个关键模块用了什么技术方法、解决了什么问题、达到了什么效果\n"
                    "   - 从零启动、演示步骤与高频 Q&A。"
                ),
                json.dumps(["代码审计", "文档", "架构"], ensure_ascii=False),
                json.dumps(["project_path"], ensure_ascii=False),
                0,
                0,
                now,
                now,
            ),
            (
                str(uuid.uuid4()),
                "engineering",
                "自动化脚本 · 开源发布前工程化验收清单",
                "把本地原型脚本升级为可公开发布到 GitHub 的正式开源效率工具",
                (
                    "请帮我把 `{{script_path}}` 升级为可公开发布的正式版本：\n"
                    "- 增加清晰的 CLI 参数、配置文件与友好中文日志输出\n"
                    "- 处理网络超时、断点续传、异常重试与优雅退出（Ctrl+C）\n"
                    "- 彻底检查并剥离硬编码账号、Cookie、Token 与本机路径，补充 `.gitignore` 与 `LICENSE`\n"
                    "- 编写简洁美观的 `README.md`（功能亮点、安装步骤、使用示例、常见问题）"
                ),
                json.dumps(["开源", "工程化", "GitHub"], ensure_ascii=False),
                json.dumps(["script_path"], ensure_ascii=False),
                0,
                0,
                now,
                now,
            ),
            (
                str(uuid.uuid4()),
                "decision",
                "数据驱动方案对比 · 严禁画饼模板",
                "用于技术选型、架构对比或重要决策时，强制基于原始数据与现实约束定量分析",
                (
                    "# 现实约束优先的决策分析\n\n"
                    "- **决策主题**：{{topic}}\n"
                    "- **原始数据文件**：`{{data_files}}`\n"
                    "- **硬性边界条件**：{{constraints}}\n\n"
                    "请严格基于原始数据进行定量对比（不要给空泛套话）：\n"
                    "1. 列出 Top 5 备选方案的关键指标对比表\n"
                    "2. 明确标出每个方案的「最大风险 / 劝退点」与「真实性价比」\n"
                    "3. 给出「稳妥保底 / 均衡首选 / 激进进阶」三档可执行路线图。"
                ),
                json.dumps(["决策", "数据分析", "选型"], ensure_ascii=False),
                json.dumps(["topic", "data_files", "constraints"], ensure_ascii=False),
                0,
                0,
                now,
                now,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO vault_items
            (id, category, title, description, content, tags_json, variables_json, pinned, usage_count, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            default_vault,
        )
