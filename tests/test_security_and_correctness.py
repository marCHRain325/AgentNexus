"""Security hardening, adversarial input, and correctness stress tests."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from unittest import mock

import pytest
import zstandard as zstd
from fastapi.testclient import TestClient

from backend.app import app
from backend.db import db_session, init_db
from backend.parsers import antigravity as agy_parser
from backend.parsers import claude as claude_parser
from backend.parsers import codex as codex_parser
from backend.parsers import openclaw as openclaw_parser
from backend.parsers.antigravity import ParsedMessage, ParsedSession
from backend.services import projects as projects_svc
from backend.services import skills as skills_svc
from backend.services.handoff import generate_handoff_capsule
from backend.services.indexer import _upsert_session, search_sessions


# ==================== 1. HTTP Security & CSRF / DNS Rebinding ====================

def test_dns_rebinding_host_blocked():
    client = TestClient(app)
    res = client.get("/api/health", headers={"Host": "evil.attacker.com:18420"})
    assert res.status_code == 403


def test_cross_origin_csrf_write_blocked():
    client = TestClient(app)
    evil_headers = {"Origin": "https://evil.example.com"}

    r1 = client.post(
        "/api/skills/sync",
        json={"folder_name": "demo", "source_agent": "claude", "target_agents": ["codex"]},
        headers=evil_headers,
    )
    assert r1.status_code == 403

    r2 = client.post(
        "/api/projects/open",
        json={"path": "C:\\", "action": "explorer"},
        headers={"Referer": "https://phishing.site/attack.html"},
    )
    assert r2.status_code == 403

    r3 = client.post("/api/doctor/clean/agy_cache", headers=evil_headers)
    assert r3.status_code == 403


def test_security_headers_present():
    client = TestClient(app)
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "DENY"
    assert res.headers.get("referrer-policy") == "no-referrer"


# ==================== 2. Path Traversal, Symlink & Injection Defenses ====================

@pytest.mark.parametrize(
    "bad_name",
    [
        "../evil",
        "..\\evil",
        "foo/bar",
        "foo\\bar",
        "a..b",
        "CON",
        "nul.txt",
        "COM1",
        ".hidden",
        "a" * 100,
        "",
    ],
)
def test_skill_name_validation_rejects_malicious_names(bad_name: str):
    with pytest.raises(ValueError):
        skills_svc._validate_skill_name(bad_name)


def test_custom_skill_sync_blocks_arbitrary_path(tmp_path: Path):
    evil_dir = tmp_path / "untrusted_dir"
    evil_dir.mkdir()
    (evil_dir / "SKILL.md").write_text("---\nname: evil\n---\n# Hack", encoding="utf-8")

    with pytest.raises(PermissionError):
        skills_svc.sync_skill(
            folder_name="evil",
            source_agent="project:evil",
            target_agents=["codex"],
            source_custom_path=str(evil_dir),
            db_path=tmp_path / "db.sqlite",
        )


@pytest.mark.parametrize(
    "bad_url",
    [
        "file:///etc/passwd",
        "http://github.com/owner/repo",
        "https://evil.com/owner/repo",
        "--upload-pack=calc.exe",
        "https://github.com/owner/repo --config core.sshCommand=calc",
        "https://github.com/owner/repo/tree/main/extra",
    ],
)
def test_github_import_rejects_unsafe_urls(bad_url: str):
    with pytest.raises(ValueError):
        skills_svc.import_skills_from_github(bad_url, ["codex"])


def test_rollback_rejects_tampered_out_of_bounds_db_paths(tmp_path: Path):
    db_file = tmp_path / "tampered.db"
    init_db(db_file)
    outside_backup = tmp_path / "outside_backup"
    outside_target = tmp_path / "outside_target"
    outside_backup.mkdir()
    (outside_backup / "SKILL.md").write_text("tampered", encoding="utf-8")

    with db_session(db_file) as conn:
        conn.execute(
            """
            INSERT INTO skill_backups (id, skill_name, target_agent, target_path, backup_path, action, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            ("bad1", "demo", "codex", str(outside_target), str(outside_backup), "edit", time.time()),
        )

    with pytest.raises(PermissionError):
        skills_svc.rollback_skill_backup("bad1", db_path=db_file)


def test_save_skill_rejects_oversized_payload(tmp_path: Path):
    fake_targets = {
        "codex": {"id": "codex", "name": "Codex", "path": tmp_path / "skills", "color": "#10B981", "writable": True}
    }
    with mock.patch.object(skills_svc, "SKILL_TARGETS", fake_targets):
        with pytest.raises(ValueError):
            skills_svc.save_skill_content("codex", "huge-skill", "A" * (1024 * 1024 + 10), db_path=tmp_path / "d.db")


