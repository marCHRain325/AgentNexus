import React, { useEffect, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  GitBranch,
  FolderTree,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { HandoffResponse } from '../types';
import { copyToClipboard } from '../utils/format';
import { MarkdownView } from './MarkdownView';

interface HandoffModalProps {
  sessionIds: string[];
  onClose: () => void;
  onToast: (msg: string) => void;
}

const TARGET_AGENTS = [
  'Antigravity (Gemini Neon)',
  'Antigravity (Claude / GPT)',
  'Codex (VSCode / CLI)',
  'Claude Code',
  'OpenClaw / DeepSeek',
];

export const HandoffModal: React.FC<HandoffModalProps> = ({ sessionIds, onClose, onToast }) => {
  const [mode, setMode] = useState<'compact' | 'balanced' | 'deep'>('balanced');
  const [targetAgent, setTargetAgent] = useState(TARGET_AGENTS[0]);
  const [includeGit, setIncludeGit] = useState(true);
  const [includeTree, setIncludeTree] = useState(true);
  const [extraInstruction, setExtraInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<HandoffResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'raw'>('preview');

  useEffect(() => {
    if (!sessionIds.length) return;
    let alive = true;
    setLoading(true);
    api
      .generateHandoff({
        session_ids: sessionIds,
        mode,
        target_agent: targetAgent,
        include_git: includeGit,
        include_tree: includeTree,
        extra_instruction: extraInstruction,
      })
      .then((res) => {
        if (alive) setResult(res);
      })
      .catch((err) => {
        if (alive) onToast(`生成失败：${err.message}`);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionIds, mode, targetAgent, includeGit, includeTree, extraInstruction, onToast]);

  const handleCopy = async () => {
    if (!result?.markdown) return;
    await copyToClipboard(result.markdown);
    setCopied(true);
    onToast('交接胶囊已复制！可直接粘贴到任何新 AI 对话无缝续接');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveVault = async () => {
    if (!result?.markdown) return;
    try {
      await api.upsertVault({
        category: 'handoff',
        title: `交接胶囊 · ${new Date().toLocaleDateString('zh-CN')} (${result.sessions_included}条会话)`,
        description: `目标接手方：${targetAgent} | 约 ${result.estimated_tokens} Tokens`,
        content: result.markdown,
        tags: ['交接胶囊', targetAgent.split(' ')[0]],
        pinned: false,
      });
      onToast('已存入「上下文保险箱」随时复用');
    } catch (e: unknown) {
      onToast(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden panel"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">跨 AI 无缝交接胶囊工坊</h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                已选中 {sessionIds.length} 条历史会话 · 自动提炼决策脉络 + 敏感密钥脱敏
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div
          className="px-5 py-3 border-b flex flex-wrap items-center gap-3 text-xs"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 p-0.5 rounded-lg panel">
            {(
              [
                ['compact', '精简速接'],
                ['balanced', '标准平衡'],
                ['deep', '深度全景'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setMode(k)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  mode === k ? 'bg-sky-500 text-white' : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <select
            value={targetAgent}
            onChange={(e) => setTargetAgent(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg text-xs panel outline-none cursor-pointer"
          >
            {TARGET_AGENTS.map((ag) => (
              <option key={ag} value={ag}>
                接手方：{ag}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeGit}
              onChange={(e) => setIncludeGit(e.target.checked)}
              className="accent-sky-500"
            />
            <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
            附带 Git 快照
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeTree}
              onChange={(e) => setIncludeTree(e.target.checked)}
              className="accent-sky-500"
            />
            <FolderTree className="w-3.5 h-3.5 text-amber-400" />
            附带目录结构
          </label>

          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={() => setViewMode('preview')}
              className={`px-2 py-1 rounded cursor-pointer ${
                viewMode === 'preview' ? 'bg-sky-500/20 text-sky-400' : 'text-slate-400'
              }`}
            >
              渲染预览
            </button>
            <button
              onClick={() => setViewMode('raw')}
              className={`px-2 py-1 rounded cursor-pointer ${
                viewMode === 'raw' ? 'bg-sky-500/20 text-sky-400' : 'text-slate-400'
              }`}
            >
              Markdown 源码
            </button>
          </div>
        </div>

        {/* Optional custom instruction */}
        <div className="px-5 py-2.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <input
            value={extraInstruction}
            onChange={(e) => setExtraInstruction(e.target.value)}
            placeholder="可选：补充给接手 AI 的具体任务要求（留空则使用默认无缝接力指令）..."
            className="w-full text-xs bg-transparent outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="py-16 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              正在提炼跨 AI 交接上下文...
            </div>
          ) : viewMode === 'preview' ? (
            <MarkdownView content={result?.markdown || ''} onCopied={onToast} />
          ) : (
            <pre className="text-xs font-mono-num whitespace-pre-wrap p-3 rounded-xl panel-elevated">
              {result?.markdown || ''}
            </pre>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="flex items-center gap-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span className="font-mono-num">
              预估消耗：<strong className="text-sky-400">{result?.estimated_tokens ?? 0}</strong> Tokens
            </span>
            <span className="flex items-center gap-1 text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              安全脱敏引擎已保护（拦截 {result?.redacted_count ?? 0} 处疑似凭据）
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSaveVault}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium panel hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-purple-400" />
              存入保险箱
            </button>
            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white transition-colors cursor-pointer shadow-lg shadow-sky-500/20"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已复制交接胶囊' : '一键复制给新 AI'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
