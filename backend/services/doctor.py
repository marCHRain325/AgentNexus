from __future__ import annotations

import ctypes
import json
import os
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any, Dict, List

import psutil

from backend.config import (
    ANTIGRAVITY_DIR,
    CC_SWITCH_DIR,
    CC_SWITCH_LIVE_STATE,
    CLAUDE_DIR,
    CODEX_DIR,
    HOME,
    OPENCLAW_DIR,
)
from backend.parsers.openclaw import get_openclaw_status

_AI_PROC_KEYWORDS = (
    "antigravity",
    "codex",
    "claude",
    "openclaw",
    "ollama",
    "cursor",
    "trae",
    "deepseek",
    "grok",
    "cc-switch",
    "cc_switch",
    "cherry",
    "doubao",
    "node",
    "python",
    "code.exe",
    "msedge",
    "chrome",
)


def _dir_size_fast(path: Path, max_files: int = 12_000) -> tuple[int, int]:
    """Compute directory bytes and file count quickly with a safe file cap."""
    if not path.exists():
        return 0, 0
    if path.is_file():
        try:
            return path.stat().st_size, 1
        except OSError:
            return 0, 0
    total = 0
    count = 0
    stack = [path]
    while stack and count < max_files:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                            count += 1
                            if count >= max_files:
                                break
                        elif entry.is_dir(follow_symlinks=False):
                            stack.append(Path(entry.path))
                    except OSError:
                        continue
        except OSError:
            continue
    return total, count


# Explicit whitelist of cache/log folders allowed to be sent to Recycle Bin
def _build_storage_targets() -> List[Dict[str, Any]]:
    raw_targets = [
        {
            "id": "agy_cache",
            "name": "Antigravity 本地缓存",
            "category": "Antigravity",
            "path": ANTIGRAVITY_DIR / "cache",
            "safety": "safe_cache",
            "description": "临时下载与运行缓存，清理后需要时自动重建",
        },
        {
            "id": "agy_crashes",
            "name": "Antigravity 崩溃转储日志",
            "category": "Antigravity",
            "path": ANTIGRAVITY_DIR / "crashes",
            "safety": "safe_cache",
            "description": "历史崩溃 dump 文件，通常占空间且无日常用途",
        },
        {
            "id": "agy_brain",
            "name": "Antigravity 对话大脑与附件",
            "category": "Antigravity",
            "path": ANTIGRAVITY_DIR / "brain",
            "safety": "core_data",
            "description": "核心历史对话与生成文档，受保护不可清理",
        },
        {
            "id": "codex_tmp",
            "name": "Codex 临时目录 (.tmp / tmp)",
            "category": "Codex",
            "path": CODEX_DIR / "tmp",
            "safety": "safe_cache",
            "description": "Codex 临时运行产物，可安全移入回收站",
        },
        {
            "id": "codex_cache",
            "name": "Codex 缓存目录",
            "category": "Codex",
            "path": CODEX_DIR / "cache",
            "safety": "safe_cache",
            "description": "可安全移入回收站的本地缓存",
        },
        {
            "id": "codex_sessions",
            "name": "Codex 历史会话存档 (含 zst)",
            "category": "Codex",
            "path": CODEX_DIR / "sessions",
            "safety": "core_data",
            "description": "近百条完整开发历史会话，受保护不可清理",
        },
        {
            "id": "codex_sqlite",
            "name": "Codex SQLite 数据库与日志",
            "category": "Codex",
            "path": CODEX_DIR / "sqlite",
            "safety": "core_data",
            "description": "Codex 本地状态与日志库（仅监测受保护）",
        },
        {
            "id": "claude_cache",
            "name": "Claude Code 本地缓存",
            "category": "Claude Code",
            "path": CLAUDE_DIR / "cache",
            "safety": "safe_cache",
            "description": "临时缓存目录，可安全清理",
        },
        {
            "id": "claude_snapshots",
            "name": "Claude Shell 快照日志",
            "category": "Claude Code",
            "path": CLAUDE_DIR / "shell-snapshots",
            "safety": "safe_cache",
            "description": "历史终端环境快照，可安全移入回收站",
        },
        {
            "id": "openclaw_logs",
            "name": "OpenClaw 运行日志",
            "category": "OpenClaw",
            "path": OPENCLAW_DIR / "logs",
            "safety": "safe_cache",
            "description": "历史网关审计日志，可安全移入回收站",
        },
        {
            "id": "cc_switch_logs",
            "name": "CC-Switch 日志与旧备份",
            "category": "CC-Switch",
            "path": CC_SWITCH_DIR / "logs",
            "safety": "safe_cache",
            "description": "工具运行日志，不影响当前配置",
        },
        {
            "id": "ollama_models",
            "name": "Ollama 本地模型目录",
            "category": "本地模型",
            "path": HOME / ".ollama",
            "safety": "core_data",
            "description": "本地大语言模型权重文件（建议通过 ollama rm 管理）",
        },
        {
            "id": "user_cache_dir",
            "name": "用户目录通用工具缓存 (~/.cache)",
            "category": "开发缓存",
            "path": HOME / ".cache",
            "safety": "core_data",
            "description": "各开发工具与模型下载缓存（仅监测体积，建议按工具命令清理）",
        },
    ]
    return raw_targets