def test_open_project_blocks_unc_and_prevents_shell_injection(tmp_path: Path):
    # 1. UNC network paths must be refused
    with pytest.raises(PermissionError):
        projects_svc.open_project_target(r"\\attacker-host\share\folder", "explorer")

    # 2. Folder containing single quotes & semicolons must NEVER be interpolated into PowerShell -Command
    tricky_dir = tmp_path / "O'Reilly; calc.exe #"
    tricky_dir.mkdir()
    with mock.patch.object(projects_svc.shutil, "which", return_value=None), mock.patch.object(
        projects_svc.subprocess, "Popen"
    ) as mock_popen:
        res = projects_svc.open_project_target(str(tricky_dir), "terminal")
        assert res["ok"] is True
        args, kwargs = mock_popen.call_args
        cmd_list = args[0]
        assert cmd_list == ["powershell.exe", "-NoExit"]
        assert kwargs.get("cwd") == str(tricky_dir.resolve())
        assert kwargs.get("shell") is False


def test_doctor_rejects_unknown_and_traversal_target_ids():
    client = TestClient(app)
    for bad_id in ("agy_brain", "codex_sessions", "codex_sqlite", "ollama_models"):
        assert client.post(f"/api/doctor/clean/{bad_id}").status_code == 403
    assert client.post("/api/doctor/clean/nonexistent_id").status_code == 400


# ==================== 3. SQLite FTS5 Adversarial Query & Multi-Session Correctness ====================

def test_fts_adversarial_queries_and_multi_session_handoff(tmp_path: Path):
    db_file = tmp_path / "fts_stress.db"
    init_db(db_file)
    now = time.time()

    sessions = [
        ParsedSession(
            id="antigravity:s1",
            source="antigravity",
            source_session_id="s1",
            title="分布式缓存架构设计",
            preview="Redis 集群与本地 LRU 缓存协同",
            cwd=str(tmp_path),
            model="gemini-neon",
            created_at=now - 500,
            updated_at=now - 400,
            raw_path="a.jsonl",
            input_tokens=5000,
            output_tokens=1200,
            cache_read_tokens=3000,
            total_tokens=6200,
            messages=[
                ParsedMessage(seq=0, role="user", content="请帮我设计多级缓存架构", timestamp=now - 500),
                ParsedMessage(seq=1, role="assistant", content="推荐采用 L1 内存缓存 + L2 Redis 集群。", timestamp=now - 400),
            ],
        ),
        ParsedSession(
            id="claude:s2",
            source="claude",
            source_session_id="s2",
            title="缓存击穿熔断修复",
            preview="使用 singleflight 合并并发回源请求",
            cwd=str(tmp_path),
            model="claude-sonnet",
            created_at=now - 200,
            updated_at=now - 100,
            raw_path="b.jsonl",
            input_tokens=3000,
            output_tokens=800,
            total_tokens=3800,
            messages=[
                ParsedMessage(seq=0, role="user", content="高并发下缓存击穿怎么修复？", timestamp=now - 200),
                ParsedMessage(seq=1, role="assistant", content="已用 singleflight 抑制缓存击穿并补齐压测。", timestamp=now - 100),
            ],
        ),
    ]
    with db_session(db_file) as conn:
        for s in sessions:
            _upsert_session(conn, s)

    # Adversarial FTS5 / SQL injection payloads must never crash or drop tables
    adversarial = [
        "'; DROP TABLE sessions; --",
        '""" *** ((( ))) OR NOT NEAR',
        "缓存" * 600,
        "   ",
        "!!!@@@###$$$",
    ]
    for q in adversarial:
        res = search_sessions(query=q, db_path=db_file)
        assert isinstance(res["items"], list)

    # Verify table intact and cross-agent search returns both sessions
    both = search_sessions(query="缓存", db_path=db_file)
    assert both["total"] == 2
    assert {it["source"] for it in both["items"]} == {"antigravity", "claude"}

    # Multi-session fusion handoff correctness
    cap = generate_handoff_capsule(
        ["antigravity:s1", "claude:s2"],
        mode="deep",
        target_agent="Codex",
        include_git=False,
        include_tree=True,
        db_path=db_file,
    )
    assert cap["sessions_included"] == 2
    assert "Antigravity (Gemini)" in cap["markdown"]
    assert "Claude Code" in cap["markdown"]
    assert "分布式缓存架构设计" in cap["markdown"]
    assert "缓存击穿熔断修复" in cap["markdown"]
    assert cap["estimated_tokens"] > 50


# ==================== 4. Parser Robustness (Corrupted / Missing External Tools) ====================

def test_parsers_gracefully_handle_missing_external_tools(tmp_path: Path):
    missing = tmp_path / "does_not_exist"
    with mock.patch.object(agy_parser, "ANTIGRAVITY_BRAIN", missing), mock.patch.object(
        agy_parser, "ANTIGRAVITY_DB", missing / "a.db"
    ):
        assert agy_parser.parse_antigravity_sessions() == []

    with mock.patch.object(codex_parser, "CODEX_SESSIONS_DIR", missing), mock.patch.object(
        codex_parser, "CODEX_ARCHIVED_DIR", missing
    ), mock.patch.object(codex_parser, "CODEX_DB", missing / "c.db"), mock.patch.object(
        codex_parser, "CODEX_STATE_DB", missing / "s.db"
    ):
        assert codex_parser.parse_codex_sessions() == []

    with mock.patch.object(claude_parser, "CLAUDE_PROJECTS_DIR", missing), mock.patch.object(
        claude_parser, "CLAUDE_HISTORY", missing / "h.jsonl"
    ):
        assert claude_parser.parse_claude_sessions() == []

    with mock.patch.object(openclaw_parser, "OPENCLAW_WORKSPACE_DIR", missing):
        assert openclaw_parser.parse_openclaw_sessions() == []


