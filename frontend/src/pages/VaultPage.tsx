import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Edit3,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { VaultItem } from '../types';
import { copyToClipboard } from '../utils/format';
import { MarkdownView } from '../components/MarkdownView';

interface VaultPageProps {
  onToast: (msg: string) => void;
  refreshKey: number;
}

const CATEGORIES = [
  { id: 'all', label: '全部胶囊' },
  { id: 'persona', label: '个人规范' },
  { id: 'handoff', label: '交接模板' },
  { id: 'academic', label: '文档报告' },
  { id: 'engineering', label: '工程开发' },
  { id: 'decision', label: '决策分析' },
  { id: 'snippet', label: '收藏摘录' },
];

export const VaultPage: React.FC<VaultPageProps> = ({ onToast, refreshKey }) => {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  const [editModal, setEditModal] = useState<{
    id?: string;
    category: string;
    title: string;
    description: string;
    content: string;
    tagsText: string;
    pinned: boolean;
  } | null>(null);

  const load = async () => {
    try {
      const list = await api.listVault(category, query);
      setItems(list);
      if (list.length > 0 && (!activeId || !list.some((x) => x.id === activeId))) {
        setActiveId(list[0].id);
      }
    } catch (e: unknown) {
      onToast(`加载保险箱失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 100);
    return () => clearTimeout(t);
  }, [category, query, refreshKey]);

  const activeItem = useMemo(() => items.find((x) => x.id === activeId) || null, [items, activeId]);

  useEffect(() => {
    setVarValues({});
  }, [activeId]);

  const assembledContent = useMemo(() => {
    if (!activeItem) return '';
    let out = activeItem.content;
    for (const v of activeItem.variables) {
      const val = varValues[v]?.trim();
      if (val) {
        out = out.replaceAll(`{{${v}}}`, val);
      }
    }
    return out;
  }, [activeItem, varValues]);

  const handleCopyAssembled = async () => {
    if (!activeItem) return;
    await copyToClipboard(assembledContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
    try {
      const updated = await api.recordVaultUse(activeItem.id);
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch {
      // ignore
    }
    onToast('已复制装配好的上下文胶囊！');
  };

  const handleSave = async () => {
    if (!editModal || !editModal.title.trim()) return;
    try {
      const saved = await api.upsertVault({
        id: editModal.id,
        category: editModal.category,
        title: editModal.title,
        description: editModal.description,
        content: editModal.content,
        tags: editModal.tagsText
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        pinned: editModal.pinned,
      });
      setEditModal(null);
      setActiveId(saved.id);
      onToast('已保存到上下文保险箱');
      await load();
    } catch (e: unknown) {
      onToast(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteVault(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      if (activeId === id) setActiveId(null);
      onToast('已删除该条目');
    } catch (e: unknown) {
      onToast(`删除失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header bar */}
      <div
        className="px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl panel-elevated overflow-x-auto">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => setCategory(c.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  category === c.id ? 'bg-purple-500 text-white' : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl panel-elevated">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模板或收藏..."
              className="bg-transparent outline-none text-xs w-40"
            />
          </div>
        </div>

        <button
          onClick={() =>
            setEditModal({
              category: 'engineering',
              title: '',
              description: '',
              content: '# 模板标题\n\n- 目标：`{{target}}`\n- 约束：{{rules}}\n',
              tagsText: '常用',
              pinned: false,
            })
          }
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-purple-500 hover:bg-purple-400 text-white cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          新建上下文胶囊
        </button>
      </div>

      {/* Master-Detail Split */}
      <div className="flex-1 flex min-h-0">
        {/* Left List */}
        <div
          className="w-[340px] shrink-0 border-r overflow-y-auto p-3 space-y-2"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-sidebar)' }}
        >
          {items.map((it) => {
            const active = it.id === activeId;
            return (
              <div
                key={it.id}
                onClick={() => setActiveId(it.id)}
                className={`p-3.5 rounded-xl transition-all cursor-pointer ${
                  active ? 'bg-purple-500/12' : 'hover:bg-[var(--bg-hover)]'
                }`}
                style={{
                  border: active ? '1px solid rgba(167,139,250,0.4)' : '1px solid transparent',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold truncate flex items-center gap-1.5">
                    {it.pinned && <Pin className="w-3 h-3 text-amber-400 shrink-0" />}
                    {it.title}
                  </span>
                  <span className="text-[10px] font-mono-num shrink-0" style={{ color: 'var(--text-muted)' }}>
                    用过 {it.usage_count} 次
                  </span>
                </div>
                <p className="text-[11px] line-clamp-2 mt-1" style={{ color: 'var(--text-muted)' }}>
                  {it.description || '点击查看与一键装配复制'}
                </p>
                <div className="flex flex-wrap gap-1 mt-2">
                  {it.variables.length > 0 && (
                    <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400">
                      {it.variables.length} 个可填变量
                    </span>
                  )}
                  {it.tags.slice(0, 3).map((t) => (
                    <span key={t} className="text-[10px] px-1.5 py-0.5 rounded panel-elevated">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Interactive Workbench */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0" style={{ backgroundColor: 'var(--bg-canvas)' }}>
          {!activeItem ? (
            <div className="flex-1 flex items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
              选择或创建一个上下文胶囊
            </div>
          ) : (
            <>
              <div
                className="px-6 py-4 border-b flex items-start justify-between gap-3 shrink-0"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <h2 className="text-base font-bold flex items-center gap-2">
                    <Archive className="w-4 h-4 text-purple-400" />
                    {activeItem.title}
                  </h2>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {activeItem.description}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() =>
                      setEditModal({
                        id: activeItem.id,
                        category: activeItem.category,
                        title: activeItem.title,
                        description: activeItem.description,
                        content: activeItem.content,
                        tagsText: activeItem.tags.join(', '),
                        pinned: activeItem.pinned,
                      })
                    }
                    className="p-2 rounded-xl panel-elevated hover:text-sky-400 cursor-pointer"
                    title="编辑模板"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(activeItem.id)}
                    className="p-2 rounded-xl panel-elevated hover:text-rose-400 cursor-pointer"
                    title="删除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleCopyAssembled}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-purple-500 hover:bg-purple-400 text-white cursor-pointer shadow-lg shadow-purple-500/20"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? '已复制' : '一键装配复制'}
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {activeItem.variables.length > 0 && (
                  <div className="rounded-2xl p-4 panel space-y-3">
                    <div className="text-xs font-semibold flex items-center gap-1.5 text-sky-400">
                      <Sparkles className="w-3.5 h-3.5" />
                      动态变量工坊（填入后下方预览自动实时替换）
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {activeItem.variables.map((v) => (
                        <div key={v}>
                          <label className="block text-[11px] font-mono-num mb-1" style={{ color: 'var(--text-secondary)' }}>
                            {`{{${v}}}`}
                          </label>
                          <input
                            value={varValues[v] || ''}
                            onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                            placeholder={`输入 ${v} 的实际值...`}
                            className="w-full px-3 py-2 rounded-xl panel-elevated text-xs outline-none focus:border-sky-400"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-2xl p-5 panel">
                  <MarkdownView content={assembledContent} onCopied={onToast} />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Create/Edit Modal */}
      {editModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => setEditModal(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl p-5 panel shadow-2xl space-y-3.5 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{editModal.id ? '编辑上下文胶囊' : '新建上下文胶囊'}</h3>
              <button onClick={() => setEditModal(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>标题</label>
                <input
                  value={editModal.title}
                  onChange={(e) => setEditModal({ ...editModal, title: e.target.value })}
                  placeholder="例：我的代码审查标准"
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                />
              </div>
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>分类</label>
                <select
                  value={editModal.category}
                  onChange={(e) => setEditModal({ ...editModal, category: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                >
                  {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>简介</label>
                <input
                  value={editModal.description}
                  onChange={(e) => setEditModal({ ...editModal, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                />
              </div>
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>标签（逗号分隔）</label>
                <input
                  value={editModal.tagsText}
                  onChange={(e) => setEditModal({ ...editModal, tagsText: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl panel-elevated outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
                Markdown 内容（支持使用 {'{{变量名}}'} 自动生成填写表单）
              </label>
              <textarea
                value={editModal.content}
                onChange={(e) => setEditModal({ ...editModal, content: e.target.value })}
                rows={11}
                className="w-full p-3 rounded-xl font-mono-num outline-none resize-none"
                style={{ backgroundColor: 'var(--code-bg)', border: '1px solid var(--border-subtle)' }}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editModal.pinned}
                  onChange={(e) => setEditModal({ ...editModal, pinned: e.target.checked })}
                  className="accent-purple-500"
                />
                置顶到保险箱顶部
              </label>
              <div className="flex gap-2">
                <button onClick={() => setEditModal(null)} className="px-3.5 py-2 rounded-xl panel-elevated cursor-pointer">
                  取消
                </button>
                <button
                  onClick={handleSave}
                  className="px-4 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-white font-semibold cursor-pointer"
                >
                  保存胶囊
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
