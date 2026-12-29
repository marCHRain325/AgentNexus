import React from 'react';

interface DiffViewerProps {
  diffText: string;
  identical: boolean;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ diffText, identical }) => {
  if (identical || !diffText.trim()) {
    return (
      <div className="p-6 text-center text-xs rounded-xl panel-elevated text-emerald-400">
        两侧 SKILL.md 内容完全一致，无版本差异。
      </div>
    );
  }

  const lines = diffText.split('\n');
  return (
    <div className="rounded-xl overflow-hidden border font-mono-num text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--code-bg)' }}>
      <div className="max-h-[52vh] overflow-auto p-3 space-y-0.5">
        {lines.map((line, i) => {
          let cls = 'text-slate-400';
          let bg = 'transparent';
          if (line.startsWith('+++') || line.startsWith('---')) {
            cls = 'text-sky-400 font-semibold';
          } else if (line.startsWith('@@')) {
            cls = 'text-purple-400';
            bg = 'rgba(167, 139, 250, 0.08)';
          } else if (line.startsWith('+')) {
            cls = 'text-emerald-400';
            bg = 'rgba(16, 185, 129, 0.12)';
          } else if (line.startsWith('-')) {
            cls = 'text-rose-400';
            bg = 'rgba(244, 63, 94, 0.12)';
          }
          return (
            <div key={i} className={`px-2 py-0.5 whitespace-pre-wrap break-all rounded-sm ${cls}`} style={{ backgroundColor: bg }}>
              {line || ' '}
            </div>
          );
        })}
      </div>
    </div>
  );
};
