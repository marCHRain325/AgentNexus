export type PageId =
  | 'dashboard'
  | 'memory'
  | 'skills'
  | 'projects'
  | 'quota'
  | 'vault'
  | 'doctor';

export type AgentSource = 'antigravity' | 'codex' | 'claude' | 'openclaw' | 'chatgpt';

export interface SyncStatus {
  status: 'idle' | 'syncing' | 'ready' | 'error';
  last_synced_at: number;
  duration_ms: number;
  total_sessions: number;
  total_messages: number;
  by_source: Record<string, number>;
  error: string;
}

export interface SessionSummary {
  id: string;
  source: AgentSource;
  source_session_id: string;
  title: string;
  preview: string;
  cwd: string;
  model: string;
  created_at: number;
  updated_at: number;
  message_count: number;
  user_msg_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  total_tokens: number;
  raw_path: string;
  archived: boolean;
  starred: boolean;
  tags: string[];
  match_snippet: string;
}

export interface SessionMessage {
  id: number;
  seq: number;
  role: 'user' | 'assistant' | string;
  content: string;
  thinking: string;
  tool_summary: string;
  model: string;
  timestamp: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
}

export interface SessionDetail extends SessionSummary {
  messages: SessionMessage[];
}

export interface HandoffResponse {
  markdown: string;
  estimated_tokens: number;
  redacted_count: number;
  sessions_included: number;
  primary_cwd: string;
}

export interface SkillTargetMeta {
  id: string;
  name: string;
  path: string;
  color: string;
  exists: boolean;
}

export interface SkillInstallInfo {
  folder_name: string;
  display_name: string;
  description: string;
  version: string;
  hash: string;
  path: string;
  skill_md_path: string;
  file_count: number;
  files: string[];
  size_bytes: number;
  updated_at: number;
  agent_id: string;
}

export interface SkillMatrixRow {
  key: string;
  folder_name: string;
  display_name: string;
  description: string;
  version: string;
  installed_count: number;
  total_targets: number;
  has_diff: boolean;
  updated_at: number;
  installations: Record<string, SkillInstallInfo | null>;
}

export interface ProjectSkillInfo {
  folder_name: string;
  display_name: string;
  description: string;
  project_name: string;
  project_path: string;
  path: string;
  hash: string;
  updated_at: number;
}

export interface SkillBackup {
  id: string;
  skill_name: string;
  target_agent: string;
  target_path: string;
  backup_path: string;
  action: string;
  created_at: number;
  exists: boolean;
}

export interface SkillMatrixResponse {
  targets: SkillTargetMeta[];
  skills: SkillMatrixRow[];
  project_skills: ProjectSkillInfo[];
  extras: {
    openclaw_plugin_skills: SkillInstallInfo[];
    gemini_plugins: { name: string; path: string; has_skills: boolean }[];
  };
  backups: SkillBackup[];
  stats: {
    unique_skills: number;
    diff_skills: number;
    full_coverage: number;
    by_agent: Record<string, number>;
  };
}

export interface ProjectItem {
  id: string;
  name: string;
  path: string;
  parent: string;
  updated_at: number;
  last_ai_at: number;
  session_count: number;
  sources: AgentSource[];
  total_tokens: number;
  recent_sessions: { id: string; source: AgentSource; title: string; updated_at: number }[];
  tech_stack: string[];
  local_skills: string[];
  is_git: boolean;
  branch: string;
  dirty_count: number;
  last_commit: string;
}

export interface ProjectsResponse {
  total: number;
  with_ai_history: number;
  git_repos: number;
  projects: ProjectItem[];
}

export interface QuotaWindow {
  id: string;
  name: string;
  provider: string;
  color: string;
  window_hours: number;
  remaining_pct: number;
  effective_remaining_pct: number;
  weekly_pct: number;
  reset_at: number;
  seconds_left: number;
  is_refreshed: boolean;
  notes: string;
  sort_order: number;
  updated_at: number;
}

export interface TelemetryResponse {
  summary: {
    total_sessions: number;
    total_messages: number;
    total_tokens: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_cache_read_tokens: number;
    cache_hit_rate: number;
    active_days_180d: number;
    current_streak: number;
    max_streak: number;
  };
  by_source: { source: AgentSource; sessions: number; messages: number; tokens: number }[];
  top_models: { model: string; count: number }[];
  top_projects: { name: string; count: number }[];
  hourly_activity: { hour: number; count: number }[];
  heatmap: { date: string; count: number; tokens: number; level: number; weekday: number }[];
  trend_30d: { date: string; full_date: string; sessions: number; tokens: number }[];
  quotas: QuotaWindow[];
  recommended_quota: QuotaWindow | null;
}

export interface VaultItem {
  id: string;
  category: string;
  title: string;
  description: string;
  content: string;
  tags: string[];
  variables: string[];
  pinned: boolean;
  usage_count: number;
  created_at: number;
  updated_at: number;
}

export interface DoctorHealthResponse {
  timestamp: number;
  system: {
    cpu_percent: number;
    memory_total_gb: number;
    memory_used_gb: number;
    memory_percent: number;
    disks: { drive: string; total_gb: number; used_gb: number; free_gb: number; percent: number }[];
  };
  ai_processes: { name: string; count: number; memory_mb: number; pids: number[] }[];
  ai_total_memory_mb: number;
  top_memory_processes: { pid: number; name: string; memory_mb: number; is_ai_related: boolean }[];
  cc_switch: { installed: boolean; apps: Record<string, { mode: string }> };
  openclaw: { installed: boolean; workspace: string; workspace_docs: string[]; has_last_good_config: boolean };
}

export interface StorageItem {
  id: string;
  name: string;
  category: string;
  path: string;
  exists: boolean;
  size_bytes: number;
  size_mb: number;
  file_count: number;
  safety: 'safe_cache' | 'core_data';
  description: string;
}

export interface StorageLensResponse {
  total_mb: number;
  cleanable_mb: number;
  items: StorageItem[];
}

export interface CommandSearchResponse {
  sessions: SessionSummary[];
  skills: SkillMatrixRow[];
  projects: ProjectItem[];
  vault: VaultItem[];
}
