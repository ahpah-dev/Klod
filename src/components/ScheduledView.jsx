import React, { useState } from 'react';
import { Clock, Play, Plus, Trash2, Pause, CheckCircle2, AlertCircle, ExternalLink } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function ScheduledView({
  tasks = [],
  models = [],
  projects = [],
  onRefreshTasks,
  onOpenConversation,
}) {
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState(null);
  const [form, setForm] = useState({
    title: '',
    prompt: '',
    scheduleKind: 'daily',
    intervalMinutes: 60,
    runTime: '09:00',
    modelId: models[0]?.id || '',
    projectId: '',
    effort: 'medium',
    tools: ['web_search'],
    enabled: true,
  });

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.prompt.trim()) return;
    await apiRequest('/api/scheduled', { method: 'POST', body: form });
    setCreating(false);
    setForm({ ...form, title: '', prompt: '' });
    onRefreshTasks();
  };

  const toggleEnabled = async (task) => {
    await apiRequest('/api/scheduled', { method: 'POST', body: { ...task, enabled: !task.enabled } });
    onRefreshTasks();
  };

  const runNow = async (taskId) => {
    setRunningId(taskId);
    try {
      await apiRequest(`/api/scheduled/${taskId}/run`, { method: 'POST' });
      await onRefreshTasks();
    } catch (err) {
      alert(err.message);
    } finally {
      setRunningId(null);
    }
  };

  const deleteTask = async (id) => {
    await apiRequest(`/api/scheduled/${id}`, { method: 'DELETE' });
    onRefreshTasks();
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 py-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-normal" style={{ fontFamily: 'var(--font-serif)' }}>Scheduled</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
              Automate recurring local Klod prompts, daily briefings, code audits, or web research routines.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-klod)' }}
          >
            <Plus size={14} /> New Scheduled Task
          </button>
        </div>

        {creating && (
          <form
            onSubmit={handleSave}
            className="rounded-2xl border p-5 space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <h2 className="text-sm font-semibold">New Scheduled Routine</h2>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Task title (e.g. Morning GPU & AI Digest)"
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <textarea
              required
              rows={3}
              value={form.prompt}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
              placeholder="Prompt Klod should execute on schedule..."
              className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block mb-1" style={{ color: 'var(--text-muted)' }}>Frequency</label>
                <select
                  value={form.scheduleKind}
                  onChange={(e) => setForm({ ...form, scheduleKind: e.target.value })}
                  className="w-full rounded-xl border px-2.5 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                >
                  <option value="interval">Every N minutes</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="once">One-time</option>
                </select>
              </div>

              {form.scheduleKind === 'interval' ? (
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-muted)' }}>Interval (minutes)</label>
                  <input
                    type="number"
                    min={1}
                    value={form.intervalMinutes}
                    onChange={(e) => setForm({ ...form, intervalMinutes: Number(e.target.value) })}
                    className="w-full rounded-xl border px-2.5 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                </div>
              ) : (
                <div>
                  <label className="block mb-1" style={{ color: 'var(--text-muted)' }}>Time (HH:MM)</label>
                  <input
                    type="time"
                    value={form.runTime}
                    onChange={(e) => setForm({ ...form, runTime: e.target.value })}
                    className="w-full rounded-xl border px-2.5 py-2"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                </div>
              )}

              <div>
                <label className="block mb-1" style={{ color: 'var(--text-muted)' }}>Project</label>
                <select
                  value={form.projectId}
                  onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                  className="w-full rounded-xl border px-2.5 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                >
                  <option value="">None</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreating(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer" style={{ borderColor: 'var(--border-strong)' }}>
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                Create Task
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3">
          {tasks.map((t) => (
            <div
              key={t.id}
              className="rounded-2xl border p-4 space-y-3"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Clock size={15} style={{ color: 'var(--accent-klod)' }} />
                    <h3 className="text-sm font-semibold">{t.title}</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10.5px]" style={{ backgroundColor: 'var(--bg-chip)', color: 'var(--text-secondary)' }}>
                      {t.scheduleKind === 'interval' ? `Every ${t.intervalMinutes}m` : `${t.scheduleKind} @ ${t.runTime}`}
                    </span>
                  </div>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{t.prompt}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={runningId === t.id}
                    onClick={() => runNow(t.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs hover:bg-black/5 cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    <Play size={12} /> {runningId === t.id ? 'Running...' : 'Run now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleEnabled(t)}
                    title={t.enabled ? 'Pause' : 'Enable'}
                    className="p-1.5 rounded-lg border hover:bg-black/5 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {t.enabled ? <Pause size={13} /> : <Play size={13} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteTask(t.id)}
                    className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {t.lastRunAt && (
                <div className="rounded-xl p-3 text-xs flex items-center justify-between gap-3" style={{ backgroundColor: 'var(--bg-surface-muted)' }}>
                  <div className="min-w-0 flex items-center gap-2">
                    {t.lastStatus === 'error' ? <AlertCircle size={14} className="text-red-500 shrink-0" /> : <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />}
                    <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                      {t.lastOutput?.slice(0, 140) || t.lastStatus}
                    </span>
                  </div>
                  {t.lastConversationId && (
                    <button
                      type="button"
                      onClick={() => onOpenConversation(t.lastConversationId)}
                      className="inline-flex items-center gap-1 shrink-0 font-medium cursor-pointer"
                      style={{ color: 'var(--accent-klod)' }}
                    >
                      Open chat <ExternalLink size={11} />
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {tasks.length === 0 && !creating && (
            <div className="rounded-2xl border p-10 text-center" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
              <Clock size={24} className="mx-auto mb-2" style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm font-medium">No scheduled tasks yet</p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                Create recurring prompts that run locally on your GPU while Klod is open.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
