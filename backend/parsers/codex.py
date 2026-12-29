from __future__ import annotations

import io
import json
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path
from typing import Any, Dict, Iterable, List

import zstandard as zstd

from backend.config import (
    CODEX_ARCHIVED_DIR,
    CODEX_DB,
    CODEX_SESSIONS_DIR,
    CODEX_STATE_DB,
    redact_secrets,
)
from backend.parsers.antigravity import ParsedMessage, ParsedSession
from backend.parsers.common import (
    extract_clean_title,
    normalize_windows_path,
    parse_timestamp,
)

# Filter injected harness/system boilerplate in Codex user messages
_CODEX_BOILERPLATE_PREFIXES = (
    "<environment_context>",
    "<permissions",
    "# AGENTS.md",
    "<INSTRUCTIONS>",
    "<collaboration_mode>",
    "<turn_aborted>",
    "<user_instructions>",
    "The following is the Codex agent history",
)

_ROLLOUT_ID_RE = re.compile(
    r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_[0-9a-f\-]+)?\.jsonl(?:\.zst)?$",
    re.IGNORECASE,
)


def _read_codex_metadata() -> Dict[str, Dict[str, Any]]:
    meta: Dict[str, Dict[str, Any]] = {}

    def _load_db(src_path: Path, query: str, mapper) -> None:
        if not src_path.exists():
            return
        tmp_dir = tempfile.mkdtemp(prefix="nexus_cdx_")
        try:
            dst = Path(tmp_dir) / src_path.name
            shutil.copy2(src_path, dst)
            for suf in ("-wal", "-shm"):
                side = Path(str(src_path) + suf)
                if side.exists():
                    try:
                        shutil.copy2(side, Path(str(dst) + suf))
                    except OSError:
                        pass
            conn = sqlite3.connect(str(dst))
            conn.row_factory = sqlite3.Row
            try:
                for row in conn.execute(query):
                    mapper(row)
            finally:
                conn.close()
        except Exception:
            pass
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def _map_state(r: sqlite3.Row) -> None:
        tid = str(r["id"])
        meta[tid] = {
            "title": (r["title"] or "").strip(),
            "cwd": normalize_windows_path(r["cwd"]),
            "created_at": parse_timestamp(r["created_at"]),
            "updated_at": parse_timestamp(r["updated_at"]),
            "model": str(r["model"] or ""),
            "tokens_used": int(r["tokens_used"] or 0),
            "first_user_message": str(r["first_user_message"] or ""),
            "source_kind": str(r["source"] or "codex"),
            "archived": int(r["archived"] or 0),
        }

    def _map_catalog(r: sqlite3.Row) -> None:
        tid = str(r["thread_id"])
        existing = meta.get(tid, {})
        source_kind = str(r["source_kind"] or "local")
        meta[tid] = {
            "title": (r["display_title"] or existing.get("title") or "").strip(),
            "cwd": normalize_windows_path(r["cwd"]) or existing.get("cwd", ""),
            "created_at": parse_timestamp(r["source_created_at"]) or existing.get("created_at", 0.0),
            "updated_at": max(
                parse_timestamp(r["source_updated_at"]),
                existing.get("updated_at", 0.0),
            ),
            "model": existing.get("model", ""),
            "tokens_used": existing.get("tokens_used", 0),
            "first_user_message": existing.get("first_user_message", ""),
            "source_kind": source_kind,
            "archived": existing.get("archived", 0),
        }

    _load_db(
        CODEX_STATE_DB,
        "SELECT id, title, cwd, created_at, updated_at, model, tokens_used, first_user_message, source, archived FROM threads",
        _map_state,
    )
    _load_db(
        CODEX_DB,
        "SELECT thread_id, display_title, cwd, source_created_at, source_updated_at, source_kind FROM local_thread_catalog",
        _map_catalog,
    )
    return meta


