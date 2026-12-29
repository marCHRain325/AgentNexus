from __future__ import annotations

import difflib
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.config import (
    BACKUPS_DIR,
    GEMINI_PLUGINS_DIR,
    OPENCLAW_PLUGIN_SKILLS_DIR,
    SKILL_TARGETS,
    ensure_data_dirs,
    get_default_project_roots,
)
from backend.db import db_session

_FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", re.DOTALL)
_SAFE_SKILL_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._\-]{0,63}$")
_GITHUB_REPO_RE = re.compile(
    r"^https://github\.com/[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+(?:\.git)?/?$"
)
_WINDOWS_RESERVED_NAMES = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}
_MAX_SKILL_CONTENT_BYTES = 1024 * 1024  # 1 MB


def _validate_skill_name(name: str) -> str:
    if not name or not _SAFE_SKILL_NAME_RE.match(name):
        raise ValueError("非法的 Skill 名称（仅允许字母、数字、点、下划线、连字符）")
    if ".." in name or "/" in name or "\\" in name:
        raise ValueError("Skill 名称禁止包含路径穿越字符")
    if name.split(".")[0].lower() in _WINDOWS_RESERVED_NAMES:
        raise ValueError("Skill 名称不能使用系统保留设备名")
    return name


def _ensure_within(child: Path, parent: Path) -> Path:
    child_res = child.resolve()
    parent_res = parent.resolve()
    if not child_res.is_relative_to(parent_res):
        raise PermissionError("拒绝越界路径访问")
    return child_res


def _safe_copytree(src: Path, dst: Path) -> None:
    """Copy directory tree while skipping symlinks to prevent symlink escape attacks."""
    src_resolved = src.resolve()
    dst.mkdir(parents=True, exist_ok=True)
    for root, dirs, files in os.walk(src_resolved, followlinks=False):
        root_p = Path(root)
        # Skip hidden vcs metadata and symlinks
        dirs[:] = [
            d
            for d in dirs
            if d != ".git" and not (root_p / d).is_symlink()
        ]
        rel = root_p.relative_to(src_resolved)
        target_sub = dst / rel
        target_sub.mkdir(parents=True, exist_ok=True)
        for fn in files:
            src_file = root_p / fn
            if src_file.is_symlink():
                continue
            if not src_file.resolve().is_relative_to(src_resolved):
                continue
            shutil.copy2(src_file, target_sub / fn)


def _parse_skill_md(path: Path) -> Dict[str, Any]:
    raw = ""
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return {"name": path.parent.name, "description": "", "version": "", "raw": "", "hash": ""}

    name = path.parent.name
    description = ""
    version = ""
    m = _FRONTMATTER_RE.match(raw)
    if m:
        fm = m.group(1)
        for line in fm.splitlines():
            stripped = line.strip()
            if stripped.startswith("name:"):
                name = stripped.split(":", 1)[1].strip().strip('"').strip("'")
            elif stripped.startswith("description:"):
                desc = stripped.split(":", 1)[1].strip().strip('"').strip("'")
                if desc not in (">-", "|", ">", "|-"):
                    description = desc
            elif stripped.startswith("version:"):
                version = stripped.split(":", 1)[1].strip().strip('"').strip("'")
        if not description:
            desc_match = re.search(r"description:\s*[>|]-?\s*\n((?:\s+.*\n?)+)", fm)
            if desc_match:
                description = " ".join(
                    ln.strip() for ln in desc_match.group(1).splitlines() if ln.strip()
                )

    digest = hashlib.sha256(raw.encode("utf-8", errors="ignore")).hexdigest()[:12]
    return {
        "name": name or path.parent.name,
        "description": description[:360],
        "version": version,
        "raw": raw,
        "hash": digest,
    }


def _scan_skill_root(root: Path, agent_id: str) -> Dict[str, Dict[str, Any]]:
    found: Dict[str, Dict[str, Any]] = {}
    if not root.exists() or not root.is_dir():
        return found
    for item in root.iterdir():
        if not item.is_dir() or item.name.startswith(".") or item.is_symlink():
            continue
        skill_md = item / "SKILL.md"
        if not skill_md.exists() or skill_md.is_symlink():
            continue
        parsed = _parse_skill_md(skill_md)
        files = []
        total_bytes = 0
        try:
            for f in item.rglob("*"):
                if f.is_file() and not f.is_symlink():
                    total_bytes += f.stat().st_size
                    if len(files) < 25:
                        files.append(str(f.relative_to(item)).replace("\\", "/"))
        except OSError:
            pass
        key = item.name.lower()
        found[key] = {
            "folder_name": item.name,
            "display_name": parsed["name"],
            "description": parsed["description"],
            "version": parsed["version"],
            "hash": parsed["hash"],
            "path": str(item),
            "skill_md_path": str(skill_md),
            "file_count": len(files),
            "files": files,
            "size_bytes": total_bytes,
            "updated_at": skill_md.stat().st_mtime,
            "agent_id": agent_id,
        }
    return found


