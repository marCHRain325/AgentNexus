from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

from backend.config import OPENCLAW_DIR, OPENCLAW_WORKSPACE_DIR, redact_secrets
from backend.parsers.antigravity import ParsedMessage, ParsedSession
from backend.parsers.common import extract_clean_title


def parse_openclaw_sessions() -> List[ParsedSession]:
    """Index OpenClaw workspace learnings and memory notes as searchable records."""
    sessions: List[ParsedSession] = []
    if not OPENCLAW_WORKSPACE_DIR.exists():
        return sessions

    learnings_dir = OPENCLAW_WORKSPACE_DIR / ".learnings"
    if learnings_dir.exists():
        for md_file in learnings_dir.glob("*.md"):
            try:
                content = md_file.read_text(encoding="utf-8", errors="ignore").strip()
                if len(content) < 20:
                    continue
                clean, _ = redact_secrets(content[:24_000])
                stat = md_file.stat()
                sessions.append(
                    ParsedSession(
                        id=f"openclaw:learning-{md_file.stem.lower()}",
                        source="openclaw",
                        source_session_id=f"learning-{md_file.stem.lower()}",
                        title=f"OpenClaw 学习记录 · {md_file.stem}",
                        preview=extract_clean_title(clean, "", 180),
                        cwd=str(OPENCLAW_WORKSPACE_DIR),
                        model="openclaw",
                        created_at=stat.st_ctime,
                        updated_at=stat.st_mtime,
                        raw_path=str(md_file),
                        messages=[
                            ParsedMessage(
                                seq=0,
                                role="assistant",
                                content=clean,
                                model="openclaw",
                                timestamp=stat.st_mtime,
                            )
                        ],
                    )
                )
            except OSError:
                continue

    return sessions


def get_openclaw_status() -> Dict[str, Any]:
    exists = OPENCLAW_DIR.exists()
    workspace_files: List[str] = []
    if OPENCLAW_WORKSPACE_DIR.exists():
        workspace_files = [
            f.name for f in OPENCLAW_WORKSPACE_DIR.iterdir() if f.is_file() and f.suffix == ".md"
        ]
    last_good = OPENCLAW_DIR / "openclaw.json.last-good"
    return {
        "installed": exists,
        "workspace": str(OPENCLAW_WORKSPACE_DIR) if OPENCLAW_WORKSPACE_DIR.exists() else "",
        "workspace_docs": sorted(workspace_files),
        "has_last_good_config": last_good.exists(),
    }
