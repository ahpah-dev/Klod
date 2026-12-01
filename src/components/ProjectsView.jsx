import React, { useState, useRef } from 'react';
import { FolderPlus, Upload, Trash2, FileText, MessageSquarePlus, Sparkles, ArrowLeft } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function ProjectsView({
  projects = [],
  onRefreshProjects,
  onStartChatInProject,
  conversations = [],
  onOpenConversation,
}) {
  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', instructions: '' });
  const [detail, setDetail] = useState(null);
  const fileInputRef = useRef(null);

  const loadDetail = async (id) => {
    setSelectedId(id);
    const full = await apiRequest(`/api/projects/${id}`);
    setDetail(full);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const saved = await apiRequest('/api/projects', { method: 'POST', body: form });
    setForm({ name: '', description: '', instructions: '' });
    setCreating(false);
    await onRefreshProjects();
    loadDetail(saved.id);
  };

  const handleSaveInstructions = async () => {
    if (!detail) return;
    const saved = await apiRequest('/api/projects', { method: 'POST', body: detail });
    setDetail(saved);
    onRefreshProjects();
  };

  const handleUploadDoc = async (files) => {
    if (!detail) return;
    for (const f of Array.from(files || [])) {
      const fd = new FormData();
      fd.append('file', f);
      await apiRequest(`/api/projects/${detail.id}/docs`, { method: 'POST', body: fd });
    }
    await loadDetail(detail.id);
    onRefreshProjects();
  };

  const handleDeleteDoc = async (docId) => {
    await apiRequest(`/api/projects/${detail.id}/docs/${docId}`, { method: 'DELETE' });
    await loadDetail(detail.id);
    onRefreshProjects();
  };

  const handleDeleteProject = async (id) => {
    await apiRequest(`/api/projects/${id}`, { method: 'DELETE' });
    if (selectedId === id) {
      setSelectedId(null);
      setDetail(null);
    }
    onRefreshProjects();
  };

  if (detail) {
    const projectChats = conversations.filter((c) => c.projectId === detail.id);
    return (
      <div className="flex-1 h-full overflow-y-auto px-6 py-8">
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                }}
                className="p-2 rounded-lg border hover:bg-black/5 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <ArrowLeft size={16} />
              </button>
              <div>
                <h1 className="text-2xl font-normal" style={{ fontFamily: 'var(--font-serif)' }}>{detail.name}</h1>
                {detail.description && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{detail.description}</p>}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onStartChatInProject(detail.id)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-klod)' }}
            >
              <MessageSquarePlus size={14} /> New chat in project
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Project Instructions */}
            <div className="rounded-2xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Project instructions</h2>
                <button
                  type="button"
                  onClick={handleSaveInstructions}
                  className="px-3 py-1 rounded-lg text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-klod)' }}
                >
                  Save
                </button>
              </div>
              <textarea
                rows={7}
                value={detail.instructions || ''}
                onChange={(e) => setDetail({ ...detail, instructions: e.target.value })}
                placeholder="Tell Klod how to behave, code style, domain constraints, or formatting preferences across every chat in this project..."
                className="w-full rounded-xl border p-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-surface-muted)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
            </div>

            {/* Project Knowledge Base */}
            <div className="rounded-2xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Project knowledge ({detail.docs?.length || 0} files)</h2>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-medium hover:bg-black/5 cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <Upload size={13} /> Add files
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleUploadDoc(e.target.files);
                  e.target.value = '';
                }}
              />
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {(detail.docs || []).length === 0 ? (
                  <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                    Upload PDFs, DOCX, XLSX, PPTX, Markdown, or source files. Klod automatically selects relevant passages on every prompt.
                  </p>
                ) : (
                  detail.docs.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between px-3 py-2 rounded-xl border text-xs"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FileText size={14} style={{ color: 'var(--accent-klod)' }} />
                        <span className="truncate font-medium">{doc.filename}</span>
                        <span style={{ color: 'var(--text-muted)' }}>({Math.max(1, Math.round(doc.sizeBytes / 1024))} KB)</span>
                      </span>
                      <button type="button" onClick={() => handleDeleteDoc(doc.id)} className="p-1 text-red-500 hover:bg-red-500/10 rounded cursor-pointer">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Chats in Project */}
          <div className="rounded-2xl border p-4 space-y-2" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <h2 className="text-sm font-semibold">Project conversations ({projectChats.length})</h2>
            {projectChats.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No chats yet in this project.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {projectChats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenConversation(c.id)}
                    className="p-3 rounded-xl border text-left hover:border-[#D97757]/50 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <div className="text-sm font-medium truncate">{c.title}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-normal" style={{ fontFamily: 'var(--font-serif)' }}>Projects</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
              Organize instructions, reference files, and conversations into focused local workspaces.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-klod)' }}
          >
            <FolderPlus size={14} /> New Project
          </button>
        </div>

        {creating && (
          <form
            onSubmit={handleCreate}
            className="rounded-2xl border p-5 space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <h2 className="text-sm font-semibold">Create a Project</h2>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Project name (e.g. Blackwell Inference Lab)"
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Short description..."
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <textarea
              rows={3}
              value={form.instructions}
              onChange={(e) => setForm({ ...form, instructions: e.target.value })}
              placeholder="Custom instructions applied to every chat in this project..."
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreating(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer" style={{ borderColor: 'var(--border-strong)' }}>
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                Create Project
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => loadDetail(p.id)}
              className="rounded-2xl border p-4 cursor-pointer hover:shadow-sm transition flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-medium">{p.name}</h3>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteProject(p.id);
                    }}
                    className="p-1 rounded hover:bg-red-500/10 text-red-500 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                  {p.description || p.instructions || 'No description'}
                </p>
              </div>
              <div className="flex items-center gap-3 mt-4 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                <span>{p.docs?.length || 0} knowledge files</span>
                <span>·</span>
                <span>{p.chatCount || 0} chats</span>
              </div>
            </div>
          ))}
        </div>

        {projects.length === 0 && !creating && (
          <div className="rounded-2xl border p-10 text-center" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
            <Sparkles size={24} className="mx-auto mb-2" style={{ color: 'var(--accent-klod)' }} />
            <p className="text-sm font-medium">Create your first Klod Project</p>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              Combine custom instructions with PDFs, spreadsheets, slides, or codebases.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
