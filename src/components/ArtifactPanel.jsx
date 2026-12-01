import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Copy,
  Check,
  Download,
  ExternalLink,
  Monitor,
  Tablet,
  Smartphone,
  Pin,
  PinOff,
  Wrench,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import mermaid from 'mermaid';
import MarkdownRenderer from './MarkdownRenderer.jsx';

mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose' });

function buildSandboxHtml(artifact) {
  const { type, content } = artifact;
  if (type === 'html') {
    if (/<html[\s>]/i.test(content)) return content;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui,sans-serif;margin:0;padding:16px;}</style></head><body>${content}</body></html>`;
  }
  if (type === 'svg') {
    return `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#faf9f5;">${content}</body></html>`;
  }
  if (type === 'react') {
    const safeCode = JSON.stringify(content);
    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <script src="https://unpkg.com/react@18/umd/react.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>body { margin: 0; font-family: Inter, system-ui, sans-serif; }</style>
</head>
<body>
  <div id="root"></div>
  <script>
    window.addEventListener('error', (e) => {
      window.parent.postMessage({ klodArtifactError: e.message }, '*');
    });
    const raw = ${safeCode};
    const cleaned = raw
      .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['"][^'"]+['"];?\\s*$/gm, '')
      .replace(/export\\s+default\\s+function\\s+(\\w+)/g, 'function $1')
      .replace(/export\\s+default\\s+/g, 'const __DefaultExport = ');
    const matchFn = cleaned.match(/function\\s+([A-Z]\\w*)\\s*\\(/);
    const mountName = cleaned.includes('__DefaultExport') ? '__DefaultExport' : (matchFn ? matchFn[1] : 'App');
    const wrapped = cleaned + '\\n;const { useState, useEffect, useMemo, useRef, useCallback } = React;\\nReactDOM.createRoot(document.getElementById("root")).render(React.createElement(' + mountName + '));';
    try {
      const transpiled = Babel.transform(wrapped, { presets: ['react'] }).code;
      new Function(transpiled)();
    } catch (err) {
      document.getElementById('root').innerHTML = '<pre style="padding:16px;color:#b91c1c;font-size:12px;">' + err.message + '</pre>';
      window.parent.postMessage({ klodArtifactError: err.message }, '*');
    }
  </script>
</body>
</html>`;
  }
  return '';
}

export default function ArtifactPanel({
  artifact,
  onClose,
  onSelectVersion,
  onUpdateArtifactContent,
  onTogglePin,
  onFixWithKlod,
}) {
  const [tab, setTab] = useState('preview'); // 'preview' | 'code'
  const [viewport, setViewport] = useState('desktop'); // 'desktop' | 'tablet' | 'mobile'
  const [copied, setCopied] = useState(false);
  const [svgDiagram, setSvgDiagram] = useState('');
  const [runtimeErr, setRuntimeErr] = useState('');
  const [slideIdx, setSlideIdx] = useState(0);

  const [codeDraft, setCodeDraft] = useState(artifact?.content || '');

  useEffect(() => {
    setCodeDraft(artifact?.content || '');
    setRuntimeErr('');
    setSlideIdx(0);
    if (artifact?.type === 'code') setTab('code');
    else setTab('preview');
  }, [artifact?.id, artifact?.content, artifact?.type]);

  useEffect(() => {
    const onMsg = (e) => {
      if (e.data?.klodArtifactError) setRuntimeErr(String(e.data.klodArtifactError));
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  useEffect(() => {
    if (artifact?.type !== 'mermaid' || !codeDraft.trim()) {
      setSvgDiagram('');
      return;
    }
    let cancelled = false;
    mermaid
      .render(`mmd_${Date.now()}`, codeDraft)
      .then(({ svg }) => {
        if (!cancelled) setSvgDiagram(svg);
      })
      .catch((err) => {
        if (!cancelled) setRuntimeErr(err.message || 'Mermaid syntax error');
      });
    return () => {
      cancelled = true;
    };
  }, [artifact?.type, codeDraft]);

  const slides = useMemo(() => {
    if (artifact?.type !== 'slides') return [];
    return codeDraft
      .split(/\n---+\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [artifact?.type, codeDraft]);

  if (!artifact) return null;

  const currentArtifact = { ...artifact, content: codeDraft };
  const sandboxDoc = buildSandboxHtml(currentArtifact);
  const versions = artifact.versions || [];

  const copyContent = async () => {
    await navigator.clipboard.writeText(codeDraft).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const downloadFile = () => {
    const extMap = { html: 'html', react: 'jsx', svg: 'svg', mermaid: 'mmd', markdown: 'md', slides: 'md' };
    const ext = extMap[artifact.type] || artifact.language || 'txt';
    const blob = new Blob([codeDraft], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(artifact.title || 'artifact').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const popout = () => {
    const html = sandboxDoc || `<pre style="padding:20px;font-family:monospace;white-space:pre-wrap;">${codeDraft.replace(/</g, '&lt;')}</pre>`;
    const blob = new Blob([html], { type: 'text/html' });
    window.open(URL.createObjectURL(blob), '_blank');
  };

  const widthClass = viewport === 'mobile' ? 'max-w-[390px]' : viewport === 'tablet' ? 'max-w-[768px]' : 'w-full';

  return (
    <div
      className="w-full lg:w-[48%] xl:w-[50%] h-full border-l flex flex-col shrink-0 z-20"
      style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Header */}
      <div className="h-12 px-3.5 border-b flex items-center justify-between gap-2 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13.5px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
            {artifact.title}
          </span>
          {versions.length > 1 && (
            <select
              value={artifact.version}
              onChange={(e) => {
                const v = versions.find((x) => x.version === Number(e.target.value));
                if (v) onSelectVersion?.(v);
              }}
              className="text-xs px-1.5 py-0.5 rounded border bg-transparent"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  v{v.version}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center rounded-lg p-0.5 mr-1" style={{ backgroundColor: 'var(--bg-surface-muted)' }}>
            <button
              type="button"
              onClick={() => setTab('preview')}
              className="px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: tab === 'preview' ? 'var(--bg-surface)' : 'transparent',
                color: tab === 'preview' ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              Preview
            </button>
            <button
              type="button"
              onClick={() => setTab('code')}
              className="px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: tab === 'code' ? 'var(--bg-surface)' : 'transparent',
                color: tab === 'code' ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              Code
            </button>
          </div>

          {tab === 'preview' && (artifact.type === 'html' || artifact.type === 'react') && (
            <div className="hidden sm:flex items-center gap-0.5 mr-1">
              {[
                { id: 'desktop', Icon: Monitor },
                { id: 'tablet', Icon: Tablet },
                { id: 'mobile', Icon: Smartphone },
              ].map(({ id, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewport(id)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{
                    backgroundColor: viewport === id ? 'var(--bg-sidebar-active)' : 'transparent',
                    color: viewport === id ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  <Icon size={14} />
                </button>
              ))}
            </div>
          )}

          {onTogglePin && (
            <button
              type="button"
              onClick={() => onTogglePin(artifact)}
              title={artifact.pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              style={{ color: artifact.pinned ? 'var(--accent-klod)' : 'var(--text-secondary)' }}
            >
              {artifact.pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
          )}
          <button type="button" onClick={copyContent} title="Copy" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <button type="button" onClick={downloadFile} title="Download" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <Download size={14} />
          </button>
          <button type="button" onClick={popout} title="Open in new tab" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <ExternalLink size={14} />
          </button>
          <button type="button" onClick={onClose} title="Close panel" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Runtime error banner + 1-click Fix with Klod */}
      {runtimeErr && (
        <div className="px-3.5 py-2 bg-red-500/10 border-b border-red-500/20 flex items-center justify-between gap-2 text-xs text-red-600 dark:text-red-400">
          <span className="truncate">{runtimeErr}</span>
          {onFixWithKlod && (
            <button
              type="button"
              onClick={() => onFixWithKlod(artifact, runtimeErr)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-600 text-white shrink-0 cursor-pointer"
            >
              <Wrench size={11} /> Fix with Klod
            </button>
          )}
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 overflow-auto flex justify-center" style={{ backgroundColor: tab === 'preview' ? 'var(--bg-surface-muted)' : '#1a1917' }}>
        {tab === 'code' ? (
          <textarea
            value={codeDraft}
            onChange={(e) => {
              setCodeDraft(e.target.value);
              onUpdateArtifactContent?.(artifact, e.target.value);
            }}
            spellCheck={false}
            className="w-full h-full p-4 bg-[#1a1917] text-zinc-100 font-mono text-[13px] leading-relaxed outline-none resize-none"
          />
        ) : artifact.type === 'html' || artifact.type === 'react' || artifact.type === 'svg' ? (
          <div className={`${widthClass} h-full bg-white transition-all duration-200 shadow-xs`}>
            <iframe
              title={artifact.title}
              sandbox="allow-scripts allow-modals"
              srcDoc={sandboxDoc}
              className="w-full h-full border-0"
            />
          </div>
        ) : artifact.type === 'mermaid' ? (
          <div className="p-6 w-full flex items-center justify-center overflow-auto">
            {svgDiagram ? (
              <div className="bg-white p-6 rounded-2xl border shadow-xs" dangerouslySetInnerHTML={{ __html: svgDiagram }} />
            ) : (
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Rendering Mermaid diagram...</div>
            )}
          </div>
        ) : artifact.type === 'slides' ? (
          <div className="p-6 w-full flex flex-col items-center justify-center">
            <div
              className="w-full max-w-2xl aspect-[16/9] rounded-2xl border p-8 flex flex-col justify-center shadow-sm overflow-y-auto"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
            >
              <MarkdownRenderer content={slides[slideIdx] || codeDraft} />
            </div>
            {slides.length > 1 && (
              <div className="flex items-center gap-3 mt-4 text-xs">
                <button
                  type="button"
                  disabled={slideIdx <= 0}
                  onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                  className="p-1.5 rounded-lg border disabled:opacity-35 cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <ChevronLeft size={14} />
                </button>
                <span>Slide {slideIdx + 1} / {slides.length}</span>
                <button
                  type="button"
                  disabled={slideIdx >= slides.length - 1}
                  onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                  className="p-1.5 rounded-lg border disabled:opacity-35 cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        ) : artifact.type === 'markdown' ? (
          <div className="w-full max-w-2xl p-8 my-4 rounded-2xl border shadow-xs overflow-y-auto" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <MarkdownRenderer content={codeDraft} />
          </div>
        ) : (
          <pre className="w-full h-full p-4 bg-[#1a1917] text-zinc-100 font-mono text-[13px] overflow-auto m-0">{codeDraft}</pre>
        )}
      </div>
    </div>
  );
}
