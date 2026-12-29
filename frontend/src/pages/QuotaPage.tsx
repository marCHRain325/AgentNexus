import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Clock,
  ExternalLink,
  Gauge,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { QuotaWindow, TelemetryResponse } from '../types';
import { formatCountdown, formatTokens } from '../utils/format';
import { QuotaRing } from '../components/QuotaRing';

interface QuotaPageProps {
  onToast: (msg: string) => void;
  refreshKey: number;
}

export const QuotaPage: React.FC<QuotaPageProps> = ({ onToast, refreshKey }) => {
  const [telemetry, setTelemetry] = useState<TelemetryResponse | null>(null);
  const [quotas, setQuotas] = useState<QuotaWindow[]>([]);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<Partial<QuotaWindow> & { reset_in_minutes?: number } | null>(null);
  const [hoverHour, setHoverHour] = useState<number | null>(null);
  const notifiedRef = useRef<Set<string>>(new Set());

  const load = async () => {
    try {
      const t = await api.getTelemetry();
      setTelemetry(t);
      setQuotas(t.quotas);
    } catch (e: unknown) {
      onToast(`加载配额数据失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  useEffect(() => {
    load();
  }, [refreshKey]);

  useEffect(() => {
    const timer = setInterval(() => {
      setTick((x) => x + 1);
      const nowSec = Date.now() / 1000;
      quotas.forEach((q) => {
        if (q.reset_at > 0 && q.reset_at <= nowSec && !notifiedRef.current.has(q.id)) {
          notifiedRef.current.add(q.id);
          onToast(`🎉 ${q.name} 的 ${q.window_hours} 小时额度已满血刷新！`);
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('灵枢 · 配额已刷新', {
              body: `${q.name} 的 ${q.window_hours} 小时限额已恢复 100%，可以开冲大任务！`,
            });
          }
        }
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [quotas, onToast]);

  const nowSec = Date.now() / 1000;

  const quickUpdate = async (q: QuotaWindow, patch: Partial<QuotaWindow> & { reset_in_minutes?: number }) => {
    try {
      const updated = await api.upsertQuota({ id: q.id, ...patch });
      notifiedRef.current.delete(q.id);
      setQuotas((prev) => prev.map((it) => (it.id === q.id ? updated : it)));
      onToast(`已更新「${updated.name}」`);
    } catch (e: unknown) {
      onToast(`更新失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSaveModal = async () => {
    if (!editing || !editing.name?.trim()) return;
    try {
      await api.upsertQuota(editing);
      onToast('配额窗口已保存');
      setEditing(null);
      await load();
    } catch (e: unknown) {
      onToast(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    try {
      await api.deleteQuota(id);
      setQuotas((prev) => prev.filter((x) => x.id !== id));
      onToast(`已移除配额卡「${name}」`);
    } catch (e: unknown) {
      onToast(`删除失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const requestNotify = async () => {
    if (!('Notification' in window)) {
      onToast('当前环境不支持桌面通知');
      return;
    }
    const perm = await Notification.requestPermission();
    onToast(perm === 'granted' ? '已开启满血刷新桌面提醒' : '通知权限未授予');
  };

  const openMiniHud = () => {
    window.open(
      `${window.location.origin}/?hud=1`,
      'AgentNexusMiniHud',
      'width=460,height=210,menubar=no,toolbar=no,location=no,status=no'
    );
  };

  const maxHourCount = Math.max(1, ...(telemetry?.hourly_activity.map((h) => h.count) || [1]));
  const maxTrendSessions = Math.max(1, ...(telemetry?.trend_30d.map((d) => d.sessions) || [1]));

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6" data-tick={tick}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Gauge className="w-5 h-5 text-sky-400" />
            5 小时配额节奏器 & 算力洞察
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            统筹管理 Gemini / Claude / GPT / Codex 的 5 小时滚动限额与刷新倒计时，结合本机真实会话数据洞察效率规律。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={requestNotify}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium panel hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-amber-400" />
            刷新提醒
          </button>
          <button
            onClick={openMiniHud}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-sky-500/15 text-sky-400 border border-sky-400/30 hover:bg-sky-500/25 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            弹出迷你悬浮窗
          </button>
          <button
            onClick={() =>
              setEditing({
                name: '新模型 5h 窗口',
                provider: 'Custom',
                color: '#38BDF8',
                window_hours: 5,
                remaining_pct: 100,
                weekly_pct: 100,
                reset_in_minutes: 0,
                notes: '',
              })
            }
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            添加配额窗口
          </button>
        </div>
      </div>

      {/* Quota Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {quotas.map((q) => {
          const left = q.reset_at > 0 ? Math.max(0, Math.floor(q.reset_at - nowSec)) : 0;
          const refreshed = q.reset_at > 0 && q.reset_at <= nowSec;
          const effPct = refreshed ? 100 : q.remaining_pct;

          return (
            <div key={q.id} className="rounded-2xl p-5 panel flex flex-col justify-between gap-4">
              <div className="flex items-start gap-4">
                <QuotaRing
                  percent={effPct}
                  color={q.color}
                  secondsLeft={left}
                  isRefreshed={refreshed}
                  size={90}
                  strokeWidth={7.5}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono-num px-2 py-0.5 rounded-full" style={{ backgroundColor: `${q.color}20`, color: q.color }}>
                      {q.provider} · {q.window_hours}h 窗口
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          setEditing({
                            ...q,
                            reset_in_minutes: left > 0 ? Math.ceil(left / 60) : 0,
                          })
                        }
                        className="text-[11px] text-sky-400 hover:underline cursor-pointer px-1"
                      >
                        校准
                      </button>
                      <button
                        onClick={() => handleDelete(q.id, q.name)}
                        className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="移除卡片"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <h3 className="text-sm font-bold truncate">{q.name}</h3>
                  <p className="text-[11px] line-clamp-2" style={{ color: 'var(--text-muted)' }}>
                    {q.notes || '点击下方按钮记录消耗或启动 5 小时滚动刷新倒计时'}
                  </p>
                  <div className="pt-1">
                    <div className="flex justify-between text-[10px] font-mono-num mb-1" style={{ color: 'var(--text-secondary)' }}>
                      <span>每周剩余额度</span>
                      <span>{Math.round(q.weekly_pct)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${q.weekly_pct}%`, backgroundColor: q.color }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick action controls */}
              <div
                className="pt-3 border-t flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  onClick={() =>
                    quickUpdate(q, {
                      remaining_pct: Math.max(0, effPct - 15),
                      reset_in_minutes: left > 0 ? undefined : q.window_hours * 60,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg panel-elevated hover:border-amber-400/50 cursor-pointer font-mono-num"
                >
                  消耗 -15%
                </button>
                <button
                  onClick={() =>
                    quickUpdate(q, {
                      reset_in_minutes: q.window_hours * 60,
                      remaining_pct: effPct === 100 ? 90 : effPct,
                    })
                  }
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg panel-elevated hover:text-sky-400 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  启动 {q.window_hours}h 计时
                </button>
                <button
                  onClick={() => quickUpdate(q, { remaining_pct: 100, reset_in_minutes: 0 })}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/12 text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  满血重置
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Telemetry Deep Dive Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 24-Hour Golden Activity Distribution */}
        <div className="rounded-2xl p-5 panel space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-400" />
              24 小时 AI 协作黄金时段分布
            </h2>
            <span className="text-xs font-mono-num text-sky-400">
              {hoverHour !== null
                ? `${String(hoverHour).padStart(2, '0')}:00 - ${String(hoverHour + 1).padStart(2, '0')}:00 · ${
                    telemetry?.hourly_activity[hoverHour]?.count ?? 0
                  } 次会话`
                : '悬停查看各时段活跃度'}
            </span>
          </div>
          <div className="h-44 flex items-end gap-1 pt-4">
            {(telemetry?.hourly_activity || []).map((h) => {
              const pct = Math.max(6, Math.round((h.count / maxHourCount) * 100));
              const isPeak = h.count === maxHourCount && h.count > 0;
              return (
                <div
                  key={h.hour}
                  onMouseEnter={() => setHoverHour(h.hour)}
                  onMouseLeave={() => setHoverHour(null)}
                  className="flex-1 h-full flex flex-col items-center justify-end gap-1 cursor-pointer group"
                >
                  <div
                    className="w-full rounded-t-md transition-all"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: isPeak
                        ? '#38BDF8'
                        : h.count > 0
                        ? 'rgba(56, 189, 248, 0.45)'
                        : 'rgba(148, 163, 184, 0.14)',
                    }}
                  />
                  <span className="text-[9px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                    {h.hour % 3 === 0 ? `${h.hour}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Last 30 Days Trend */}
        <div className="rounded-2xl p-5 panel space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-400" />
              近 30 天跨平台会话频次走势
            </h2>
            <span className="text-xs font-mono-num" style={{ color: 'var(--text-muted)' }}>
              累计 {formatTokens(telemetry?.summary.total_tokens ?? 0)} Tokens
            </span>
          </div>
          <div className="h-44 flex items-end gap-1 pt-4">
            {(telemetry?.trend_30d || []).map((d) => {
              const pct = Math.max(5, Math.round((d.sessions / maxTrendSessions) * 100));
              return (
                <div
                  key={d.full_date}
                  title={`${d.full_date}: ${d.sessions} 次会话, ${formatTokens(d.tokens)} Tokens`}
                  className="flex-1 h-full flex flex-col items-center justify-end gap-1 group"
                >
                  <div
                    className="w-full rounded-t-sm transition-all group-hover:brightness-125"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: d.sessions > 0 ? '#10B981' : 'rgba(148, 163, 184, 0.14)',
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
            <span>{telemetry?.trend_30d[0]?.full_date}</span>
            <span>{telemetry?.trend_30d[14]?.full_date}</span>
            <span>{telemetry?.trend_30d[29]?.full_date}</span>
          </div>
        </div>
      </div>

      {/* Top Models & Top Projects */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl p-5 panel space-y-3">
          <h3 className="text-sm font-bold">最常调用模型排行</h3>
          <div className="space-y-2">
            {(telemetry?.top_models || []).map((m, idx) => (
              <div key={m.model} className="flex items-center justify-between text-xs p-2.5 rounded-xl panel-elevated">
                <span className="font-mono-num truncate">
                  <span className="text-slate-500 mr-2">#{idx + 1}</span>
                  {m.model}
                </span>
                <span className="font-mono-num font-semibold text-sky-400">{m.count} 次会话</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl p-5 panel space-y-3">
          <h3 className="text-sm font-bold">投入最多 AI 算力的工作目录</h3>
          <div className="space-y-2">
            {(telemetry?.top_projects || []).map((p, idx) => (
              <div key={p.name} className="flex items-center justify-between text-xs p-2.5 rounded-xl panel-elevated">
                <span className="font-mono-num truncate">
                  <span className="text-slate-500 mr-2">#{idx + 1}</span>
                  {p.name}
                </span>
                <span className="font-mono-num font-semibold text-emerald-400">{p.count} 次会话</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Edit / Add Quota Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => setEditing(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl p-5 panel shadow-2xl space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">校准配额窗口</h3>
              <button onClick={() => setEditing(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>窗口名称</label>
                <input
                  value={editing.name || ''}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>当前剩余 (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={editing.remaining_pct ?? 100}
                    onChange={(e) => setEditing({ ...editing, remaining_pct: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none font-mono-num"
                  />
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>每周剩余 (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={editing.weekly_pct ?? 100}
                    onChange={(e) => setEditing({ ...editing, weekly_pct: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>距下次刷新（分钟，0=满血）</label>
                  <input
                    type="number"
                    min={0}
                    value={editing.reset_in_minutes ?? 0}
                    onChange={(e) => setEditing({ ...editing, reset_in_minutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none font-mono-num"
                  />
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>周期长度（小时）</label>
                  <input
                    type="number"
                    min={1}
                    value={editing.window_hours ?? 5}
                    onChange={(e) => setEditing({ ...editing, window_hours: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>备注策略</label>
                <input
                  value={editing.notes || ''}
                  onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEditing(null)} className="px-3.5 py-2 rounded-xl panel-elevated cursor-pointer">
                取消
              </button>
              <button
                onClick={handleSaveModal}
                className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-semibold cursor-pointer"
              >
                保存校准
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
