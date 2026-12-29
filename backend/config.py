from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import List, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
BACKUPS_DIR = DATA_DIR / "backups"
DB_PATH = DATA_DIR / "nexus.db"
LOCAL_ROOTS_FILE = DATA_DIR / "project_roots.local.json"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

HOME = Path.home()

# Local AI ecosystem roots (auto-discovered from current user's HOME, read-only for external DBs)
GEMINI_DIR = HOME / ".gemini"
ANTIGRAVITY_DIR = GEMINI_DIR / "antigravity"
ANTIGRAVITY_DB = ANTIGRAVITY_DIR / "conversation_summaries.db"
ANTIGRAVITY_BRAIN = ANTIGRAVITY_DIR / "brain"
GEMINI_PLUGINS_DIR = GEMINI_DIR / "config" / "plugins"
GLOBAL_AGENTS_SKILLS_DIR = HOME / ".agents" / "skills"

CODEX_DIR = HOME / ".codex"
CODEX_DB = CODEX_DIR / "sqlite" / "codex.db"
CODEX_STATE_DB = CODEX_DIR / "sqlite" / "state_5.sqlite"
CODEX_SESSIONS_DIR = CODEX_DIR / "sessions"
CODEX_ARCHIVED_DIR = CODEX_DIR / "archived_sessions"
CODEX_SKILLS_DIR = CODEX_DIR / "skills"

CLAUDE_DIR = HOME / ".claude"
CLAUDE_HISTORY = CLAUDE_DIR / "history.jsonl"
CLAUDE_PROJECTS_DIR = CLAUDE_DIR / "projects"
CLAUDE_SKILLS_DIR = CLAUDE_DIR / "skills"

OPENCLAW_DIR = HOME / ".openclaw"
OPENCLAW_SKILLS_DIR = OPENCLAW_DIR / "skills"
OPENCLAW_PLUGIN_SKILLS_DIR = OPENCLAW_DIR / "plugin-skills"
OPENCLAW_WORKSPACE_DIR = OPENCLAW_DIR / "workspace"

CC_SWITCH_DIR = HOME / ".cc-switch"
CC_SWITCH_LIVE_STATE = CC_SWITCH_DIR / "live-state.json"

DEFAULT_PORT = int(os.environ.get("AGENT_NEXUS_PORT", "18420"))

# Skill target registries managed by Skill Matrix
SKILL_TARGETS = {
    "claude": {
        "id": "claude",
        "name": "Claude Code",
        "path": CLAUDE_SKILLS_DIR,
        "color": "#F59E0B",
        "writable": True,
    },
    "codex": {
        "id": "codex",
        "name": "Codex",
        "path": CODEX_SKILLS_DIR,
        "color": "#10B981",
        "writable": True,
    },
    "antigravity": {
        "id": "antigravity",
        "name": "Antigravity / .agents",
        "path": GLOBAL_AGENTS_SKILLS_DIR,
        "color": "#38BDF8",
        "writable": True,
    },
    "openclaw": {
        "id": "openclaw",
        "name": "OpenClaw",
        "path": OPENCLAW_SKILLS_DIR,
        "color": "#A78BFA",
        "writable": True,
    },
}


def get_default_project_roots() -> List[Path]:
    """Return project discovery roots from env var, optional local config, and generic defaults."""
    candidates: List[Path] = []

    # 1. Optional AGENT_NEXUS_PROJECT_ROOTS env var (semicolon or comma separated)
    env_roots = os.environ.get("AGENT_NEXUS_PROJECT_ROOTS", "").strip()
    if env_roots:
        for raw in re.split(r"[;,]+", env_roots):
            raw = raw.strip()
            if raw:
                candidates.append(Path(raw))

    # 2. Optional local-only JSON config (gitignored under data/)
    if LOCAL_ROOTS_FILE.exists():
        try:
            loaded = json.loads(LOCAL_ROOTS_FILE.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(loaded, list):
                for item in loaded:
                    if isinstance(item, str) and item.strip():
                        candidates.append(Path(item.strip()))
        except Exception:
            pass

    # 3. Generic cross-machine developer roots
    candidates.extend(
        [
            HOME / "Projects",
            HOME / "Code",
            HOME / "Workspace",
            HOME / "Dev",
            HOME / "Repos",
            HOME / "source" / "repos",
            HOME / "Desktop",
            HOME / "Documents",
        ]
    )

    seen: set[str] = set()
    result: List[Path] = []
    for p in candidates:
        try:
            if p.exists() and p.is_dir():
                norm = str(p.resolve()).lower()
                if norm not in seen:
                    seen.add(norm)
                    result.append(p)
        except OSError:
            continue
    return result


# Secret redaction engine to protect API keys, tokens, and credentials
_SECRET_PATTERNS = [
    re.compile(r"\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_\-]{20,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_\-]{30,}\b"),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{30,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b", re.IGNORECASE),
    re.compile(
        r"(?i)((?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|private[_-]?key)\s*[:=]\s*['\"]?)([A-Za-z0-9_\-./+=]{12,})(['\"]?)"
    ),
    re.compile(r"\beyJ[A-Za-z0-9_\-]{15,}\.[A-Za-z0-9_\-]{15,}\.[A-Za-z0-9_\-]{10,}\b"),
]


def redact_secrets(text: str) -> Tuple[str, int]:
    """Replace potential credentials/keys with [REDACTED_SECRET]. Returns (clean_text, count)."""
    if not text:
        return "", 0
    total_hits = 0
    out = text
    for idx, pat in enumerate(_SECRET_PATTERNS):
        if idx == 6:
            def _repl_kv(m: re.Match[str]) -> str:
                nonlocal total_hits
                val = m.group(2)
                if val.upper().startswith("[REDACTED") or val in {"YOUR_API_KEY", "your_api_key", "placeholder"}:
                    return m.group(0)
                total_hits += 1
                return f"{m.group(1)}[REDACTED_SECRET]{m.group(3)}"
            out = pat.sub(_repl_kv, out)
        else:
            out, n = pat.subn("[REDACTED_SECRET]", out)
            total_hits += n
    return out, total_hits


def ensure_data_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
