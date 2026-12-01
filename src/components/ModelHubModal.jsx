import React, { useState, useEffect } from 'react';
import { X, Cpu, Zap, Download, Search, Play, Gauge, Check, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function ModelHubModal({
  open,
  onClose,
  models = [],
  systemStatus,
  selectedModelId,
  accelMode,
  mtpAuto,
  onRefreshStatus,
  onLoadModel,
  onSelectAccelMode,
}) {
  const [tab, setTab] = useState('local'); // 'local' | 'hf' | 'bench'
  const [ctx, setCtx] = useState(8192);
  const [previewPlan, setPreviewPlan] = useState(null);
  const [hfQuery, setHfQuery] = useState('Qwen3.5 GGUF');
  const [hfMtpOnly, setHfMtpOnly] = useState(false);
  const [hfResults, setHfResults] = useState([]);
  const [hfFiles, setHfFiles] = useState(null);
  const [benchRes, setBenchRes] = useState(null);
  const [benching, setBenching] = useState(false);

  useEffect(() => {
    if (!open || !selectedModelId) return;
    apiRequest('/api/models/plan', {
      method: 'POST',
      body: { modelId: selectedModelId, ctx, mode: accelMode, mtpAuto },
    })
      .then(setPreviewPlan)
      .catch(() => setPreviewPlan(null));
  }, [open, selectedModelId, ctx, accelMode, mtpAuto]);

  if (!open) return null;

  const gpu = systemStatus?.gpu || {};
  const totalGb = gpu.total_vram_bytes ? (gpu.total_vram_bytes / 1073741824).toFixed(1) : '0';
  const freeGb = gpu.free_vram_bytes ? (gpu.free_vram_bytes / 1073741824).toFixed(1) : '0';
  const dl = systemStatus?.download || {};

  const searchHf = async (e) => {
    e?.preventDefault();
    const res = await apiRequest(`/api/models/hf-search?q=${encodeURIComponent(hfQuery)}&mtp_only=${hfMtpOnly}`);
    setHfResults(res.results || []);
    setHfFiles(null);
  };

  const inspectRepo = async (repo) => {
    const res = await apiRequest(`/api/models/hf-files?repo=${encodeURIComponent(repo)}`);
    setHfFiles(res);
  };

  const downloadFile = async (repo, filename) => {
    await apiRequest('/api/models/hf-download', { method: 'POST', body: { repo, filename } });
    onRefreshStatus();
  };

  const runBench = async () => {
    setBenching(true);
    try {
      const res = await apiRequest('/api/benchmarks/run', { method: 'POST' });
      setBenchRes(res);
    } finally {
      setBenching(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
        }}
      >
        {/* Top Header */}
        <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center gap-2.5">
            <Cpu size={18} style={{ color: 'var(--accent-klod)' }} />
            <h2 className="text-base font-semibold">Models & Blackwell Acceleration Engine</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer">
            <X size={16} />
          </button>
        </div>

        {/* Blackwell GPU Telemetry Bar */}
        <div className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold">
              {gpu.available ? gpu.name : 'No NVIDIA CUDA GPU detected'}
            </span>
            {gpu.available && (
              <>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium">
                  {gpu.is_blackwell ? `Blackwell ${gpu.sm_arch}` : `Compute ${gpu.compute_capability}`}
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {freeGb} / {totalGb} GB VRAM free
                </span>
                {gpu.l2_cache_mb && (
                  <span style={{ color: 'var(--text-muted)' }}>· {gpu.l2_cache_mb} MB L2</span>
                )}
                {gpu.native_dll_loaded && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">· Native CUDA DLL Ready</span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!systemStatus?.engine_installed && (
              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/models/install-runtime', { method: 'POST' });
                  onRefreshStatus();
                }}
                className="px-3 py-1 rounded-lg text-white font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--accent-klod)' }}
              >
                Install CUDA Runtime
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshStatus}
              className="p-1.5 rounded-lg border hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
              title="Refresh models & hardware"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        </div>

        {dl.active && (
          <div className="px-5 py-2 border-b text-xs flex items-center justify-between gap-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--accent-soft)' }}>
            <span>{dl.msg}</span>
            <span className="font-mono font-semibold">{dl.pct}%</span>
          </div>
        )}

        {/* Tabs */}
        <div className="px-5 pt-3 flex gap-2 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          {[
            { id: 'local', label: `Local Models (${models.length})` },
            { id: 'hf', label: 'Hugging Face Search (GGUF + MTP)' },
            { id: 'bench', label: 'Blackwell sm_120 Benchmark' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="px-3 py-2 text-xs font-medium border-b-2 cursor-pointer"
              style={{
                borderColor: tab === t.id ? 'var(--accent-klod)' : 'transparent',
                color: tab === t.id ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'local' && (
            <div className="space-y-4">
              {/* Controls & Live 12 GB Planner Preview */}
              <div className="rounded-xl border p-3.5 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                <div>
                  <label className="block mb-1 font-medium" style={{ color: 'var(--text-secondary)' }}>Acceleration Profile</label>
                  <select
                    value={accelMode}
                    onChange={(e) => onSelectAccelMode(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-1.5"
                    style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <option value="auto">Auto (Blackwell 12 GB + Auto-MTP)</option>
                    <option value="speed">Fast (Max GPU + Speculative)</option>
                    <option value="low-vram">Low VRAM (Aggressive KV Quant)</option>
                    <option value="cpu-safe">CPU Safe</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-medium" style={{ color: 'var(--text-secondary)' }}>Context Window</label>
                  <select
                    value={ctx}
                    onChange={(e) => setCtx(Number(e.target.value))}
                    className="w-full rounded-lg border px-2.5 py-1.5"
                    style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    {[4096, 8192, 16384, 32768, 65536, 131072].map((v) => (
                      <option key={v} value={v}>{v.toLocaleString()} tokens</option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col justify-center">
                  <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>Auto-MTP & Planner</div>
                  <div className="mt-1 text-[11.5px]" style={{ color: 'var(--text-primary)' }}>
                    {previewPlan
                      ? `${previewPlan.residency_summary} · ${previewPlan.speculative?.label || 'Direct'}`
                      : 'Select a model below to inspect VRAM plan'}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {models.map((m) => {
                  const isActive = systemStatus?.active_model?.id === m.id;
                  const isReady = isActive && systemStatus?.state === 'ready';
                  const isLoading = isActive && systemStatus?.state === 'loading';
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
                      style={{
                        borderColor: isActive ? 'var(--accent-klod)' : 'var(--border-subtle)',
                        backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium truncate">{m.name}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10.5px] uppercase font-medium" style={{ backgroundColor: 'var(--bg-chip)' }}>
                            {m.backend}
                          </span>
                          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{m.size_gb} GB</span>
                          {m.mtp && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              <Zap size={10} /> MTP Auto-ON
                            </span>
                          )}
                          {m.vision && (
                            <span className="px-1.5 py-0.5 rounded text-[10.5px]" style={{ backgroundColor: 'var(--bg-chip)' }}>Vision</span>
                          )}
                        </div>
                        <div className="text-[11px] truncate mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>
                          {m.path}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onLoadModel(m.id, ctx)}
                        className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-white shrink-0 cursor-pointer"
                        style={{ backgroundColor: isReady ? '#2a6f4e' : 'var(--accent-klod)' }}
                      >
                        {isLoading ? 'Loading...' : isReady ? 'Loaded' : 'Load'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'hf' && (
            <div className="space-y-4">
              <form onSubmit={searchHf} className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search size={14} className="absolute left-3 top-2.5" style={{ color: 'var(--text-muted)' }} />
                  <input
                    value={hfQuery}
                    onChange={(e) => setHfQuery(e.target.value)}
                    placeholder="Search Hugging Face models (e.g. Qwen3.5 GGUF, Gemma 4)..."
                    className="w-full rounded-xl border pl-8 pr-3 py-2 text-xs outline-none"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs cursor-pointer px-2">
                  <input type="checkbox" checked={hfMtpOnly} onChange={(e) => setHfMtpOnly(e.target.checked)} />
                  MTP only
                </label>
                <button type="submit" className="px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer" style={{ backgroundColor: 'var(--accent-klod)' }}>
                  Search Hub
                </button>
              </form>

              {hfFiles && (
                <div className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface-muted)' }}>
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>GGUF files in {hfFiles.repo}</span>
                    <button type="button" onClick={() => setHfFiles(null)} className="text-xs underline cursor-pointer">Back</button>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1.5">
                    {hfFiles.files.map((f) => (
                      <div key={f.filename} className="flex items-center justify-between text-xs p-2 rounded-lg border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                        <span className="font-mono truncate pr-2">
                          {f.filename}
                          {f.is_mtp && <span className="ml-2 text-emerald-600 font-sans font-semibold">MTP</span>}
                        </span>
                        <button
                          type="button"
                          onClick={() => downloadFile(hfFiles.repo, f.filename)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-white shrink-0 cursor-pointer"
                          style={{ backgroundColor: 'var(--accent-klod)' }}
                        >
                          <Download size={11} /> Download
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {hfResults.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => inspectRepo(r.id)}
                    className="rounded-xl border p-3 text-left hover:border-[#D97757]/60 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
                  >
                    <div className="text-xs font-semibold truncate">{r.id}</div>
                    <div className="flex items-center gap-2 mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span>{Number(r.downloads || 0).toLocaleString()} downloads</span>
                      {r.has_mtp && <span className="text-emerald-600 dark:text-emerald-400 font-semibold">· MTP</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'bench' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Native Blackwell CUDA (sm_120) Kernel Benchmark</h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Runs live GDDR7 bandwidth and fused C++/CUDA kernels (`klod_blackwell.dll`) on your GPU.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={benching}
                  onClick={runBench}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent-klod)' }}
                >
                  <Gauge size={14} /> {benching ? 'Benchmarking...' : 'Run Live Benchmark'}
                </button>
              </div>

              {benchRes && (
                <div className="rounded-2xl border p-4 space-y-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}>
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>GDDR7 Copy Bandwidth: </span>
                      <span className="font-mono font-semibold text-sm">{benchRes.bandwidth_gbps ?? 'N/A'} GB/s</span>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Native DLL: </span>
                      <span className="font-semibold">{benchRes.native_dll_loaded ? 'Loaded (sm_120)' : 'Fallback'}</span>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {(benchRes.kernels || []).map((k, i) => (
                      <div key={i} className="flex items-center justify-between px-3 py-2 rounded-xl border text-xs" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                        <span className="font-medium">{k.name}</span>
                        <span className="font-mono">
                          {k.latency_us} us{k.effective_gbps ? ` · ${k.effective_gbps} GB/s` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
