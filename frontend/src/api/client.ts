import type {
  CommandSearchResponse,
  DoctorHealthResponse,
  HandoffResponse,
  ProjectsResponse,
  QuotaWindow,
  SessionDetail,
  SessionSummary,
  SkillMatrixResponse,
  StorageLensResponse,
  SyncStatus,
  TelemetryResponse,
  VaultItem,
} from '../types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) msg = String(err.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ ok: boolean; sync: SyncStatus }>('/api/health'),
  triggerSync: () => request<SyncStatus>('/api/sync', { method: 'POST' }),

  // Sessions & Memory
  listSessions: (params: {
    q?: string;
    source?: string;
    cwd?: string;
    starred?: boolean;
    limit?: number;
    offset?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.source && params.source !== 'all') sp.set('source', params.source);
    if (params.cwd) sp.set('cwd', params.cwd);
    if (params.starred) sp.set('starred', 'true');
    if (params.limit) sp.set('limit', String(params.limit));
    if (params.offset) sp.set('offset', String(params.offset));
    return request<{ total: number; items: SessionSummary[] }>(`/api/sessions?${sp.toString()}`);
  },
  getSession: (id: string) => request<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),
  patchSession: (id: string, body: { starred?: boolean; tags?: string[] }) =>
    request<SessionSummary>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  generateHandoff: (body: {
    session_ids: string[];
    mode: string;
    target_agent: string;
    include_git: boolean;
    include_tree: boolean;
    extra_instruction: string;
  }) =>
    request<HandoffResponse>('/api/handoff', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Skills Matrix
  getSkills: () => request<SkillMatrixResponse>('/api/skills'),
  readSkillContent: (agentId: string, folderName: string) =>
    request<{ agent_id: string; folder_name: string; path: string; content: string; hash: string }>(
      `/api/skills/content?agent_id=${encodeURIComponent(agentId)}&folder_name=${encodeURIComponent(folderName)}`
    ),
  diffSkill: (folderName: string, leftAgent: string, rightAgent: string) =>
    request<{ identical: boolean; diff: string; left_exists: boolean; right_exists: boolean }>(
      `/api/skills/diff?folder_name=${encodeURIComponent(folderName)}&left_agent=${encodeURIComponent(leftAgent)}&right_agent=${encodeURIComponent(rightAgent)}`
    ),
  syncSkill: (body: {
    folder_name: string;
    source_agent: string;
    target_agents: string[];
    source_custom_path?: string;
  }) =>
    request<{ folder_name: string; synced: { target_agent: string; backup_id: string | null }[] }>(
      '/api/skills/sync',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  saveSkill: (body: { agent_id: string; folder_name: string; content: string }) =>
    request<{ agent_id: string; folder_name: string; backup_id: string | null }>(
      '/api/skills/save',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  importSkills: (body: { repo_url: string; target_agents: string[] }) =>
    request<{ repo_url: string; installed_count: number }>('/api/skills/import', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  rollbackBackup: (backupId: string) =>
    request<{ restored: boolean; skill_name: string; target_agent: string }>(
      `/api/skills/rollback/${encodeURIComponent(backupId)}`,
      { method: 'POST' }
    ),

  // Projects
  listProjects: () => request<ProjectsResponse>('/api/projects'),
  openProject: (path: string, action: 'explorer' | 'vscode' | 'terminal') =>
    request<{ ok: boolean }>('/api/projects/open', {
      method: 'POST',
      body: JSON.stringify({ path, action }),
    }),

  // Telemetry & Quotas
  getTelemetry: () => request<TelemetryResponse>('/api/telemetry'),
  listQuotas: () => request<QuotaWindow[]>('/api/quotas'),
  upsertQuota: (body: Partial<QuotaWindow> & { reset_in_minutes?: number }) =>
    request<QuotaWindow>('/api/quotas', { method: 'POST', body: JSON.stringify(body) }),
  deleteQuota: (qid: string) =>
    request<{ deleted: boolean }>(`/api/quotas/${encodeURIComponent(qid)}`, { method: 'DELETE' }),

  // Context Vault
  listVault: (category = 'all', q = '') =>
    request<VaultItem[]>(
      `/api/vault?category=${encodeURIComponent(category)}&q=${encodeURIComponent(q)}`
    ),
  upsertVault: (body: {
    id?: string;
    category: string;
    title: string;
    description: string;
    content: string;
    tags: string[];
    pinned: boolean;
  }) => request<VaultItem>('/api/vault', { method: 'POST', body: JSON.stringify(body) }),
  recordVaultUse: (vid: string) =>
    request<VaultItem>(`/api/vault/${encodeURIComponent(vid)}/use`, { method: 'POST' }),
  deleteVault: (vid: string) =>
    request<{ deleted: boolean }>(`/api/vault/${encodeURIComponent(vid)}`, { method: 'DELETE' }),

  // Doctor
  doctorHealth: () => request<DoctorHealthResponse>('/api/doctor/health'),
  doctorStorage: () => request<StorageLensResponse>('/api/doctor/storage'),
  doctorClean: (targetId: string) =>
    request<{ cleaned: number; freed_mb: number; message: string }>(
      `/api/doctor/clean/${encodeURIComponent(targetId)}`,
      { method: 'POST' }
    ),

  // Command palette
  commandSearch: (q: string) =>
    request<CommandSearchResponse>(`/api/command-search?q=${encodeURIComponent(q)}`),
};
