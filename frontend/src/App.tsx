import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api/client';
import type { PageId, SyncStatus } from './types';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { HandoffModal } from './components/HandoffModal';
import { MiniHudView } from './components/MiniHudView';
import { DashboardPage } from './pages/DashboardPage';
import { MemoryPage } from './pages/MemoryPage';
import { SkillsPage } from './pages/SkillsPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { QuotaPage } from './pages/QuotaPage';
import { VaultPage } from './pages/VaultPage';
import { DoctorPage } from './pages/DoctorPage';

export default function App() {
  const isMiniHud = new URLSearchParams(window.location.search).get('hud') === '1';

  const [page, setPage] = useState<PageId>('dashboard');
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('nexus-theme');
    return saved ? saved === 'dark' : true;
  });
  const [commandOpen, setCommandOpen] = useState(false);
  const [handoffIds, setHandoffIds] = useState<string[] | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [targetSessionId, setTargetSessionId] = useState<string | null>(null);
  const [targetCwdFilter, setTargetCwdFilter] = useState<string>('');
  const [badges, setBadges] = useState<{ sessions?: number; skillDiffs?: number; projects?: number }>({});
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);

  const pushToast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('nexus-theme', dark ? 'dark' : 'light');
  }, [dark]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const refreshBadgesAndHealth = useCallback(async () => {
    try {
      const [h, t, sk, pj] = await Promise.all([
        api.health(),
        api.getTelemetry(),
        api.getSkills(),
        api.listProjects(),
      ]);
      setSyncStatus(h.sync);
      setBadges({
        sessions: t.summary.total_sessions || h.sync.total_sessions || undefined,
        skillDiffs: sk.stats.diff_skills || undefined,
        projects: pj.with_ai_history || undefined,
      });
      if (h.sync.status === 'syncing') {
        setTimeout(() => {
          setRefreshKey((k) => k + 1);
          refreshBadgesAndHealth();
        }, 1200);
      }
    } catch {
      // ignore during startup
    }
  }, []);

  useEffect(() => {
    if (!isMiniHud) {
      refreshBadgesAndHealth();
    }
  }, [isMiniHud, refreshBadgesAndHealth]);

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const res = await api.triggerSync();
      setSyncStatus(res);
      setRefreshKey((k) => k + 1);
      await refreshBadgesAndHealth();
      pushToast(`全域索引刷新完成：${res.total_sessions} 条会话，耗时 ${res.duration_ms}ms`);
    } catch (e: unknown) {
      pushToast(`刷新失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSyncing(false);
    }
  };

  const openSession = (sessionId: string) => {
    setTargetSessionId(sessionId);
    setPage('memory');
  };

  const filterMemoryByCwd = (cwd: string) => {
    setTargetCwdFilter(cwd);
    setPage('memory');
  };

  const clearInitialMemory = useCallback(() => {
    setTargetSessionId(null);
    setTargetCwdFilter('');
  }, []);

  if (isMiniHud) {
    return <MiniHudView />;
  }

  return (
    <div className="h-full w-full flex overflow-hidden">
      <Sidebar
        page={page}
        onNavigate={setPage}
        onOpenCommand={() => setCommandOpen(true)}
        onSync={handleManualSync}
        syncing={syncing || syncStatus?.status === 'syncing'}
        syncStatus={syncStatus}
        dark={dark}
        onToggleTheme={() => setDark((d) => !d)}
        badges={badges}
      />

      <main className="flex-1 min-w-0 h-full overflow-y-auto">
        {page === 'dashboard' && (
          <DashboardPage
            onNavigate={setPage}
            onOpenSession={openSession}
            onOpenHandoff={(ids) => setHandoffIds(ids)}
            onFilterProjectMemory={filterMemoryByCwd}
            onToast={pushToast}
            refreshKey={refreshKey}
          />
        )}
        {page === 'memory' && (
          <MemoryPage
            initialSessionId={targetSessionId}
            initialCwdFilter={targetCwdFilter}
            onClearInitial={clearInitialMemory}
            onOpenHandoff={(ids) => setHandoffIds(ids)}
            onToast={pushToast}
            refreshKey={refreshKey}
          />
        )}
        {page === 'skills' && (
          <SkillsPage
            onToast={pushToast}
            onSkillsChanged={refreshBadgesAndHealth}
            refreshKey={refreshKey}
          />
        )}
        {page === 'projects' && (
          <ProjectsPage
            onFilterMemoryByCwd={filterMemoryByCwd}
            onOpenSession={openSession}
            onToast={pushToast}
            refreshKey={refreshKey}
          />
        )}
        {page === 'quota' && <QuotaPage onToast={pushToast} refreshKey={refreshKey} />}
        {page === 'vault' && <VaultPage onToast={pushToast} refreshKey={refreshKey} />}
        {page === 'doctor' && <DoctorPage onToast={pushToast} refreshKey={refreshKey} />}
      </main>

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        onSelectSession={openSession}
        onSelectProject={filterMemoryByCwd}
        onNavigate={setPage}
      />

      {handoffIds && (
        <HandoffModal
          sessionIds={handoffIds}
          onClose={() => setHandoffIds(null)}
          onToast={pushToast}
        />
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl bg-slate-900/95 text-slate-100 border border-sky-400/35 backdrop-blur-md"
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
