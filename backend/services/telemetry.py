from __future__ import annotations

import time
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from backend.db import db_session


def get_telemetry_overview(db_path=None) -> Dict[str, Any]:
    now = time.time()
    today = datetime.now().date()
    start_365 = today - timedelta(days=364)

    with db_session(db_path) as conn:
        sessions = conn.execute(
            """
            SELECT id, source, title, cwd, model, created_at, updated_at,
                   message_count, user_msg_count, input_tokens, output_tokens,
                   cache_read_tokens, total_tokens
            FROM sessions
            """
        ).fetchall()

        quotas = _fetch_quotas(conn, now)

    total_sessions = len(sessions)
    total_messages = 0
    total_tokens = 0
    total_input = 0
    total_output = 0
    total_cache = 0

    by_source: Dict[str, Dict[str, Any]] = {}
    by_model: Counter[str] = Counter()
    by_hour = [0] * 24
    daily_counts: Dict[str, int] = defaultdict(int)
    daily_tokens: Dict[str, int] = defaultdict(int)
    top_cwds: Counter[str] = Counter()

    for s in sessions:
        src = s["source"]
        msg_c = int(s["message_count"] or 0)
        in_t = int(s["input_tokens"] or 0)
        out_t = int(s["output_tokens"] or 0)
        cache_t = int(s["cache_read_tokens"] or 0)
        tot_t = int(s["total_tokens"] or (in_t + out_t))

        total_messages += msg_c
        total_tokens += tot_t
        total_input += in_t
        total_output += out_t
        total_cache += cache_t

        entry = by_source.setdefault(
            src, {"source": src, "sessions": 0, "messages": 0, "tokens": 0}
        )
        entry["sessions"] += 1
        entry["messages"] += msg_c
        entry["tokens"] += tot_t

        if s["model"]:
            by_model[s["model"]] += 1

        if s["cwd"]:
            name = s["cwd"].rstrip("\\").split("\\")[-1] or s["cwd"]
            top_cwds[name] += 1

        ts = float(s["updated_at"] or s["created_at"] or 0.0)
        if ts > 0:
            dt = datetime.fromtimestamp(ts)
            by_hour[dt.hour] += 1
            day_str = dt.strftime("%Y-%m-%d")
            daily_counts[day_str] += 1
            daily_tokens[day_str] += tot_t

    # Build 180-day compact heatmap (cleanly fits desktop viewport without squishing)
    heatmap: List[Dict[str, Any]] = []
    start_180 = today - timedelta(days=181)
    active_days = 0
    cur_streak = 0
    max_streak = 0
    running_streak = 0

    for i in range(182):
        d = start_180 + timedelta(days=i)
        ds = d.strftime("%Y-%m-%d")
        c = daily_counts.get(ds, 0)
        if c > 0:
            active_days += 1
            running_streak += 1
            max_streak = max(max_streak, running_streak)
        else:
            running_streak = 0
        level = 0
        if c >= 1:
            level = 1
        if c >= 3:
            level = 2
        if c >= 6:
            level = 3
        if c >= 10:
            level = 4
        heatmap.append(
            {
                "date": ds,
                "count": c,
                "tokens": daily_tokens.get(ds, 0),
                "level": level,
                "weekday": d.weekday(),
            }
        )

    # Current streak ending today or yesterday
    d_ptr = today
    if daily_counts.get(d_ptr.strftime("%Y-%m-%d"), 0) == 0:
        d_ptr = today - timedelta(days=1)
    while daily_counts.get(d_ptr.strftime("%Y-%m-%d"), 0) > 0:
        cur_streak += 1
        d_ptr -= timedelta(days=1)

    # Last 30 days trend
    trend_30d: List[Dict[str, Any]] = []
    for i in range(29, -1, -1):
        d = today - timedelta(days=i)
        ds = d.strftime("%Y-%m-%d")
        trend_30d.append(
            {
                "date": ds[5:],
                "full_date": ds,
                "sessions": daily_counts.get(ds, 0),
                "tokens": daily_tokens.get(ds, 0),
            }
        )

    cache_hit_rate = 0.0
    if total_cache > 0:
        # Codex cached_input_tokens is a subset of input_tokens; cap gracefully at 99.9%
        denom = total_input if total_input >= total_cache else (total_input + total_cache)
        cache_hit_rate = round(min(99.9, (total_cache / max(1, denom)) * 100.0), 1)

    # Recommend optimal full-quota window right now
    recommended = max(quotas, key=lambda q: (q["effective_remaining_pct"], -q["sort_order"])) if quotas else None

    return {
        "summary": {
            "total_sessions": total_sessions,
            "total_messages": total_messages,
            "total_tokens": total_tokens,
            "total_input_tokens": total_input,
            "total_output_tokens": total_output,
            "total_cache_read_tokens": total_cache,
            "cache_hit_rate": cache_hit_rate,
            "active_days_180d": active_days,
            "current_streak": cur_streak,
            "max_streak": max_streak,
        },
        "by_source": sorted(by_source.values(), key=lambda x: -x["sessions"]),
        "top_models": [{"model": m, "count": c} for m, c in by_model.most_common(8)],
        "top_projects": [{"name": k, "count": v} for k, v in top_cwds.most_common(8)],
        "hourly_activity": [{"hour": h, "count": by_hour[h]} for h in range(24)],
        "heatmap": heatmap,
        "trend_30d": trend_30d,
        "quotas": quotas,
        "recommended_quota": recommended,
    }


