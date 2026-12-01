import React, { useState } from 'react';
import { X, Plus, Trash2, Check } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function SettingsModal({
  open,
  initialTab = 'profile',
  onClose,
  settings,
  onSaveSettings,
  memories = [],
  onRefreshMemories,
  styles = [],
  onRefreshStyles,
}) {
  const [tab, setTab] = useState(initialTab);
  const [newMem, setNewMem] = useState('');
  const [newStyle, setNewStyle] = useState({ name: '', prompt: '' });
  const [extProv, setExtProv] = useState({ name: '', baseUrl: '', apiKey: '', modelsText: '' });

  if (!open || !settings) return null;

  const patch = async (obj) => {
    await onSaveSettings(obj);
  };

  const addMemory = async (e) => {
    e.preventDefault();
    if (!newMem.trim()) return;
    await apiRequest('/api/memory', { method: 'POST', body: { content: newMem.trim(), category: 'fact' } });
    setNewMem('');
    onRefreshMemories();
  };

  const deleteMemory = async (id) => {
    await apiRequest(`/api/memory/${id}`, { method: 'DELETE' });
    onRefreshMemories();
  };

  const addStyle = async (e) => {
    e.preventDefault();
    if (!newStyle.name.trim()) return;
    await apiRequest('/api/styles', { method: 'POST', body: newStyle });
    setNewStyle({ name: '', prompt: '' });
    onRefreshStyles();
  };

  const deleteStyle = async (id) => {
    await apiRequest(`/api/styles/${id}`, { method: 'DELETE' });
    onRefreshStyles();
  };

  const addExternalProvider = async (e) => {
    e.preventDefault();
    const models = extProv.modelsText.split(',').map((s) => s.trim()).filter(Boolean);
    const list = [...(settings.externalProviders || []), { id: `p_${Date.now()}`, name: extProv.name, baseUrl: extProv.baseUrl, apiKey: extProv.apiKey, models }];
    await patch({ externalProviders: list });
    setExtProv({ name: '', baseUrl: '', apiKey: '', modelsText: '' });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[85vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)', boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
          <h2 className="text-base font-semibold">Klod Settings</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Left Tabs */}
          <div className="w-44 border-r p-2 space-y-1 shrink-0" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
            {[
              { id: 'profile', label: 'Profile & Greetings' },
              { id: 'appearance', label: 'Appearance' },
              { id: 'engine', label: 'Engine & MTP' },
              { id: 'memory', label: 'Memory' },
              { id: 'styles', label: 'Writing Styles' },
              { id: 'providers', label: 'External APIs' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: tab === t.id ? 'var(--bg-sidebar-active)' : 'transparent',
                  color: tab === t.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Right Pane */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {tab === 'profile' && (
              <div className="space-y-4">
                <div>
                  <label className="block font-medium mb-1">First name (optional)</label>
                  <input
                    value={settings.profile?.firstName || ''}
                    onChange={(e) => patch({ profile: { firstName: e.target.value } })}
                    placeholder="e.g. David"
                    className="w-full rounded-xl border px-3 py-2 outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Greeting Rotation Style</label>
                  <select
                    value={settings.appearance?.greetingStyle || 'claude'}
                    onChange={(e) => patch({ appearance: { greetingStyle: e.target.value } })}
                    className="w-full rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <option value="claude">Authentic Claude Style ("Coffee and Klod time", "Let's noodle", "Good evening"...)</option>
                    <option value="time">Time-of-day only ("Good morning", "Good afternoon", "Good evening")</option>
                    <option value="minimal">Minimal ("How can I help you today?")</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Beverage Vibe</label>
                  <select
                    value={settings.appearance?.beverageStyle || 'coffee'}
                    onChange={(e) => patch({ appearance: { beverageStyle: e.target.value } })}
                    className="w-full rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <option value="coffee">Coffee ("Coffee and Klod time")</option>
                    <option value="tea">Tea / Cuppa ("Cuppa and Klod?", "Tea and Klod time")</option>
                    <option value="all">Both</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!settings.appearance?.personalizeGreeting}
                    onChange={(e) => patch({ appearance: { personalizeGreeting: e.target.checked } })}
                  />
                  Include my first name in dynamic greetings
                </label>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-4">
                <div>
                  <label className="block font-medium mb-1">Theme</label>
                  <select
                    value={settings.appearance?.theme || 'light'}
                    onChange={(e) => patch({ appearance: { theme: e.target.value } })}
                    className="w-full rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <option value="light">Light (Warm Claude Paper)</option>
                    <option value="dark">Dark (Warm Obsidian)</option>
                    <option value="system">System Auto</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Prose Font</label>
                  <select
                    value={settings.appearance?.chatFont || 'default'}
                    onChange={(e) => patch({ appearance: { chatFont: e.target.value } })}
                    className="w-full rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <option value="default">Humanist Sans</option>
                    <option value="serif">Literary Serif</option>
                    <option value="mono">Monospace</option>
                  </select>
                </div>
              </div>
            )}

            {tab === 'engine' && (
              <div className="space-y-4">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={settings.generation?.mtpAuto !== false}
                    onChange={(e) => patch({ generation: { mtpAuto: e.target.checked } })}
                  />
                  Automatically enable Multi-Token Prediction (MTP) on every supported model
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={settings.generation?.blackwellEngine !== false}
                    onChange={(e) => patch({ generation: { blackwellEngine: e.target.checked } })}
                  />
                  Enable Blackwell sm_120 Acceleration (12 GB VRAM budget, FlashAttention, KV Quant & N-gram Fallback)
                </label>
                <div>
                  <label className="block font-medium mb-1">Master System Prompt</label>
                  <textarea
                    rows={4}
                    value={settings.generation?.systemPrompt || ''}
                    onChange={(e) => patch({ generation: { systemPrompt: e.target.value } })}
                    placeholder="Optional global system instructions..."
                    className="w-full rounded-xl border p-2.5 outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Temperature</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="2"
                      value={settings.generation?.temperature ?? 0.7}
                      onChange={(e) => patch({ generation: { temperature: Number(e.target.value) } })}
                      className="w-full rounded-xl border px-3 py-2"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Default Context Tokens</label>
                    <input
                      type="number"
                      step="1024"
                      min="1024"
                      value={settings.generation?.defaultContext ?? 8192}
                      onChange={(e) => patch({ generation: { defaultContext: Number(e.target.value) } })}
                      className="w-full rounded-xl border px-3 py-2"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'memory' && (
              <div className="space-y-3">
                <p style={{ color: 'var(--text-muted)' }}>Klod remembers these facts across all non-incognito conversations.</p>
                <form onSubmit={addMemory} className="flex gap-2">
                  <input
                    value={newMem}
                    onChange={(e) => setNewMem(e.target.value)}
                    placeholder="Add a memory (e.g. I code mostly in Python and Rust on RTX 5070)"
                    className="flex-1 rounded-xl border px-3 py-2 outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                  <button type="submit" className="px-3.5 py-2 rounded-xl text-white font-medium cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                    Add
                  </button>
                </form>
                <div className="space-y-1.5">
                  {memories.map((m) => (
                    <div key={m.id} className="flex items-center justify-between px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                      <span>{m.content}</span>
                      <button type="button" onClick={() => deleteMemory(m.id)} className="text-red-500 p-1 cursor-pointer">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'styles' && (
              <div className="space-y-3">
                <form onSubmit={addStyle} className="space-y-2 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                  <input
                    required
                    value={newStyle.name}
                    onChange={(e) => setNewStyle({ ...newStyle, name: e.target.value })}
                    placeholder="New style name"
                    className="w-full rounded-lg border px-2.5 py-1.5 outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                  <textarea
                    required
                    rows={2}
                    value={newStyle.prompt}
                    onChange={(e) => setNewStyle({ ...newStyle, prompt: e.target.value })}
                    placeholder="Writing style prompt..."
                    className="w-full rounded-lg border p-2 outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                  <button type="submit" className="px-3 py-1.5 rounded-lg text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                    Save Style
                  </button>
                </form>
                <div className="space-y-1.5">
                  {styles.map((s) => (
                    <div key={s.id} className="flex items-center justify-between px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div>
                        <div className="font-semibold">{s.name}</div>
                        <div style={{ color: 'var(--text-muted)' }}>{s.description || s.prompt}</div>
                      </div>
                      {!s.builtin && (
                        <button type="button" onClick={() => deleteStyle(s.id)} className="text-red-500 p-1 cursor-pointer">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'providers' && (
              <div className="space-y-3">
                <p style={{ color: 'var(--text-muted)' }}>
                  Optional: connect any OpenAI-compatible local or cloud endpoint (e.g. LM Studio, vLLM, 9Router, Anthropic proxy) alongside Klod's native local engine.
                </p>
                <form onSubmit={addExternalProvider} className="space-y-2 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                  <div className="grid grid-cols-2 gap-2">
                    <input required value={extProv.name} onChange={(e) => setExtProv({ ...extProv, name: e.target.value })} placeholder="Provider Name" className="rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }} />
                    <input required value={extProv.baseUrl} onChange={(e) => setExtProv({ ...extProv, baseUrl: e.target.value })} placeholder="http://127.0.0.1:20128/v1" className="rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={extProv.apiKey} onChange={(e) => setExtProv({ ...extProv, apiKey: e.target.value })} placeholder="API key (optional)" type="password" className="rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }} />
                    <input required value={extProv.modelsText} onChange={(e) => setExtProv({ ...extProv, modelsText: e.target.value })} placeholder="Models (comma-separated)" className="rounded-lg border px-2.5 py-1.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }} />
                  </div>
                  <button type="submit" className="px-3 py-1.5 rounded-lg text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                    Add Endpoint
                  </button>
                </form>
                {(settings.externalProviders || []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{p.baseUrl} · {(p.models || []).join(', ')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patch({ externalProviders: (settings.externalProviders || []).filter((x) => x.id !== p.id) })}
                      className="text-red-500 p-1 cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
