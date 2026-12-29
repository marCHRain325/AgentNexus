from __future__ import annotations

import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

from backend.config import redact_secrets
from backend.services.indexer import get_session_detail

_SOURCE_LABELS = {
    "antigravity": "Antigravity (Gemini)",
    "codex": "Codex (GPT)",
    "claude": "Claude Code",
    "openclaw": "OpenClaw",
    "chatgpt": "ChatGPT 同步",
}


def _git_snapshot(cwd: str) -> str:
    if not cwd:
        return ""
    p = Path(cwd)
    if not p.exists() or not p.is_dir():
        return ""
    try:
        r = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=3,
        )
        if r.returncode != 0:
            return ""
        branch = r.stdout.strip()
        st = subprocess.run(
            ["git", "status", "--short"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=3,
        )
        changed = [ln for ln in st.stdout.splitlines() if ln.strip()][:20]
        log = subprocess.run(
            ["git", "log", "-n", "3", "--oneline"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=3,
        )
        commits = [ln for ln in log.stdout.splitlines() if ln.strip()]
        lines = [f"- **Git 分支**：`{branch}`"]
        if commits:
            lines.append("- **最近提交**：")
            for c in commits:
                lines.append(f"  - `{c}`")
        if changed:
            lines.append(f"- **当前未提交改动（前 {len(changed)} 项）**：")
            for ch in changed:
                lines.append(f"  - `{ch}`")
        return "\n".join(lines)
    except Exception:
        return ""


def _dir_tree_snapshot(cwd: str, max_items: int = 32) -> str:
    if not cwd:
        return ""
    p = Path(cwd)
    if not p.exists() or not p.is_dir():
        return ""
    ignore = {
        ".git",
        "node_modules",
        ".venv",
        "__pycache__",
        ".idea",
        ".pytest_cache",
        "dist",
        "build",
    }
    entries: List[str] = []
    try:
        children = sorted(
            [c for c in p.iterdir() if c.name not in ignore],
            key=lambda x: (not x.is_dir(), x.name.lower()),
        )
        for child in children[:max_items]:
            suffix = "/" if child.is_dir() else ""
            entries.append(f"- `{child.name}{suffix}`")
    except OSError:
        return ""
    return "\n".join(entries)


def generate_handoff_capsule(
    session_ids: List[str],
    mode: str = "balanced",
    target_agent: str = "任意 AI 助手",
    include_git: bool = True,
    include_tree: bool = True,
    extra_instruction: str = "",
    db_path=None,
) -> Dict[str, Any]:
    """Build a structured, secret-redacted Markdown handoff prompt across 1+ AI sessions."""
    details: List[Dict[str, Any]] = []
    for sid in session_ids[:8]:
        d = get_session_detail(sid, db_path=db_path)
        if d:
            details.append(d)

    if not details:
        return {
            "markdown": "",
            "estimated_tokens": 0,
            "redacted_count": 0,
            "sessions_included": 0,
        }

    # Budget per mode
    if mode == "compact":
        max_user_turns = 3
        max_asst_turns = 2
        char_per_msg = 500
    elif mode == "deep":
        max_user_turns = 12
        max_asst_turns = 10
        char_per_msg = 2200
    else:
        max_user_turns = 6
        max_asst_turns = 5
        char_per_msg = 1100

    primary_cwd = next((d["cwd"] for d in details if d.get("cwd")), "")
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")

    cn_nums = ["一", "二", "三", "四", "五", "六"]
    sec_idx = 0

    def _next_heading(title: str) -> str:
        nonlocal sec_idx
        num = cn_nums[sec_idx] if sec_idx < len(cn_nums) else str(sec_idx + 1)
        sec_idx += 1
        return f"## {num}、{title}"

    sections: List[str] = [
        f"# 跨 AI 任务交接胶囊（目标接手方：{target_agent}）",
        f"> 由 **灵枢 AgentNexus** 于 {now_str} 自动提炼（共融合 {len(details)} 条历史会话，已执行敏感凭据脱敏）。",
        "",
        _next_heading("任务与环境概览"),
    ]
    if primary_cwd:
        sections.append(f"- **主工作目录**：`{primary_cwd}`")
    sources_used = sorted({_SOURCE_LABELS.get(d["source"], d["source"]) for d in details})
    sections.append(f"- **前置协作工具**：{', '.join(sources_used)}")
    sections.append("- **关联主题**：")
    for d in details:
        ts_str = (
            datetime.fromtimestamp(d["updated_at"]).strftime("%Y-%m-%d %H:%M")
            if d.get("updated_at")
            else "未知时间"
        )
        src_lbl = _SOURCE_LABELS.get(d["source"], d["source"])
        sections.append(f"  - [{src_lbl} · {ts_str}] **{d['title']}**")

    if include_git and primary_cwd:
        git_info = _git_snapshot(primary_cwd)
        if git_info:
            sections.extend(["", _next_heading("当前 Git 仓库实时快照"), git_info])

    if include_tree and primary_cwd:
        tree = _dir_tree_snapshot(primary_cwd)
        if tree:
            sections.extend(["", _next_heading("工作目录顶层结构"), tree])

    sections.extend(["", _next_heading("历史关键决策与上下文轨迹")])
    for idx, d in enumerate(details, start=1):
        src_lbl = _SOURCE_LABELS.get(d["source"], d["source"])
        sections.append(f"\n### 会话 {idx}：{d['title']}（来源：{src_lbl}）")
        if d.get("cwd") and d["cwd"] != primary_cwd:
            sections.append(f"- 目录：`{d['cwd']}`")
        msgs = d.get("messages") or []
        user_msgs = [m for m in msgs if m["role"] == "user"]
        asst_msgs = [
            m
            for m in msgs
            if m["role"] == "assistant" and not str(m["content"]).startswith("[调用工具]")
        ]

        # Keep initial objective + latest turns
        picked_users = (
            user_msgs[:1] + user_msgs[-(max_user_turns - 1) :]
            if len(user_msgs) > max_user_turns
            else user_msgs
        )
        picked_assts = asst_msgs[-max_asst_turns:] if len(asst_msgs) > max_asst_turns else asst_msgs

        if picked_users:
            sections.append("**用户核心需求演变：**")
            for um in picked_users:
                body = um["content"].strip()
                if len(body) > char_per_msg:
                    body = body[:char_per_msg] + "…（已按模式裁剪）"
                sections.append(f"- {body}")

        if picked_assts:
            sections.append("\n**AI 已完成的关键输出与结论：**")
            for am in picked_assts:
                body = am["content"].strip()
                if len(body) > char_per_msg:
                    body = body[:char_per_msg] + "…（已按模式裁剪）"
                tools_note = f" *(涉及工具：{am['tool_summary']})*" if am.get("tool_summary") else ""
                sections.append(f"- {body}{tools_note}")

        all_tools = []
        for m in msgs:
            if m.get("tool_summary"):
                for t in m["tool_summary"].split(","):
                    t = t.strip()
                    if t and t not in all_tools:
                        all_tools.append(t)
        if all_tools:
            sections.append(f"\n> 本会话调用过的主要工具：`{', '.join(all_tools[:15])}`")

    sections.extend(
        [
            "",
            _next_heading("接手指令"),
            extra_instruction.strip()
            if extra_instruction.strip()
            else (
                "请先基于上述上下文核对工作目录中的最新文件状态，不要推倒重做已经验证通过的部分。"
                "确认当前进度后，直接给出下一步最关键的可执行计划并继续推进。"
            ),
        ]
    )

    raw_md = "\n".join(sections)
    clean_md, redacted_count = redact_secrets(raw_md)

    # Rough token estimator (CJK ~ 1.5 chars/token, ASCII ~ 4 chars/token)
    cjk_chars = sum(1 for ch in clean_md if "\u4e00" <= ch <= "\u9fff")
    other_chars = len(clean_md) - cjk_chars
    est_tokens = int(cjk_chars / 1.4 + other_chars / 3.8)

    return {
        "markdown": clean_md,
        "estimated_tokens": est_tokens,
        "redacted_count": redacted_count,
        "sessions_included": len(details),
        "primary_cwd": primary_cwd,
    }
