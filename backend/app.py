from __future__ import annotations

import threading
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from urllib.parse import urlparse

from backend.config import FRONTEND_DIST, ensure_data_dirs
from backend.db import init_db
from backend.services.doctor import clean_safe_cache, get_system_health, scan_storage_lens
from backend.services.handoff import generate_handoff_capsule
from backend.services.indexer import (
    get_session_detail,
    get_sync_status,
    run_full_sync,
    search_sessions,
    update_session_meta,
)
from backend.services.projects import list_projects, open_project_target
from backend.services.skills import (
    diff_skill,
    get_skill_matrix,
    import_skills_from_github,
    list_skill_backups,
    read_skill_content,
    rollback_skill_backup,
    save_skill_content,
    sync_skill,
)
from backend.services.telemetry import (
    delete_quota,
    get_telemetry_overview,
    list_quotas,
    upsert_quota,
)
from backend.services.vault import (
    delete_vault_item,
    list_vault_items,
    record_vault_use,
    upsert_vault_item,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_data_dirs()
    init_db()
    # Run initial indexing in background so the server binds instantaneously
    threading.Thread(target=run_full_sync, daemon=True).start()
    yield


app = FastAPI(
    title="灵枢 · AgentNexus API",
    version="1.0.0",
    lifespan=lifespan,
)

_ALLOWED_HOSTS = {"127.0.0.1", "localhost", "::1", "testserver"}
_WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def local_security_middleware(request: Request, call_next):
    # 1. Defend against DNS Rebinding by enforcing loopback-only Host headers
    raw_host = (request.headers.get("host") or "").strip().lower()
    if raw_host:
        hostname = raw_host.split("]")[0].lstrip("[") if raw_host.startswith("[") else raw_host.split(":")[0]
        if hostname not in _ALLOWED_HOSTS:
            return JSONResponse({"detail": "拒绝非本地 Host 请求"}, status_code=403)

    # 2. Defend against cross-site write CSRF from external websites
    if request.method in _WRITE_METHODS:
        for hdr in ("origin", "referer"):
            val = request.headers.get(hdr)
            if val:
                parsed = urlparse(val)
                if (parsed.hostname or "").lower() not in _ALLOWED_HOSTS:
                    return JSONResponse({"detail": "拒绝来自外部站点的跨站写请求"}, status_code=403)

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:18420",
        "http://localhost:18420",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


# -------------------- Request Schemas --------------------

class SessionMetaPatch(BaseModel):
    starred: Optional[bool] = None
    tags: Optional[List[str]] = None


class HandoffRequest(BaseModel):
    session_ids: List[str] = Field(min_length=1)
    mode: str = "balanced"
    target_agent: str = "任意 AI 助手"
    include_git: bool = True
    include_tree: bool = True
    extra_instruction: str = ""


class SkillSyncRequest(BaseModel):
    folder_name: str
    source_agent: str
    target_agents: List[str]
    source_custom_path: Optional[str] = None


class SkillSaveRequest(BaseModel):
    agent_id: str
    folder_name: str
    content: str


class SkillImportRequest(BaseModel):
    repo_url: str
    target_agents: List[str]


class ProjectOpenRequest(BaseModel):
    path: str
    action: str


class QuotaUpsertRequest(BaseModel):
    id: Optional[str] = None
    name: Optional[str] = None
    provider: Optional[str] = None
    color: Optional[str] = None
    window_hours: Optional[float] = None
    remaining_pct: Optional[float] = None
    weekly_pct: Optional[float] = None
    reset_in_minutes: Optional[float] = None
    reset_at: Optional[float] = None
    notes: Optional[str] = None
    sort_order: Optional[int] = None


class VaultUpsertRequest(BaseModel):
    id: Optional[str] = None
    category: str = "snippet"
    title: str
    description: str = ""
    content: str
    tags: List[str] = Field(default_factory=list)
    pinned: bool = False


# -------------------- Core & Sync Endpoints --------------------

@app.get("/api/health")
def api_health() -> Dict[str, Any]:
    return {"ok": True, "sync": get_sync_status()}


@app.post("/api/sync")
def api_trigger_sync() -> Dict[str, Any]:
    return run_full_sync()


# -------------------- Memory / Sessions --------------------

@app.get("/api/sessions")
def api_list_sessions(
    q: str = Query(default=""),
    source: str = Query(default="all"),
    cwd: str = Query(default=""),
    starred: bool = Query(default=False),
    limit: int = Query(default=40, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> Dict[str, Any]:
    return search_sessions(
        query=q,
        source=source,
        cwd_filter=cwd,
        starred_only=starred,
        limit=limit,
        offset=offset,
    )


@app.get("/api/sessions/{session_id:path}")
def api_get_session(session_id: str) -> Dict[str, Any]:
    detail = get_session_detail(session_id)
    if not detail:
        raise HTTPException(status_code=404, detail="会话未找到")
    return detail


@app.patch("/api/sessions/{session_id:path}")
def api_patch_session(session_id: str, body: SessionMetaPatch) -> Dict[str, Any]:
    updated = update_session_meta(session_id, starred=body.starred, tags=body.tags)
    if not updated:
        raise HTTPException(status_code=404, detail="会话未找到")
    return updated


@app.post("/api/handoff")
def api_generate_handoff(body: HandoffRequest) -> Dict[str, Any]:
    res = generate_handoff_capsule(
        session_ids=body.session_ids,
        mode=body.mode,
        target_agent=body.target_agent,
        include_git=body.include_git,
        include_tree=body.include_tree,
        extra_instruction=body.extra_instruction,
    )
    if res["sessions_included"] == 0:
        raise HTTPException(status_code=404, detail="未找到有效会话")
    return res


# -------------------- Skills Matrix --------------------

@app.get("/api/skills")
def api_get_skills() -> Dict[str, Any]:
    return get_skill_matrix()


@app.get("/api/skills/content")
def api_read_skill(agent_id: str, folder_name: str) -> Dict[str, Any]:
    data = read_skill_content(agent_id, folder_name)
    if not data:
        raise HTTPException(status_code=404, detail="未找到该 Skill 文件")
    return data


@app.get("/api/skills/diff")
def api_diff_skill(folder_name: str, left_agent: str, right_agent: str) -> Dict[str, Any]:
    return diff_skill(folder_name, left_agent, right_agent)


@app.post("/api/skills/sync")
def api_sync_skill(body: SkillSyncRequest) -> Dict[str, Any]:
    try:
        return sync_skill(
            folder_name=body.folder_name,
            source_agent=body.source_agent,
            target_agents=body.target_agents,
            source_custom_path=body.source_custom_path,
        )
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/skills/save")
def api_save_skill(body: SkillSaveRequest) -> Dict[str, Any]:
    try:
        return save_skill_content(body.agent_id, body.folder_name, body.content)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/skills/import")
def api_import_skills(body: SkillImportRequest) -> Dict[str, Any]:
    try:
        return import_skills_from_github(body.repo_url, body.target_agents)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except (ValueError, RuntimeError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/skills/backups")
def api_list_backups() -> List[Dict[str, Any]]:
    return list_skill_backups()


@app.post("/api/skills/rollback/{backup_id}")
def api_rollback_skill(backup_id: str) -> Dict[str, Any]:
    try:
        return rollback_skill_backup(backup_id)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# -------------------- Projects Universe --------------------

@app.get("/api/projects")
def api_list_projects() -> Dict[str, Any]:
    return list_projects()


@app.post("/api/projects/open")
def api_open_project(body: ProjectOpenRequest) -> Dict[str, Any]:
    try:
        return open_project_target(body.path, body.action)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except (ValueError, RuntimeError) as e:
        raise HTTPException(status_code=400, detail=str(e))


# -------------------- Telemetry & Quota Rhythm --------------------

@app.get("/api/telemetry")
def api_telemetry() -> Dict[str, Any]:
    return get_telemetry_overview()


@app.get("/api/quotas")
def api_list_quotas() -> List[Dict[str, Any]]:
    return list_quotas()


@app.post("/api/quotas")
def api_upsert_quota(body: QuotaUpsertRequest) -> Dict[str, Any]:
    return upsert_quota(body.model_dump(exclude_none=True))


@app.delete("/api/quotas/{qid}")
def api_delete_quota(qid: str) -> Dict[str, Any]:
    ok = delete_quota(qid)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到配额窗口")
    return {"deleted": True}


# -------------------- Context Vault --------------------

@app.get("/api/vault")
def api_list_vault(category: str = "all", q: str = "") -> List[Dict[str, Any]]:
    return list_vault_items(category=category, query=q)


@app.post("/api/vault")
def api_upsert_vault(body: VaultUpsertRequest) -> Dict[str, Any]:
    return upsert_vault_item(body.model_dump())


@app.post("/api/vault/{vid}/use")
def api_use_vault(vid: str) -> Dict[str, Any]:
    item = record_vault_use(vid)
    if not item:
        raise HTTPException(status_code=404, detail="未找到保险箱条目")
    return item


@app.delete("/api/vault/{vid}")
def api_delete_vault(vid: str) -> Dict[str, Any]:
    ok = delete_vault_item(vid)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到保险箱条目")
    return {"deleted": True}


# -------------------- System Doctor & Storage Lens --------------------

@app.get("/api/doctor/health")
def api_doctor_health() -> Dict[str, Any]:
    return get_system_health()


@app.get("/api/doctor/storage")
def api_doctor_storage() -> Dict[str, Any]:
    return scan_storage_lens()


@app.post("/api/doctor/clean/{target_id}")
def api_doctor_clean(target_id: str) -> Dict[str, Any]:
    try:
        return clean_safe_cache(target_id)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except (ValueError, RuntimeError) as e:
        raise HTTPException(status_code=400, detail=str(e))


# -------------------- Global Command Palette Search --------------------

@app.get("/api/command-search")
def api_command_search(q: str = "") -> Dict[str, Any]:
    sessions = search_sessions(query=q, limit=6)["items"]
    skill_data = get_skill_matrix()
    ql = q.strip().lower()
    skills = [
        s
        for s in skill_data["skills"]
        if not ql or ql in s["folder_name"].lower() or ql in s["description"].lower()
    ][:6]
    proj_data = list_projects()["projects"]
    projects = [
        p
        for p in proj_data
        if not ql or ql in p["name"].lower() or ql in p["path"].lower()
    ][:6]
    vault = list_vault_items(query=q)[:5]
    return {
        "sessions": sessions,
        "skills": skills,
        "projects": projects,
        "vault": vault,
    }


# -------------------- Static Frontend Hosting (SPA) --------------------

if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        index_html = FRONTEND_DIST / "index.html"
        if index_html.exists():
            return FileResponse(str(index_html))
        raise HTTPException(status_code=404, detail="前端尚未构建")
