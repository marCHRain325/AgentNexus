from __future__ import annotations

import time
from pathlib import Path
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from backend.config import redact_secrets
from backend.db import db_session, init_db
from backend.parsers.antigravity import ParsedMessage, ParsedSession
from backend.parsers.common import (
    build_fts_query,
    normalize_windows_path,
    parse_timestamp,
    tokenize_for_fts,
)
from backend.services import skills as skills_svc
from backend.services.doctor import clean_safe_cache
from backend.services.handoff import generate_handoff_capsule
from backend.services.indexer import (
    _upsert_session,
    get_session_detail,
    search_sessions,
    update_session_meta,
)
from backend.services.telemetry import delete_quota, get_telemetry_overview, upsert_quota
from backend.services.vault import (
    delete_vault_item,
    extract_variables,
    list_vault_items,
    record_vault_use,
    upsert_vault_item,
)


def _fake_token(prefix: str, body: str) -> str:
    """Assemble synthetic credential fixtures dynamically to avoid false-positive secret scanners."""
    return prefix + body


def test_secret_redaction():
    sample = " ".join(
        [
            "OPENAI_API_KEY=" + _fake_token("sk-proj-", "1234567890abcdefghijklmnop"),
            "gh=" + _fake_token("ghp_", "1234567890abcdefghij123456"),
            "g=" + _fake_token("AIza", "SyDummyKeyValue1234567890abcdefghi"),
            "Authorization: Bearer " + "abcdef1234567890xyz9876",
            "password=" + "MySuperSecretPass12345",
        ]
    )
    cleaned, count = redact_secrets(sample)
    assert count >= 5
    assert "1234567890abcdefghijklmnop" not in cleaned
    assert "1234567890abcdefghij123456" not in cleaned
    assert "SyDummyKeyValue" not in cleaned
    assert "MySuperSecretPass12345" not in cleaned
    assert "[REDACTED_SECRET]" in cleaned


def test_fts_chinese_and_english_tokenization():
    tokens = tokenize_for_fts("深度学习模型部署指南 PyTorch FastAPI 性能优化")
    assert "深度" in tokens
    assert "部署" in tokens
    assert "pytorch" in tokens
    assert "fastapi" in tokens

    expr = build_fts_query("深度学习 部署")
    assert '"深度"' in expr and '"部署"' in expr


def test_path_and_timestamp_normalization():
    assert normalize_windows_path("file:///c%3A/workspace/demo-app") == r"C:\workspace\demo-app"
    assert normalize_windows_path(r"\\?\C:\workspace\web-demo\\") == r"C:\workspace\web-demo"
    assert parse_timestamp("2026-12-29T07:13:55.8218287+00:00") > 1_700_000_000
    assert parse_timestamp(1798528184546) == pytest.approx(1798528184.546)


def test_isolated_db_fts_and_handoff(tmp_path: Path):
    db_file = tmp_path / "test_nexus.db"
    init_db(db_file)

    now = time.time()
    fake_secret = _fake_token("sk-proj-", "secret1234567890abcdef1234")
    s1 = ParsedSession(
        id="codex:test-1",
        source="codex",
        source_session_id="test-1",
        title="自动化文档同步工具优化",
        preview="解决异步抓取任务的超时重连问题",
        cwd=str(tmp_path),
        model="gpt-codex",
        created_at=now - 120,
        updated_at=now - 60,
        raw_path="mock.jsonl",
        input_tokens=1000,
        output_tokens=500,
        cache_read_tokens=400,
        total_tokens=1500,
        messages=[
            ParsedMessage(
                seq=0,
                role="user",
                content=f"帮我修复自动化同步工具的断线重连问题，token={fake_secret}",
                timestamp=now - 120,
            ),
            ParsedMessage(
                seq=1,
                role="assistant",
                content="已经加入了指数退避重连逻辑并通过本地测试。",
                tool_summary="edit_file, run_command",
                timestamp=now - 60,
            ),
        ],
    )

    with db_session(db_file) as conn:
        _upsert_session(conn, s1)

    res = search_sessions(query="自动化同步", db_path=db_file)
    assert res["total"] == 1
    assert res["items"][0]["id"] == "codex:test-1"

    updated = update_session_meta("codex:test-1", starred=True, tags=["开源"], db_path=db_file)
    assert updated and updated["starred"] is True
    assert updated["tags"] == ["开源"]

    detail = get_session_detail("codex:test-1", db_path=db_file)
    assert detail and len(detail["messages"]) == 2

    cap = generate_handoff_capsule(["codex:test-1"], mode="balanced", db_path=db_file)
    assert cap["sessions_included"] == 1
    assert cap["redacted_count"] >= 1
    assert "secret1234567890abcdef1234" not in cap["markdown"]
    assert "自动化文档同步工具优化" in cap["markdown"]
    # Without a .git directory in tmp_path, section headings must remain strictly sequential
    assert "## 一、任务与环境概览" in cap["markdown"]
    assert "## 二、工作目录顶层结构" in cap["markdown"]
    assert "## 三、历史关键决策与上下文轨迹" in cap["markdown"]
    assert "## 四、接手指令" in cap["markdown"]