def _discover_project_skills(db_path=None) -> List[Dict[str, Any]]:
    discovered: List[Dict[str, Any]] = []
    seen: set[str] = set()
    candidate_dirs: List[Path] = []

    for root in get_default_project_roots():
        if not root.exists():
            continue
        try:
            for child in root.iterdir():
                if child.is_dir() and not child.is_symlink():
                    candidate_dirs.append(child)
        except OSError:
            continue

    # Also include active project CWDs indexed from local AI sessions
    try:
        with db_session(db_path) as conn:
            for r in conn.execute("SELECT DISTINCT cwd FROM sessions WHERE cwd != ''"):
                p = Path(r["cwd"])
                if p.exists() and p.is_dir():
                    candidate_dirs.append(p)
    except Exception:
        pass

    for proj in candidate_dirs:
        for rel in (".agents/skills", ".claude/skills", ".codex/skills"):
            sdir = proj / rel
            if not sdir.exists() or not sdir.is_dir():
                continue
            try:
                for item in sdir.iterdir():
                    skill_md = item / "SKILL.md"
                    if item.is_dir() and not item.is_symlink() and skill_md.exists():
                        norm = str(item.resolve()).lower()
                        if norm in seen:
                            continue
                        seen.add(norm)
                        parsed = _parse_skill_md(skill_md)
                        discovered.append(
                            {
                                "folder_name": item.name,
                                "display_name": parsed["name"],
                                "description": parsed["description"],
                                "project_name": proj.name,
                                "project_path": str(proj),
                                "path": str(item),
                                "hash": parsed["hash"],
                                "updated_at": skill_md.stat().st_mtime,
                            }
                        )
            except OSError:
                continue
    return discovered


def _discover_extra_ecosystems() -> Dict[str, Any]:
    openclaw_plugins = list(_scan_skill_root(OPENCLAW_PLUGIN_SKILLS_DIR, "openclaw_plugin").values())
    gemini_plugins: List[Dict[str, Any]] = []
    if GEMINI_PLUGINS_DIR.exists():
        for p in GEMINI_PLUGINS_DIR.iterdir():
            if p.is_dir():
                gemini_plugins.append(
                    {
                        "name": p.name,
                        "path": str(p),
                        "has_skills": (p / "skills").exists(),
                    }
                )
    return {
        "openclaw_plugin_skills": openclaw_plugins,
        "gemini_plugins": gemini_plugins,
    }


def get_skill_matrix(db_path=None) -> Dict[str, Any]:
    targets_meta = [
        {
            "id": t["id"],
            "name": t["name"],
            "path": str(t["path"]),
            "color": t["color"],
            "exists": t["path"].exists(),
        }
        for t in SKILL_TARGETS.values()
    ]

    per_agent: Dict[str, Dict[str, Dict[str, Any]]] = {}
    all_keys: set[str] = set()
    for tid, tcfg in SKILL_TARGETS.items():
        scanned = _scan_skill_root(tcfg["path"], tid)
        per_agent[tid] = scanned
        all_keys.update(scanned.keys())

    rows: List[Dict[str, Any]] = []
    for key in sorted(all_keys):
        installations: Dict[str, Optional[Dict[str, Any]]] = {}
        hashes: set[str] = set()
        best_meta: Optional[Dict[str, Any]] = None
        installed_count = 0

        for tid in SKILL_TARGETS:
            info = per_agent[tid].get(key)
            installations[tid] = info
            if info:
                installed_count += 1
                if info["hash"]:
                    hashes.add(info["hash"])
                if not best_meta or info["updated_at"] > best_meta["updated_at"]:
                    best_meta = info

        if not best_meta:
            continue

        rows.append(
            {
                "key": key,
                "folder_name": best_meta["folder_name"],
                "display_name": best_meta["display_name"],
                "description": best_meta["description"],
                "version": best_meta["version"],
                "installed_count": installed_count,
                "total_targets": len(SKILL_TARGETS),
                "has_diff": len(hashes) > 1,
                "updated_at": best_meta["updated_at"],
                "installations": installations,
            }
        )

    rows.sort(key=lambda r: (not r["has_diff"], -r["installed_count"], r["folder_name"].lower()))

    backups = list_skill_backups(db_path=db_path)
    return {
        "targets": targets_meta,
        "skills": rows,
        "project_skills": _discover_project_skills(db_path=db_path),
        "extras": _discover_extra_ecosystems(),
        "backups": backups,
        "stats": {
            "unique_skills": len(rows),
            "diff_skills": sum(1 for r in rows if r["has_diff"]),
            "full_coverage": sum(1 for r in rows if r["installed_count"] == len(SKILL_TARGETS)),
            "by_agent": {tid: len(per_agent[tid]) for tid in SKILL_TARGETS},
        },
    }


