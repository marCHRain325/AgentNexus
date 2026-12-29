import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Search,
  Sparkles,
  Square,
  Star,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { SessionDetail, SessionSummary } from '../types';
import {
  SOURCE_META,
  formatDateTime,
  formatTimeAgo,
  formatTokens,
} from '../utils/format';
import { MarkdownView } from '../components/MarkdownView';

interface MemoryPageProps {
  initialSessionId?: string | null;
  initialCwdFilter?: string;
  onClearInitial: () => void;
  onOpenHandoff: (sessionIds: string[]) => void;
  onToast: (msg: string) => void;
  refreshKey: number;
}

const SOURCE_FILTERS = [
  { id: 'all', label: '全部 AI' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'openclaw', label: 'OpenClaw' },
  { id: 'chatgpt', label: 'ChatGPT 同步' },
];

export const MemoryPage: React.FC<MemoryPageProps> = ({
  initialSessionId,
  initialCwdFilter,
  onClearInitial,
  onOpenHandoff,
  onToast,
  refreshKey,
}) => {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState('all');
  const [cwdFilter, setCwdFilter] = useState(initialCwdFilter || '');
  const [starredOnly, setStarredOnly] = useState(false);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);

  const [activeId, setActiveId] = useState<string | null>(initialSessionId || null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedThinking, setExpandedThinking] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (initialSessionId) {
      setActiveId(initialSessionId);
      onClearInitial();
    }
  }, [initialSessionId, onClearInitial]);

  useEffect(() => {
    if (initialCwdFilter !== undefined && initialCwdFilter !== '') {
      setCwdFilter(initialCwdFilter);
      onClearInitial();
    }
  }, [initialCwdFilter, onClearInitial]);

  useEffect(() => {
    let alive = true;
    setLoadingList(true);
    const t = setTimeout(async () => {
      try {
        const res = await api.listSessions({
          q: query,
          source,
          cwd: cwdFilter,
          starred: starredOnly,
          limit: 80,
        });
        if (!alive) return;
        setSessions(res.items);
        setTotal(res.total);
        if (!activeId && res.items.length > 0) {
          setActiveId(res.items[0].id);
        }
      } catch (e: unknown) {
        if (alive) onToast(`加载会话失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        if (alive) setLoadingList(false);
      }
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, source, cwdFilter, starredOnly, refreshKey]);

  useEffect(() => {
    if (!activeId) {
      setDetail(null);
      return;
    }
    let alive = true;
    setLoadingDetail(true);
    api
      .getSession(activeId)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {
        if (alive) setDetail(null);
      })
      .finally(() => {
        if (alive) setLoadingDetail(false);
      });
    return () => {
      alive = false;
    };
  }, [activeId]);

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleStar = async (s: SessionSummary) => {
    try {
      const updated = await api.patchSession(s.id, { starred: !s.starred });
      setSessions((prev) => prev.map((it) => (it.id === s.id ? updated : it)));
      if (detail && detail.id === s.id) {
        setDetail({ ...detail, starred: updated.starred });
      }
      onToast(updated.starred ? '已星标收藏该记忆' : '已取消星标');
    } catch (e: unknown) {
      onToast(`操作失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveMessageToVault = async (content: string, role: string) => {
    if (!detail) return;
    try {
      await api.upsertVault({
        category: 'snippet',
        title: `摘录 · ${detail.title.slice(0, 32)}`,
        description: `摘自 ${SOURCE_META[detail.source]?.label || detail.source} (${role === 'user' ? '我的提问' : 'AI 回答'})`,
        content,
        tags: [detail.source, '对话摘录'],
        pinned: false,
      });
      onToast('已收藏到「上下文保险箱」');
    } catch (e: unknown) {
      onToast(`收藏失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleOpenFolder = async (cwd: string) => {
    try {
      await api.openProject(cwd, 'explorer');
      onToast('已在资源管理器打开工作目录');
    } catch (e: unknown) {
      onToast(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden relative">
      {/* Top Search & Filter Bar */}
      <div
        className="px-5 py-3.5 border-b flex flex-wrap items-center gap-3 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex-1 min-w-[260px] flex items-center gap-2.5 px-3.5 py-2 rounded-xl"
          style={{ backgroundColor: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}
        >
          <Search className="w-4 h-4 text-sky-400 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="毫秒级全文检索你过去所有 AI 对话...（支持中英文，如：PyTorch、Flask、部署、重构、性能优化）"
            className="flex-1 bg-transparent outline-none text-xs"
            style={{ color: 'var(--text-primary)' }}
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-slate-400 hover:text-slate-200 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl panel-elevated overflow-x-auto">
          {SOURCE_FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setSource(f.id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                source === f.id ? 'bg-sky-500 text-white shadow-sm' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          onClick={() => setStarredOnly((v) => !v)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
            starredOnly
              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
              : 'panel-elevated hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${starredOnly ? 'fill-amber-400' : ''}`} />
          仅星标
        </button>

        {cwdFilter && (
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono-num">
            目录：{cwdFilter.split('\\').pop()}
            <button onClick={() => setCwdFilter('')} className="hover:text-white cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          </span>
        )}
      </div>

      {/* Main Master-Detail Area */}
      <div className="flex-1 flex min-h-0">
        {/* Session List */}
        <div
          className="w-[370px] shrink-0 border-r flex flex-col min-h-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-sidebar)' }}
        >
          <div
            className="px-4 py-2 text-[11px] flex items-center justify-between border-b"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            <span>共找到 {total} 条跨 AI 记忆</span>
            <span>勾选多条可融合交接</span>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
            {loadingList && sessions.length === 0 ? (
              <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                检索中...
              </div>
            ) : sessions.length === 0 ? (
              <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                当前条件下没有匹配的会话记录
              </div>
            ) : (
              sessions.map((s) => {
                const sm = SOURCE_META[s.source] || SOURCE_META.codex;
                const active = s.id === activeId;
                const checked = selectedIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    onClick={() => setActiveId(s.id)}
                    className={`p-3 rounded-xl transition-all cursor-pointer ${
                      active ? 'bg-sky-500/12' : 'hover:bg-[var(--bg-hover)]'
                    }`}
                    style={{
                      border: active ? '1px solid rgba(56,189,248,0.35)' : '1px solid transparent',
                    }}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        onClick={(e) => toggleSelect(s.id, e)}
                        className="mt-0.5 text-slate-400 hover:text-sky-400 cursor-pointer shrink-0"
                        title="勾选加入跨 AI 融合交接"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-sky-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span
                            className="text-[10px] font-mono-num px-1.5 py-0.2 rounded font-semibold"
                            style={{ backgroundColor: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}
                          >
                            {sm.short}
                          </span>
                          <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                            {formatTimeAgo(s.updated_at)}
                          </span>
                          {s.total_tokens > 0 && (
                            <span className="text-[10px] font-mono-num ml-auto" style={{ color: 'var(--text-muted)' }}>
                              {formatTokens(s.total_tokens)} tok
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold leading-snug line-clamp-2">{s.title}</div>
                        {(s.match_snippet || s.preview) && (
                          <div
                            className="text-[11px] mt-1 line-clamp-2"
                            style={{ color: s.match_snippet ? '#38bdf8' : 'var(--text-muted)' }}
                          >
                            {s.match_snippet || s.preview}
                          </div>
                        )}
                        {s.cwd && (
                          <div className="text-[10px] font-mono-num truncate mt-1.5 opacity-70">
                            {s.cwd}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail Reader */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0" style={{ backgroundColor: 'var(--bg-canvas)' }}>
          {loadingDetail ? (
            <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
              正在展开完整历史记忆...
            </div>
          ) : !detail ? (
            <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
              请在左侧选择一条会话查看完整记录
            </div>
          ) : (
            <>
              {/* Detail Header */}
              <div
                className="px-6 py-4 border-b flex flex-wrap items-start justify-between gap-3 shrink-0"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-1.5">
                    <span
                      className="text-[11px] font-mono-num px-2 py-0.5 rounded font-semibold"
                      style={{
                        backgroundColor: SOURCE_META[detail.source]?.bg,
                        color: SOURCE_META[detail.source]?.color,
                        border: `1px solid ${SOURCE_META[detail.source]?.border}`,
                      }}
                    >
                      {SOURCE_META[detail.source]?.label || detail.source}
                    </span>
                    {detail.model && (
                      <span className="text-[11px] font-mono-num px-2 py-0.5 rounded panel-elevated">
                        {detail.model}
                      </span>
                    )}
                    <span className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                      {formatDateTime(detail.updated_at)}
                    </span>
                    <span className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                      {detail.message_count} 条消息 · {formatTokens(detail.total_tokens)} Tokens
                    </span>
                  </div>
                  <h2 className="text-base font-bold leading-snug">{detail.title}</h2>
                  {detail.cwd && (
                    <div className="text-[11px] font-mono-num mt-1 flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                      <span className="truncate">{detail.cwd}</span>
                      <button
                        onClick={() => handleOpenFolder(detail.cwd)}
                        className="text-sky-400 hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" /> 打开目录
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => toggleStar(detail)}
                    className={`p-2 rounded-xl panel-elevated transition-colors cursor-pointer ${
                      detail.starred ? 'text-amber-400 border-amber-500/40' : 'text-slate-400 hover:text-amber-400'
                    }`}
                    title="星标收藏"
                  >
                    <Star className={`w-4 h-4 ${detail.starred ? 'fill-amber-400' : ''}`} />
                  </button>
                  <button
                    onClick={() => onOpenHandoff([detail.id])}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white transition-colors cursor-pointer shadow-lg shadow-sky-500/20"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    生成跨 AI 交接胶囊
                  </button>
                </div>
              </div>

              {/* Messages Stream */}
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
                {detail.messages.length === 0 ? (
                  <div className="p-8 rounded-2xl panel text-center text-xs space-y-2" style={{ color: 'var(--text-muted)' }}>
                    <p>该会话为远端目录索引记录（本地无展开聊天正文）。</p>
                    <p>摘要：{detail.preview || detail.title}</p>
                  </div>
                ) : (
                  detail.messages.map((m) => {
                    const isUser = m.role === 'user';
                    const showThink = !!expandedThinking[m.id];
                    return (
                      <div
                        key={m.id}
                        className={`rounded-2xl p-4 panel group ${
                          isUser ? 'border-l-4 border-l-sky-400' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2 text-xs">
                            <span
                              className={`font-semibold px-2 py-0.5 rounded-md ${
                                isUser
                                  ? 'bg-sky-500/15 text-sky-400'
                                  : 'bg-emerald-500/15 text-emerald-400'
                              }`}
                            >
                              {isUser ? '我' : m.model || SOURCE_META[detail.source]?.label || 'AI'}
                            </span>
                            {m.timestamp > 0 && (
                              <span className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                                {formatDateTime(m.timestamp)}
                              </span>
                            )}
                            {m.tool_summary && (
                              <span className="text-[11px] font-mono-num flex items-center gap-1 px-2 py-0.5 rounded panel-elevated text-purple-400">
                                <Wrench className="w-3 h-3" />
                                {m.tool_summary}
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => saveMessageToVault(m.content, m.role)}
                            title="收藏此段内容到上下文保险箱"
                            className="opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg hover:bg-[var(--bg-hover)] text-purple-400 transition-opacity cursor-pointer"
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            收藏片段
                          </button>
                        </div>

                        {m.thinking && (
                          <div className="mb-2.5">
                            <button
                              onClick={() =>
                                setExpandedThinking((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                              }
                              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-sky-400 cursor-pointer"
                            >
                              {showThink ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                              查看思考过程摘要
                            </button>
                            {showThink && (
                              <div className="mt-1.5 p-3 rounded-xl panel-elevated text-xs whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                                {m.thinking}
                              </div>
                            )}
                          </div>
                        )}

                        <MarkdownView content={m.content} onCopied={onToast} />
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Multi-session Fusion Floating Bar */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-2.5 rounded-2xl shadow-2xl bg-slate-900/95 border border-sky-400/40 text-slate-100 backdrop-blur-md">
          <span className="text-xs">
            已勾选 <strong className="text-sky-400 font-mono-num">{selectedIds.length}</strong> 条跨平台会话
          </span>
          <button
            onClick={() => onOpenHandoff(selectedIds)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            多会话融合交接
          </button>
          <button
            onClick={() => setSelectedIds([])}
            className="text-xs text-slate-400 hover:text-white cursor-pointer"
          >
            清空
          </button>
        </div>
      )}
    </div>
  );
};
