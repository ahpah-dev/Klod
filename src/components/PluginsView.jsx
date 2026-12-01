import React, { useState } from 'react';
import { Plug, Sparkles, Server, Plus, Trash2, RefreshCw, FolderOpen, Globe, Terminal, Brain } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function PluginsView({ plugins = [], onRefreshPlugins }) {
  const [tab, setTab] = useState('all'); // 'all' | 'connector' | 'skill' | 'mcp'
  const [addingKind, setAddingKind] = useState(null); // 'skill' | 'mcp' | null
  const [skillForm, setSkillForm] = useState({ name: '', description: '', instructions: '' });
  const [mcpForm, setMcpForm] = useState({ name: '', description: '', transport: 'stdio', command: '', argsText: '', url: '' });
  const [wsInput, setWsInput] = useState(() => {
    const ws = plugins.find((p) => p.id === 'builtin_workspace');
    return ws?.config?.workspace_dir || '';
  });
  const [busyId, setBusyId] = useState(null);

  const togglePlugin = async (p) => {
    await apiRequest('/api/plugins', { method: 'POST', body: { ...p, enabled: !p.enabled, discover: false } });
    onRefreshPlugins();
  };

  const saveWorkspaceDir = async () => {
    const ws = plugins.find((p) => p.id === 'builtin_workspace');
    if (!ws) return;
    await apiRequest('/api/plugins', {
      method: 'POST',
      body: { ...ws, enabled: Boolean(wsInput.trim()), config: { ...(ws.config || {}), workspace_dir: wsInput.trim() }, discover: false },
    });
    onRefreshPlugins();
  };

  const addSkill = async (e) => {
    e.preventDefault();
    await apiRequest('/api/plugins', {
      method: 'POST',
      body: {
        name: skillForm.name,
        kind: 'skill',
        description: skillForm.description,
        enabled: true,
        config: { instructions: skillForm.instructions },
      },
    });
    setSkillForm({ name: '', description: '', instructions: '' });
    setAddingKind(null);
    onRefreshPlugins();
  };

  const addMcp = async (e) => {
    e.preventDefault();
    const args = mcpForm.argsText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    await apiRequest('/api/plugins', {
      method: 'POST',
      body: {
        name: mcpForm.name,
        kind: 'mcp',
        description: mcpForm.description || `${mcpForm.transport.toUpperCase()} MCP server`,
        enabled: true,
        discover: true,
        config: {
          transport: mcpForm.transport,
          command: mcpForm.command,
          args,
          url: mcpForm.url,
        },
      },
    });
    setMcpForm({ name: '', description: '', transport: 'stdio', command: '', argsText: '', url: '' });
    setAddingKind(null);
    onRefreshPlugins();
  };

  const refreshMcp = async (p) => {
    setBusyId(p.id);
    try {
      await apiRequest('/api/plugins', { method: 'POST', body: { ...p, discover: true } });
      await onRefreshPlugins();
    } finally {
      setBusyId(null);
    }
  };

  const deletePlugin = async (id) => {
    await apiRequest(`/api/plugins/${id}`, { method: 'DELETE' });
    onRefreshPlugins();
  };

  const shown = plugins.filter((p) => tab === 'all' || p.kind === tab);

  const iconFor = (p) => {
    if (p.id === 'builtin_web_search') return Globe;
    if (p.id === 'builtin_code_exec') return Terminal;
    if (p.id === 'builtin_workspace') return FolderOpen;
    if (p.id === 'builtin_memory') return Brain;
    if (p.kind === 'mcp') return Server;
    if (p.kind === 'skill') return Sparkles;
    return Plug;
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-normal" style={{ fontFamily: 'var(--font-serif)' }}>Plugins</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
              Connectors, reusable Skills, and Model Context Protocol (MCP) servers extending Klod.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAddingKind('skill')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <Plus size={13} /> Add Skill
            </button>
            <button
              type="button"
              onClick={() => setAddingKind('mcp')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-klod)' }}
            >
              <Plus size={13} /> Connect MCP
            </button>
          </div>
        </div>

        <div className="flex gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'connector', label: 'Connectors' },
            { id: 'skill', label: 'Skills' },
            { id: 'mcp', label: 'MCP Servers' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="px-3 py-1 rounded-full border text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: tab === t.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: tab === t.id ? 'var(--accent-klod)' : 'var(--border-subtle)',
                color: tab === t.id ? 'var(--accent-klod)' : 'var(--text-secondary)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {addingKind === 'skill' && (
          <form onSubmit={addSkill} className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <h2 className="text-sm font-semibold">Create Custom Skill</h2>
            <input
              required
              value={skillForm.name}
              onChange={(e) => setSkillForm({ ...skillForm, name: e.target.value })}
              placeholder="Skill name (e.g. Concise Rust Reviewer)"
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <input
              value={skillForm.description}
              onChange={(e) => setSkillForm({ ...skillForm, description: e.target.value })}
              placeholder="Short description..."
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <textarea
              required
              rows={4}
              value={skillForm.instructions}
              onChange={(e) => setSkillForm({ ...skillForm, instructions: e.target.value })}
              placeholder="SKILL.md instructions injected when this skill is enabled..."
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddingKind(null)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer" style={{ borderColor: 'var(--border-strong)' }}>Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg text-xs text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>Save Skill</button>
            </div>
          </form>
        )}

        {addingKind === 'mcp' && (
          <form onSubmit={addMcp} className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <h2 className="text-sm font-semibold">Connect MCP Server</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={mcpForm.name}
                onChange={(e) => setMcpForm({ ...mcpForm, name: e.target.value })}
                placeholder="Server name (e.g. GitHub / SQLite)"
                className="rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
              />
              <select
                value={mcpForm.transport}
                onChange={(e) => setMcpForm({ ...mcpForm, transport: e.target.value })}
                className="rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
              >
                <option value="stdio">stdio (local command)</option>
                <option value="http">HTTP JSON-RPC</option>
              </select>
            </div>
            {mcpForm.transport === 'stdio' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  required
                  value={mcpForm.command}
                  onChange={(e) => setMcpForm({ ...mcpForm, command: e.target.value })}
                  placeholder="Command (e.g. npx, python, uvx)"
                  className="rounded-xl border px-3 py-2 text-sm outline-none"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                />
                <input
                  value={mcpForm.argsText}
                  onChange={(e) => setMcpForm({ ...mcpForm, argsText: e.target.value })}
                  placeholder="Arguments (space-separated)"
                  className="rounded-xl border px-3 py-2 text-sm outline-none"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                />
              </div>
            ) : (
              <input
                required
                value={mcpForm.url}
                onChange={(e) => setMcpForm({ ...mcpForm, url: e.target.value })}
                placeholder="https://127.0.0.1:8000/mcp"
                className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddingKind(null)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer" style={{ borderColor: 'var(--border-strong)' }}>Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg text-xs text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>Connect & Discover</button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {shown.map((p) => {
            const Icon = iconFor(p);
            return (
              <div
                key={p.id}
                className="rounded-2xl border p-4 space-y-3"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--accent-klod)' }}>
                      <Icon size={17} />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold">{p.name}</h3>
                        <span className="text-[10.5px] uppercase px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-chip)', color: 'var(--text-muted)' }}>
                          {p.kind}
                        </span>
                      </div>
                      <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{p.description}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.kind === 'mcp' && (
                      <button
                        type="button"
                        onClick={() => refreshMcp(p)}
                        className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
                        title="Refresh MCP tools"
                      >
                        <RefreshCw size={13} className={busyId === p.id ? 'animate-spin' : ''} />
                      </button>
                    )}
                    {!p.builtin && (
                      <button type="button" onClick={() => deletePlugin(p.id)} className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer">
                        <Trash2 size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => togglePlugin(p)}
                      className={`w-10 h-5 rounded-full transition relative cursor-pointer ${p.enabled ? 'bg-[#D97757]' : 'bg-zinc-300 dark:bg-zinc-600'}`}
                    >
                      <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${p.enabled ? 'left-5' : 'left-0.5'}`} />
                    </button>
                  </div>
                </div>

                {p.id === 'builtin_workspace' && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      value={wsInput}
                      onChange={(e) => setWsInput(e.target.value)}
                      placeholder="C:\Users\You\Projects\my-app"
                      className="flex-1 rounded-xl border px-2.5 py-1.5 text-xs outline-none font-mono"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                    />
                    <button
                      type="button"
                      onClick={saveWorkspaceDir}
                      className="px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer"
                      style={{ borderColor: 'var(--border-strong)' }}
                    >
                      Set Folder
                    </button>
                  </div>
                )}

                {p.kind === 'mcp' && (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {p.tools?.length > 0
                      ? `Tools: ${p.tools.map((t) => t.name).join(', ')}`
                      : p.config?.lastError
                      ? `Error: ${p.config.lastError}`
                      : 'No tools discovered yet'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
