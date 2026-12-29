import React, { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  FolderOpen,
  HardDrive,
  Lock,
  MemoryStick,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type { DoctorHealthResponse, StorageLensResponse } from '../types';
import { formatBytes } from '../utils/format';

interface DoctorPageProps {
  onToast: (msg: string) => void;
  refreshKey: number;
}

export const DoctorPage: React.FC<DoctorPageProps> = ({ onToast, refreshKey }) => {
  const [health, setHealth] = useState<DoctorHealthResponse | null>(null);
  const [storage, setStorage] = useState<StorageLensResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [cleaningId, setCleaningId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [h, st] = await Promise.all([api.doctorHealth(), api.doctorStorage()]);
      setHealth(h);
      setStorage(st);
    } catch (e: unknown) {
      onToast(`体检失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshKey]);

  const handleClean = async (id: string) => {
    setCleaningId(id);
    setConfirmId(null);
    try {
      const res = await api.doctorClean(id);
      onToast(res.message);
      const st = await api.doctorStorage();
      setStorage(st);
    } catch (e: unknown) {
      onToast(`清理失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setCleaningId(null);
    }
  };

  const handleOpenDir = async (path: string) => {
    try {
      await api.openProject(path, 'explorer');
    } catch (e: unknown) {
      onToast(`打开目录失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const maxStorageMb = Math.max(1, ...(storage?.items.map((x) => x.size_mb) || [1]));

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Activity className="w-5 h-5 text-purple-400" />
            AI 生态体检 & 空间缓存雷达
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            实时监测本机 AI 进程内存占用、CC-Switch 路由状态与各工具磁盘膨胀情况；所有清理仅移入 Windows 回收站，绝不永久误删。
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium panel hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          重新扫描硬件与空间
        </button>
      </div>

      {/* Hardware & Disk Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl p-4 panel">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span>实时 CPU 负载</span>
            <Cpu className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {health ? `${health.system.cpu_percent}%` : '—'}
          </div>
          <div className="mt-2 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-elevated)' }}>
            <div
              className="h-full rounded-full bg-sky-400 transition-all"
              style={{ width: `${health?.system.cpu_percent ?? 0}%` }}
            />
          </div>
        </div>

        <div className="rounded-2xl p-4 panel">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span>系统内存占用</span>
            <MemoryStick className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2">
            {health ? `${health.system.memory_percent}%` : '—'}
          </div>
          <div className="text-[11px] font-mono-num mt-1" style={{ color: 'var(--text-muted)' }}>
            {health ? `${health.system.memory_used_gb} / ${health.system.memory_total_gb} GB` : ''}
          </div>
        </div>

        <div className="rounded-2xl p-4 panel">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span>AI 与开发进程合计</span>
            <Activity className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold font-mono-num mt-2 text-amber-400">
            {health ? formatBytes(health.ai_total_memory_mb) : '—'}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            共追踪 {health?.ai_processes.length ?? 0} 类 AI / IDE 进程组
          </div>
        </div>

        <div className="rounded-2xl p-4 panel space-y-1.5">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span>本地磁盘余量</span>
            <HardDrive className="w-4 h-4 text-emerald-400" />
          </div>
          {(health?.system.disks || []).map((d) => (
            <div key={d.drive} className="space-y-0.5">
              <div className="flex justify-between text-[11px] font-mono-num">
                <span>{d.drive}</span>
                <span className={d.percent > 85 ? 'text-rose-400' : 'text-emerald-400'}>
                  剩 {d.free_gb} GB ({d.percent}%)
                </span>
              </div>
              <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${d.percent}%`,
                    backgroundColor: d.percent > 85 ? '#F43F5E' : '#10B981',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Main Two Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Left: Live AI Processes + CC-Switch / OpenClaw */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-2xl p-5 panel space-y-3">
            <h2 className="text-sm font-bold">实时 AI / 开发进程内存大户榜</h2>
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {(health?.ai_processes || []).map((p) => (
                <div
                  key={p.name}
                  className="p-2.5 rounded-xl panel-elevated flex items-center justify-between text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono-num font-semibold truncate">{p.name}</div>
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {p.count} 个子进程
                    </div>
                  </div>
                  <span
                    className={`font-mono-num font-bold shrink-0 ${
                      p.memory_mb > 1024 ? 'text-rose-400' : p.memory_mb > 400 ? 'text-amber-400' : 'text-sky-400'
                    }`}
                  >
                    {formatBytes(p.memory_mb)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* CC-Switch & OpenClaw Live Status */}
          <div className="rounded-2xl p-5 panel space-y-3">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              CC-Switch & OpenClaw 运行态检查
            </h2>
            {health?.cc_switch.installed && (
              <div>
                <div className="text-[11px] mb-2" style={{ color: 'var(--text-muted)' }}>
                  CC-Switch 已纳管应用路由模式（只读）
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(health.cc_switch.apps).map(([app, cfg]) => (
                    <div
                      key={app}
                      className="px-3 py-2 rounded-xl panel-elevated flex items-center justify-between text-xs"
                    >
                      <span className="font-mono-num">{app}</span>
                      <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                        {cfg.mode}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {health?.openclaw.installed && (
              <div className="pt-2 border-t text-xs space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between">
                  <span>OpenClaw 工作区文档</span>
                  <span className="font-mono-num text-purple-400">
                    {health.openclaw.workspace_docs.length} 个核心配置
                  </span>
                </div>
                <div className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  {health.openclaw.workspace_docs.join(' · ')}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Storage Lens & Safe Recycle Bin Cleaner */}
        <div className="lg:col-span-3 rounded-2xl p-5 panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold">本机 AI 目录空间透视仪</h2>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                已透视总占用 <strong className="font-mono-num text-sky-400">{formatBytes(storage?.total_mb ?? 0)}</strong>
                {' · '}
                可安全移入回收站缓存{' '}
                <strong className="font-mono-num text-emerald-400">{formatBytes(storage?.cleanable_mb ?? 0)}</strong>
              </p>
            </div>
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-400 border border-emerald-500/25">
              回收站保护机制已启用
            </span>
          </div>

          <div className="space-y-2.5">
            {(storage?.items || []).map((item) => {
              const barPct = Math.max(3, Math.round((item.size_mb / maxStorageMb) * 100));
              const isSafe = item.safety === 'safe_cache';
              return (
                <div key={item.id} className="p-3.5 rounded-xl panel-elevated space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold">{item.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded panel">{item.category}</span>
                        {isSafe ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                            可安全清理
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-400">
                            <Lock className="w-2.5 h-2.5" /> 受保护核心数据
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {item.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <div className="text-xs font-bold font-mono-num">{formatBytes(item.size_mb)}</div>
                        <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                          {item.file_count} 文件
                        </div>
                      </div>
                      {item.exists && (
                        <button
                          onClick={() => handleOpenDir(item.path)}
                          title="在资源管理器打开"
                          className="p-1.5 rounded-lg panel hover:text-amber-400 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isSafe && item.size_bytes > 0 && (
                        confirmId === item.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleClean(item.id)}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500 text-white cursor-pointer"
                            >
                              确认移入回收站
                            </button>
                            <button
                              onClick={() => setConfirmId(null)}
                              className="px-2 py-1 rounded-lg text-[11px] panel cursor-pointer"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            disabled={cleaningId === item.id}
                            onClick={() => setConfirmId(item.id)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            {cleaningId === item.id ? '清理中' : '清理'}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${barPct}%`,
                        backgroundColor: isSafe ? '#10B981' : '#38BDF8',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
