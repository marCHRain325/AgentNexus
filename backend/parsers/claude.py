from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

from backend.config import CLAUDE_HISTORY, CLAUDE_PROJECTS_DIR, redact_secrets
from backend.parsers.antigravity import ParsedMessage, ParsedSession
from backend.parsers.common import (
    extract_clean_title,
    normalize_windows_path,
    parse_timestamp,
)

_CLAUDE_NOISE_TAGS = (
    "<local-command-caveat>",
    "<command-name>",
    "<local-command-stdout>",
    "<system-reminder>",
)


def _extract_claude_text(content: Any) -> tuple[str, str, List[str]]:
    """Return (text, thinking, tool_names)."""
    if isinstance(content, str):
        return content.strip(), "", []
    if isinstance(content, list):
        texts: List[str] = []
        thinkings: List[str] = []
        tools: List[str] = []
        for block in content:
            if isinstance(block, str):
                if block.strip():
                    texts.append(block.strip())
            elif isinstance(block, dict):
                btype = block.get("type")
                if btype == "text" and block.get("text"):
                    texts.append(str(block["text"]).strip())
                elif btype == "thinking" and block.get("thinking"):
                    thinkings.append(str(block["thinking"]).strip())
                elif btype == "tool_use" and block.get("name"):
                    tools.append(str(block["name"]))
                elif "thinking" in block and isinstance(block["thinking"], str):
                    thinkings.append(block["thinking"].strip())
                elif "text" in block and isinstance(block["text"], str):
                    texts.append(block["text"].strip())
        return "\n".join(texts).strip(), "\n".join(thinkings).strip(), tools
    return "", "", []


def _is_claude_noise(text: str) -> bool:
    s = text.strip()
    if not s:
        return True
    if s in {"/model", "/login", "/clear", "/help", "/status", "."}:
        return True
    for tag in _CLAUDE_NOISE_TAGS:
        if s.startswith(tag):
            return True
    return False


def _parse_claude_jsonl(path: Path) -> ParsedSession | None:
    session_id = path.stem
    ai_title = ""
    last_prompt = ""
    cwd = ""
    model = ""
    first_ts = 0.0
    last_ts = 0.0
    total_in = 0
    total_out = 0
    total_cache = 0
    messages: List[ParsedMessage] = []
    seq = 0

    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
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

                if obj.get("cwd") and not cwd:
                    cwd = normalize_windows_path(obj.get("cwd"))
                if obj.get("sessionId"):
                    session_id = str(obj["sessionId"])

                t = obj.get("type")
                if t == "ai-title" and obj.get("aiTitle"):
                    ai_title = str(obj["aiTitle"]).strip()
                elif t == "last-prompt" and obj.get("lastPrompt"):
                    last_prompt = str(obj["lastPrompt"]).strip()
                elif t in ("user", "assistant"):
                    msg_obj = obj.get("message")
                    if not isinstance(msg_obj, dict):
                        continue
                    if msg_obj.get("model"):
                        model = str(msg_obj["model"])
                    usage = msg_obj.get("usage")
                    in_tok = out_tok = cache_tok = 0
                    if isinstance(usage, dict):
                        in_tok = int(usage.get("input_tokens") or 0)
                        out_tok = int(usage.get("output_tokens") or 0)
                        cache_tok = int(usage.get("cache_read_input_tokens") or 0)
                        total_in += in_tok
                        total_out += out_tok
                        total_cache += cache_tok

                    text, thinking, tools = _extract_claude_text(msg_obj.get("content"))
                    if t == "user" and _is_claude_noise(text):
                        continue
                    if not text and not tools:
                        continue
                    clean_text, _ = redact_secrets(text[:24_000])
                    clean_thinking, _ = redact_secrets(thinking[:1200])
                    tool_str = ", ".join(tools[:12])
                    messages.append(
                        ParsedMessage(
                            seq=seq,
                            role="user" if t == "user" else "assistant",
                            content=clean_text or f"[调用工具] {tool_str}",
                            thinking=clean_thinking,
                            tool_summary=tool_str,
                            model=model,
                            timestamp=ts,
                            input_tokens=in_tok,
                            output_tokens=out_tok,
                            cache_read_tokens=cache_tok,
                        )
                    )
                    seq += 1
    except OSError:
        return None

    if not messages and not ai_title and not last_prompt:
        return None

    stat = path.stat()
    updated = max(last_ts, stat.st_mtime)
    created = first_ts or updated
    first_user = next((m.content for m in messages if m.role == "user"), last_prompt)
    title = extract_clean_title(ai_title or first_user or last_prompt, "Claude Code 会话", 96)
    preview, _ = redact_secrets(extract_clean_title(first_user or title, "", 180))

    return ParsedSession(
        id=f"claude:{session_id}",
        source="claude",
        source_session_id=session_id,
        title=title,
        preview=preview,
        cwd=cwd,
        model=model or "claude",
        created_at=created,
        updated_at=updated,
        raw_path=str(path),
        input_tokens=total_in,
        output_tokens=total_out,
        cache_read_tokens=total_cache,
        total_tokens=total_in + total_out,
        messages=messages,
    )


def parse_claude_sessions() -> List[ParsedSession]:
    sessions: Dict[str, ParsedSession] = {}
    covered_projects_days: set[tuple[str, str]] = set()

    if CLAUDE_PROJECTS_DIR.exists():
        for p in CLAUDE_PROJECTS_DIR.rglob("*.jsonl"):
            if not p.is_file():
                continue
            parsed = _parse_claude_jsonl(p)
            if parsed:
                sessions[parsed.id] = parsed
                if parsed.cwd and parsed.updated_at:
                    day = datetime.fromtimestamp(parsed.updated_at).strftime("%Y-%m-%d")
                    covered_projects_days.add((parsed.cwd.lower(), day))

    # Supplement from history.jsonl for projects without full jsonl logs
    if CLAUDE_HISTORY.exists():
        grouped: Dict[tuple[str, str], List[dict[str, Any]]] = defaultdict(list)
        try:
            with open(CLAUDE_HISTORY, "r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    display = str(obj.get("display") or obj.get("prompt") or "").strip()
                    if _is_claude_noise(display):
                        continue
                    proj = normalize_windows_path(obj.get("project") or "")
                    ts = parse_timestamp(obj.get("timestamp"))
                    day = datetime.fromtimestamp(ts).strftime("%Y-%m-%d") if ts else "unknown"
                    if (proj.lower(), day) in covered_projects_days:
                        continue
                    grouped[(proj, day)].append({"text": display, "ts": ts})
        except OSError:
            pass

        for (proj, day), items in grouped.items():
            if not items:
                continue
            items.sort(key=lambda x: x["ts"])
            first_ts = items[0]["ts"]
            last_ts = items[-1]["ts"]
            msgs = [
                ParsedMessage(
                    seq=idx,
                    role="user",
                    content=redact_secrets(it["text"])[0],
                    timestamp=it["ts"],
                )
                for idx, it in enumerate(items)
            ]
            sid = f"hist-{abs(hash((proj, day))) % 10_000_000}"
            title = extract_clean_title(msgs[0].content, f"Claude 历史 ({day})", 96)
            sessions[f"claude:{sid}"] = ParsedSession(
                id=f"claude:{sid}",
                source="claude",
                source_session_id=sid,
                title=title,
                preview=extract_clean_title(msgs[0].content, "", 180),
                cwd=proj,
                model="claude-code",
                created_at=first_ts,
                updated_at=last_ts,
                raw_path=str(CLAUDE_HISTORY),
                messages=msgs,
            )

    return list(sessions.values())
