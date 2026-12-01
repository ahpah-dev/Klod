import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import hljs from 'highlight.js';
import { Check, Copy, Sparkles } from 'lucide-react';

function CodeBlock({ inline, className, children, onOpenAsArtifact }) {
  const [copied, setCopied] = useState(false);
  const raw = String(children).replace(/\n$/, '');
  const langMatch = /language-([\w-]+)/.exec(className || '');
  const lang = langMatch ? langMatch[1] : '';

  if (inline) {
    return (
      <code
        className="px-1.5 py-0.5 rounded text-[0.87em] font-mono"
        style={{ backgroundColor: 'var(--bg-chip)' }}
      >
        {children}
      </code>
    );
  }

  let highlighted = raw;
  try {
    if (lang && hljs.getLanguage(lang)) {
      highlighted = hljs.highlight(raw, { language: lang }).value;
    } else {
      highlighted = hljs.highlightAuto(raw).value;
    }
  } catch {
    highlighted = raw;
  }

  const copyCode = async () => {
    await navigator.clipboard.writeText(raw).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border" style={{ borderColor: 'var(--border-strong)', backgroundColor: '#1e1e1c' }}>
      <div className="flex items-center justify-between px-3.5 py-1.5 text-[11.5px] text-zinc-400 border-b border-white/10">
        <span className="font-mono">{lang || 'code'}</span>
        <div className="flex items-center gap-2">
          {onOpenAsArtifact && (
            <button
              type="button"
              onClick={() => onOpenAsArtifact({ title: `${lang || 'Code'} snippet`, type: lang === 'html' ? 'html' : lang === 'svg' ? 'svg' : lang === 'mermaid' ? 'mermaid' : lang === 'jsx' ? 'react' : 'code', language: lang || 'text', content: raw })}
              className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
            >
              <Sparkles size={12} /> Open Artifact
            </button>
          )}
          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed m-0">
        <code className="hljs font-mono" dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
    </div>
  );
}

export default function MarkdownRenderer({ content = '', onOpenAsArtifact }) {
  return (
    <div className="klod-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code(props) {
            return <CodeBlock {...props} onOpenAsArtifact={onOpenAsArtifact} />;
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-[#D97757]/50 hover:decoration-[#D97757]"
                style={{ color: 'var(--accent-klod)' }}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