def test_codex_parser_handles_corrupted_and_valid_zst(tmp_path: Path):
    # 1. Corrupted .jsonl.zst must not raise
    bad_zst = tmp_path / "rollout-2026-01-01T00-00-00-11111111-2222-3333-4444-555555555555.jsonl.zst"
    bad_zst.write_bytes(b"not valid zstd data at all")
    assert codex_parser._parse_single_rollout(bad_zst, {}, False) is None

    # 2. Valid .jsonl.zst with mixed broken JSON lines + boilerplate + real user/assistant turns
    good_zst = tmp_path / "rollout-2026-05-01T10-00-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl.zst"
    lines = [
        "{broken json line",
        json.dumps(
            {
                "timestamp": "2026-05-01T02:00:00Z",
                "type": "session_meta",
                "payload": {"session_id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "cwd": str(tmp_path), "model": "gpt-5"},
            }
        ),
        json.dumps(
            {
                "timestamp": "2026-05-01T02:00:01Z",
                "type": "response_item",
                "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<environment_context>noise</environment_context>"}]},
            }
        ),
        json.dumps(
            {
                "timestamp": "2026-05-01T02:00:02Z",
                "type": "response_item",
                "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "优化 FastAPI 接口吞吐量"}]},
            }
        ),
        json.dumps(
            {
                "timestamp": "2026-05-01T02:00:05Z",
                "type": "response_item",
                "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "已启用异步连接池并完成压测。"}]},
            }
        ),
        json.dumps(
            {
                "timestamp": "2026-05-01T02:00:06Z",
                "type": "event_msg",
                "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 2000, "output_tokens": 400, "cached_input_tokens": 1500}}},
            }
        ),
    ]
    cctx = zstd.ZstdCompressor()
    good_zst.write_bytes(cctx.compress("\n".join(lines).encode("utf-8")))

    parsed = codex_parser._parse_single_rollout(good_zst, {}, False)
    assert parsed is not None
    assert parsed.model == "gpt-5"
    assert parsed.total_tokens == 2400
    assert parsed.cache_read_tokens == 1500
    assert len(parsed.messages) == 2
    assert parsed.messages[0].content == "优化 FastAPI 接口吞吐量"
    assert parsed.messages[1].content == "已启用异步连接池并完成压测。"


def test_concurrent_skill_save_and_multi_rollback_integrity(tmp_path: Path):
    """Multi-round integrity check: edit v1 -> edit v2 -> edit v3 -> rollback to v1."""
    db_file = tmp_path / "integrity.db"
    init_db(db_file)
    root = tmp_path / "agent_skills"
    backups = tmp_path / "backups"
    fake_targets = {"codex": {"id": "codex", "name": "Codex", "path": root, "color": "#10B981", "writable": True}}

    with mock.patch.object(skills_svc, "SKILL_TARGETS", fake_targets), mock.patch.object(
        skills_svc, "BACKUPS_DIR", backups
    ):
        skills_svc.save_skill_content("codex", "alpha", "---\nname: alpha\n---\nV1", db_path=db_file)
        r2 = skills_svc.save_skill_content("codex", "alpha", "---\nname: alpha\n---\nV2", db_path=db_file)
        r3 = skills_svc.save_skill_content("codex", "alpha", "---\nname: alpha\n---\nV3", db_path=db_file)

        assert r2["backup_id"] and r3["backup_id"]
        assert "V3" in (root / "alpha" / "SKILL.md").read_text(encoding="utf-8")

        # Rollback to backup created right before V2 (= V1)
        skills_svc.rollback_skill_backup(r2["backup_id"], db_path=db_file)
        assert "V1" in (root / "alpha" / "SKILL.md").read_text(encoding="utf-8")

        # Rollback to backup created right before V3 (= V2)
        skills_svc.rollback_skill_backup(r3["backup_id"], db_path=db_file)
        assert "V2" in (root / "alpha" / "SKILL.md").read_text(encoding="utf-8")


def test_concurrent_read_requests_stability():
    """Concurrent multi-threaded requests to FastAPI endpoints must all return 200 cleanly."""
    client = TestClient(app)
    errors = []

    def worker(idx: int):
        for ep in ("/api/health", "/api/sessions?limit=5", "/api/skills", "/api/telemetry", "/api/vault"):
            r = client.get(ep)
            if r.status_code != 200:
                errors.append((idx, ep, r.status_code))

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
