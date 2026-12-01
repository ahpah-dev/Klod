import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Search,
  Folder,
  Box,
  Clock,
  Plug,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  Download,
  Settings,
  Sun,
  Moon,
  Monitor,
  Cpu,
  Brain,
  Check,
  X,
} from 'lucide-react';
import { IncognitoGhostIcon, KlodStarburst } from './KlodIcons.jsx';

export default function Sidebar({
  collapsed,
  onToggleCollapse,
  activeView, // 'home' | 'chat' | 'projects' | 'artifacts' | 'scheduled' | 'plugins'
  onNavigate,
  onNewChat,
  onOpenSearch,
  incognito,
  onToggleIncognito,
  conversations = [],
  artifacts = [],
  activeConversationId,
  onSelectConversation,
  onTogglePinConversation,
  onRenameConversation,
  onDeleteConversation,
  onExportConversation,
  onOpenArtifact,
  onTogglePinArtifact,
  settings,
  systemStatus,
  onUpdateTheme,
  onOpenSettings,
  onOpenModelHub,
}) {
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [recentsOpen, setRecentsOpen] = useState(true);
  const [menuConvId, setMenuConvId] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    const onDoc = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setMenuConvId(null);
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const pinnedChats = conversations.filter((c) => c.pinned);
  const pinnedArtifacts = artifacts.filter((a) => a.pinned);
  const recentChats = conversations.filter((c) => !c.pinned).slice(0, 40);

  const profileName =
    settings?.profile?.firstName?.trim() ||
    settings?.profile?.fullName?.trim() ||
    'local';
  const tierBadge = settings?.profile?.tierBadge || 'Local';
  const initials = profileName.slice(0, 1).toUpperCase();
  const theme = settings?.appearance?.theme || 'light';

  const gpu = systemStatus?.gpu || {};
  const mtpActive = !!systemStatus?.active_plan?.mtp_active;

  if (collapsed) {
    return (
      <aside
        className="w-[56px] h-full border-r flex flex-col items-center justify-between py-3 shrink-0 select-none z-30"
        style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Open sidebar (Ctrl+B)"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <PanelLeftOpen size={18} />
          </button>

          <button
            type="button"
            onClick={onNewChat}
            title="New chat (Ctrl+K)"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{
              backgroundColor: activeView === 'home' ? 'var(--bg-sidebar-active)' : 'transparent',
              color: 'var(--text-primary)',
            }}
          >
            <Plus size={18} />
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            title="Search (Ctrl+K)"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Search size={17} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('projects')}
            title="Projects"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{
              backgroundColor: activeView === 'projects' ? 'var(--bg-sidebar-active)' : 'transparent',
              color: 'var(--text-secondary)',
            }}
          >
            <Folder size={17} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('artifacts')}
            title="Artifacts"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{
              backgroundColor: activeView === 'artifacts' ? 'var(--bg-sidebar-active)' : 'transparent',
              color: 'var(--text-secondary)',
            }}
          >
            <Box size={17} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('scheduled')}
            title="Scheduled"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{
              backgroundColor: activeView === 'scheduled' ? 'var(--bg-sidebar-active)' : 'transparent',
              color: 'var(--text-secondary)',
            }}
          >
            <Clock size={17} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('plugins')}
            title="Plugins"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{
              backgroundColor: activeView === 'plugins' ? 'var(--bg-sidebar-active)' : 'transparent',
              color: 'var(--text-secondary)',
            }}
          >
            <Plug size={17} />
          </button>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onOpenModelHub}
            title={gpu.is_blackwell ? `${gpu.name} · Blackwell Engine` : 'Models & Blackwell Engine'}
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer relative"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Cpu size={17} />
            <span
              className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                systemStatus?.state === 'ready' ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenSettings('profile')}
            title="Settings"
            className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--avatar-bg)' }}
          >
            {initials}
          </button>
        </div>
      </aside>
    );
  }

  const navBtn = (id, label, Icon, onClick, isActive) => (
    <button
      key={id}
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-lg text-[13.5px] font-medium transition cursor-pointer"
      style={{
        backgroundColor: isActive ? 'var(--bg-sidebar-active)' : 'transparent',
        color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
      }}
    >
      <Icon size={16} strokeWidth={1.8} />
      <span>{label}</span>
    </button>
  );

  return (
    <aside
      ref={rootRef}
      className="w-[258px] h-full border-r flex flex-col shrink-0 select-none z-30"
      style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Top Header matching screenshot: Klod wordmark + Incognito/Sidebar toggle icons */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
        <button
          type="button"
          onClick={onNewChat}
          className="flex items-center gap-1.5 cursor-pointer group"
        >
          <span
            className="text-[20px] font-medium tracking-tight"
            style={{ fontFamily: 'var(--font-serif)', color: 'var(--text-primary)' }}
          >
            Klod
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleIncognito}
            title={incognito ? 'Exit incognito chat' : 'Start incognito chat (not saved)'}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{ color: incognito ? 'var(--accent-klod)' : 'var(--text-secondary)' }}
          >
            <IncognitoGhostIcon size={16} active={incognito} />
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse sidebar (Ctrl+B)"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <PanelLeftClose size={16} />
          </button>
        </div>
      </div>

      {/* Primary Navigation matching exact order in screenshot */}
      <div className="px-2.5 space-y-0.5">
        {navBtn('new', 'New', Plus, onNewChat, activeView === 'home')}
        {navBtn('search', 'Search', Search, onOpenSearch, false)}
        {navBtn('projects', 'Projects', Folder, () => onNavigate('projects'), activeView === 'projects')}
        {navBtn('artifacts', 'Artifacts', Box, () => onNavigate('artifacts'), activeView === 'artifacts')}
        {navBtn('scheduled', 'Scheduled', Clock, () => onNavigate('scheduled'), activeView === 'scheduled')}
        {navBtn('plugins', 'Plugins', Plug, () => onNavigate('plugins'), activeView === 'plugins')}
      </div>

      {/* Scrollable Pinned + Recents Lists */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-4 pb-3 space-y-4">
        {/* Pinned Section */}
        <div>
          <button
            type="button"
            onClick={() => setPinnedOpen((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 text-[12px] font-medium cursor-pointer hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>Pinned</span>
            {pinnedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {pinnedOpen && (
            <div className="mt-0.5 space-y-0.5">
              {pinnedArtifacts.map((art) => (
                <div
                  key={art.id}
                  className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.05] cursor-pointer"
                  onClick={() => onOpenArtifact?.(art)}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Box size={14} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
                    <span className="text-[13px] truncate" style={{ color: 'var(--text-primary)' }}>
                      {art.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinArtifact?.(art);
                    }}
                    title="Unpin"
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <PinOff size={12} />
                  </button>
                </div>
              ))}

              {pinnedChats.map((chat) => (
                <div
                  key={chat.id}
                  onClick={() => onSelectConversation(chat.id)}
                  className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition"
                  style={{
                    backgroundColor: activeConversationId === chat.id ? 'var(--bg-sidebar-active)' : 'transparent',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageCircle size={14} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
                    <span className="text-[13px] truncate" style={{ color: 'var(--text-primary)' }}>
                      {chat.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinConversation(chat.id, false);
                    }}
                    title="Unpin"
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <PinOff size={12} />
                  </button>
                </div>
              ))}

              {pinnedArtifacts.length === 0 && pinnedChats.length === 0 && (
                <p className="px-2 py-1 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  Pin chats or artifacts here
                </p>
              )}
            </div>
          )}
        </div>

        {/* Recents Section */}
        <div>
          <button
            type="button"
            onClick={() => setRecentsOpen((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 text-[12px] font-medium cursor-pointer hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>Recents</span>
            {recentsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {recentsOpen && (
            <div className="mt-0.5 space-y-0.5">
              {recentChats.length === 0 ? (
                <p className="px-2 py-1 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  No recent conversations yet
                </p>
              ) : (
                recentChats.map((chat) => {
                  const isActive = activeConversationId === chat.id && activeView === 'chat';
                  return (
                    <div
                      key={chat.id}
                      className="group relative flex items-center justify-between px-2 py-1.5 rounded-lg cursor-pointer transition hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                      style={{
                        backgroundColor: isActive ? 'var(--bg-sidebar-active)' : undefined,
                      }}
                      onClick={() => {
                        if (renamingId !== chat.id) onSelectConversation(chat.id);
                      }}
                    >
                      {renamingId === chat.id ? (
                        <div className="flex items-center gap-1 w-full" onClick={(e) => e.stopPropagation()}>
                          <input
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onRenameConversation(chat.id, renameDraft);
                                setRenamingId(null);
                              } else if (e.key === 'Escape') {
                                setRenamingId(null);
                              }
                            }}
                            className="flex-1 text-[12.5px] px-1.5 py-0.5 rounded border outline-none"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onRenameConversation(chat.id, renameDraft);
                              setRenamingId(null);
                            }}
                            className="p-0.5 cursor-pointer"
                          >
                            <Check size={13} />
                          </button>
                          <button type="button" onClick={() => setRenamingId(null)} className="p-0.5 cursor-pointer">
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="text-[13px] truncate pr-1" style={{ color: 'var(--text-primary)' }}>
                            {chat.title}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuConvId(menuConvId === chat.id ? null : chat.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <MoreHorizontal size={14} />
                          </button>
                        </>
                      )}

                      {menuConvId === chat.id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-1 top-8 w-44 rounded-xl border py-1 z-50"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-strong)',
                            boxShadow: 'var(--shadow-popover)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onTogglePinConversation(chat.id, true);
                              setMenuConvId(null);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <Pin size={13} /> Pin to sidebar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(chat.id);
                              setRenameDraft(chat.title);
                              setMenuConvId(null);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <Pencil size={13} /> Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onExportConversation(chat.id);
                              setMenuConvId(null);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <Download size={13} /> Export Markdown
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteConversation(chat.id);
                              setMenuConvId(null);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-red-600 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Profile Footer matching screenshot */}
      <div className="relative px-2.5 py-2.5 border-t flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          onClick={() => setUserMenuOpen((v) => !v)}
          className="flex items-center gap-2.5 px-1.5 py-1 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition cursor-pointer min-w-0 flex-1 text-left"
        >
          <span
            className="w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-semibold text-white shrink-0"
            style={{ backgroundColor: 'var(--avatar-bg)' }}
          >
            {initials}
          </span>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                {profileName}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                · {tierBadge}
              </span>
              <ChevronDown size={12} style={{ color: 'var(--text-muted)' }} />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenModelHub}
          title={gpu.is_blackwell ? `${gpu.name} · Blackwell sm_120${mtpActive ? ' · MTP ON' : ''}` : 'Hardware & Models'}
          className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer relative shrink-0"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Cpu size={15} />
          {mtpActive && (
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500" />
          )}
        </button>

        {userMenuOpen && (
          <div
            className="absolute bottom-14 left-2.5 right-2.5 rounded-xl border p-1.5 z-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-popover)',
            }}
          >
            <div className="px-2.5 py-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {gpu.available ? `${gpu.name} (${Math.round((gpu.total_vram_bytes || 0) / 1073741824)} GB)` : 'Local Runtime'}
              {mtpActive ? ' · MTP ON' : ''}
            </div>
            <button
              type="button"
              onClick={() => {
                onOpenSettings('profile');
                setUserMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Settings size={14} /> Settings & Greetings
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenSettings('memory');
                setUserMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Brain size={14} /> Memory & Styles
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenModelHub();
                setUserMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Cpu size={14} /> Models & Blackwell Bench
            </button>
            <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
            <div className="flex items-center justify-between px-2.5 py-1">
              <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>Theme</span>
              <div className="flex items-center gap-1">
                {[
                  { id: 'light', Icon: Sun, title: 'Light' },
                  { id: 'dark', Icon: Moon, title: 'Dark' },
                  { id: 'system', Icon: Monitor, title: 'System' },
                ].map(({ id, Icon, title }) => (
                  <button
                    key={id}
                    type="button"
                    title={title}
                    onClick={() => onUpdateTheme(id)}
                    className="p-1.5 rounded-md cursor-pointer"
                    style={{
                      backgroundColor: theme === id ? 'var(--bg-sidebar-active)' : 'transparent',
                      color: theme === id ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    <Icon size={13} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