def read_skill_content(agent_id: str, folder_name: str) -> Optional[Dict[str, Any]]:
    if agent_id not in SKILL_TARGETS:
        return None
    try:
        _validate_skill_name(folder_name)
    except ValueError:
        return None
    root = SKILL_TARGETS[agent_id]["path"]
    skill_dir = _ensure_within(root / folder_name, root)
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.exists() or skill_md.is_symlink():
        return None
    content = skill_md.read_text(encoding="utf-8", errors="ignore")
    parsed = _parse_skill_md(skill_md)
    return {
        "agent_id": agent_id,
        "folder_name": folder_name,
        "path": str(skill_md),
        "content": content,
        "hash": parsed["hash"],
        "updated_at": skill_md.stat().st_mtime,
    }


def diff_skill(folder_name: str, left_agent: str, right_agent: str) -> Dict[str, Any]:
    left = read_skill_content(left_agent, folder_name)
    right = read_skill_content(right_agent, folder_name)
    left_lines = (left["content"] if left else "").splitlines(keepends=True)
    right_lines = (right["content"] if right else "").splitlines(keepends=True)
    diff_lines = list(
        difflib.unified_diff(
            left_lines,
            right_lines,
            fromfile=f"{left_agent}/{folder_name}/SKILL.md",
            tofile=f"{right_agent}/{folder_name}/SKILL.md",
            lineterm="",
        )
    )
    return {
        "folder_name": folder_name,
        "left_agent": left_agent,
        "right_agent": right_agent,
        "identical": left is not None and right is not None and left["hash"] == right["hash"],
        "diff": "\n".join(diff_lines),
        "left_exists": left is not None,
        "right_exists": right is not None,
    }


def _create_backup(
    skill_name: str,
    target_agent: str,
    target_dir: Path,
    action: str,
    db_path=None,
) -> Optional[str]:
    if not target_dir.exists():
        return None
    ensure_data_dirs()
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    bid = str(uuid.uuid4())[:8]
    backup_dir = BACKUPS_DIR / f"{stamp}_{target_agent}_{skill_name}_{bid}"
    _safe_copytree(target_dir, backup_dir)
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO skill_backups (id, skill_name, target_agent, target_path, backup_path, action, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (bid, skill_name, target_agent, str(target_dir), str(backup_dir), action, time.time()),
        )
    return bid


def sync_skill(
    folder_name: str,
    source_agent: str,
    target_agents: List[str],
    source_custom_path: Optional[str] = None,
    db_path=None,
    _trusted_internal_src: Optional[Path] = None,
) -> Dict[str, Any]:
    _validate_skill_name(folder_name)

    if _trusted_internal_src is not None:
        src_dir = _trusted_internal_src.resolve()
        if not (src_dir / "SKILL.md").exists():
            raise ValueError("源目录不包含 SKILL.md")
    elif source_custom_path:
        # Strict allowlist: custom paths must be one of the discovered project skills
        allowed = {str(Path(ps["path"]).resolve()).lower() for ps in _discover_project_skills(db_path=db_path)}
        cand = Path(source_custom_path).resolve()
        if str(cand).lower() not in allowed:
            raise PermissionError("只允许同步已发现的项目级 Skill 目录")
        if not (cand / "SKILL.md").exists():
            raise ValueError("源目录不包含 SKILL.md")
        src_dir = cand
    else:
        if source_agent not in SKILL_TARGETS:
            raise ValueError("未知的源 Agent")
        src_root = SKILL_TARGETS[source_agent]["path"]
        src_dir = _ensure_within(src_root / folder_name, src_root)
        if not src_dir.exists() or not (src_dir / "SKILL.md").exists():
            raise ValueError(f"在 {source_agent} 中未找到 Skill: {folder_name}")

    synced: List[Dict[str, Any]] = []
    for tid in target_agents:
        if tid not in SKILL_TARGETS or (not source_custom_path and _trusted_internal_src is None and tid == source_agent):
            continue
        dst_root = SKILL_TARGETS[tid]["path"]
        dst_root.mkdir(parents=True, exist_ok=True)
        dst_dir = _ensure_within(dst_root / folder_name, dst_root)
        backup_id = _create_backup(folder_name, tid, dst_dir, f"sync_from_{source_agent}", db_path=db_path)
        if dst_dir.exists():
            shutil.rmtree(dst_dir)
        _safe_copytree(src_dir, dst_dir)
        synced.append({"target_agent": tid, "target_path": str(dst_dir), "backup_id": backup_id})

    return {"folder_name": folder_name, "synced": synced}


