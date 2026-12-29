from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, List

from backend.config import get_default_project_roots
from backend.db import db_session
from backend.parsers.common import normalize_windows_path

_IGNORE_DIR_NAMES = {
    ".idea",
    ".git",
    ".vscode",
    "node_modules",
    ".venv",
    "__pycache__",
    "$recycle.bin",
    "system volume information",
}


def _detect_tech_stack(p: Path) -> List[str]:
    tags: List[str] = []
    try:
        names = {c.name.lower() for c in p.iterdir()}
    except OSError:
        return tags

    if "package.json" in names:
        tags.append("Node/Web")
        try:
            txt = (p / "package.json").read_text(encoding="utf-8", errors="ignore")
            if "react" in txt:
                tags.append("React")
            if "vue" in txt:
                tags.append("Vue")
            if "typescript" in txt:
                tags.append("TypeScript")
            if "next" in txt:
                tags.append("Next.js")
        except OSError:
            pass
    if any(n.endswith(".py") for n in names) or "requirements.txt" in names or "pyproject.toml" in names:
        tags.append("Python")
    if any("flask" in n for n in names):
        tags.append("Flask")
    if any(n.endswith((".pth", ".onnx", ".pt")) for n in names) or "torch" in p.name.lower() or "pytorch" in p.name.lower():
        tags.append("PyTorch/AI")
    if "opencv" in p.name.lower():
        tags.append("OpenCV")
    if any(n.endswith(".java") for n in names) or "pom.xml" in names or "java" in p.name.lower():
        tags.append("Java")
    if "cargo.toml" in names:
        tags.append("Rust")
    if "go.mod" in names:
        tags.append("Go")
    if any(n.endswith((".docx", ".pdf", ".xlsx", ".pptx")) for n in names):
        tags.append("文档/资料")
    if "manifest.json" in names:
        tags.append("Browser Ext")
    if "dockerfile" in names or "docker-compose.yml" in names:
        tags.append("Docker")
    if ".agents" in names or ".claude" in names or ".codex" in names:
        tags.append("含AI配置")
    return tags[:5]