def _iter_jsonl_lines(path: Path, max_bytes: int = 12 * 1024 * 1024) -> Iterable[str]:
    """Stream lines from either plain .jsonl or zstd-compressed .jsonl.zst safely."""
    if path.suffix == ".zst":
        dctx = zstd.ZstdDecompressor()
        bytes_read = 0
        with open(path, "rb") as fh:
            with dctx.stream_reader(fh) as reader:
                text_stream = io.TextIOWrapper(reader, encoding="utf-8", errors="ignore")
                for line in text_stream:
                    bytes_read += len(line)
                    yield line
                    if bytes_read >= max_bytes:
                        break
    else:
        bytes_read = 0
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                bytes_read += len(line)
                yield line
                if bytes_read >= max_bytes:
                    break


def _extract_codex_message_text(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: List[str] = []
        for item in content:
            if isinstance(item, dict):
                txt = item.get("text") or item.get("content") or ""
                if isinstance(txt, str) and txt.strip():
                    parts.append(txt.strip())
            elif isinstance(item, str) and item.strip():
                parts.append(item.strip())
        return "\n".join(parts).strip()
    return ""


def _is_boilerplate(text: str) -> bool:
    s = text.lstrip()
    if not s:
        return True
    for prefix in _CODEX_BOILERPLATE_PREFIXES:
        if s.startswith(prefix):
            return True
    return False


def _parse_single_rollout(
    path: Path,
    meta_map: Dict[str, Dict[str, Any]],
    is_archived: bool,
) -> ParsedSession | None:
    session_id = ""
    cwd = ""
    model = ""
    first_ts = 0.0
    last_ts = 0.0
    messages: List[ParsedMessage] = []
    seq = 0
    total_in = 0
    total_out = 0
    total_cache = 0
    pending_tools: List[str] = []

    m_id = _ROLLOUT_ID_RE.search(path.name)
    file_tid = m_id.group(1) if m_id else path.stem

    try:
        for line in _iter_jsonl_lines(path):
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue

            ts = parse_timestamp(obj.get("timestamp"))
            if ts:
                if first_ts == 0.0 or ts < first_ts:
                    first_ts = ts
                if ts > last_ts:
                    last_ts = ts

            t = obj.get("type")
            pl = obj.get("payload")
            if not isinstance(pl, dict):
                continue

            if t == "session_meta":
                sid = pl.get("session_id") or pl.get("id")
                if sid:
                    session_id = str(sid)
                if pl.get("cwd"):
                    cwd = normalize_windows_path(pl.get("cwd"))
                if pl.get("model"):
                    model = str(pl.get("model"))

            elif t == "turn_context":
                if pl.get("cwd") and not cwd:
                    cwd = normalize_windows_path(pl.get("cwd"))
                if pl.get("model"):
                    model = str(pl.get("model"))

            elif t == "event_msg" and pl.get("type") == "token_count":
                info = pl.get("info")
                if isinstance(info, dict):
                    usage = info.get("total_token_usage")
                    if isinstance(usage, dict):
                        total_in = max(total_in, int(usage.get("input_tokens") or 0))
                        total_out = max(total_out, int(usage.get("output_tokens") or 0))
                        total_cache = max(total_cache, int(usage.get("cached_input_tokens") or 0))

            elif t == "response_item":
                pt = pl.get("type")
                if pt == "function_call":
                    fname = pl.get("name")
                    if fname:
                        pending_tools.append(str(fname))
                elif pt == "message":
                    role = str(pl.get("role") or "")
                    if role not in ("user", "assistant"):
                        continue
                    text = _extract_codex_message_text(pl.get("content"))
                    if role == "user" and _is_boilerplate(text):
                        continue
                    if not text:
                        continue
                    clean_text, _ = redact_secrets(text[:24_000])
                    tool_str = ""
                    if role == "assistant" and pending_tools:
                        tool_str = ", ".join(pending_tools[:12])
                        pending_tools.clear()
                    messages.append(
                        ParsedMessage(
                            seq=seq,
                            role=role,
                            content=clean_text,
                            tool_summary=tool_str,
                            model=model,
                            timestamp=ts,
                        )
                    )
                    seq += 1
                    if len(messages) >= 240:
                        break
    except Exception:
        return None

    # Use filename stem as unique key if subagent rollout shares parent session_id
    is_subagent = "_" in path.name and file_tid != path.stem
    canonical_tid = session_id or file_tid
    unique_id = path.stem.replace(".jsonl", "") if is_subagent else canonical_tid
    meta = meta_map.get(canonical_tid, {})

    # Skip tiny subagent/auto-review boilerplate with zero real user prompts
    user_msgs = [m for m in messages if m.role == "user"]
    if not messages and not meta.get("title"):
        return None
    if is_subagent and not user_msgs:
        return None

    stat = path.stat()
    updated = max(last_ts, meta.get("updated_at", 0.0), stat.st_mtime)
    created = first_ts or meta.get("created_at", 0.0) or updated
    final_cwd = cwd or meta.get("cwd", "")
    final_model = model or meta.get("model", "") or "gpt-codex"

    first_user = user_msgs[0].content if user_msgs else meta.get("first_user_message", "")
    if _is_boilerplate(first_user):
        first_user = ""
    title_raw = meta.get("title") or first_user or path.stem
    if title_raw.startswith("The following is the Codex agent history"):
        return None

    title = extract_clean_title(title_raw, "Codex 会话", 96)
    preview, _ = redact_secrets(extract_clean_title(first_user or title, "", 180))

    total_tok = max(total_in + total_out, int(meta.get("tokens_used") or 0))
    if total_in == 0 and total_tok > 0:
        total_in = int(total_tok * 0.78)
        total_out = total_tok - total_in

    return ParsedSession(
        id=f"codex:{unique_id}",
        source="codex",
        source_session_id=canonical_tid,
        title=title,
        preview=preview,
        cwd=final_cwd,
        model=final_model,
        created_at=created,
        updated_at=updated,
        raw_path=str(path),
        input_tokens=total_in,
        output_tokens=total_out,
        cache_read_tokens=total_cache,
        total_tokens=total_tok,
        archived=1 if (is_archived or meta.get("archived")) else 0,
        messages=messages,
    )


def parse_codex_sessions() -> List[ParsedSession]:
    meta_map = _read_codex_metadata()
    sessions_by_id: Dict[str, ParsedSession] = {}
    covered_tids: set[str] = set()

    scan_roots = [
        (CODEX_SESSIONS_DIR, False),
        (CODEX_ARCHIVED_DIR, True),
    ]

    for root, is_arch in scan_roots:
        if not root.exists():
            continue
        for p in root.rglob("*.jsonl*"):
            if not p.is_file():
                continue
            if not (p.name.endswith(".jsonl") or p.name.endswith(".jsonl.zst")):
                continue
            parsed = _parse_single_rollout(p, meta_map, is_arch)
            if parsed:
                covered_tids.add(parsed.source_session_id)
                existing = sessions_by_id.get(parsed.id)
                if not existing or len(parsed.messages) >= len(existing.messages):
                    sessions_by_id[parsed.id] = parsed

    # Include catalog-only Codex / synced ChatGPT entries not backed by a local rollout file
    for tid, m in meta_map.items():
        if tid in covered_tids:
            continue
        title = m.get("title") or ""
        if not title or title.startswith("The following is the Codex agent history"):
            continue
        src = "chatgpt" if m.get("source_kind") == "chatgpt" else "codex"
        ts = m.get("updated_at") or m.get("created_at") or 0.0
        first_msg, _ = redact_secrets(m.get("first_user_message") or title)
        msgs = []
        if first_msg:
            msgs.append(
                ParsedMessage(
                    seq=0,
                    role="user",
                    content=first_msg,
                    timestamp=m.get("created_at") or ts,
                )
            )
        sessions_by_id[f"{src}:{tid}"] = ParsedSession(
            id=f"{src}:{tid}",
            source=src,
            source_session_id=tid,
            title=extract_clean_title(title, "Codex 会话", 96),
            preview=extract_clean_title(first_msg, "", 180),
            cwd=m.get("cwd", ""),
            model=m.get("model") or ("chatgpt-sync" if src == "chatgpt" else "gpt-codex"),
            created_at=m.get("created_at") or ts,
            updated_at=ts,
            raw_path=str(CODEX_DB),
            total_tokens=int(m.get("tokens_used") or 0),
            archived=int(m.get("archived") or 0),
            messages=msgs,
        )

    return list(sessions_by_id.values())
