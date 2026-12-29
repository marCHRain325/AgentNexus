from __future__ import annotations

import json
import re
import time
import uuid
from typing import Any, Dict, List, Optional

from backend.config import redact_secrets
from backend.db import db_session

_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_\u4e00-\u9fff]+)\s*\}\}")


def extract_variables(content: str) -> List[str]:
    seen: List[str] = []
    for m in _VAR_RE.finditer(content or ""):
        name = m.group(1)
        if name not in seen:
            seen.append(name)
    return seen


def _serialize(r) -> Dict[str, Any]:
    return {
        "id": r["id"],
        "category": r["category"],
        "title": r["title"],
        "description": r["description"],
        "content": r["content"],
        "tags": json.loads(r["tags_json"] or "[]"),
        "variables": json.loads(r["variables_json"] or "[]"),
        "pinned": bool(r["pinned"]),
        "usage_count": int(r["usage_count"]),
        "created_at": float(r["created_at"]),
        "updated_at": float(r["updated_at"]),
    }


def list_vault_items(category: str = "all", query: str = "", db_path=None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM vault_items ORDER BY pinned DESC, usage_count DESC, updated_at DESC"
        ).fetchall()
        items = [_serialize(r) for r in rows]

    if category and category != "all":
        items = [it for it in items if it["category"] == category]
    if query.strip():
        q = query.strip().lower()
        items = [
            it
            for it in items
            if q in it["title"].lower()
            or q in it["description"].lower()
            or q in it["content"].lower()
            or any(q in t.lower() for t in it["tags"])
        ]
    return items


def upsert_vault_item(data: Dict[str, Any], db_path=None) -> Dict[str, Any]:
    now = time.time()
    vid = data.get("id") or str(uuid.uuid4())
    clean_content, _ = redact_secrets(str(data.get("content") or ""))
    variables = extract_variables(clean_content)
    tags = [str(t).strip() for t in (data.get("tags") or []) if str(t).strip()]

    with db_session(db_path) as conn:
        existing = conn.execute("SELECT * FROM vault_items WHERE id = ?", (vid,)).fetchone()
        created_at = float(existing["created_at"]) if existing else now
        usage_count = int(existing["usage_count"]) if existing else 0
        pinned = int(bool(data.get("pinned", existing["pinned"] if existing else False)))

        conn.execute(
            """
            INSERT INTO vault_items
            (id, category, title, description, content, tags_json, variables_json, pinned, usage_count, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                category = excluded.category,
                title = excluded.title,
                description = excluded.description,
                content = excluded.content,
                tags_json = excluded.tags_json,
                variables_json = excluded.variables_json,
                pinned = excluded.pinned,
                updated_at = excluded.updated_at
            """,
            (
                vid,
                str(data.get("category") or "snippet"),
                str(data.get("title") or "未命名胶囊").strip(),
                str(data.get("description") or "").strip(),
                clean_content,
                json.dumps(tags, ensure_ascii=False),
                json.dumps(variables, ensure_ascii=False),
                pinned,
                usage_count,
                created_at,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM vault_items WHERE id = ?", (vid,)).fetchone()
        return _serialize(row)


def record_vault_use(vid: str, db_path=None) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        conn.execute(
            "UPDATE vault_items SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?",
            (time.time(), vid),
        )
        row = conn.execute("SELECT * FROM vault_items WHERE id = ?", (vid,)).fetchone()
        return _serialize(row) if row else None


def delete_vault_item(vid: str, db_path=None) -> bool:
    with db_session(db_path) as conn:
        cur = conn.execute("DELETE FROM vault_items WHERE id = ?", (vid,))
        return cur.rowcount > 0
