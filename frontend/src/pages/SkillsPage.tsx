import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Download,
  Edit3,
  FileCode2,
  GitCompare,
  History,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { ProjectSkillInfo, SkillMatrixResponse, SkillMatrixRow } from '../types';
import { formatDateTime } from '../utils/format';
import { DiffViewer } from '../components/DiffViewer';

interface SkillsPageProps {
  onToast: (msg: string) => void;
  onSkillsChanged: () => void;
  refreshKey: number;
}

export const SkillsPage: React.FC<SkillsPageProps> = ({
  onToast,
  onSkillsChanged,
  refreshKey,
}) => {
  const [data, setData] = useState<SkillMatrixResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'matrix' | 'project' | 'extras'>('matrix');
  const [filterMode, setFilterMode] = useState<'all' | 'diff' | 'partial'>('all');

  // Modals
  const [diffModal, setDiffModal] = useState<{
    folderName: string;
    left: string;
    right: string;
    diffText: string;
    identical: boolean;
  } | null>(null);

  const [editModal, setEditModal] = useState<{
    agentId: string;
    folderName: string;
    content: string;
    isNew: boolean;
  } | null>(null);

  const [importModal, setImportModal] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importTargets, setImportTargets] = useState<string[]>(['claude', 'codex', 'antigravity']);
  const [importing, setImporting] = useState(false);

  const [showBackups, setShowBackups] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.getSkills();
      setData(res);
    } catch (e: unknown) {
      onToast(`加载 Skill 矩阵失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshKey]);

  const handleSyncToTarget = async (
    folderName: string,
    sourceAgent: string,
    targetAgents: string[],
    customPath?: string
  ) => {
    setBusyKey(`${folderName}:${targetAgents.join(',')}`);
    try {
      const res = await api.syncSkill({
        folder_name: folderName,
        source_agent: sourceAgent,
        target_agents: targetAgents,
        source_custom_path: customPath,
      });
      onToast(`已安全同步「${folderName}」至 ${res.synced.length} 个 Agent（原版已自动备份）`);
      await load();
      onSkillsChanged();
    } catch (e: unknown) {
      onToast(`同步失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncAllTargets = (row: SkillMatrixRow) => {
    // Pick the most recently updated installed agent as source
    const installed = Object.entries(row.installations)
      .filter(([, info]) => !!info)
      .sort((a, b) => (b[1]!.updated_at || 0) - (a[1]!.updated_at || 0));
    if (!installed.length) return;
    const sourceAgent = installed[0][0];
    const targetAgents = (data?.targets || []).map((t) => t.id).filter((id) => id !== sourceAgent);
    handleSyncToTarget(row.folder_name, sourceAgent, targetAgents);
  };

  const openDiff = async (row: SkillMatrixRow) => {
    const installed = Object.keys(row.installations).filter((k) => !!row.installations[k]);
    if (installed.length < 2) return;
    const [left, right] = installed;
    try {
      const res = await api.diffSkill(row.folder_name, left, right);
      setDiffModal({
        folderName: row.folder_name,
        left,
        right,
        diffText: res.diff,
        identical: res.identical,
      });
    } catch (e: unknown) {
      onToast(`对比失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const switchDiffPair = async (folderName: string, left: string, right: string) => {
    try {
      const res = await api.diffSkill(folderName, left, right);
      setDiffModal({ folderName, left, right, diffText: res.diff, identical: res.identical });
    } catch {
      // ignore
    }
  };

  const openEditor = async (agentId: string, folderName: string) => {
    try {
      const res = await api.readSkillContent(agentId, folderName);
      setEditModal({ agentId, folderName, content: res.content, isNew: false });
    } catch (e: unknown) {
      onToast(`读取失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSaveSkill = async () => {
    if (!editModal) return;
    try {
      await api.saveSkill({
        agent_id: editModal.agentId,
        folder_name: editModal.folderName.trim(),
        content: editModal.content,
      });
      onToast(`已保存 ${editModal.agentId}/${editModal.folderName}/SKILL.md`);
      setEditModal(null);
      await load();
      onSkillsChanged();
    } catch (e: unknown) {
      onToast(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleImportGithub = async () => {
    if (!importUrl.trim()) return;
    setImporting(true);
    try {
      const res = await api.importSkills({
        repo_url: importUrl.trim(),
        target_agents: importTargets,
      });
      onToast(`成功从 GitHub 导入 ${res.installed_count} 个 Skill 到 ${importTargets.length} 个 Agent！`);
      setImportModal(false);
      setImportUrl('');
      await load();
      onSkillsChanged();
    } catch (e: unknown) {
      onToast(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImporting(false);
    }
  };

  const handleRollback = async (backupId: string) => {
    try {
      const res = await api.rollbackBackup(backupId);
      onToast(`已成功回滚 ${res.target_agent}/${res.skill_name} 到备份版本`);
      await load();
      onSkillsChanged();
    } catch (e: unknown) {
      onToast(`回滚失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const filteredSkills = (data?.skills || []).filter((r) => {
    if (filterMode === 'diff' && !r.has_diff) return false;
    if (filterMode === 'partial' && r.installed_count >= r.total_targets) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      r.folder_name.toLowerCase().includes(q) ||
      r.display_name.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q)
    );
  });

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Layers className="w-5 h-5 text-amber-400" />
            全域 Skill 同步矩阵
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            告别在 Claude / Codex / Antigravity / OpenClaw 里重复手动装同一套技能——一键跨端对齐、Diff 对比、自动快照防误覆盖。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowBackups(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium panel hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-purple-400" />
            备份回滚 ({data?.backups.length ?? 0})
          </button>
          <button
            onClick={() =>
              setEditModal({
                agentId: 'antigravity',
                folderName: 'my-custom-skill',
                content:
                  '---\nname: my-custom-skill\ndescription: "描述这个技能的触发条件与核心用途"\n---\n\n# 技能执行规范\n\n1. 第一步做什么\n2. 验收标准是什么\n',
                isNew: true,
              })
            }
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium panel hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400" />
            新建 Skill
          </button>
          <button
            onClick={() => setImportModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer shadow-lg shadow-sky-500/20"
          >
            <Download className="w-3.5 h-3.5" />
            从 GitHub 批量导入
          </button>
        </div>
      </div>

      {/* Agent coverage stat strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {(data?.targets || []).map((t) => (
          <div key={t.id} className="rounded-xl p-3.5 panel flex items-center justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
                {t.name}
              </div>
              <div className="text-[10px] font-mono-num truncate mt-1" style={{ color: 'var(--text-muted)' }}>
                {t.path}
              </div>
            </div>
            <span className="text-xl font-bold font-mono-num ml-2" style={{ color: t.color }}>
              {data?.stats.by_agent[t.id] ?? 0}
            </span>
          </div>
        ))}
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl panel">
          {(
            [
              ['matrix', `全局矩阵 (${data?.skills.length ?? 0})`],
              ['project', `项目级 Skills (${data?.project_skills.length ?? 0})`],
              [
                'extras',
                `插件生态 (${
                  (data?.extras.openclaw_plugin_skills.length ?? 0) +
                  (data?.extras.gemini_plugins.length ?? 0)
                })`,
              ],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                tab === id ? 'bg-sky-500 text-white' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {tab === 'matrix' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl panel text-xs">
              {(
                [
                  ['all', '全部'],
                  ['diff', `有差异 (${data?.stats.diff_skills ?? 0})`],
                  ['partial', '待全端同步'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  onClick={() => setFilterMode(m)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    filterMode === m ? 'bg-amber-500/20 text-amber-400 font-medium' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl panel">
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选 Skill 名称或描述..."
                className="bg-transparent outline-none text-xs w-44"
              />
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: Matrix Table */}
      {tab === 'matrix' && (
        <div className="rounded-2xl panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  className="text-[11px] font-semibold border-b"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <th className="py-3 px-4 w-[310px]">Skill 名称与说明</th>
                  {(data?.targets || []).map((t) => (
                    <th key={t.id} className="py-3 px-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: t.color }} />
                        {t.name}
                      </span>
                    </th>
                  ))}
                  <th className="py-3 px-4 text-right min-w-[185px] whitespace-nowrap">一键操作</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {loading && !data ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                      正在扫描所有 Agent 的 Skill 仓库...
                    </td>
                  </tr>
                ) : (
                  filteredSkills.map((row) => {
                    const installedAgents = Object.keys(row.installations).filter(
                      (k) => !!row.installations[k]
                    );
                    const primarySource = installedAgents[0] || 'claude';
                    return (
                      <tr
                        key={row.key}
                        className="hover:bg-[var(--bg-hover)] transition-colors text-xs"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold font-mono-num">{row.folder_name}</span>
                            {row.has_diff && (
                              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 whitespace-nowrap shrink-0">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" /> 版本不同
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] line-clamp-1 mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {row.description || '无描述'}
                          </p>
                        </td>

                        {(data?.targets || []).map((t) => {
                          const inst = row.installations[t.id];
                          const isBusy = busyKey === `${row.folder_name}:${t.id}`;
                          return (
                            <td key={t.id} className="py-3 px-3 text-center">
                              {inst ? (
                                <button
                                  onClick={() => openEditor(t.id, inst.folder_name)}
                                  title={`点击查看/编辑 ${t.name} 版本 (SHA ${inst.hash})`}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-mono-num transition-colors cursor-pointer ${
                                    row.has_diff
                                      ? 'bg-amber-500/12 text-amber-300 border border-amber-500/30 hover:bg-amber-500/20'
                                      : 'bg-emerald-500/12 text-emerald-400 border border-emerald-500/25 hover:bg-emerald-500/20'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                  {inst.hash.slice(0, 6)}
                                </button>
                              ) : (
                                <button
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleSyncToTarget(row.folder_name, primarySource, [t.id])
                                  }
                                  title={`从 ${primarySource} 一键同步到 ${t.name}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border border-dashed text-slate-400 hover:text-sky-400 hover:border-sky-400/60 transition-colors cursor-pointer"
                                  style={{ borderColor: 'var(--border-strong)' }}
                                >
                                  <Plus className="w-3 h-3" />
                                  {isBusy ? '同步中' : '同步'}
                                </button>
                              )}
                            </td>
                          );
                        })}

                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {installedAgents.length >= 2 && (
                              <button
                                onClick={() => openDiff(row)}
                                title="对比不同 Agent 上的内容差异"
                                className="p-1.5 rounded-lg panel-elevated hover:text-amber-400 cursor-pointer"
                              >
                                <GitCompare className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => openEditor(primarySource, row.folder_name)}
                              title="编辑 SKILL.md"
                              className="p-1.5 rounded-lg panel-elevated hover:text-sky-400 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleSyncAllTargets(row)}
                              title="以最新版为准，一键对齐全部 4 个 Agent"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-sky-500/15 text-sky-400 border border-sky-400/25 hover:bg-sky-500/25 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <ArrowRightLeft className="w-3 h-3 shrink-0" />
                              全端对齐
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Project-level Skills */}
      {tab === 'project' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data?.project_skills || []).map((ps: ProjectSkillInfo) => (
            <div key={ps.path} className="rounded-2xl p-4 panel flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm font-mono-num">{ps.folder_name}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-400">
                    项目：{ps.project_name}
                  </span>
                </div>
                <p className="text-xs mt-2 line-clamp-3" style={{ color: 'var(--text-secondary)' }}>
                  {ps.description || '项目专属 Skill'}
                </p>
                <div className="text-[10px] font-mono-num mt-2 truncate" style={{ color: 'var(--text-muted)' }}>
                  {ps.path}
                </div>
              </div>
              <button
                onClick={() =>
                  handleSyncToTarget(
                    ps.folder_name,
                    `project:${ps.project_name}`,
                    ['antigravity', 'claude', 'codex'],
                    ps.path
                  )
                }
                className="w-full py-2 rounded-xl text-xs font-medium bg-sky-500/15 text-sky-400 border border-sky-400/30 hover:bg-sky-500/25 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                提升为全局 Skill（同步至 AGY/Claude/Codex）
              </button>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: Plugin Extras */}
      {tab === 'extras' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl p-5 panel space-y-3">
            <h3 className="text-sm font-bold">Antigravity / Gemini 已安装插件 ({data?.extras.gemini_plugins.length ?? 0})</h3>
            <div className="space-y-2">
              {(data?.extras.gemini_plugins || []).map((p) => (
                <div key={p.name} className="p-3 rounded-xl panel-elevated flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold font-mono-num">{p.name}</div>
                    <div className="text-[10px] font-mono-num mt-0.5" style={{ color: 'var(--text-muted)' }}>{p.path}</div>
                  </div>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-400">
                    {p.has_skills ? '含内置 Skills' : '原生扩展'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl p-5 panel space-y-3">
            <h3 className="text-sm font-bold">OpenClaw 插件技能 ({data?.extras.openclaw_plugin_skills.length ?? 0})</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(data?.extras.openclaw_plugin_skills || []).map((s) => (
                <div key={s.folder_name} className="p-3 rounded-xl panel-elevated">
                  <div className="text-xs font-semibold font-mono-num text-purple-400">{s.folder_name}</div>
                  <div className="text-[11px] line-clamp-2 mt-1" style={{ color: 'var(--text-muted)' }}>
                    {s.description || s.path}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Diff Modal */}
      {diffModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => setDiffModal(null)}
        >
          <div
            className="w-full max-w-4xl rounded-2xl p-5 panel shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitCompare className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold font-mono-num">Diff 对比：{diffModal.folderName}/SKILL.md</h3>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <select
                  value={diffModal.left}
                  onChange={(e) => switchDiffPair(diffModal.folderName, e.target.value, diffModal.right)}
                  className="px-2 py-1 rounded-lg panel-elevated outline-none"
                >
                  {(data?.targets || []).map((t) => (
                    <option key={t.id} value={t.id}>左侧：{t.name}</option>
                  ))}
                </select>
                <span>vs</span>
                <select
                  value={diffModal.right}
                  onChange={(e) => switchDiffPair(diffModal.folderName, diffModal.left, e.target.value)}
                  className="px-2 py-1 rounded-lg panel-elevated outline-none"
                >
                  {(data?.targets || []).map((t) => (
                    <option key={t.id} value={t.id}>右侧：{t.name}</option>
                  ))}
                </select>
                <button onClick={() => setDiffModal(null)} className="p-1 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <DiffViewer diffText={diffModal.diffText} identical={diffModal.identical} />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  handleSyncToTarget(diffModal.folderName, diffModal.left, [diffModal.right]);
                  setDiffModal(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 text-white hover:bg-sky-400 cursor-pointer"
              >
                用左侧 ({diffModal.left}) 覆盖右侧 ({diffModal.right})
              </button>
              <button
                onClick={() => {
                  handleSyncToTarget(diffModal.folderName, diffModal.right, [diffModal.left]);
                  setDiffModal(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500 text-white hover:bg-emerald-400 cursor-pointer"
              >
                用右侧 ({diffModal.right}) 覆盖左侧 ({diffModal.left})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit / Create Skill Modal */}
      {editModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => setEditModal(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl p-5 panel shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-bold">
                  {editModal.isNew ? '新建自定义 Skill' : `编辑 ${editModal.agentId} / ${editModal.folderName}`}
                </h3>
              </div>
              <button onClick={() => setEditModal(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {editModal.isNew && (
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>目标 Agent</label>
                  <select
                    value={editModal.agentId}
                    onChange={(e) => setEditModal({ ...editModal, agentId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                  >
                    {(data?.targets || []).map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>Skill 文件夹名（英文/连字符）</label>
                  <input
                    value={editModal.folderName}
                    onChange={(e) => setEditModal({ ...editModal, folderName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl panel-elevated outline-none font-mono-num"
                  />
                </div>
              </div>
            )}

            <textarea
              value={editModal.content}
              onChange={(e) => setEditModal({ ...editModal, content: e.target.value })}
              className="flex-1 min-h-[380px] p-3.5 rounded-xl font-mono-num text-xs outline-none resize-none"
              style={{ backgroundColor: 'var(--code-bg)', border: '1px solid var(--border-subtle)', color: 'var(--text-primary)' }}
            />

            <div className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--text-muted)' }}>保存前系统会自动备份原版本，支持随时一键回滚</span>
              <div className="flex gap-2">
                <button
                  onClick={() => setEditModal(null)}
                  className="px-3.5 py-2 rounded-xl panel-elevated cursor-pointer"
                >
                  取消
                </button>
                <button
                  onClick={handleSaveSkill}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  保存 SKILL.md
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GitHub Import Modal */}
      {importModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => setImportModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl p-5 panel shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Download className="w-4 h-4 text-sky-400" />
                从 GitHub 一键批量安装 Skill
              </h3>
              <button onClick={() => setImportModal(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <label className="block" style={{ color: 'var(--text-secondary)' }}>GitHub 仓库 URL</label>
              <input
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                className="w-full px-3 py-2.5 rounded-xl panel-elevated outline-none font-mono-num"
              />
            </div>
            <div className="space-y-2 text-xs">
              <label className="block" style={{ color: 'var(--text-secondary)' }}>同步安装到哪些 Agent？</label>
              <div className="grid grid-cols-2 gap-2">
                {(data?.targets || []).map((t) => {
                  const checked = importTargets.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`flex items-center gap-2 p-2.5 rounded-xl cursor-pointer panel-elevated ${
                        checked ? 'border-sky-400/50' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setImportTargets((prev) =>
                            prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                          )
                        }
                        className="accent-sky-500"
                      />
                      <span>{t.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setImportModal(false)} className="px-3.5 py-2 rounded-xl text-xs panel-elevated cursor-pointer">
                取消
              </button>
              <button
                disabled={importing || !importUrl.trim()}
                onClick={handleImportGithub}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white disabled:opacity-50 cursor-pointer"
              >
                {importing ? '克隆与分发中...' : '开始拉取并批量安装'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Backups Rollback Drawer */}
      {showBackups && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
          onClick={() => setShowBackups(false)}
        >
          <div
            className="w-full max-w-md h-full p-5 panel flex flex-col space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <History className="w-4 h-4 text-purple-400" />
                Skill 变更快照与一键回滚
              </h3>
              <button onClick={() => setShowBackups(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5">
              {(data?.backups || []).length === 0 ? (
                <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  暂无备份记录。每次同步覆盖或编辑 Skill 时都会自动生成安全快照。
                </div>
              ) : (
                data!.backups.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl panel-elevated space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold font-mono-num">
                        {b.target_agent} / {b.skill_name}
                      </span>
                      <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                        {formatDateTime(b.created_at)}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      触发动作：{b.action}
                    </div>
                    {b.exists && (
                      <button
                        onClick={() => handleRollback(b.id)}
                        className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-500/15 text-purple-400 hover:bg-purple-500/25 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        回滚到此快照
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