def save_skill_content(
    agent_id: str,
    folder_name: str,
    content: str,
    db_path=None,
) -> Dict[str, Any]:
    if agent_id not in SKILL_TARGETS:
        raise ValueError("未知的 Agent")
    _validate_skill_name(folder_name)
    if len(content.encode("utf-8", errors="ignore")) > _MAX_SKILL_CONTENT_BYTES:
        raise ValueError("SKILL.md 内容过大（上限 1 MB）")

    target_root = SKILL_TARGETS[agent_id]["path"]
    target_root.mkdir(parents=True, exist_ok=True)
    skill_dir = _ensure_within(target_root / folder_name, target_root)
    backup_id = _create_backup(folder_name, agent_id, skill_dir, "edit", db_path=db_path)
    skill_dir.mkdir(parents=True, exist_ok=True)
    skill_md = skill_dir / "SKILL.md"
    skill_md.write_text(content, encoding="utf-8")
    return {
        "agent_id": agent_id,
        "folder_name": folder_name,
        "path": str(skill_md),
        "backup_id": backup_id,
    }


def list_skill_backups(limit: int = 30, db_path=None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM skill_backups ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [
            {
                "id": r["id"],
                "skill_name": r["skill_name"],
                "target_agent": r["target_agent"],
                "target_path": r["target_path"],
                "backup_path": r["backup_path"],
                "action": r["action"],
                "created_at": r["created_at"],
                "exists": Path(r["backup_path"]).exists(),
            }
            for r in rows
        ]


def rollback_skill_backup(backup_id: str, db_path=None) -> Dict[str, Any]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM skill_backups WHERE id = ?", (backup_id,)).fetchone()
        if not row:
            raise ValueError("未找到指定备份快照")
        target_agent = str(row["target_agent"])
        if target_agent not in SKILL_TARGETS:
            raise PermissionError("备份指向未注册的目标 Agent")

        backup_dir = _ensure_within(Path(row["backup_path"]), BACKUPS_DIR)
        target_root = SKILL_TARGETS[target_agent]["path"]
        target_dir = _ensure_within(Path(row["target_path"]), target_root)
        if not backup_dir.exists():
            raise ValueError("备份文件已不存在")

        if target_dir.exists():
            shutil.rmtree(target_dir)
        target_dir.parent.mkdir(parents=True, exist_ok=True)
        _safe_copytree(backup_dir, target_dir)
        return {
            "restored": True,
            "skill_name": row["skill_name"],
            "target_agent": target_agent,
            "target_path": str(target_dir),
        }


def import_skills_from_github(
    repo_url: str,
    target_agents: List[str],
    db_path=None,
) -> Dict[str, Any]:
    url = repo_url.strip()
    if not _GITHUB_REPO_RE.match(url):
        raise ValueError("仅支持标准 https://github.com/owner/repo 格式地址")
    valid_targets = [t for t in target_agents if t in SKILL_TARGETS]
    if not valid_targets:
        raise ValueError("请至少选择一个目标 Agent")

    tmp_dir = tempfile.mkdtemp(prefix="nexus_gh_skill_")
    try:
        res = subprocess.run(
            ["git", "clone", "-c", "core.symlinks=false", "--depth", "1", "--", url, tmp_dir],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Git 克隆失败：{res.stderr.strip()[:300]}")

        root = Path(tmp_dir).resolve()
        skill_dirs: List[Path] = []
        for md in root.rglob("SKILL.md"):
            if ".git" in md.parts or md.is_symlink():
                continue
            if md.resolve().is_relative_to(root):
                skill_dirs.append(md.parent)

        if not skill_dirs:
            raise ValueError("该仓库中未发现任何包含 SKILL.md 的技能目录")

        installed: List[Dict[str, Any]] = []
        for sdir in skill_dirs[:25]:
            fname = sdir.name if sdir != root else url.rstrip("/").split("/")[-1].replace(".git", "")
            fname = re.sub(r"[^a-zA-Z0-9._\-]", "-", fname).strip(".-") or "imported-skill"
            sync_res = sync_skill(
                folder_name=fname[:64],
                source_agent="github",
                target_agents=valid_targets,
                db_path=db_path,
                _trusted_internal_src=sdir,
            )
            installed.append(sync_res)
        return {"repo_url": url, "installed_count": len(installed), "installed": installed}
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
