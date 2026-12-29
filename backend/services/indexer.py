from __future__ import annotations

import json
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional

from backend.db import db_session, init_db
from backend.parsers.antigravity import ParsedSession, parse_antigravity_sessions
from backend.parsers.claude import parse_claude_sessions
from backend.parsers.codex import parse_codex_sessions
from backend.parsers.common import build_fts_query, tokenize_for_fts
from backend.parsers.openclaw import parse_openclaw_sessions

_INDEX_LOCK = threading.Lock()
_LAST_SYNC_STATS: Dict[str, Any] = {
    "status": "idle",
    "last_synced_at": 0.0,
    "duration_ms": 0,
    "total_sessions": 0,
    "total_messages": 0,
    "by_source": {},
    "error": "",
}


def get_sync_status() -> Dict[str, Any]:
    return dict(_LAST_SYNC_STATS)


def _upsert_session(conn: sqlite3.Connection, s: ParsedSession) -> None:
    existing = conn.execute(
        "SELECT starred, tags_json FROM sessions WHERE id = ?", (s.id,)
    ).fetchone()
    starred = int(existing["starred"]) if existing else 0
    tags_json = str(existing["tags_json"]) if existing else "[]"

    user_msg_count = sum(1 for m in s.messages if m.role == "user")
    msg_count = len(s.messages)

    conn.execute(
        """
        INSERT INTO sessions (
            id, source, source_session_id, title, preview, cwd, model,
            created_at, updated_at, message_count, user_msg_count,
            input_tokens, output_tokens, cache_read_tokens, total_tokens,
            raw_path, archived, starred, tags_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            source = excluded.source,
            source_session_id = excluded.source_session_id,
            title = excluded.title,
            preview = excluded.preview,
            cwd = excluded.cwd,
            model = excluded.model,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            message_count = excluded.message_count,
            user_msg_count = excluded.user_msg_count,
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            cache_read_tokens = excluded.cache_read_tokens,
            total_tokens = excluded.total_tokens,
            raw_path = excluded.raw_path,
            archived = excluded.archived,
            starred = excluded.starred,
            tags_json = excluded.tags_json
        """,
        (
            s.id,
            s.source,
            s.source_session_id,
            s.title,
            s.preview,
            s.cwd,
            s.model,
            s.created_at,
            s.updated_at,
            msg_count,
            user_msg_count,
            s.input_tokens,
            s.output_tokens,
            s.cache_read_tokens,
            s.total_tokens,
            s.raw_path,
            s.archived,
            starred,
            tags_json,
        ),
    )

    conn.execute("DELETE FROM messages WHERE session_id = ?", (s.id,))
    if s.messages:
        conn.executemany(
            """
            INSERT INTO messages (
                session_id, seq, role, content, thinking, tool_summary,
                model, timestamp, input_tokens, output_tokens, cache_read_tokens
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    s.id,
                    m.seq,
                    m.role,
                    m.content,
                    m.thinking,
                    m.tool_summary,
                    m.model,
                    m.timestamp,
                    m.input_tokens,
                    m.output_tokens,
                    m.cache_read_tokens,
                )
                for m in s.messages
            ],
        )

    # Refresh FTS5 document
    conn.execute("DELETE FROM sessions_fts WHERE session_id = ?", (s.id,))
    body_concat = "\n".join(m.content[:4000] for m in s.messages[:60])
    conn.execute(
        """
        INSERT INTO sessions_fts (session_id, source, title_idx, body_idx, cwd_idx)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            s.id,
            s.source,
            tokenize_for_fts(s.title, 2000),
            tokenize_for_fts(f"{s.preview}\n{body_concat}", 100_000),
            tokenize_for_fts(s.cwd, 1000),
        ),
    )


def run_full_sync(db_path=None) -> Dict[str, Any]:
    global _LAST_SYNC_STATS
    if not _INDEX_LOCK.acquire(blocking=False):
        return get_sync_status()

    t0 = time.perf_counter()
    _LAST_SYNC_STATS["status"] = "syncing"
    _LAST_SYNC_STATS["error"] = ""
    try:
        init_db(db_path)
        all_sessions: List[ParsedSession] = []
        for fn in (
            parse_antigravity_sessions,
            parse_codex_sessions,
            parse_claude_sessions,
            parse_openclaw_sessions,
        ):
            try:
                all_sessions.extend(fn())
            except Exception:
                continue

        by_source: Dict[str, int] = {}
        total_msgs = 0

        with db_session(db_path) as conn:
            for s in all_sessions:
                _upsert_session(conn, s)
                by_source[s.source] = by_source.get(s.source, 0) + 1
                total_msgs += len(s.messages)

        duration_ms = int((time.perf_counter() - t0) * 1000)
        _LAST_SYNC_STATS = {
            "status": "ready",
            "last_synced_at": time.time(),
            "duration_ms": duration_ms,
            "total_sessions": len(all_sessions),
            "total_messages": total_msgs,
            "by_source": by_source,
            "error": "",
        }
        return dict(_LAST_SYNC_STATS)
    except Exception as exc:
        _LAST_SYNC_STATS["status"] = "error"
        _LAST_SYNC_STATS["error"] = str(exc)
        return dict(_LAST_SYNC_STATS)
    finally:
        _INDEX_LOCK.release()


