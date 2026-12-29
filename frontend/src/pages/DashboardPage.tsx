import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Clock,
  Cpu,
  ExternalLink,
  Flame,
  FolderGit2,
  FolderOpen,
  Layers,
  MessageSquare,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  DoctorHealthResponse,
  PageId,
  ProjectItem,
  SessionSummary,
  SkillMatrixResponse,
  TelemetryResponse,
} from '../types';
import {
  SOURCE_META,
  formatCountdown,
  formatTimeAgo,
  formatTokens,
} from '../utils/format';
import { QuotaRing } from '../components/QuotaRing';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
  onOpenSession: (sessionId: string) => void;
  onOpenHandoff: (sessionIds: string[]) => void;
  onFilterProjectMemory: (cwd: string) => void;
  onToast: (msg: string) => void;
  refreshKey: number;
}

const HEATMAP_COLORS = [
  'rgba(148, 163, 184, 0.12)',
  'rgba(56, 189, 248, 0.28)',
  'rgba(56, 189, 248, 0.52)',
  'rgba(14, 165, 233, 0.78)',
  '#38BDF8',
];

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNavigate,
  onOpenSession,
  onOpenHandoff,
  onFilterProjectMemory,
  onToast,
  refreshKey,
}) => {
  const [telemetry, setTelemetry] = useState<TelemetryResponse | null>(null);
  const [skills, setSkills] = useState<SkillMatrixResponse | null>(null);
  const [recentSessions, setRecentSessions] = useState<SessionSummary[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [health, setHealth] = useState<DoctorHealthResponse | null>(null);
  const [tick, setTick] = useState(0);
  const [hoverDay, setHoverDay] = useState<{ date: string; count: number; tokens: number } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.getTelemetry(),
      api.getSkills(),
      api.listSessions({ limit: 6 }),
      api.listProjects(),
      api.doctorHealth(),
    ])
      .then(([t, sk, sess, proj, h]) => {
        if (!alive) return;
        setTelemetry(t);
        setSkills(sk);
        setRecentSessions(sess.items);
        setProjects(proj.projects.slice(0, 6));
        setHealth(h);
      })
      .catch(() => {
        // ignore transient startup
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    const timer = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const nowSec = Date.now() / 1000;
  const hour = new Date().getHours();
  const greeting =
    hour < 6 ? '夜深了，注意护眼' : hour < 12 ? '早安，开启高效构建' : hour < 18 ? '下午好，全域 AI 已就绪' : '晚上好，沉浸创造时刻';

  const openMiniHud = () => {
    window.open(
      `${window.location.origin}/?hud=1`,
      'AgentNexusMiniHud',
      'width=460,height=210,menubar=no,toolbar=no,location=no,status=no'
    );
  };

  const handleOpenProject = async (path: string, action: 'explorer' | 'vscode' | 'terminal') => {
    try {
      await api.openProject(path, action);
      onToast(action === 'vscode' ? '正在唤起编辑器...' : action === 'explorer' ? '已打开目录' : '已打开终端');
    } catch (e: unknown) {
      onToast(`打开失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Group heatmap by weeks (columns of 7 days)
  const weeks: { date: string; count: number; tokens: number; level: number; weekday: number }[][] = [];
  if (telemetry?.heatmap) {
    for (let i = 0; i < telemetry.heatmap.length; i += 7) {
      weeks.push(telemetry.heatmap.slice(i, i + 7));
    }
  }

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6" data-tick={tick}>
      {/* Hero Banner */}
      <div className="rounded-2xl p-5 panel hero-glow flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{greeting}</span>
            <span className="opacity-50">·</span>
            <span className="font-mono-num" style={{ color: 'var(--text-muted)' }}>
              已聚合 Antigravity / Codex / Claude Code / OpenClaw
            </span>
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            全域 AI 态势总控台
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            无需在 5 个工具间来回翻找历史、重装 Skill 或盲猜 5 小时额度——所有记忆、技能、项目与算力尽在一屏。
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {telemetry?.recommended_quota && (
            <button
              onClick={() => onNavigate('quota')}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs panel-elevated hover:border-emerald-400/40 transition-colors cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span style={{ color: 'var(--text-secondary)' }}>此刻满血主力推荐：</span>
              <strong className="text-emerald-400">{telemetry.recommended_quota.name}</strong>
            </button>
          )}
          <button
            onClick={openMiniHud}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-sky-500/15 text-sky-400 border border-sky-400/30 hover:bg-sky-500/25 transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            弹出迷你配额条
          </button>
        </div>
      </div>

      {/* 4 Core KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          onClick={() => onNavigate('memory')}
          className="rounded-2xl p-4 panel hover:border-sky-400/40 transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              跨 AI 记忆会话
            </span>
            <MessageSquare className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num">
              {telemetry?.summary.total_sessions ?? '—'}
            </span>
            <span className="text-xs font-mono-num" style={{ color: 'var(--text-muted)' }}>
              / {telemetry?.summary.total_messages ?? 0} 条消息
            </span>
          </div>
          <div className="mt-2 text-[11px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
            <span>支持毫秒级中英文全文检索</span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-sky-400 transition-opacity" />
          </div>
        </div>

        <div
          onClick={() => onNavigate('quota')}
          className="rounded-2xl p-4 panel hover:border-emerald-400/40 transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              本地累计消耗 Token
            </span>
            <Zap className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num text-emerald-400">
              {formatTokens(telemetry?.summary.total_tokens ?? 0)}
            </span>
            <span className="text-xs font-mono-num px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400">
              缓存命中 {telemetry?.summary.cache_hit_rate ?? 0}%
            </span>
          </div>
          <div className="mt-2 text-[11px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
            <span>近 180 天活跃 {telemetry?.summary.active_days_180d ?? 0} 天</span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-emerald-400 transition-opacity" />
          </div>
        </div>

        <div
          onClick={() => onNavigate('skills')}
          className="rounded-2xl p-4 panel hover:border-amber-400/40 transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              全域 Skill 资产库
            </span>
            <Layers className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num">
              {skills?.stats.unique_skills ?? '—'}
            </span>
            {(skills?.stats.diff_skills ?? 0) > 0 && (
              <span className="text-xs font-mono-num px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">
                {skills?.stats.diff_skills} 个跨端版本差异
              </span>
            )}
          </div>
          <div className="mt-2 text-[11px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
            <span>
              Claude {skills?.stats.by_agent.claude ?? 0} · Codex {skills?.stats.by_agent.codex ?? 0} · AGY{' '}
              {skills?.stats.by_agent.antigravity ?? 0}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-amber-400 transition-opacity" />
          </div>
        </div>

        <div
          onClick={() => onNavigate('doctor')}
          className="rounded-2xl p-4 panel hover:border-purple-400/40 transition-all cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              本机 AI 进程与内存
            </span>
            <Activity className="w-4 h-4 text-purple-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-num">
              {health ? `${(health.ai_total_memory_mb / 1024).toFixed(2)} GB` : '—'}
            </span>
            <span className="text-xs font-mono-num" style={{ color: 'var(--text-muted)' }}>
              总内存 {health?.system.memory_percent ?? 0}%
            </span>
          </div>
          <div className="mt-2 text-[11px] flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
            <span>CPU {health?.system.cpu_percent ?? 0}% · 点击查看大户与缓存</span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-purple-400 transition-opacity" />
          </div>
        </div>
      </div>

      {/* 5-Hour Quota Rhythm Strip */}
      <div className="rounded-2xl p-5 panel space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-bold">5 小时多模型配额节奏雷达</h2>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              实时盯紧刷新窗口，错峰榨干每一轮满血额度
            </span>
          </div>
          <button
            onClick={() => onNavigate('quota')}
            className="text-xs text-sky-400 hover:underline cursor-pointer"
          >
            校准与管理 →
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {(telemetry?.quotas || []).map((q) => {
            const left = q.reset_at > 0 ? Math.max(0, Math.floor(q.reset_at - nowSec)) : 0;
            const refreshed = q.reset_at > 0 && q.reset_at <= nowSec;
            const pct = refreshed ? 100 : q.remaining_pct;
            const shortName = q.name
              .replace('Antigravity · ', '')
              .replace(' · 编程窗口', '')
              .replace(' · 终端窗口', '')
              .replace(' / 本地模型备用', '');
            return (
              <div
                key={q.id}
                onClick={() => onNavigate('quota')}
                className="rounded-xl p-3.5 panel-elevated flex flex-col items-center text-center gap-2 hover:border-sky-400/40 transition-colors cursor-pointer"
              >
                <QuotaRing
                  percent={pct}
                  color={q.color}
                  secondsLeft={left}
                  isRefreshed={refreshed}
                  size={64}
                  strokeWidth={6}
                  compact
                />
                <div className="w-full min-w-0">
                  <div className="text-xs font-semibold truncate" title={q.name}>
                    {shortName}
                  </div>
                  <div
                    className="text-[11px] font-mono-num mt-1 whitespace-nowrap"
                    style={{ color: left > 0 ? q.color : '#10B981' }}
                  >
                    {left > 0 ? formatCountdown(left) : '满血可用'}
                  </div>
                  <div className="text-[10px] font-mono-num mt-0.5 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                    {q.provider} · 周 {Math.round(q.weekly_pct)}%
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Heatmap + Ecosystem Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl p-5 panel flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-bold">近 180 天跨 AI 协作热力图</h2>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono-num" style={{ color: 'var(--text-secondary)' }}>
              {hoverDay ? (
                <span className="text-sky-400">
                  {hoverDay.date} · {hoverDay.count} 次会话 · {formatTokens(hoverDay.tokens)} Tokens
                </span>
              ) : (
                <>
                  <span>当前连续 <strong className="text-sky-400">{telemetry?.summary.current_streak ?? 0}</strong> 天</span>
                  <span>最长 <strong className="text-emerald-400">{telemetry?.summary.max_streak ?? 0}</strong> 天</span>
                </>
              )}
            </div>
          </div>

          <div className="w-full pb-1">
            <div
              className="grid gap-1.5 w-full"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, weeks.length)}, minmax(0, 1fr))` }}
            >
              {weeks.map((wk, wi) => (
                <div key={wi} className="flex flex-col gap-1.5">
                  {wk.map((day) => (
                    <div
                      key={day.date}
                      onMouseEnter={() => setHoverDay(day)}
                      onMouseLeave={() => setHoverDay(null)}
                      title={`${day.date}: ${day.count} 次对话`}
                      className="w-full aspect-square rounded-[3px] transition-transform hover:scale-125 cursor-pointer"
                      style={{ backgroundColor: HEATMAP_COLORS[day.level] }}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>合并统计 Antigravity、Codex、Claude Code、OpenClaw 全部本机会话</span>
            <div className="flex items-center gap-1">
              <span>少</span>
              {HEATMAP_COLORS.map((c, idx) => (
                <span key={idx} className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: c }} />
              ))}
              <span>多</span>
            </div>
          </div>
        </div>

        {/* Agent Breakdown */}
        <div className="rounded-2xl p-5 panel flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Cpu className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-bold">各 AI 智能体协作占比</h2>
            </div>
            <div className="space-y-3">
              {(telemetry?.by_source || []).map((item) => {
                const sm = SOURCE_META[item.source] || SOURCE_META.codex;
                const total = Math.max(1, telemetry?.summary.total_sessions || 1);
                const pct = Math.round((item.sessions / total) * 100);
                return (
                  <div key={item.source} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: sm.color }} />
                        {sm.label}
                      </span>
                      <span className="font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                        {item.sessions} 会话 · {item.messages} 消息
                      </span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(4, pct)}%`, backgroundColor: sm.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-4 pt-3 border-t text-[11px] flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <span>常用模型 Top 1</span>
            <span className="font-mono-num text-sky-400 truncate max-w-[170px]">
              {telemetry?.top_models[0]?.model || '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Split: Recent Memory + Active Projects */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Recent Cross-AI Memory */}
        <div className="rounded-2xl p-5 panel space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-sky-400" />
              最近跨 AI 记忆流
            </h2>
            <button
              onClick={() => onNavigate('memory')}
              className="text-xs text-sky-400 hover:underline cursor-pointer"
            >
              全部记忆 →
            </button>
          </div>
          <div className="space-y-2">
            {recentSessions.map((s) => {
              const sm = SOURCE_META[s.source] || SOURCE_META.codex;
              return (
                <div
                  key={s.id}
                  className="p-3 rounded-xl panel-elevated flex items-center gap-3 hover:border-sky-400/35 transition-colors group"
                >
                  <span
                    className="text-[10px] font-mono-num px-1.5 py-0.5 rounded font-semibold shrink-0"
                    style={{ backgroundColor: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}
                  >
                    {sm.short}
                  </span>
                  <div
                    onClick={() => onOpenSession(s.id)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-xs font-semibold truncate group-hover:text-sky-400 transition-colors">
                      {s.title}
                    </div>
                    <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {s.cwd || s.preview || '无目录路径'} · {formatTimeAgo(s.updated_at)}
                    </div>
                  </div>
                  <button
                    onClick={() => onOpenHandoff([s.id])}
                    title="生成跨 AI 交接胶囊"
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-500/12 text-sky-400 border border-sky-400/25 hover:bg-sky-500/25 transition-colors cursor-pointer shrink-0"
                  >
                    交接
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Active Projects */}
        <div className="rounded-2xl p-5 panel space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <FolderGit2 className="w-4 h-4 text-emerald-400" />
              最活跃本地项目雷达
            </h2>
            <button
              onClick={() => onNavigate('projects')}
              className="text-xs text-emerald-400 hover:underline cursor-pointer"
            >
              进入项目宇宙 →
            </button>
          </div>
          <div className="space-y-2">
            {projects.map((p) => (
              <div
                key={p.id}
                className="p-3 rounded-xl panel-elevated flex items-center justify-between gap-3 hover:border-emerald-400/35 transition-colors"
              >
                <div
                  onClick={() => onFilterProjectMemory(p.path)}
                  className="min-w-0 flex-1 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold truncate hover:text-emerald-400 transition-colors">
                      {p.name}
                    </span>
                    {p.sources.map((src) => (
                      <span
                        key={src}
                        className="w-2 h-2 rounded-full shrink-0"
                        title={SOURCE_META[src]?.label}
                        style={{ backgroundColor: SOURCE_META[src]?.color }}
                      />
                    ))}
                    {p.is_git && p.branch && (
                      <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400">
                        {p.branch}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono-num truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {p.path}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleOpenProject(p.path, 'vscode')}
                    title="在 VS Code / Cursor 中打开"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-sky-400 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleOpenProject(p.path, 'explorer')}
                    title="在资源管理器中打开"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-amber-400 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleOpenProject(p.path, 'terminal')}
                    title="打开终端"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-emerald-400 cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