def _read_cc_switch_state() -> Dict[str, Any]:
    if not CC_SWITCH_LIVE_STATE.exists():
        return {"installed": CC_SWITCH_DIR.exists(), "apps": {}}
    try:
        data = json.loads(CC_SWITCH_LIVE_STATE.read_text(encoding="utf-8", errors="ignore"))
        apps = data.get("apps") if isinstance(data, dict) else {}
        # Only expose non-sensitive mode flags
        safe_apps = {}
        if isinstance(apps, dict):
            for k, v in apps.items():
                mode = v.get("mode", "unknown") if isinstance(v, dict) else str(v)
                safe_apps[str(k)] = {"mode": str(mode)}
        return {"installed": True, "apps": safe_apps}
    except Exception:
        return {"installed": True, "apps": {}}


def get_system_health() -> Dict[str, Any]:
    vm = psutil.virtual_memory()
    cpu_pct = psutil.cpu_percent(interval=0.15)

    disks: List[Dict[str, Any]] = []
    for drive in ("C:\\", "D:\\", "E:\\"):
        if os.path.exists(drive):
            try:
                du = psutil.disk_usage(drive)
                disks.append(
                    {
                        "drive": drive[:2],
                        "total_gb": round(du.total / (1024**3), 1),
                        "used_gb": round(du.used / (1024**3), 1),
                        "free_gb": round(du.free / (1024**3), 1),
                        "percent": du.percent,
                    }
                )
            except OSError:
                continue

    # Group AI & dev processes cleanly by process name
    grouped: Dict[str, Dict[str, Any]] = {}
    top_procs: List[Dict[str, Any]] = []
    for proc in psutil.process_iter(["pid", "name", "memory_info", "cpu_percent"]):
        try:
            info = proc.info
            name = (info.get("name") or "").strip()
            low = name.lower()
            mem_mb = round((info["memory_info"].rss if info.get("memory_info") else 0) / (1024 * 1024), 1)
            is_relevant = any(kw in low for kw in _AI_PROC_KEYWORDS)
            if is_relevant and mem_mb >= 10.0:
                g = grouped.setdefault(
                    name, {"name": name, "count": 0, "memory_mb": 0.0, "pids": []}
                )
                g["count"] += 1
                g["memory_mb"] = round(g["memory_mb"] + mem_mb, 1)
                if len(g["pids"]) < 5:
                    g["pids"].append(info["pid"])
            if mem_mb >= 80.0:
                top_procs.append(
                    {
                        "pid": info["pid"],
                        "name": name,
                        "memory_mb": mem_mb,
                        "is_ai_related": is_relevant,
                    }
                )
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    ai_processes = sorted(grouped.values(), key=lambda x: -x["memory_mb"])[:16]
    top_procs.sort(key=lambda x: -x["memory_mb"])

    return {
        "timestamp": time.time(),
        "system": {
            "cpu_percent": round(cpu_pct, 1),
            "memory_total_gb": round(vm.total / (1024**3), 1),
            "memory_used_gb": round(vm.used / (1024**3), 1),
            "memory_percent": vm.percent,
            "disks": disks,
        },
        "ai_processes": ai_processes,
        "ai_total_memory_mb": round(sum(p["memory_mb"] for p in ai_processes), 1),
        "top_memory_processes": top_procs[:10],
        "cc_switch": _read_cc_switch_state(),
        "openclaw": get_openclaw_status(),
    }