def search_sessions(
    query: str = "",
    source: str = "all",
    cwd_filter: str = "",
    starred_only: bool = False,
    limit: int = 40,
    offset: int = 0,
    db_path=None,
) -> Dict[str, Any]:
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    fts_expr = build_fts_query(query)

    with db_session(db_path) as conn:
        where_clauses: List[str] = []
        params: List[Any] = []

        if source and source != "all":
            where_clauses.append("s.source = ?")
            params.append(source)
        if cwd_filter:
            where_clauses.append("LOWER(s.cwd) LIKE ?")
            params.append(f"%{cwd_filter.lower()}%")
        if starred_only:
            where_clauses.append("s.starred = 1")

        where_sql = (" AND " + " AND ".join(where_clauses)) if where_clauses else ""

        if fts_expr:
            count_sql = f"""
                SELECT COUNT(*)
                FROM sessions_fts f
                JOIN sessions s ON s.id = f.session_id
                WHERE sessions_fts MATCH ? {where_sql}
            """
            total = conn.execute(count_sql, [fts_expr, *params]).fetchone()[0]

            sql = f"""
                SELECT s.*, bm25(sessions_fts, 10.0, 2.0, 1.0) AS rank
                FROM sessions_fts f
                JOIN sessions s ON s.id = f.session_id
                WHERE sessions_fts MATCH ? {where_sql}
                ORDER BY rank ASC, s.updated_at DESC
                LIMIT ? OFFSET ?
            """
            rows = conn.execute(sql, [fts_expr, *params, limit, offset]).fetchall()
        else:
            w = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
            total = conn.execute(f"SELECT COUNT(*) FROM sessions s {w}", params).fetchone()[0]
            sql = f"""
                SELECT s.*
                FROM sessions s
                {w}
                ORDER BY s.updated_at DESC
                LIMIT ? OFFSET ?
            """
            rows = conn.execute(sql, [*params, limit, offset]).fetchall()

        items = [_serialize_session_row(r) for r in rows]

        # Extract context snippet around matched keyword when querying
        if query.strip() and items:
            q_lower = query.strip().lower()
            sids = [it["id"] for it in items]
            placeholders = ",".join("?" for _ in sids)
            msg_rows = conn.execute(
                f"SELECT session_id, content FROM messages WHERE session_id IN ({placeholders}) ORDER BY seq ASC",
                sids,
            ).fetchall()
            snippet_map: Dict[str, str] = {}
            for mr in msg_rows:
                sid = mr["session_id"]
                if sid in snippet_map:
                    continue
                content = str(mr["content"] or "")
                idx = content.lower().find(q_lower)
                if idx != -1:
                    start = max(0, idx - 45)
                    end = min(len(content), idx + len(q_lower) + 110)
                    prefix = "…" if start > 0 else ""
                    suffix = "…" if end < len(content) else ""
                    snippet_map[sid] = prefix + content[start:end].replace("\n", " ") + suffix
            for it in items:
                if it["id"] in snippet_map:
                    it["match_snippet"] = snippet_map[it["id"]]

        return {
            "total": int(total),
            "items": items,
            "query": query,
            "source": source,
        }


def get_session_detail(session_id: str, db_path=None) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not row:
            return None
        msg_rows = conn.execute(
            "SELECT * FROM messages WHERE session_id = ? ORDER BY seq ASC",
            (session_id,),
        ).fetchall()
        detail = _serialize_session_row(row)
        detail["messages"] = [
            {
                "id": m["id"],
                "seq": m["seq"],
                "role": m["role"],
                "content": m["content"],
                "thinking": m["thinking"],
                "tool_summary": m["tool_summary"],
                "model": m["model"],
                "timestamp": m["timestamp"],
                "input_tokens": m["input_tokens"],
                "output_tokens": m["output_tokens"],
                "cache_read_tokens": m["cache_read_tokens"],
            }
            for m in msg_rows
        ]
        return detail


def update_session_meta(
    session_id: str,
    starred: Optional[bool] = None,
    tags: Optional[List[str]] = None,
    db_path=None,
) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not row:
            return None
        new_star = int(starred) if starred is not None else int(row["starred"])
        new_tags = (
            json.dumps([t.strip() for t in tags if t.strip()], ensure_ascii=False)
            if tags is not None
            else str(row["tags_json"])
        )
        conn.execute(
            "UPDATE sessions SET starred = ?, tags_json = ? WHERE id = ?",
            (new_star, new_tags, session_id),
        )
        updated = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        return _serialize_session_row(updated)


def _serialize_session_row(r: sqlite3.Row) -> Dict[str, Any]:
    try:
        tags = json.loads(r["tags_json"] or "[]")
    except Exception:
        tags = []
    return {
        "id": r["id"],
        "source": r["source"],
        "source_session_id": r["source_session_id"],
        "title": r["title"],
        "preview": r["preview"],
        "cwd": r["cwd"],
        "model": r["model"],
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
        "message_count": r["message_count"],
        "user_msg_count": r["user_msg_count"],
        "input_tokens": r["input_tokens"],
        "output_tokens": r["output_tokens"],
        "cache_read_tokens": r["cache_read_tokens"],
        "total_tokens": r["total_tokens"],
        "raw_path": r["raw_path"],
        "archived": bool(r["archived"]),
        "starred": bool(r["starred"]),
        "tags": tags,
        "match_snippet": "",
    }
