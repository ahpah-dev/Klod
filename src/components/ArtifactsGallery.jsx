import React, { useState } from 'react';
import { Search, Pin, PinOff, Trash2, Box } from 'lucide-react';

export default function ArtifactsGallery({
  artifacts = [],
  onOpenArtifact,
  onTogglePinArtifact,
  onDeleteArtifact,
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');

  const filtered = artifacts.filter((a) => {
    const matchType = filter === 'all' || a.type === filter;
    const q = query.trim().toLowerCase();
    const matchQ = !q || a.title.toLowerCase().includes(q) || a.content.toLowerCase().includes(q);
    return matchType && matchQ;
  });

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-normal" style={{ fontFamily: 'var(--font-serif)' }}>Artifacts</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
              Interactive apps, diagrams, documents, slides, and code generated across your Klod sessions.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-3 top-2.5" style={{ color: 'var(--text-muted)' }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search artifacts..."
              className="w-full rounded-xl border pl-8 pr-3 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'html', label: 'HTML / Apps' },
            { id: 'react', label: 'React' },
            { id: 'svg', label: 'SVG' },
            { id: 'mermaid', label: 'Diagrams' },
            { id: 'markdown', label: 'Docs' },
            { id: 'slides', label: 'Slides' },
            { id: 'code', label: 'Code' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className="px-3 py-1 rounded-full text-xs font-medium cursor-pointer border"
              style={{
                backgroundColor: filter === t.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: filter === t.id ? 'var(--accent-klod)' : 'var(--border-subtle)',
                color: filter === t.id ? 'var(--accent-klod)' : 'var(--text-secondary)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((art) => (
            <div
              key={art.id}
              onClick={() => onOpenArtifact(art)}
              className="rounded-2xl border overflow-hidden cursor-pointer hover:shadow-md transition flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="p-3.5 h-32 overflow-hidden border-b" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wide" style={{ color: 'var(--accent-klod)' }}>
                    {art.type}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinArtifact(art);
                      }}
                      className="p-1 rounded hover:bg-black/10 cursor-pointer"
                      title={art.pinned ? 'Unpin' : 'Pin to sidebar'}
                    >
                      {art.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteArtifact(art.id);
                      }}
                      className="p-1 rounded hover:bg-red-500/10 text-red-500 cursor-pointer"
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <pre className="text-[11px] font-mono opacity-80 whitespace-pre-wrap line-clamp-4 m-0">
                  {art.content.slice(0, 260)}
                </pre>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="text-xs font-medium truncate">{art.title}</span>
                <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                  v{art.version || 1}
                </span>
              </div>
            </div>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="rounded-2xl border p-12 text-center" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
            <Box size={24} className="mx-auto mb-2" style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm font-medium">No matching artifacts</p>
          </div>
        )}
      </div>
    </div>
  );
}