def _fetch_quotas(conn, now: float) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM quota_windows ORDER BY sort_order ASC, name ASC"
    ).fetchall()
    out: List[Dict[str, Any]] = []
    for r in rows:
        reset_at = float(r["reset_at"] or 0.0)
        rem_pct = float(r["remaining_pct"])
        seconds_left = max(0, int(reset_at - now)) if reset_at > 0 else 0
        is_refreshed = reset_at > 0 and reset_at <= now
        effective_pct = 100.0 if is_refreshed else rem_pct
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "provider": r["provider"],
                "color": r["color"],
                "window_hours": float(r["window_hours"]),
                "remaining_pct": rem_pct,
                "effective_remaining_pct": effective_pct,
                "weekly_pct": float(r["weekly_pct"]),
                "reset_at": reset_at,
                "seconds_left": seconds_left,
                "is_refreshed": is_refreshed,
                "notes": r["notes"],
                "sort_order": int(r["sort_order"]),
                "updated_at": float(r["updated_at"]),
            }
        )
    return out


def list_quotas(db_path=None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        return _fetch_quotas(conn, time.time())


def upsert_quota(data: Dict[str, Any], db_path=None) -> Dict[str, Any]:
    now = time.time()
    qid = data.get("id") or f"q-{uuid.uuid4().hex[:8]}"
    with db_session(db_path) as conn:
        existing = conn.execute("SELECT * FROM quota_windows WHERE id = ?", (qid,)).fetchone()
        name = data.get("name") or (existing["name"] if existing else "自定义模型额度")
        provider = data.get("provider") or (existing["provider"] if existing else "Custom")
        color = data.get("color") or (existing["color"] if existing else "#38BDF8")
        window_hours = float(data.get("window_hours", existing["window_hours"] if existing else 5.0))
        remaining_pct = max(
            0.0,
            min(100.0, float(data.get("remaining_pct", existing["remaining_pct"] if existing else 100.0))),
        )
        weekly_pct = max(
            0.0,
            min(100.0, float(data.get("weekly_pct", existing["weekly_pct"] if existing else 100.0))),
        )
        notes = data.get("notes") if data.get("notes") is not None else (existing["notes"] if existing else "")
        sort_order = int(data.get("sort_order", existing["sort_order"] if existing else 10))

        # Handle reset_in_minutes or explicit reset_at
        if "reset_in_minutes" in data and data["reset_in_minutes"] is not None:
            mins = float(data["reset_in_minutes"])
            reset_at = (now + mins * 60.0) if mins > 0 else 0.0
        elif "reset_at" in data and data["reset_at"] is not None:
            reset_at = float(data["reset_at"])
        else:
            reset_at = float(existing["reset_at"]) if existing else 0.0

        conn.execute(
            """
            INSERT INTO quota_windows
            (id, name, provider, color, window_hours, remaining_pct, weekly_pct, reset_at, notes, sort_order, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                provider = excluded.provider,
                color = excluded.color,
                window_hours = excluded.window_hours,
                remaining_pct = excluded.remaining_pct,
                weekly_pct = excluded.weekly_pct,
                reset_at = excluded.reset_at,
                notes = excluded.notes,
                sort_order = excluded.sort_order,
                updated_at = excluded.updated_at
            """,
            (qid, name, provider, color, window_hours, remaining_pct, weekly_pct, reset_at, notes, sort_order, now),
        )
        all_q = _fetch_quotas(conn, now)
        return next(q for q in all_q if q["id"] == qid)


def delete_quota(qid: str, db_path=None) -> bool:
    with db_session(db_path) as conn:
        cur = conn.execute("DELETE FROM quota_windows WHERE id = ?", (qid,))
        return cur.rowcount > 0
