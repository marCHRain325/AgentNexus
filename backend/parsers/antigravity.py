from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List

from backend.config import ANTIGRAVITY_BRAIN, ANTIGRAVITY_DB, redact_secrets
from backend.parsers.common import (
    extract_clean_title,
    normalize_windows_path,
    parse_timestamp,
)

_USER_REQ_RE = re.compile(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", re.DOTALL)


@dataclass
class ParsedMessage:
    seq: int
    role: str
    content: str
    thinking: str = ""
    tool_summary: str = ""
    model: str = ""
    timestamp: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0


@dataclass
class ParsedSession:
    id: str
    source: str
    source_session_id: str
    title: str
    preview: str
    cwd: str
    model: str
    created_at: float
    updated_at: float
    raw_path: str
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    total_tokens: int = 0
    archived: int = 0
    messages: List[ParsedMessage] = field(default_factory=list)


def _read_summaries_db() -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if not ANTIGRAVITY_DB.exists():
        return result
    # Copy DB + WAL/SHM to temp dir to safely read without ever blocking running Antigravity
    tmp_dir = tempfile.mkdtemp(prefix="nexus_agy_")
    try:
        dst = Path(tmp_dir) / "summaries.db"
        shutil.copy2(ANTIGRAVITY_DB, dst)
        for suffix in ("-wal", "-shm"):
            side = Path(str(ANTIGRAVITY_DB) + suffix)
            if side.exists():
                try:
                    shutil.copy2(side, Path(str(dst) + suffix))
                except OSError:
                    pass
        conn = sqlite3.connect(str(dst))
        conn.row_factory = sqlite3.Row
        try:
            rows = conn.execute(
                """
                SELECT conversation_id, title, preview, step_count,
                       last_modified_time, workspace_uris, last_user_input_time
                FROM conversation_summaries
                """
            ).fetchall()
            for r in rows:
                cid = str(r["conversation_id"])
                cwd = ""
                uris_raw = r["workspace_uris"] or ""
                if uris_raw:
                    try:
                        uris = json.loads(uris_raw)
                        if isinstance(uris, list) and uris:
                            cwd = normalize_windows_path(uris[0])
                    except Exception:
                        cwd = normalize_windows_path(uris_raw)
                result[cid] = {
                    "title": (r["title"] or "").strip(),
                    "preview": (r["preview"] or "").strip(),
                    "cwd": cwd,
                    "updated_at": parse_timestamp(r["last_modified_time"]),
                    "last_user_input_time": parse_timestamp(r["last_user_input_time"]),
                }
        finally:
            conn.close()
    except Exception:
        pass
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    return result


def _clean_antigravity_user_text(raw: str) -> str:
    m = _USER_REQ_RE.search(raw)
    if m:
        return m.group(1).strip()
    # Strip trailing metadata blocks if tags aren't wrapped
    idx = raw.find("<ADDITIONAL_METADATA>")
    if idx > 0:
        return raw[:idx].strip()
    return raw.strip()


def parse_antigravity_sessions() -> List[ParsedSession]:
    summaries = _read_summaries_db()
    sessions: List[ParsedSession] = []
    seen_ids: set[str] = set()

    if ANTIGRAVITY_BRAIN.exists():
        for conv_dir in ANTIGRAVITY_BRAIN.iterdir():
            if not conv_dir.is_dir():
                continue
            cid = conv_dir.name
            if cid == "tempmediaStorage":
                continue
            transcript = conv_dir / ".system_generated" / "logs" / "transcript.jsonl"
            if not transcript.exists():
                continue
            seen_ids.add(cid)
            meta = summaries.get(cid, {})
            messages: List[ParsedMessage] = []
            seq = 0
            total_in = 0
            total_out = 0
            total_cache = 0
            first_ts = 0.0
            last_ts = 0.0
            detected_model = ""
            first_user_text = ""

            try:
                with open(transcript, "r", encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            obj = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        t = obj.get("type")
                        ts = parse_timestamp(obj.get("created_at"))
                        if ts:
                            if first_ts == 0.0 or ts < first_ts:
                                first_ts = ts
                            if ts > last_ts:
                                last_ts = ts

                        if t == "USER_INPUT":
                            raw_content = str(obj.get("content") or "")
                            clean = _clean_antigravity_user_text(raw_content)
                            clean, _ = redact_secrets(clean)
                            if clean:
                                if not first_user_text:
                                    first_user_text = clean
                                messages.append(
                                    ParsedMessage(
                                        seq=seq,
                                        role="user",
                                        content=clean,
                                        timestamp=ts,
                                    )
                                )
                                seq += 1

                        elif t == "PLANNER_RESPONSE":
                            model = str(obj.get("model") or "")
                            if model:
                                detected_model = model
                            in_tok = int(obj.get("input_tokens") or 0)
                            out_tok = int(obj.get("output_tokens") or 0)
                            cache_tok = int(obj.get("cache_read_tokens") or 0)
                            total_in += in_tok
                            total_out += out_tok
                            total_cache += cache_tok

                            content = str(obj.get("content") or obj.get("response") or "").strip()
                            thinking = str(obj.get("thinking") or "").strip()
                            tool_calls = obj.get("tool_calls") or []
                            tool_names: List[str] = []
                            if isinstance(tool_calls, list):
                                for tc in tool_calls:
                                    if isinstance(tc, dict):
                                        name = tc.get("name") or tc.get("tool_name") or tc.get("tool")
                                        if name:
                                            tool_names.append(str(name))
                            tool_summary = ", ".join(tool_names[:12])

                            # Keep visible responses or meaningful tool-only planner steps
                            if content or tool_summary:
                                clean_content, _ = redact_secrets(content)
                                clean_thinking, _ = redact_secrets(thinking[:1200])
                                messages.append(
                                    ParsedMessage(
                                        seq=seq,
                                        role="assistant",
                                        content=clean_content or f"[调用工具] {tool_summary}",
                                        thinking=clean_thinking,
                                        tool_summary=tool_summary,
                                        model=model,
                                        timestamp=ts,
                                        input_tokens=in_tok,
                                        output_tokens=out_tok,
                                        cache_read_tokens=cache_tok,
                                    )
                                )
                                seq += 1
            except OSError:
                continue

            if not messages and not meta.get("title"):
                continue

            stat = transcript.stat()
            updated = max(last_ts, meta.get("updated_at", 0.0), stat.st_mtime)
            created = first_ts or updated
            title = meta.get("title") or extract_clean_title(first_user_text or meta.get("preview", ""), "Antigravity 会话")
            preview_raw = first_user_text or meta.get("preview") or (messages[0].content if messages else "")
            preview, _ = redact_secrets(extract_clean_title(preview_raw, "", 180))

            sessions.append(
                ParsedSession(
                    id=f"antigravity:{cid}",
                    source="antigravity",
                    source_session_id=cid,
                    title=extract_clean_title(title, "Antigravity 会话", 96),
                    preview=preview,
                    cwd=meta.get("cwd", ""),
                    model=detected_model or "gemini",
                    created_at=created,
                    updated_at=updated,
                    raw_path=str(transcript),
                    input_tokens=total_in,
                    output_tokens=total_out,
                    cache_read_tokens=total_cache,
                    total_tokens=total_in + total_out,
                    messages=messages,
                )
            )

    # Also add summary-only conversations that don't have local transcript logs
    for cid, meta in summaries.items():
        if cid in seen_ids:
            continue
        title = meta.get("title") or extract_clean_title(meta.get("preview", ""), "Antigravity 会话")
        ts = meta.get("updated_at") or meta.get("last_user_input_time") or 0.0
        preview, _ = redact_secrets(extract_clean_title(meta.get("preview", ""), "", 180))
        sessions.append(
            ParsedSession(
                id=f"antigravity:{cid}",
                source="antigravity",
                source_session_id=cid,
                title=extract_clean_title(title, "Antigravity 会话", 96),
                preview=preview,
                cwd=meta.get("cwd", ""),
                model="gemini",
                created_at=ts,
                updated_at=ts,
                raw_path=str(ANTIGRAVITY_DB),
                messages=[],
            )
        )

    return sessions
