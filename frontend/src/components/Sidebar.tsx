import React from 'react';
import {
  Activity,
  Archive,
  Command,
  Cpu,
  FolderGit2,
  Gauge,
  History,
  Layers,
  LayoutDashboard,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import type { PageId, SyncStatus } from '../types';
import { formatTimeAgo } from '../utils/format';

interface SidebarProps {
  page: PageId;
  onNavigate: (page: PageId) => void;
  onOpenCommand: () => void;
  onSync: () => void;
  syncing: boolean;
  syncStatus: SyncStatus | null;
  dark: boolean;
  onToggleTheme: () => void;
  badges: {
    sessions?: number;
    skillDiffs?: number;
    projects?: number;
  };
}

const NAV_ITEMS: { id: PageId; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: '灵枢总控台', desc: '全域态势总览', icon: LayoutDashboard },
  { id: 'memory', label: '跨 AI 记忆库', desc: '毫秒检索与交接', icon: History },
  { id: 'skills', label: 'Skill 同步矩阵', desc: '全生态武器库', icon: Layers },
  { id: 'projects', label: '活的项目宇宙', desc: '代码与会话关联', icon: FolderGit2 },
  { id: 'quota', label: '5h 配额节奏器', desc: '限额倒计时与洞察', icon: Gauge },
  { id: 'vault', label: '上下文保险箱', desc: '指令模板与收藏', icon: Archive },
  { id: 'doctor', label: 'AI 生态体检', desc: '进程与缓存雷达', icon: Activity },
];

export const Sidebar: React.FC<SidebarProps> = ({
  page,
  onNavigate,
  onOpenCommand,
  onSync,
  syncing,
  syncStatus,
  dark,
  onToggleTheme,
  badges,
}) => {
  return (
    <aside
      className="w-[242px] shrink-0 h-full flex flex-col border-r select-none"
      style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Brand header */}
      <div className="px-4 pt-4 pb-3 flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500/20 via-indigo-500/20 to-emerald-500/20 border border-sky-400/30 flex items-center justify-center shadow-inner">
          <Cpu className="w-5 h-5 text-sky-400" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-bold tracking-tight text-[15px]">灵枢</span>
            <span className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-400/25">
              AgentNexus
            </span>
          </div>
          <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
            个人全域 AI 智能体中枢
          </p>
        </div>
      </div>

      {/* Ctrl+K trigger */}
      <div className="px-3 mb-2">
        <button
          onClick={onOpenCommand}
          className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <Command className="w-3.5 h-3.5 text-sky-400" />
            全局瞬搜记忆 / 技能
          </span>
          <kbd
            className="px-1.5 py-0.5 rounded text-[10px] font-mono-num"
            style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
          >
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-1 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = page === item.id;
          let badgeText = '';
          let badgeAmber = false;
          if (item.id === 'memory' && badges.sessions) badgeText = String(badges.sessions);
          if (item.id === 'skills' && badges.skillDiffs) {
            badgeText = `${badges.skillDiffs} 差异`;
            badgeAmber = true;
          }
          if (item.id === 'projects' && badges.projects) badgeText = String(badges.projects);

          return (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer group ${
                active ? 'bg-sky-500/12 text-sky-400 shadow-sm' : 'hover:bg-[var(--bg-hover)]'
              }`}
              style={{
                border: active ? '1px solid rgba(56,189,248,0.28)' : '1px solid transparent',
              }}
            >
              <Icon
                className={`w-[18px] h-[18px] shrink-0 ${
                  active ? 'text-sky-400' : 'text-slate-400 group-hover:text-sky-400'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div
                  className="text-[13px] font-medium leading-tight"
                  style={{ color: active ? undefined : 'var(--text-primary)' }}
                >
                  {item.label}
                </div>
                <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {item.desc}
                </div>
              </div>
              {badgeText && (
                <span
                  className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded-full shrink-0 ${
                    badgeAmber
                      ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                      : 'bg-slate-500/15 text-slate-400'
                  }`}
                >
                  {badgeText}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer status & controls */}
      <div
        className="p-3 border-t space-y-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[11px] px-1">
          <span className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <span
              className={`w-2 h-2 rounded-full ${
                syncing ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
              }`}
            />
            {syncing
              ? '正在扫描本机 AI...'
              : syncStatus?.last_synced_at
              ? `已同步 · ${formatTimeAgo(syncStatus.last_synced_at)}`
              : '本地引擎就绪'}
          </span>
          <span className="font-mono-num text-[10px]" style={{ color: 'var(--text-muted)' }}>
            100% 本地
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onSync}
            disabled={syncing}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-sky-400' : ''}`} />
            刷新索引
          </button>
          <button
            onClick={onToggleTheme}
            title={dark ? '切换到浅色模式' : '切换到深色模式'}
            className="p-1.5 rounded-lg transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-500" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