def test_sandboxed_skill_sync_diff_and_rollback(tmp_path: Path):
    db_file = tmp_path / "skill_test.db"
    init_db(db_file)

    claude_dir = tmp_path / "claude_skills"
    codex_dir = tmp_path / "codex_skills"
    backups_dir = tmp_path / "backups"
    (claude_dir / "demo-skill").mkdir(parents=True)
    (codex_dir / "demo-skill").mkdir(parents=True)

    (claude_dir / "demo-skill" / "SKILL.md").write_text(
        "---\nname: demo-skill\ndescription: Version A\n---\n# Body A\n", encoding="utf-8"
    )
    (codex_dir / "demo-skill" / "SKILL.md").write_text(
        "---\nname: demo-skill\ndescription: Version B\n---\n# Body B\n", encoding="utf-8"
    )

    fake_targets = {
        "claude": {"id": "claude", "name": "Claude", "path": claude_dir, "color": "#F59E0B", "writable": True},
        "codex": {"id": "codex", "name": "Codex", "path": codex_dir, "color": "#10B981", "writable": True},
    }

    with mock.patch.object(skills_svc, "SKILL_TARGETS", fake_targets), mock.patch.object(
        skills_svc, "BACKUPS_DIR", backups_dir
    ):
        diff = skills_svc.diff_skill("demo-skill", "claude", "codex")
        assert diff["identical"] is False
        assert "-# Body A" in diff["diff"] or "+# Body B" in diff["diff"]

        sync_res = skills_svc.sync_skill("demo-skill", "claude", ["codex"], db_path=db_file)
        assert len(sync_res["synced"]) == 1
        backup_id = sync_res["synced"][0]["backup_id"]
        assert backup_id is not None

        diff_after = skills_svc.diff_skill("demo-skill", "claude", "codex")
        assert diff_after["identical"] is True

        # Rollback must restore Version B in codex
        rb = skills_svc.rollback_skill_backup(backup_id, db_path=db_file)
        assert rb["restored"] is True
        restored_text = (codex_dir / "demo-skill" / "SKILL.md").read_text(encoding="utf-8")
        assert "Body B" in restored_text


def test_quota_and_vault_crud(tmp_path: Path):
    db_file = tmp_path / "qv.db"
    init_db(db_file)

    q = upsert_quota(
        {"name": "测试 5h 窗口", "provider": "Test", "remaining_pct": 65, "reset_in_minutes": 120},
        db_path=db_file,
    )
    assert q["remaining_pct"] == 65
    assert q["seconds_left"] > 7000
    assert delete_quota(q["id"], db_path=db_file) is True

    tel = get_telemetry_overview(db_path=db_file)
    assert len(tel["quotas"]) >= 4

    assert extract_variables("Hello {{name}}, work in {{path}} and {{name}}") == ["name", "path"]
    fake_ant = _fake_token("sk-ant-", "secretvalue1234567890abcdef")
    v = upsert_vault_item(
        {
            "category": "engineering",
            "title": "测试胶囊",
            "description": "desc",
            "content": f"项目：{{{{proj}}}}，包含 {fake_ant}",
            "tags": ["测试"],
            "pinned": True,
        },
        db_path=db_file,
    )
    assert v["variables"] == ["proj"]
    assert "secretvalue1234567890abcdef" not in v["content"]
    v2 = record_vault_use(v["id"], db_path=db_file)
    assert v2 and v2["usage_count"] == 1
    assert len(list_vault_items(category="engineering", query="测试", db_path=db_file)) >= 1
    assert delete_vault_item(v["id"], db_path=db_file) is True


def test_doctor_refuses_protected_core_data():
    with pytest.raises(PermissionError):
        clean_safe_cache("agy_brain")
    with pytest.raises(PermissionError):
        clean_safe_cache("codex_sessions")


def test_fastapi_endpoints_smoke():
    from backend.app import app

    client = TestClient(app)
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True

    assert client.get("/api/sessions?limit=5").status_code == 200
    assert client.get("/api/skills").status_code == 200
    assert client.get("/api/projects").status_code == 200
    assert client.get("/api/telemetry").status_code == 200
    assert client.get("/api/vault").status_code == 200
    assert client.get("/api/doctor/health").status_code == 200
    assert client.get("/api/doctor/storage").status_code == 200
    assert client.post("/api/doctor/clean/agy_brain").status_code == 403
