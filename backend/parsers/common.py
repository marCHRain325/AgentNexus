from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import unquote

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]+")
_NON_ALNUM_RE = re.compile(r"[^\w\u4e00-\u9fff]+")


def tokenize_for_fts(text: str, max_chars: int = 120_000) -> str:
    """Produce FTS5-friendly text with both raw terms and CJK bigrams for accurate Chinese search."""
    if not text:
        return ""
    text = text[:max_chars]
    tokens: list[str] = []
    # Keep ASCII words / identifiers intact
    for chunk in _NON_ALNUM_RE.split(text):
        if not chunk:
            continue
        if _CJK_RE.search(chunk):
            # Split mixed CJK/ASCII pieces
            pos = 0
            for m in _CJK_RE.finditer(chunk):
                if m.start() > pos:
                    tokens.append(chunk[pos : m.start()].lower())
                seg = m.group(0)
                tokens.append(seg)
                n = len(seg)
                if n == 1:
                    tokens.append(seg)
                else:
                    # Emit bigrams (and single chars for 2-char fallback)
                    for i in range(n - 1):
                        tokens.append(seg[i : i + 2])
                    if n <= 6:
                        for ch in seg:
                            tokens.append(ch)
                pos = m.end()
            if pos < len(chunk):
                tokens.append(chunk[pos:].lower())
        else:
            tokens.append(chunk.lower())
    return " ".join(tokens)


def build_fts_query(raw_query: str) -> str:
    """Convert user search text into a safe SQLite FTS5 MATCH expression."""
    raw_query = (raw_query or "").strip()[:200]
    if not raw_query:
        return ""
    parts: list[str] = []
    for chunk in _NON_ALNUM_RE.split(raw_query):
        if not chunk:
            continue
        if len(parts) >= 24:
            break
        if _CJK_RE.search(chunk):
            pos = 0
            for m in _CJK_RE.finditer(chunk):
                if m.start() > pos:
                    ascii_part = chunk[pos : m.start()].lower()
                    if ascii_part:
                        parts.append(f'"{ascii_part}"*')
                seg = m.group(0)
                if len(seg) == 1:
                    parts.append(f'"{seg}"')
                else:
                    bigrams = [f'"{seg[i : i + 2]}"' for i in range(min(len(seg) - 1, 16))]
                    parts.append("(" + " AND ".join(bigrams) + ")")
                pos = m.end()
            if pos < len(chunk):
                tail = chunk[pos:].lower()
                if tail:
                    parts.append(f'"{tail}"*')
        else:
            parts.append(f'"{chunk.lower()}"*')
    return " AND ".join(parts)


def parse_timestamp(val: object) -> float:
    """Parse ISO8601 string or epoch seconds/milliseconds into float epoch seconds."""
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        v = float(val)
        if v > 1e12:
            return v / 1000.0
        return v
    s = str(val).strip()
    if not s:
        return 0.0
    try:
        v = float(s)
        return v / 1000.0 if v > 1e12 else v
    except ValueError:
        pass
    try:
        # Handle trailing Z and fractional seconds with 7 digits (e.g. .8218287+00:00)
        s_clean = s.replace("Z", "+00:00")
        s_clean = re.sub(r"\.(\d{6})\d+", r".\1", s_clean)
        dt = datetime.fromisoformat(s_clean)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return 0.0


def normalize_windows_path(raw: Optional[str]) -> str:
    """Normalize file:/// URI or \\\\?\\ prefix into a clean Windows path."""
    if not raw:
        return ""
    s = str(raw).strip()
    if s.startswith("file:///"):
        s = unquote(s[8:])
    elif s.startswith("\\\\?\\"):
        s = s[4:]
    s = s.replace("/", "\\")
    if len(s) >= 2 and s[1] == ":":
        s = s[0].upper() + s[1:]
    # Strip trailing backslash unless drive root
    if len(s) > 3 and s.endswith("\\"):
        s = s.rstrip("\\")
    return s


def extract_clean_title(text: str, fallback: str = "未命名对话", max_len: int = 72) -> str:
    if not text:
        return fallback
    t = re.sub(r"\s+", " ", text).strip()
    if not t:
        return fallback
    if len(t) > max_len:
        return t[: max_len - 1] + "…"
    return t


def safe_sqlite_readonly_uri(path: Path) -> str:
    """Return a read-only SQLite URI so we never lock external running applications."""
    posix = path.resolve().as_posix()
    return f"file:///{posix}?mode=ro"
