import React, { useEffect, useState, useRef } from 'react';
import {
  Archive,
  ArrowRight,
  FolderGit2,
  History,
  Layers,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { CommandSearchResponse, PageId } from '../types';
import { SOURCE_META, formatTimeAgo } from '../utils/format';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  onSelectProject: (cwd: string) => void;
  onNavigate: (page: PageId) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectSession,
  onSelectProject,
  onNavigate,
}) => {
  const [query, setQuery] = useState('');
  const [data, setData] = useState<CommandSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.commandSearch(query);
        if (alive) setData(res);
      } catch {
        // ignore
      } finally {
        if (alive) setLoading(false);
      }
    }, 140);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[11vh] px-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden panel"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-3 px-4 py-3.5 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-5 h-5 text-sky-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索任意跨 AI 历史记忆、Skill、本地项目或上下文模板...（如：Docker、PyTorch、重构、docx）"
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
          {query && (
            <button onClick={() => setQuery('')} className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          )}
          <kbd className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3 space-y-4">
          {loading && !data && (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              正在跨 5 个 AI 生态毫秒检索...
            </div>
          )}

          {data && (
            <>
              {/* Sessions */}
              {data.sessions.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <History className="w-3.5 h-3.5 text-sky-400" />
                    跨 AI 历史记忆 ({data.sessions.length})
                  </div>
                  <div className="space-y-1">
                    {data.sessions.map((s) => {
                      const sm = SOURCE_META[s.source] || SOURCE_META.codex;
                      return (
                        <button
                          key={s.id}
                          onClick={() => {
                            onSelectSession(s.id);
                            onClose();
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                        >
                          <span
                            className="text-[10px] font-mono-num px-1.5 py-0.5 rounded font-semibold shrink-0"
                            style={{ backgroundColor: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}
                          >
                            {sm.short}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate">{s.title}</div>
                            <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                              {s.match_snippet || s.cwd || s.preview}
                            </div>
                          </div>
                          <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--text-muted)' }}>
                            {formatTimeAgo(s.updated_at)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Skills */}
              {data.skills.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    全域 Skills ({data.skills.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {data.skills.map((sk) => (
                      <button
                        key={sk.key}
                        onClick={() => {
                          onNavigate('skills');
                          onClose();
                        }}
                        className="flex items-center justify-between px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{sk.folder_name}</div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            已安装 {sk.installed_count}/{sk.total_targets} 端 {sk.has_diff ? '· 有差异' : ''}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Projects */}
              {data.projects.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <FolderGit2 className="w-3.5 h-3.5 text-emerald-400" />
                    本地项目 ({data.projects.length})
                  </div>
                  <div className="space-y-1">
                    {data.projects.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          onSelectProject(p.path);
                          onClose();
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{p.name}</div>
                          <div className="text-[11px] font-mono-num truncate" style={{ color: 'var(--text-muted)' }}>
                            {p.path}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono-num shrink-0 text-emerald-400">
                          {p.session_count} 次 AI 协作
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Vault */}
              {data.vault.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <Archive className="w-3.5 h-3.5 text-purple-400" />
                    上下文保险箱 ({data.vault.length})
                  </div>
                  <div className="space-y-1">
                    {data.vault.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => {
                          onNavigate('vault');
                          onClose();
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{v.title}</div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            {v.description}
                          </div>
                        </div>
                        <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {data.sessions.length === 0 &&
                data.skills.length === 0 &&
                data.projects.length === 0 &&
                data.vault.length === 0 && (
                  <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    没有找到与 “{query}” 匹配的内容，换个关键词试试
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
