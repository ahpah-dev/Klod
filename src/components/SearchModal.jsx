import React, { useState, useEffect } from 'react';
import { Search, X, MessageCircle, Folder, Box, Clock, Plug } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function SearchModal({
  open,
  onClose,
  onSelectConversation,
  onSelectProject,
  onOpenArtifact,
  onNavigate,
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      if (!query.trim()) {
        setResults(null);
        return;
      }
      try {
        const res = await apiRequest(`/api/search?q=${encodeURIComponent(query.trim())}`);
        setResults(res);
      } catch {
        // ignore
      }
    }, 160);
    return () => clearTimeout(t);
  }, [query, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start justify-center pt-[12vh] p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
        }}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <Search size={16} style={{ color: 'var(--text-muted)' }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats, messages, projects, artifacts, scheduled tasks..."
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-black/5 cursor-pointer">
            <X size={15} />
          </button>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2 space-y-3">
          {!results && (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              Type keywords to search across everything in Klod
            </div>
          )}

          {results?.conversations?.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--text-muted)' }}>Chats</div>
              {results.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectConversation(c.id);
                    onClose();
                  }}
                  className="w-full flex items-start gap-2.5 px-3 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-left cursor-pointer"
                >
                  <MessageCircle size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--accent-klod)' }} />
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{c.title}</div>
                    {c.snippet && <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{c.snippet}</div>}
                  </div>
                </button>
              ))}
            </div>
          )}

          {results?.projects?.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--text-muted)' }}>Projects</div>
              {results.projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(p.id);
                    onNavigate('projects');
                    onClose();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-left cursor-pointer text-xs"
                >
                  <Folder size={14} style={{ color: 'var(--accent-klod)' }} /> {p.name}
                </button>
              ))}
            </div>
          )}

          {results?.artifacts?.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--text-muted)' }}>Artifacts</div>
              {results.artifacts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    onOpenArtifact(a);
                    onClose();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-left cursor-pointer text-xs"
                >
                  <Box size={14} style={{ color: 'var(--accent-klod)' }} /> {a.title} ({a.type})
                </button>
              ))}
            </div>
          )}

          {results?.scheduled?.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--text-muted)' }}>Scheduled</div>
              {results.scheduled.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onNavigate('scheduled');
                    onClose();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-black/5 text-left cursor-pointer text-xs"
                >
                  <Clock size={14} /> {s.title}
                </button>
              ))}
            </div>
          )}

          {results?.plugins?.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[11px] font-medium uppercase" style={{ color: 'var(--text-muted)' }}>Plugins</div>
              {results.plugins.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    onNavigate('plugins');
                    onClose();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-black/5 text-left cursor-pointer text-xs"
                >
                  <Plug size={14} /> {pl.name}
                </button>
              ))}
            </div>
          )}

          {results &&
            !results.conversations?.length &&
            !results.projects?.length &&
            !results.artifacts?.length &&
            !results.scheduled?.length &&
            !results.plugins?.length && (
              <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                No matches for "{query}"
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
