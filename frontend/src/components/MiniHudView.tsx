import React, { useEffect, useState } from 'react';
import { Cpu, ExternalLink, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { DoctorHealthResponse, QuotaWindow } from '../types';
import { formatCountdown } from '../utils/format';
import { QuotaRing } from './QuotaRing';

export const MiniHudView: React.FC = () => {
  const [quotas, setQuotas] = useState<QuotaWindow[]>([]);
  const [health, setHealth] = useState<DoctorHealthResponse | null>(null);
  const [tick, setTick] = useState(0);

  const load = async () => {
    try {
      const [q, h] = await Promise.all([api.listQuotas(), api.doctorHealth()]);
      setQuotas(q);
      setHealth(h);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
    const poll = setInterval(load, 15000);
    const sec = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(sec);
    };
  }, []);

  const nowSec = Date.now() / 1000;

  return (
    <div
      className="h-full w-full p-3 flex flex-col justify-center gap-2.5 select-none max-w-xl mx-auto"
      style={{ backgroundColor: '#090d14', color: '#f1f5f9' }}
      data-tick={tick}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Cpu className="w-3.5 h-3.5 text-sky-400" />
          <span>灵枢 Mini HUD</span>
          {health && (
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
              AI 内存 {(health.ai_total_memory_mb / 1024).toFixed(1)}G · RAM {health.system.memory_percent}%
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={load} className="p-1 rounded hover:bg-white/10 cursor-pointer" title="刷新">
            <RefreshCw className="w-3 h-3 text-slate-400" />
          </button>
          <button
            onClick={() => window.open('/', '_blank')}
            className="p-1 rounded hover:bg-white/10 cursor-pointer"
            title="打开完整中枢"
          >
            <ExternalLink className="w-3 h-3 text-sky-400" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 my-2">
        {quotas.slice(0, 4).map((q) => {
          const left = q.reset_at > 0 ? Math.max(0, Math.floor(q.reset_at - nowSec)) : 0;
          const refreshed = q.reset_at > 0 && q.reset_at <= nowSec;
          const pct = refreshed ? 100 : q.remaining_pct;
          return (
            <div
              key={q.id}
              className="rounded-xl p-2 flex flex-col items-center text-center"
              style={{ backgroundColor: '#111827', border: '1px solid rgba(148,163,184,0.14)' }}
            >
              <QuotaRing
                percent={pct}
                color={q.color}
                secondsLeft={left}
                isRefreshed={refreshed}
                size={52}
                strokeWidth={5}
                compact
              />
              <div className="text-[10px] font-medium truncate w-full mt-1.5 text-slate-200">
                {q.name.replace('Antigravity · ', '').replace(' · 编程窗口', '')}
              </div>
              <div className="text-[9px] font-mono-num mt-0.5" style={{ color: left > 0 ? q.color : '#10B981' }}>
                {left > 0 ? formatCountdown(left) : '满血'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
