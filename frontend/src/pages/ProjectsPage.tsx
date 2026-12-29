import React, { useEffect, useState } from 'react';
import {
  ExternalLink,
  FolderGit2,
  FolderOpen,
  GitBranch,
  History,
  Layers,
  Search,
  Terminal,
} from 'lucide-react';
import { api } from '../api/client';
import type { ProjectsResponse } from '../types';
import { SOURCE_META, formatTimeAgo, formatTokens } from '../utils/format';

interface ProjectsPageProps {
  onFilterMemoryByCwd: (cwd: string) => void;
  onOpenSession: (sessionId: string) => void;
  onToast: (msg: string) => void;
  refreshKey: number;
}

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  onFilterMemoryByCwd,
  onOpenSession,
  onToast,
  refreshKey,
}) => {
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'ai' | 'git' | 'all'>('ai');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .listProjects()
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((e: unknown) => {
        if (alive) onToast(`扫描项目失败：${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  const handleOpen = async (path: string, action: 'explorer' | 'vscode' | 'terminal') => {
    try {
      await api.openProject(path, action);
      onToast(action === 'vscode' ? '正在打开代码编辑器...' : action === 'explorer' ? '已打开目录' : '已启动终端');
    } catch (e: unknown) {
      onToast(`唤起失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const items = (data?.projects || []).filter((p) => {
    if (tab === 'ai' && p.session_count === 0) return false;
    if (tab === 'git' && !p.is_git) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.path.toLowerCase().includes(q) ||
      p.tech_stack.some((t) => t.toLowerCase().includes(q))
    );
  });

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FolderGit2 className="w-5 h-5 text-emerald-400" />
            活的项目宇宙
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            自动聚合本机活跃项目目录，串联跨 AI 历史对话、Git 分支状态、技术栈与项目级 Skill。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 rounded-xl panel text-xs">
            <button
              onClick={() => setTab('ai')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === 'ai' ? 'bg-emerald-500 text-white' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              有 AI 协作 ({data?.with_ai_history ?? 0})
            </button>
            <button
              onClick={() => setTab('git')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === 'git' ? 'bg-emerald-500 text-white' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              Git 仓库 ({data?.git_repos ?? 0})
            </button>
            <button
              onClick={() => setTab('all')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === 'all' ? 'bg-emerald-500 text-white' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              全部扫描 ({data?.total ?? 0})
            </button>
          </div>

          <div className="flex items-center gap-2 px-3 py-2 rounded-xl panel">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目名、路径、技术栈..."
              className="bg-transparent outline-none text-xs w-48"
            />
          </div>
        </div>
      </div>

      {loading && !data ? (
        <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          正在探测本地磁盘项目宇宙...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl p-4 panel flex flex-col justify-between gap-3.5 hover:border-emerald-400/40 transition-all"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-sm truncate">{p.name}</h3>
                      {p.is_git && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400">
                          <GitBranch className="w-2.5 h-2.5" />
                          {p.branch || 'git'}
                          {p.dirty_count > 0 && (
                            <span className="text-amber-400 ml-0.5">*{p.dirty_count}</span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-num truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {p.path}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono-num shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {formatTimeAgo(p.updated_at)}
                  </span>
                </div>

                {/* Tech Stack + AI Sources */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {p.sources.map((src) => {
                    const sm = SOURCE_META[src];
                    return (
                      <span
                        key={src}
                        className="text-[10px] font-mono-num px-1.5 py-0.5 rounded font-semibold"
                        style={{ backgroundColor: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}
                      >
                        {sm.label}
                      </span>
                    );
                  })}
                  {p.tech_stack.map((t) => (
                    <span
                      key={t}
                      className="text-[10px] px-1.5 py-0.5 rounded panel-elevated"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {t}
                    </span>
                  ))}
                  {p.local_skills.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400">
                      <Layers className="w-2.5 h-2.5" />
                      {p.local_skills.length} 本地 Skill
                    </span>
                  )}
                </div>

                {/* Recent AI sessions on this project */}
                {p.recent_sessions.length > 0 && (
                  <div className="pt-2 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="text-[10px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
                      <span>最近关联对话 ({p.session_count} 次)</span>
                      {p.total_tokens > 0 && (
                        <span className="font-mono-num">{formatTokens(p.total_tokens)} tok</span>
                      )}
                    </div>
                    {p.recent_sessions.slice(0, 2).map((rs) => (
                      <button
                        key={rs.id}
                        onClick={() => onOpenSession(rs.id)}
                        className="w-full text-left text-[11px] truncate hover:text-sky-400 transition-colors cursor-pointer block"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        · [{SOURCE_META[rs.source]?.short}] {rs.title}
                      </button>
                    ))}
                  </div>
                )}

                {p.last_commit && (
                  <div className="text-[10px] font-mono-num truncate" style={{ color: 'var(--text-muted)' }}>
                    最近提交：{p.last_commit}
                  </div>
                )}
              </div>

              {/* Action bar */}
              <div
                className="pt-2.5 border-t flex items-center justify-between gap-1.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleOpen(p.path, 'vscode')}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium panel-elevated hover:text-sky-400 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    IDE
                  </button>
                  <button
                    onClick={() => handleOpen(p.path, 'explorer')}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium panel-elevated hover:text-amber-400 cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3" />
                    目录
                  </button>
                  <button
                    onClick={() => handleOpen(p.path, 'terminal')}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium panel-elevated hover:text-emerald-400 cursor-pointer"
                  >
                    <Terminal className="w-3 h-3" />
                    终端
                  </button>
                </div>

                {p.session_count > 0 && (
                  <button
                    onClick={() => onFilterMemoryByCwd(p.path)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-sky-500/12 text-sky-400 hover:bg-sky-500/25 cursor-pointer"
                  >
                    <History className="w-3 h-3" />
                    全部记忆
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
