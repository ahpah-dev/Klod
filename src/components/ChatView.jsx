import React, { useState, useRef, useEffect } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Copy,
  Check,
  RotateCcw,
  Pencil,
  Box,
  Volume2,
  Globe,
  Terminal,
  Brain,
  SlidersHorizontal,
  Download,
  Zap,
  Cpu,
  FileText,
} from 'lucide-react';
import { IncognitoGhostIcon, KlodStarburst } from './KlodIcons.jsx';
import MarkdownRenderer from './MarkdownRenderer.jsx';
import Composer from './Composer.jsx';
import { parseMessageSegments } from '../lib/artifactParser.js';

function ToolEventCard({ ev }) {
  const [open, setOpen] = useState(false);
  const labelMap = {
    web_search: { Icon: Globe, title: `Searched web: ${ev.args?.query || ''}` },
    fetch_url: { Icon: Globe, title: `Read page: ${ev.args?.url || ''}` },
    execute_code: { Icon: Terminal, title: `Ran ${ev.args?.language || 'code'} in sandbox` },
    save_memory: { Icon: Brain, title: `Saved memory: ${ev.args?.content?.slice(0, 60) || ''}` },
    workspace_files: { Icon: FileText, title: `Workspace ${ev.args?.action || ''}: ${ev.args?.path || ''}` },
  };
  const info = labelMap[ev.name] || { Icon: Terminal, title: `Tool: ${ev.name}` };
  const Icon = info.Icon;

  return (
    <div
      className="my-2 rounded-xl border text-xs overflow-hidden"
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
      >
        <span className="flex items-center gap-2 font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
          <Icon size={13} style={{ color: 'var(--accent-klod)' }} />
          <span className="truncate">{info.title}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0" style={{ color: 'var(--text-muted)' }}>
          <span>{ev.done ? 'Done' : 'Running...'}</span>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>

      {open && (
        <div className="px-3 pb-2.5 pt-1 border-t space-y-1.5 font-mono text-[11.5px]" style={{ borderColor: 'var(--border-subtle)' }}>
          {ev.name === 'web_search' && ev.result?.results?.length > 0 ? (
            <div className="space-y-1.5 font-sans">
              {ev.result.results.map((r, i) => (
                <a
                  key={i}
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block p-2 rounded-lg border hover:border-[#D97757]/50"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <div className="font-medium text-xs" style={{ color: 'var(--accent-klod)' }}>{r.title}</div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{r.url}</div>
                  <div className="text-[11.5px] mt-0.5 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>{r.snippet}</div>
                </a>
              ))}
            </div>
          ) : ev.name === 'execute_code' ? (
            <div>
              {ev.args?.code && <pre className="p-2 rounded bg-black/80 text-zinc-200 overflow-x-auto">{ev.args.code}</pre>}
              {ev.result?.stdout && <pre className="mt-1 p-2 rounded bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 overflow-x-auto">{ev.result.stdout}</pre>}
              {ev.result?.stderr && <pre className="mt-1 p-2 rounded bg-red-950/30 text-red-600 dark:text-red-300 overflow-x-auto">{ev.result.stderr}</pre>}
            </div>
          ) : (
            <pre className="overflow-x-auto whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
              {JSON.stringify(ev.result || ev.args, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function MessageRow({
  msg,
  isLastAssistant,
  isStreaming,
  versionedArtifactsMap,
  onOpenArtifact,
  onRegenerate,
  onEditUser,
  onSwitchBranch,
}) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(msg.content || '');

  const copyText = async () => {
    await navigator.clipboard.writeText(msg.content || '').catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const speakText = () => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance((msg.content || '').replace(/<[^>]+>/g, ' ').slice(0, 4000));
    window.speechSynthesis.speak(utter);
  };

  if (msg.role === 'user') {
    return (
      <div className="group flex flex-col items-end mb-6">
        <div
          className="max-w-[82%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed"
          style={{ backgroundColor: 'var(--bg-surface-muted)', color: 'var(--text-primary)' }}
        >
          {msg.attachments?.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {msg.attachments.map((att, idx) =>
                att.kind === 'image' ? (
                  <img key={idx} src={att.dataUrl} alt={att.name} className="max-h-44 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }} />
                ) : (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <FileText size={12} style={{ color: 'var(--accent-klod)' }} />
                    {att.name}
                  </span>
                )
              )}
            </div>
          )}

          {editing ? (
            <div className="space-y-2 min-w-[280px] sm:min-w-[420px]">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={3}
                className="w-full rounded-xl border p-2.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-3 py-1 rounded-lg text-xs border cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onEditUser(msg, editDraft);
                    setEditing(false);
                  }}
                  className="px-3 py-1 rounded-lg text-xs text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-klod)' }}
                >
                  Save & Branch
                </button>
              </div>
            </div>
          ) : (
            <div className="whitespace-pre-wrap">{msg.content}</div>
          )}
        </div>

        {/* User actions + branch switcher */}
        <div className="flex items-center gap-1.5 mt-1 opacity-0 group-hover:opacity-100 transition text-xs" style={{ color: 'var(--text-muted)' }}>
          {msg.branchTotal > 1 && (
            <span className="inline-flex items-center gap-0.5 mr-1">
              <button
                type="button"
                disabled={msg.branchIndex <= 0}
                onClick={() => onSwitchBranch(msg.siblingIds[msg.branchIndex - 1])}
                className="p-0.5 disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft size={13} />
              </button>
              <span>{msg.branchIndex + 1}/{msg.branchTotal}</span>
              <button
                type="button"
                disabled={msg.branchIndex >= msg.branchTotal - 1}
                onClick={() => onSwitchBranch(msg.siblingIds[msg.branchIndex + 1])}
                className="p-0.5 disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight size={13} />
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setEditDraft(msg.content || '');
              setEditing(true);
            }}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            title="Edit message"
          >
            <Pencil size={12} />
          </button>
          <button type="button" onClick={copyText} className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer" title="Copy">
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>
      </div>
    );
  }

  // Assistant Message
  const segments = parseMessageSegments(msg.content || '');
  const activeStreamingHere = isStreaming && isLastAssistant;

  return (
    <div className="group mb-7">
      <div className="flex items-start gap-3">
        <div className="pt-1 shrink-0">
          <KlodStarburst size={22} streaming={activeStreamingHere} />
        </div>

        <div className="flex-1 min-w-0">
          {/* Extended Thinking accordion */}
          {msg.thinking && (
            <div
              className="mb-3 rounded-xl border overflow-hidden"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-muted)' }}
            >
              <button
                type="button"
                onClick={() => setThinkingOpen((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span className="flex items-center gap-2">
                  <Brain size={13} style={{ color: 'var(--accent-klod)' }} />
                  {activeStreamingHere && !msg.content ? 'Thinking...' : 'Thought process'}
                </span>
                {thinkingOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              {thinkingOpen && (
                <div
                  className="px-3.5 pb-3 pt-1.5 border-t text-[12.5px] leading-relaxed whitespace-pre-wrap font-mono max-h-72 overflow-y-auto"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  {msg.thinking}
                </div>
              )}
            </div>
          )}

          {/* Tool execution / Search cards */}
          {msg.toolEvents?.map((ev, i) => (
            <ToolEventCard key={ev.id || i} ev={ev} />
          ))}

          {/* Message Segments (Markdown + Inline Artifact Cards) */}
          {segments.map((seg, idx) => {
            if (seg.kind === 'markdown') {
              return <MarkdownRenderer key={idx} content={seg.content} onOpenAsArtifact={onOpenArtifact} />;
            }
            const versioned = versionedArtifactsMap.get(`${seg.identifier}__v1`) ||
              Array.from(versionedArtifactsMap.values()).find((a) => a.messageId === msg.id && a.identifier === seg.identifier) ||
              seg;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onOpenArtifact(versioned)}
                className="my-3 w-full max-w-md flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition hover:shadow-sm cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface-muted)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-klod)' }}
                  >
                    <Box size={17} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {seg.title}
                    </div>
                    <div className="text-[11.5px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                      <span>{seg.type.toUpperCase()}</span>
                      {versioned.version && <span>· v{versioned.version}</span>}
                      <span>{seg.streaming ? '· Generating...' : '· Click to open'}</span>
                    </div>
                  </div>
                </div>
                <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} />
              </button>
            );
          })}

          {activeStreamingHere && !msg.content && !msg.thinking && (
            <div className="text-sm py-1 animate-pulse" style={{ color: 'var(--text-muted)' }}>
              Generating response...
            </div>
          )}

          {/* Action Row */}
          {!activeStreamingHere && (
            <div className="flex items-center justify-between mt-2.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <div className="flex items-center gap-1">
                <button type="button" onClick={copyText} title="Copy" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
                <button type="button" onClick={() => onRegenerate(msg)} title="Retry / New branch" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                  <RotateCcw size={13} />
                </button>
                <button type="button" onClick={speakText} title="Read aloud" className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer">
                  <Volume2 size={13} />
                </button>
                {msg.branchTotal > 1 && (
                  <span className="inline-flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded-md border" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      disabled={msg.branchIndex <= 0}
                      onClick={() => onSwitchBranch(msg.siblingIds[msg.branchIndex - 1])}
                      className="disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <span>{msg.branchIndex + 1}/{msg.branchTotal}</span>
                    <button
                      type="button"
                      disabled={msg.branchIndex >= msg.branchTotal - 1}
                      onClick={() => onSwitchBranch(msg.siblingIds[msg.branchIndex + 1])}
                      className="disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronRight size={12} />
                    </button>
                  </span>
                )}
              </div>

              {msg.metrics?.tok_s > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-surface-muted)' }}>
                  <Zap size={11} className="text-emerald-500" />
                  <span>{msg.metrics.tok_s} tok/s</span>
                  {msg.metrics.mtp_active && <span className="text-emerald-600 dark:text-emerald-400 font-medium">· MTP</span>}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ChatView({
  conversation,
  thread = [],
  projects = [],
  models = [],
  selectedModelId,
  selectedEffort,
  accelMode,
  systemStatus,
  isStreaming,
  versionedArtifactsMap,
  composerProps,
  onOpenArtifact,
  onRegenerate,
  onEditUser,
  onSwitchBranch,
  onExportMarkdown,
  onUpdateChatSystemPrompt,
  onSelectModelAndEffort,
  onSelectAccelMode,
  onOpenModelHub,
}) {
  const [showSysModal, setShowSysModal] = useState(false);
  const [sysDraft, setSysDraft] = useState(conversation?.systemPrompt || '');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [thread.length, thread[thread.length - 1]?.content]);

  const activeProj = projects.find((p) => p.id === conversation?.projectId);
  const activeModel = models.find((m) => m.id === selectedModelId);
  const mtpActive = !!systemStatus?.active_plan?.mtp_active;

  return (
    <div className="flex-1 h-full flex flex-col min-w-0 relative">
      {/* Top Chat Header */}
      <header
        className="h-12 border-b px-4 flex items-center justify-between gap-3 shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-main)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[13.5px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
            {conversation?.title || 'New chat'}
          </span>
          {conversation?.incognito && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-klod)' }}>
              <IncognitoGhostIcon size={11} active /> Incognito
            </span>
          )}
          {activeProj && (
            <span className="px-2 py-0.5 rounded-full text-[11px]" style={{ backgroundColor: 'var(--bg-chip)', color: 'var(--text-secondary)' }}>
              {activeProj.name}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenModelHub}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] border hover:bg-black/5 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <Cpu size={12} />
            <span className="max-w-[140px] truncate">{activeModel?.name || 'Select model'}</span>
            {mtpActive && <span className="text-emerald-600 dark:text-emerald-400 font-semibold">· MTP</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              setSysDraft(conversation?.systemPrompt || '');
              setShowSysModal(true);
            }}
            title="Per-chat system prompt"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <SlidersHorizontal size={15} />
          </button>

          <button
            type="button"
            onClick={onExportMarkdown}
            title="Export chat as Markdown"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Download size={15} />
          </button>
        </div>
      </header>

      {/* Scrollable Thread */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-[740px] mx-auto">
          {thread.map((msg, idx) => (
            <MessageRow
              key={msg.id}
              msg={msg}
              isLastAssistant={idx === thread.length - 1 && msg.role === 'assistant'}
              isStreaming={isStreaming}
              versionedArtifactsMap={versionedArtifactsMap}
              onOpenArtifact={onOpenArtifact}
              onRegenerate={onRegenerate}
              onEditUser={onEditUser}
              onSwitchBranch={onSwitchBranch}
            />
          ))}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Sticky Composer */}
      <div className="px-4 sm:px-8 pb-4 pt-2 shrink-0" style={{ backgroundColor: 'var(--bg-main)' }}>
        <div className="max-w-[740px] mx-auto">
          <Composer {...composerProps} placeholder="Reply to Klod..." />
          <div className="flex items-center justify-between px-2 pt-1.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
            <span>
              {activeModel ? `${activeModel.name} · Effort: ${selectedEffort}` : 'No model loaded'}
              {mtpActive ? ' · MTP Auto-ON' : ''}
            </span>
            <button type="button" onClick={onOpenModelHub} className="hover:underline cursor-pointer">
              Mode: {accelMode} · Blackwell Engine
            </button>
          </div>
        </div>
      </div>

      {showSysModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setShowSysModal(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border p-4 space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <h3 className="text-sm font-semibold">Per-Chat System Prompt Override</h3>
            <textarea
              rows={5}
              value={sysDraft}
              onChange={(e) => setSysDraft(e.target.value)}
              placeholder="Optional instructions specific to this conversation..."
              className="w-full rounded-xl border p-3 text-sm outline-none"
              style={{ backgroundColor: 'var(--bg-surface-muted)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSysModal(false)} className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer" style={{ borderColor: 'var(--border-strong)' }}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateChatSystemPrompt(sysDraft);
                  setShowSysModal(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-klod)' }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