def scan_storage_lens() -> Dict[str, Any]:
    items: List[Dict[str, Any]] = []
    total_bytes = 0
    cleanable_bytes = 0

    for t in _build_storage_targets():
        p: Path = t["path"]
        exists = p.exists()
        size_b, file_c = _dir_size_fast(p) if exists else (0, 0)
        total_bytes += size_b
        if t["safety"] == "safe_cache":
            cleanable_bytes += size_b
        items.append(
            {
                "id": t["id"],
                "name": t["name"],
                "category": t["category"],
                "path": str(p),
                "exists": exists,
                "size_bytes": size_b,
                "size_mb": round(size_b / (1024 * 1024), 2),
                "file_count": file_c,
                "safety": t["safety"],
                "description": t["description"],
            }
        )

    items.sort(key=lambda x: -x["size_bytes"])
    return {
        "total_mb": round(total_bytes / (1024 * 1024), 2),
        "cleanable_mb": round(cleanable_bytes / (1024 * 1024), 2),
        "items": items,
    }


class _SHFILEOPSTRUCTW(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("wFunc", wintypes.UINT),
        ("pFrom", wintypes.LPCWSTR),
        ("pTo", wintypes.LPCWSTR),
        ("fFlags", ctypes.c_uint16),
        ("fAnyOperationsAborted", wintypes.BOOL),
        ("hNameMappings", wintypes.LPVOID),
        ("lpszProgressTitle", wintypes.LPCWSTR),
    ]


def _send_to_recycle_bin(paths: List[Path]) -> int:
    """Safely move paths to the Windows Recycle Bin (never permanent delete)."""
    if not paths:
        return 0
    FO_DELETE = 3
    FOF_SILENT = 0x0004
    FOF_NOCONFIRMATION = 0x0010
    FOF_ALLOWUNDO = 0x0040
    FOF_NOERRORUI = 0x0400

    p_from = "\0".join(str(p.resolve()) for p in paths) + "\0\0"
    op = _SHFILEOPSTRUCTW()
    op.wFunc = FO_DELETE
    op.pFrom = p_from
    op.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
    res = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if res != 0:
        raise RuntimeError(f"移入回收站返回错误码：{res}")
    return len(paths)


def clean_safe_cache(target_id: str) -> Dict[str, Any]:
    """Only allow cleaning explicitly whitelisted safe_cache children into Windows Recycle Bin."""
    targets = {t["id"]: t for t in _build_storage_targets()}
    t = targets.get(target_id)
    if not t:
        raise ValueError("未知的扫描项 ID")
    if t["safety"] != "safe_cache":
        raise PermissionError("该项目属于受保护的核心数据，禁止清理")

    folder: Path = t["path"]
    if not folder.exists() or not folder.is_dir():
        return {"cleaned": 0, "freed_mb": 0.0, "message": "目录为空或不存在"}

    before_bytes, _ = _dir_size_fast(folder)
    children = list(folder.iterdir())
    if not children:
        return {"cleaned": 0, "freed_mb": 0.0, "message": "目录已经是空的"}

    moved = _send_to_recycle_bin(children)
    after_bytes, _ = _dir_size_fast(folder)
    freed_mb = round(max(0, before_bytes - after_bytes) / (1024 * 1024), 2)
    return {
        "cleaned": moved,
        "freed_mb": freed_mb,
        "message": f"已将 {moved} 项安全移入系统回收站，释放 {freed_mb} MB",
    }
