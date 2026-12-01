import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Mic,
  ChevronDown,
  ArrowUp,
  Square,
  Paperclip,
  Image as ImageIcon,
  FileText,
  X,
  Globe,
  Terminal,
  Sparkles,
  Feather,
  Check,
  Code2,
} from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function Composer({
  placeholder = 'How can I help you today?',
  isStreaming = false,
  onSend,
  onStop,
  styles = [],
  activeStyleId = 'normal',
  onSelectStyle,
  webSearch = true,
  onToggleWebSearch,
  codeExec = true,
  onToggleCodeExec,
  artifactsEnabled = true,
  onToggleArtifacts,
  sendWithEnter = true,
  initialDraft = '',
  onDraftConsumed,
}) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);

  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const containerRef = useRef(null);
  const recognitionRef = useRef(null);

  useEffect(() => {
    if (initialDraft) {
      setText(initialDraft);
      onDraftConsumed?.();
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
  }, [initialDraft]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  useEffect(() => {
    const onDoc = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setPlusOpen(false);
        setStyleMenuOpen(false);
        setVoiceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const handleFiles = async (fileList) => {
    for (const file of Array.from(fileList || [])) {
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        });
        setAttachments((prev) => [
          ...prev,
          { id: `att_${crypto.randomUUID()}`, kind: 'image', name: file.name, mimeType: file.type, size: file.size, dataUrl },
        ]);
      } else if (/\.(pdf|docx|xlsx|xlsm|pptx)$/i.test(file.name)) {
        const fd = new FormData();
        fd.append('file', file);
        try {
          const res = await apiRequest('/api/extract', { method: 'POST', body: fd });
          setAttachments((prev) => [
            ...prev,
            { id: `att_${crypto.randomUUID()}`, kind: 'file', name: file.name, size: file.size, lines: res.lines, content: res.text },
          ]);
        } catch (err) {
          setAttachments((prev) => [
            ...prev,
            { id: `att_${crypto.randomUUID()}`, kind: 'file', name: file.name, size: file.size, lines: 1, content: `(${err.message})` },
          ]);
        }
      } else {
        const content = await file.text().catch(() => '');
        setAttachments((prev) => [
          ...prev,
          {
            id: `att_${crypto.randomUUID()}`,
            kind: 'file',
            name: file.name,
            size: file.size,
            lines: content.split('\n').length,
            content: content.slice(0, 150000),
          },
        ]);
      }
    }
  };

  // Authentic Claude.ai behavior: large pasted text (>1500 chars) turns into a PASTED snippet card
  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (items) {
      const imgs = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imgs.push(f);
        }
      }
      if (imgs.length > 0) {
        e.preventDefault();
        handleFiles(imgs);
        return;
      }
    }
    const pasted = e.clipboardData?.getData('text/plain') || '';
    if (pasted.length > 1500) {
      e.preventDefault();
      setAttachments((prev) => [
        ...prev,
        {
          id: `paste_${crypto.randomUUID()}`,
          kind: 'pasted',
          name: 'PASTED',
          lines: pasted.split('\n').length,
          size: pasted.length,
          content: pasted,
        },
      ]);
    }
  };

  const toggleVoiceDictation = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Speech recognition is not supported in this browser window.');
      return;
    }
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event) => {
      const chunk = Array.from(event.results)
        .slice(event.resultIndex)
        .map((r) => r[0].transcript)
        .join(' ');
      setText((prev) => (prev ? `${prev.trim()} ${chunk.trim()}` : chunk.trim()));
    };
    rec.onend = () => setIsListening(false);
    rec.onerror = () => setIsListening(false);
    recognitionRef.current = rec;
    rec.start();
    setIsListening(true);
  };

  const triggerSend = () => {
    if (isStreaming) return;
    if (!text.trim() && attachments.length === 0) return;
    onSend?.({ content: text.trim(), attachments });
    setText('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const canSend = text.trim().length > 0 || attachments.length > 0;
  const activeStyle = styles.find((s) => s.id === activeStyleId);

  return (
    <div ref={containerRef} className="w-full relative">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-2xl transition-all duration-150 ${isDragging ? 'ring-2 ring-[#D97757]' : ''}`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          boxShadow: 'var(--shadow-composer)',
          border: '1px solid var(--border-strong)',
        }}
      >
        {/* Attachments strip */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-4 pt-3 pb-1">
            {attachments.map((att) => (
              <div
                key={att.id}
                onClick={() => att.kind !== 'image' && setPreviewItem(att)}
                className="relative group flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface-muted)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {att.kind === 'image' ? (
                  <img src={att.dataUrl} alt={att.name} className="w-8 h-8 rounded object-cover" />
                ) : (
                  <FileText size={14} style={{ color: 'var(--accent-klod)' }} />
                )}
                <div className="max-w-[140px]">
                  <div className="font-medium truncate">{att.name}</div>
                  {att.lines && (
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {att.lines} lines
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAttachments((prev) => prev.filter((x) => x.id !== att.id));
                  }}
                  className="p-0.5 rounded-full hover:bg-black/10 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Textarea */}
        <div className="px-4 pt-3.5 pb-1">
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (sendWithEnter && !e.shiftKey) {
                  e.preventDefault();
                  triggerSend();
                } else if (!sendWithEnter && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  triggerSend();
                }
              }
            }}
            placeholder={placeholder}
            className="w-full resize-none bg-transparent outline-none text-[15px] leading-relaxed"
            style={{ color: 'var(--text-primary)', minHeight: '28px', maxHeight: '240px' }}
          />
        </div>

        {/* Bottom row inside Composer matching screenshot */}
        <div className="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 relative">
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              title="Add attachments, style, or tools"
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Plus size={18} strokeWidth={1.8} />
            </button>

            {activeStyleId !== 'normal' && activeStyle && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-medium"
                style={{ backgroundColor: 'var(--bg-chip)', color: 'var(--text-secondary)' }}
              >
                <Feather size={11} />
                {activeStyle.name}
              </span>
            )}

            {/* + Popover Menu */}
            {plusOpen && (
              <div
                className="absolute bottom-10 left-0 w-64 rounded-2xl border p-1.5 z-50"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-popover)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    fileInputRef.current?.click();
                    setPlusOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Paperclip size={15} /> Add files or photos
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setText((prev) => `${prev ? prev + '\n' : ''}\`\`\`\n\n\`\`\``);
                    setPlusOpen(false);
                    setTimeout(() => textareaRef.current?.focus(), 20);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Code2 size={15} /> Insert code block
                </button>

                <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                <button
                  type="button"
                  onClick={onToggleWebSearch}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5"><Globe size={15} /> Web search</span>
                  {webSearch && <Check size={14} style={{ color: 'var(--accent-klod)' }} />}
                </button>

                <button
                  type="button"
                  onClick={onToggleCodeExec}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5"><Terminal size={15} /> Code execution</span>
                  {codeExec && <Check size={14} style={{ color: 'var(--accent-klod)' }} />}
                </button>

                <button
                  type="button"
                  onClick={onToggleArtifacts}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5"><Sparkles size={15} /> Artifacts canvas</span>
                  {artifactsEnabled && <Check size={14} style={{ color: 'var(--accent-klod)' }} />}
                </button>

                <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setStyleMenuOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5"><Feather size={15} /> Style: {activeStyle?.name || 'Normal'}</span>
                    <ChevronDown size={13} />
                  </button>
                  {styleMenuOpen && (
                    <div className="pl-3 pr-1 py-1 space-y-0.5">
                      {styles.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            onSelectStyle?.(s.id);
                            setStyleMenuOpen(false);
                            setPlusOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12.5px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                        >
                          <span>{s.name}</span>
                          {s.id === activeStyleId && <Check size={13} style={{ color: 'var(--accent-klod)' }} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right controls inside Composer: Mic + chevron + Circular Submit/Voice */}
          <div className="flex items-center gap-1 relative">
            <button
              type="button"
              onClick={toggleVoiceDictation}
              title={isListening ? 'Stop dictation' : 'Voice dictation'}
              className={`h-8 px-2 rounded-lg flex items-center gap-1 hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer ${
                isListening ? 'text-red-500 animate-pulse' : ''
              }`}
              style={{ color: isListening ? undefined : 'var(--text-secondary)' }}
            >
              <Mic size={16} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              title="Voice options"
              className="h-7 px-1 rounded-md flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <ChevronDown size={13} />
            </button>

            {voiceMenuOpen && (
              <div
                className="absolute bottom-10 right-9 w-48 rounded-xl border p-1.5 z-50"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-popover)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    toggleVoiceDictation();
                    setVoiceMenuOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  {isListening ? 'Stop dictation' : 'Start voice dictation'}
                </button>
              </div>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                title="Stop generating"
                className="w-8 h-8 rounded-full flex items-center justify-center text-white transition cursor-pointer"
                style={{ backgroundColor: 'var(--accent-klod)' }}
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                onClick={triggerSend}
                disabled={!canSend}
                title="Send message"
                className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer disabled:opacity-45 disabled:cursor-default"
                style={{
                  backgroundColor: canSend ? 'var(--accent-klod)' : 'var(--bg-chip)',
                  color: canSend ? '#ffffff' : 'var(--text-muted)',
                }}
              >
                <ArrowUp size={16} strokeWidth={2.2} />
              </button>
            )}
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Pasted/Document preview modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[75vh] rounded-2xl border flex flex-col overflow-hidden"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-sm font-medium">{previewItem.name} ({previewItem.lines} lines)</span>
              <button type="button" onClick={() => setPreviewItem(null)} className="p-1 rounded hover:bg-black/5 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <pre className="p-4 text-xs overflow-auto font-mono whitespace-pre-wrap">{previewItem.content}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
