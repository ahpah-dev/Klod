import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, Cpu, Zap, Folder, Sparkles } from 'lucide-react';
import { IncognitoGhostIcon, KlodStarburst } from './KlodIcons.jsx';
import Composer from './Composer.jsx';

function formatShortDate(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function ArtifactMiniPreview({ artifact }) {
  const palette =
    artifact.type === 'html' || artifact.type === 'react'
      ? { bg: 'linear-gradient(135deg, #252c37 0%, #151922 100%)', fg: '#e2e8f0' }
      : artifact.type === 'svg' || artifact.type === 'mermaid'
      ? { bg: 'linear-gradient(135deg, #322119 0%, #1d1512 100%)', fg: '#f6e7dc' }
      : { bg: '#f4efe6', fg: '#3d372e' };

  return (
    <div
      className="w-full aspect-[16/10] rounded-t-xl overflow-hidden p-2.5 flex flex-col justify-between relative"
      style={{ background: palette.bg, color: palette.fg }}
    >
      <div className="flex items-center gap-1 opacity-60">
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
      </div>
      <div className="text-[9.5px] font-mono leading-snug opacity-85 line-clamp-3 break-all">
        {artifact.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || artifact.title}
      </div>
    </div>
  );
}

export default function HomeView({
  greetingText,
  onCycleGreeting,
  incognito,
  onToggleIncognito,
  composerProps,
  projects = [],
  activeProjectId,
  onSelectProject,
  models = [],
  externalProviders = [],
  selectedModelId,
  selectedEffort,
  onSelectModelAndEffort,
  accelMode,
  onSelectAccelMode,
  systemStatus,
  onOpenModelHub,
  recentArtifacts = [],
  onOpenArtifact,
  onViewAllArtifacts,
}) {
  const [openMenu, setOpenMenu] = useState(null); // 'project' | 'model' | 'mode' | null
  const barRef = useRef(null);

  useEffect(() => {
    const onDoc = (e) => {
      if (barRef.current && !barRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId);
  const activeLocal = models.find((m) => m.id === selectedModelId);
  const displayModelName = activeLocal
    ? activeLocal.name.replace(/\s*\(Ollama\)$/i, '').slice(0, 26)
    : selectedModelId?.startsWith('ext::')
    ? selectedModelId.split('::')[2]
    : 'Select model';

  const effortLabels = {
    off: 'Off',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
  };

  const modeLabels = {
    auto: 'Auto',
    speed: 'Fast',
    'low-vram': 'Low VRAM',
    'cpu-safe': 'CPU Safe',
  };

  const mtpActive = !!systemStatus?.active_plan?.mtp_active;
  const gpu = systemStatus?.gpu || {};

  return (
    <div className="flex-1 h-full overflow-y-auto relative flex flex-col">
      {/* Top-right Ghost / Incognito button matching screenshot */}
      <div className="absolute top-3.5 right-4 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleIncognito}
          title={incognito ? 'Incognito chat active (not saved)' : 'Start incognito chat'}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs transition cursor-pointer ${
            incognito ? 'border' : 'hover:bg-black/5 dark:hover:bg-white/10'
          }`}
          style={{
            backgroundColor: incognito ? 'var(--accent-soft)' : 'transparent',
            borderColor: incognito ? 'var(--accent-klod)' : 'transparent',
            color: incognito ? 'var(--accent-klod)' : 'var(--text-secondary)',
          }}
        >
          <IncognitoGhostIcon size={16} active={incognito} />
          {incognito && <span className="font-medium">Incognito</span>}
        </button>
      </div>

      {/* Centered main stack */}
      <div className="flex-1 flex flex-col items-center justify-center px-5 py-14">
        <div className="w-full max-w-[660px] mx-auto flex flex-col items-center">
          {/* Starburst + Dynamic Greeting */}
          <div className="flex items-center justify-center gap-3 mb-6 text-center">
            <button
              type="button"
              onClick={onCycleGreeting}
              title="Click for another greeting"
              className="cursor-pointer transition-transform hover:scale-110 active:scale-95 shrink-0"
            >
              <KlodStarburst size={30} />
            </button>
            <h1
              className="text-[32px] sm:text-[36px] font-normal tracking-tight leading-tight"
              style={{ fontFamily: 'var(--font-serif)', color: 'var(--text-primary)' }}
            >
              {incognito ? 'Incognito chat' : greetingText}
            </h1>
          </div>

          {incognito && (
            <p className="text-xs mb-4 -mt-3" style={{ color: 'var(--text-muted)' }}>
              Messages here stay temporary and never appear in Recents or Memory.
            </p>
          )}

          {/* Composer Card */}
          <div className="w-full">
            <Composer {...composerProps} />
          </div>

          {/* Sub-Composer Row matching screenshot: Project v (left) | Model Effort + Auto (right) */}
          <div ref={barRef} className="w-full flex items-center justify-between px-1.5 mt-2.5 text-[12.5px] relative">
            {/* Left: Project selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu(openMenu === 'project' ? null : 'project')}
                className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
                style={{ color: activeProject ? 'var(--accent-klod)' : 'var(--text-secondary)' }}
              >
                {activeProject && <Folder size={13} />}
                <span>{activeProject ? activeProject.name : 'Project'}</span>
                <ChevronDown size={13} />
              </button>

              {openMenu === 'project' && (
                <div
                  className="absolute left-0 top-8 w-56 rounded-xl border p-1.5 z-50"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                    boxShadow: 'var(--shadow-popover)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectProject(null);
                      setOpenMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <span>No project</span>
                    {!activeProjectId && <Check size={13} style={{ color: 'var(--accent-klod)' }} />}
                  </button>
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectProject(p.id);
                        setOpenMenu(null);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <span className="truncate">{p.name}</span>
                      {activeProjectId === p.id && <Check size={13} style={{ color: 'var(--accent-klod)' }} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Model + Effort  |  Auto (Blackwell Accel) */}
            <div className="flex items-center gap-3">
              {/* Model & Effort */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === 'model' ? null : 'model')}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
                >
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {displayModelName}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {effortLabels[selectedEffort] || 'Medium'}
                  </span>
                </button>

                {openMenu === 'model' && (
                  <div
                    className="absolute right-0 top-8 w-80 rounded-2xl border p-2 z-50"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      boxShadow: 'var(--shadow-popover)',
                    }}
                  >
                    <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Thinking Effort
                    </div>
                    <div className="grid grid-cols-4 gap-1 px-1 pb-2">
                      {['off', 'low', 'medium', 'high'].map((eff) => (
                        <button
                          key={eff}
                          type="button"
                          onClick={() => onSelectModelAndEffort(selectedModelId, eff)}
                          className="px-2 py-1 rounded-lg text-xs font-medium transition cursor-pointer"
                          style={{
                            backgroundColor: selectedEffort === eff ? 'var(--accent-soft)' : 'var(--bg-surface-muted)',
                            color: selectedEffort === eff ? 'var(--accent-klod)' : 'var(--text-secondary)',
                          }}
                        >
                          {effortLabels[eff]}
                        </button>
                      ))}
                    </div>

                    <div className="border-t pt-2 mt-1" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
                        <span>Local Models</span>
                        <span>{models.length} found</span>
                      </div>
                      <div className="max-h-52 overflow-y-auto space-y-0.5">
                        {models.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectModelAndEffort(m.id, selectedEffort);
                              setOpenMenu(null);
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer text-left"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                                {m.name}
                              </div>
                              <div className="text-[10.5px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                                <span>{m.backend.toUpperCase()}</span>
                                <span>· {m.size_gb} GB</span>
                                {m.mtp && (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">· MTP</span>
                                )}
                              </div>
                            </div>
                            {m.id === selectedModelId && <Check size={14} style={{ color: 'var(--accent-klod)' }} />}
                          </button>
                        ))}
                        {externalProviders.flatMap((prov) =>
                          (prov.models || []).map((em) => {
                            const eid = `ext::${prov.id}::${em}`;
                            return (
                              <button
                                key={eid}
                                type="button"
                                onClick={() => {
                                  onSelectModelAndEffort(eid, selectedEffort);
                                  setOpenMenu(null);
                                }}
                                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 cursor-pointer text-left"
                              >
                                <span className="truncate">{em} ({prov.name})</span>
                                {eid === selectedModelId && <Check size={14} style={{ color: 'var(--accent-klod)' }} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <div className="border-t pt-2 mt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          onOpenModelHub();
                        }}
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-primary)' }}
                      >
                        <Sparkles size={13} style={{ color: 'var(--accent-klod)' }} />
                        Browse Hugging Face & Blackwell Engine
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Acceleration Mode ("Auto" in screenshot) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === 'mode' ? null : 'mode')}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>{modeLabels[accelMode] || 'Auto'}</span>
                  {mtpActive && <Zap size={11} className="text-emerald-500" />}
                </button>

                {openMenu === 'mode' && (
                  <div
                    className="absolute right-0 top-8 w-64 rounded-2xl border p-2 z-50"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      boxShadow: 'var(--shadow-popover)',
                    }}
                  >
                    <div className="px-2 py-1 text-[11px] font-medium flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
                      <span>Blackwell Engine</span>
                      {gpu.is_blackwell && <span className="text-emerald-600 dark:text-emerald-400">sm_120</span>}
                    </div>
                    {[
                      { id: 'auto', name: 'Auto', desc: '12 GB smart fit + Auto-MTP' },
                      { id: 'speed', name: 'Fast', desc: 'Max GPU throughput + Speculative' },
                      { id: 'low-vram', name: 'Low VRAM', desc: 'Aggressive KV quant & headroom' },
                      { id: 'cpu-safe', name: 'CPU Safe', desc: 'Disable GPU offload' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onSelectAccelMode(opt.id);
                          setOpenMenu(null);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer text-left"
                      >
                        <div>
                          <div className="font-medium" style={{ color: 'var(--text-primary)' }}>{opt.name}</div>
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{opt.desc}</div>
                        </div>
                        {accelMode === opt.id && <Check size={13} style={{ color: 'var(--accent-klod)' }} />}
                      </button>
                    ))}
                    <div className="border-t mt-1.5 pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          onOpenModelHub();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 cursor-pointer"
                        style={{ color: 'var(--accent-klod)' }}
                      >
                        <Cpu size={13} /> Open Blackwell Diagnostics & Bench
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent artifacts section matching screenshot */}
          {recentArtifacts.length > 0 && (
            <div className="w-full mt-9">
              <div className="flex items-center justify-between mb-2.5 px-0.5">
                <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Recent artifacts
                </span>
                <button
                  type="button"
                  onClick={onViewAllArtifacts}
                  className="text-[12px] hover:underline cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  View all
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {recentArtifacts.slice(0, 3).map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => onOpenArtifact(art)}
                    className="rounded-xl border text-left overflow-hidden transition hover:shadow-md cursor-pointer group"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <ArtifactMiniPreview artifact={art} />
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                        {art.title}
                      </span>
                      <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {formatShortDate(art.updatedAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
