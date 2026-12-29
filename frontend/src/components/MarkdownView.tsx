import React, { useMemo, useRef, useEffect } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { copyToClipboard } from '../utils/format';

interface MarkdownViewProps {
  content: string;
  className?: string;
  onCopied?: (msg: string) => void;
}

marked.setOptions({
  gfm: true,
  breaks: true,
});

export const MarkdownView: React.FC<MarkdownViewProps> = ({ content, className = '', onCopied }) => {
  const ref = useRef<HTMLDivElement>(null);

  const html = useMemo(() => {
    try {
      const raw = marked.parse(content || '') as string;
      return DOMPurify.sanitize(raw, {
        FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'script'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
      });
    } catch {
      return DOMPurify.sanitize(content || '');
    }
  }, [content]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pres = el.querySelectorAll('pre');
    pres.forEach((pre) => {
      if (pre.querySelector('.copy-code-btn')) return;
      const btn = document.createElement('button');
      btn.className =
        'copy-code-btn absolute top-2 right-2 px-2 py-0.5 text-[11px] rounded bg-slate-700/80 hover:bg-sky-500/80 text-slate-100 transition-colors cursor-pointer';
      btn.textContent = '复制';
      btn.onclick = async () => {
        const code = pre.querySelector('code')?.textContent || pre.textContent || '';
        await copyToClipboard(code);
        btn.textContent = '已复制';
        onCopied?.('代码片段已复制到剪贴板');
        setTimeout(() => {
          btn.textContent = '复制';
        }, 1500);
      };
      pre.appendChild(btn);
    });
  }, [html, onCopied]);

  return (
    <div
      ref={ref}
      className={`md-body ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