def _get_git_info(p: Path) -> Dict[str, Any]:
    if not (p / ".git").exists():
        return {"is_git": False, "branch": "", "dirty_count": 0, "last_commit": ""}
    try:
        br = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=2,
        )
        st = subprocess.run(
            ["git", "status", "--short"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=2,
        )
        lg = subprocess.run(
            ["git", "log", "-1", "--format=%s (%cr)"],
            cwd=str(p),
            capture_output=True,
            text=True,
            timeout=2,
        )
        dirty = len([ln for ln in st.stdout.splitlines() if ln.strip()])
        return {
            "is_git": True,
            "branch": br.stdout.strip() if br.returncode == 0 else "",
            "dirty_count": dirty,
            "last_commit": lg.stdout.strip()[:100] if lg.returncode == 0 else "",
        }
    except Exception:
        return {"is_git": True, "branch": "", "dirty_count": 0, "last_commit": ""}


def list_projects(db_path=None) -> Dict[str, Any]:
    cwd_sessions: Dict[str, Dict[str, Any]] = {}
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, source, title, cwd, updated_at, total_tokens, message_count
            FROM sessions
            WHERE cwd != ''
            ORDER BY updated_at DESC
            """
        ).fetchall()
        for r in rows:
            norm = normalize_windows_path(r["cwd"])
            if not norm:
                continue
            key = norm.lower()
            entry = cwd_sessions.setdefault(
                key,
                {
                    "path": norm,
                    "session_count": 0,
                    "sources": set(),
                    "last_ai_at": 0.0,
                    "total_tokens": 0,
                    "recent_sessions": [],
                },
            )
            entry["session_count"] += 1
            entry["sources"].add(r["source"])
            entry["last_ai_at"] = max(entry["last_ai_at"], float(r["updated_at"] or 0.0))
            entry["total_tokens"] += int(r["total_tokens"] or 0)
            if len(entry["recent_sessions"]) < 5:
                entry["recent_sessions"].append(
                    {
                        "id": r["id"],
                        "source": r["source"],
                        "title": r["title"],
                        "updated_at": r["updated_at"],
                    }
                )

    candidates: Dict[str, Path] = {}

    # 1. Include all real directories discovered from AI session CWDs
    home_lower = str(Path.home()).lower()
    for key, info in cwd_sessions.items():
        p = Path(info["path"])
        if key == home_lower or "\\documents\\codex\\" in key:
            continue
        if p.exists() and p.is_dir():
            candidates[key] = p

    # 2. Scan top-level folders inside configured / generic project roots
    for root in get_default_project_roots():
        if not root.exists():
            continue
        try:
            for child in root.iterdir():
                if (
                    not child.is_dir()
                    or child.is_symlink()
                    or child.name.lower() in _IGNORE_DIR_NAMES
                    or child.name.startswith(".")
                ):
                    continue
                norm = normalize_windows_path(str(child))
                key = norm.lower()
                candidates.setdefault(key, child)
        except OSError:
            continue

    projects: List[Dict[str, Any]] = []
    for key, p in candidates.items():
        ai = cwd_sessions.get(key)
        try:
            stat = p.stat()
            mtime = stat.st_mtime
        except OSError:
            continue
        git_info = _get_git_info(p)
        tech_stack = _detect_tech_stack(p)
        local_skills: List[str] = []
        for rel in (".agents/skills", ".claude/skills", ".codex/skills"):
            sd = p / rel
            if sd.exists() and sd.is_dir():
                try:
                    for item in sd.iterdir():
                        if item.is_dir() and (item / "SKILL.md").exists():
                            local_skills.append(item.name)
                except OSError:
                    continue

        projects.append(
            {
                "id": key,
                "name": p.name,
                "path": normalize_windows_path(str(p)),
                "parent": p.parent.name,
                "updated_at": max(mtime, ai["last_ai_at"] if ai else 0.0),
                "last_ai_at": ai["last_ai_at"] if ai else 0.0,
                "session_count": ai["session_count"] if ai else 0,
                "sources": sorted(ai["sources"]) if ai else [],
                "total_tokens": ai["total_tokens"] if ai else 0,
                "recent_sessions": ai["recent_sessions"] if ai else [],
                "tech_stack": tech_stack,
                "local_skills": sorted(set(local_skills)),
                **git_info,
            }
        )

    projects.sort(key=lambda x: (x["session_count"] > 0, x["updated_at"]), reverse=True)

    return {
        "total": len(projects),
        "with_ai_history": sum(1 for x in projects if x["session_count"] > 0),
        "git_repos": sum(1 for x in projects if x["is_git"]),
        "projects": projects,
    }


def _find_editor_executable() -> str | None:
    for cmd in ("code", "cursor"):
        found = shutil.which(cmd)
        if found:
            return found
    local_app = os.environ.get("LOCALAPPDATA", "")
    prog_files = os.environ.get("ProgramFiles", "")
    standard_paths = [
        Path(local_app) / "Programs" / "Microsoft VS Code" / "Code.exe" if local_app else None,
        Path(prog_files) / "Microsoft VS Code" / "Code.exe" if prog_files else None,
        Path(local_app) / "Programs" / "cursor" / "Cursor.exe" if local_app else None,
    ]
    for p in standard_paths:
        if p and p.exists():
            return str(p)
    return None


def open_project_target(path_str: str, action: str) -> Dict[str, Any]:
    """Safely launch Explorer, VS Code/Cursor, or PowerShell for an existing local directory."""
    raw = (path_str or "").strip()
    if raw.startswith("\\\\") and not raw.startswith("\\\\?\\"):
        raise PermissionError("出于安全考虑，禁止打开 UNC 网络共享路径")

    target = Path(normalize_windows_path(raw))
    if not target.exists():
        raise ValueError(f"路径不存在：{target}")
    folder = (target if target.is_dir() else target.parent).resolve()

    if action == "explorer":
        subprocess.Popen(["explorer.exe", str(folder)], shell=False)
        return {"ok": True, "action": "explorer", "path": str(folder)}

    if action == "vscode":
        exe = _find_editor_executable()
        if not exe:
            raise RuntimeError("未在系统中找到 VS Code 或 Cursor 可执行文件")
        subprocess.Popen([exe, str(folder)], shell=False)
        return {"ok": True, "action": "vscode", "path": str(folder)}

    if action == "terminal":
        wt = shutil.which("wt")
        if wt:
            subprocess.Popen([wt, "-d", str(folder)], shell=False)
        else:
            # Pass working directory via cwd instead of string interpolation to prevent shell injection
            subprocess.Popen(["powershell.exe", "-NoExit"], cwd=str(folder), shell=False)
        return {"ok": True, "action": "terminal", "path": str(folder)}

    raise ValueError(f"不支持的操作类型：{action}")
