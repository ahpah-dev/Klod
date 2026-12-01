import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Sidebar from './components/Sidebar.jsx';
import HomeView from './components/HomeView.jsx';
import ChatView from './components/ChatView.jsx';
import ArtifactPanel from './components/ArtifactPanel.jsx';
import ProjectsView from './components/ProjectsView.jsx';
import ArtifactsGallery from './components/ArtifactsGallery.jsx';
import ScheduledView from './components/ScheduledView.jsx';
import PluginsView from './components/PluginsView.jsx';
import SearchModal from './components/SearchModal.jsx';
import ModelHubModal from './components/ModelHubModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import { apiRequest, consumeSSE } from './lib/api.js';
import { pickNextGreeting } from './lib/greetings.js';
import {
  createEmptyTree,
  addMessageNode,
  updateMessageNode,
  getActiveThread,
  switchNodeBranch,
} from './lib/branchTree.js';
import { parseMessageSegments, collectVersionedArtifacts } from './lib/artifactParser.js';

function deriveTitle(text = '') {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New conversation';
  const words = clean.split(' ').slice(0, 6).join(' ');
  return words.length < clean.length ? `${words}...` : words;
}

export default function App() {
  const [settings, setSettings] = useState(null);
  const [systemStatus, setSystemStatus] = useState(null);
  const [models, setModels] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [savedArtifacts, setSavedArtifacts] = useState([]);
  const [scheduledTasks, setScheduledTasks] = useState([]);
  const [plugins, setPlugins] = useState([]);
  const [memories, setMemories] = useState([]);
  const [styles, setStyles] = useState([]);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeView, setActiveView] = useState('home'); // 'home' | 'chat' | 'projects' | 'artifacts' | 'scheduled' | 'plugins'
  const [incognito, setIncognito] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState(null);

  const [selectedModelId, setSelectedModelId] = useState('');
  const [selectedEffort, setSelectedEffort] = useState('medium');
  const [accelMode, setAccelMode] = useState('auto');
  const [activeStyleId, setActiveStyleId] = useState('normal');
  const [webSearch, setWebSearch] = useState(true);
  const [codeExec, setCodeExec] = useState(true);
  const [artifactsEnabled, setArtifactsEnabled] = useState(true);

  const [isStreaming, setIsStreaming] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modelHubOpen, setModelHubOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState(null);
  const [greetingText, setGreetingText] = useState(() => pickNextGreeting());

  const abortRef = useRef(null);

  const refreshAll = useCallback(async () => {
    const [st, mods, sett, convs, projs, arts, sched, plugs, mems, stls] = await Promise.allSettled([
      apiRequest('/api/status'),
      apiRequest('/api/models'),
      apiRequest('/api/settings'),
      apiRequest('/api/conversations'),
      apiRequest('/api/projects'),
      apiRequest('/api/artifacts'),
      apiRequest('/api/scheduled'),
      apiRequest('/api/plugins'),
      apiRequest('/api/memory'),
      apiRequest('/api/styles'),
    ]);

    if (st.status === 'fulfilled') setSystemStatus(st.value);
    if (sett.status === 'fulfilled') {
      const s = sett.value;
      setSettings(s);
      setActiveStyleId(s.generation?.activeStyleId || 'normal');
      setSelectedEffort(s.generation?.defaultEffort || 'medium');
      setAccelMode(s.generation?.accelMode || 'auto');
      setWebSearch(s.generation?.webSearchEnabled !== false);
      setCodeExec(s.generation?.codeExecEnabled !== false);
      setArtifactsEnabled(s.generation?.artifactsEnabled !== false);
    }
    if (mods.status === 'fulfilled') {
      const localList = mods.value.local || [];
      setModels(localList);
      setSelectedModelId((prev) => {
        if (prev) return prev;
        const activeId = mods.value.status?.active_model?.id;
        if (activeId) return activeId;
        const defId = sett.status === 'fulfilled' ? sett.value.generation?.defaultModelId : '';
        if (defId && localList.some((x) => x.id === defId)) return defId;
        return localList[0]?.id || '';
      });
    }
    if (convs.status === 'fulfilled') setConversations(convs.value.conversations || []);
    if (projs.status === 'fulfilled') setProjects(projs.value.projects || []);
    if (arts.status === 'fulfilled') setSavedArtifacts(arts.value.artifacts || []);
    if (sched.status === 'fulfilled') setScheduledTasks(sched.value.tasks || []);
    if (plugs.status === 'fulfilled') setPlugins(plugs.value.plugins || []);
    if (mems.status === 'fulfilled') setMemories(mems.value.memories || []);
    if (stls.status === 'fulfilled') setStyles(stls.value.styles || []);
  }, []);

  useEffect(() => {
    refreshAll();
    const poll = setInterval(() => {
      apiRequest('/api/status').then(setSystemStatus).catch(() => {});
    }, 5000);
    return () => clearInterval(poll);
  }, [refreshAll]);

  // Apply theme & typography tokens
  useEffect(() => {
    const theme = settings?.appearance?.theme || 'light';
    const font = settings?.appearance?.chatFont || 'default';
    const root = document.documentElement;
    const apply = () => {
      if (theme === 'system') {
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        root.setAttribute('data-theme', dark ? 'dark' : 'light');
      } else {
        root.setAttribute('data-theme', theme);
      }
    };
    apply();
    root.setAttribute('data-chat-font', font);
    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [settings?.appearance?.theme, settings?.appearance?.chatFont]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setSettingsTab('profile');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cycleGreeting = useCallback(
    (settOverride = settings) => {
      setGreetingText((prev) =>
        pickNextGreeting(
          {
            firstName: settOverride?.profile?.firstName,
            personalizeGreeting: !!settOverride?.appearance?.personalizeGreeting,
            greetingStyle: settOverride?.appearance?.greetingStyle || 'claude',
            beverageStyle: settOverride?.appearance?.beverageStyle || 'coffee',
          },
          prev
        )
      );
    },
    [settings]
  );

  // Sync greeting style when settings change
  useEffect(() => {
    if (settings) cycleGreeting(settings);
  }, [
    settings?.appearance?.greetingStyle,
    settings?.appearance?.beverageStyle,
    settings?.appearance?.personalizeGreeting,
    settings?.profile?.firstName,
  ]);

  const handleSaveSettings = async (patch) => {
    const updated = await apiRequest('/api/settings', { method: 'PUT', body: patch });
    setSettings(updated);
    return updated;
  };

  const handleNewChat = () => {
    if (isStreaming) abortRef.current?.abort();
    setActiveConversation(null);
    setActiveArtifact(null);
    setActiveProjectId(null);
    setActiveView('home');
    cycleGreeting();
  };

  const handleOpenConversation = async (id) => {
    const conv = await apiRequest(`/api/conversations/${id}`);
    setActiveConversation(conv);
    setIncognito(false);
    if (conv.modelId) setSelectedModelId(conv.modelId);
    if (conv.effort) setSelectedEffort(conv.effort);
    if (conv.accelMode) setAccelMode(conv.accelMode);
    setActiveArtifact(null);
    setActiveView('chat');
  };

  const handleLoadModel = async (modelId, ctx = settings?.generation?.defaultContext || 8192) => {
    setSelectedModelId(modelId);
    if (!modelId || modelId.startsWith('ext::')) return;
    await apiRequest('/api/models/load', {
      method: 'POST',
      body: {
        modelId,
        ctx,
        mode: accelMode,
        mtpAuto: settings?.generation?.mtpAuto !== false,
      },
    });
    apiRequest('/api/status').then(setSystemStatus).catch(() => {});
  };

  const activeThread = useMemo(
    () => (activeConversation ? getActiveThread(activeConversation.tree) : []),
    [activeConversation]
  );

  const threadArtifacts = useMemo(() => collectVersionedArtifacts(activeThread), [activeThread]);
  const versionedArtifactsMap = useMemo(() => {
    const m = new Map();
    for (const a of threadArtifacts) m.set(a.id, a);
    return m;
  }, [threadArtifacts]);

  useEffect(() => {
    if (!activeArtifact || !isStreaming) return;
    const match = threadArtifacts.find((a) => a.identifier === activeArtifact.identifier);
    if (match) setActiveArtifact(match);
  }, [threadArtifacts, isStreaming, activeArtifact?.identifier]);

  const runAssistantTurn = async (convSnapshot, userParentId) => {
    if (!selectedModelId) {
      setModelHubOpen(true);
      return;
    }

    let working = {
      ...convSnapshot,
      tree: addMessageNode(convSnapshot.tree, { parentId: userParentId, role: 'assistant', content: '', thinking: '', toolEvents: [] }),
    };
    const asstId = working.tree.activeLeafId;
    setActiveConversation(working);
    setIsStreaming(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const historyForApi = getActiveThread(working.tree)
      .filter((n) => n.id !== asstId)
      .map((n) => ({ role: n.role, content: n.content, attachments: n.attachments || [] }));

    let accText = '';
    let accThink = '';
    let accTools = [];
    let accMetrics = null;
    let openedArtId = null;

    try {
      await consumeSSE(
        '/api/chat',
        {
          messages: historyForApi,
          modelId: selectedModelId,
          effort: selectedEffort,
          accelMode,
          projectId: working.projectId,
          styleId: activeStyleId,
          systemPrompt: working.systemPrompt || '',
          incognito: !!working.incognito,
          webSearch,
          codeExec,
          artifacts: artifactsEnabled,
        },
        (ev) => {
          if (ev.type === 'thinking') {
            accThink += ev.text;
          } else if (ev.type === 'text') {
            accText += ev.text;
            const segs = parseMessageSegments(accText);
            const firstArt = segs.find((s) => s.kind === 'artifact');
            if (firstArt && openedArtId !== firstArt.identifier) {
              openedArtId = firstArt.identifier;
              setActiveArtifact({ ...firstArt, messageId: asstId, id: `${firstArt.identifier}__v1`, version: 1 });
            }
          } else if (ev.type === 'tool_start') {
            accTools = [...accTools, { id: ev.id, name: ev.name, args: ev.args, done: false }];
          } else if (ev.type === 'tool_result') {
            accTools = accTools.map((t) => (t.id === ev.id ? { ...t, done: true, result: ev.result } : t));
          } else if (ev.type === 'metrics') {
            accMetrics = ev;
          } else if (ev.type === 'error') {
            accText += `\n\n> **Engine Error:** ${ev.error}`;
          }

          working = {
            ...working,
            tree: updateMessageNode(working.tree, asstId, {
              content: accText,
              thinking: accThink,
              toolEvents: accTools,
              metrics: accMetrics,
            }),
          };
          setActiveConversation(working);
        },
        ctrl.signal
      );
    } catch (err) {
      if (err.name !== 'AbortError') {
        accText += `\n\n> **Error:** ${err.message}`;
        working = {
          ...working,
          tree: updateMessageNode(working.tree, asstId, { content: accText, thinking: accThink }),
        };
        setActiveConversation(working);
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;

      // Persist conversation & newly created artifacts (unless incognito)
      if (!working.incognito) {
        try {
          const savedConv = await apiRequest('/api/conversations', { method: 'POST', body: working });
          setActiveConversation(savedConv);
          const arts = parseMessageSegments(accText).filter((s) => s.kind === 'artifact');
          for (const a of arts) {
            await apiRequest('/api/artifacts', {
              method: 'POST',
              body: {
                conversationId: savedConv.id,
                messageId: asstId,
                identifier: a.identifier,
                title: a.title,
                type: a.type,
                language: a.language,
                content: a.content,
              },
            });
          }
          const [cList, aList] = await Promise.all([apiRequest('/api/conversations'), apiRequest('/api/artifacts')]);
          setConversations(cList.conversations || []);
          setSavedArtifacts(aList.artifacts || []);
        } catch {
          // ignore save failures
        }
      }
    }
  };

  const handleSendMessage = async ({ content, attachments }) => {
    let base = activeConversation;
    if (!base) {
      base = {
        id: null,
        title: deriveTitle(content || attachments?.[0]?.name || 'New conversation'),
        projectId: activeProjectId,
        incognito,
        modelId: selectedModelId,
        effort: selectedEffort,
        accelMode,
        styleId: activeStyleId,
        systemPrompt: '',
        tree: createEmptyTree(),
      };
    }

    const parentId = base.tree.activeLeafId || base.tree.rootId;
    const updated = {
      ...base,
      modelId: selectedModelId,
      effort: selectedEffort,
      accelMode,
      tree: addMessageNode(base.tree, { parentId, role: 'user', content, attachments }),
    };
    const userNodeId = updated.tree.activeLeafId;
    setActiveView('chat');
    await runAssistantTurn(updated, userNodeId);
  };

  const handleEditUser = async (msgNode, newText) => {
    if (!activeConversation) return;
    const updated = {
      ...activeConversation,
      tree: addMessageNode(activeConversation.tree, {
        parentId: msgNode.parentId,
        role: 'user',
        content: newText,
        attachments: msgNode.attachments || [],
      }),
    };
    await runAssistantTurn(updated, updated.tree.activeLeafId);
  };

  const handleRegenerate = async (asstNode) => {
    if (!activeConversation) return;
    await runAssistantTurn(activeConversation, asstNode.parentId);
  };

  const handleSwitchBranch = async (siblingId) => {
    if (!activeConversation) return;
    const nextConv = { ...activeConversation, tree: switchNodeBranch(activeConversation.tree, siblingId) };
    setActiveConversation(nextConv);
    if (!nextConv.incognito && nextConv.id) {
      await apiRequest('/api/conversations', { method: 'POST', body: nextConv });
    }
  };

  const handleExportMarkdown = (convId = activeConversation?.id) => {
    const conv = activeConversation?.id === convId ? activeConversation : null;
    if (!conv) return;
    const lines = [`# ${conv.title}\n`];
    for (const m of getActiveThread(conv.tree)) {
      lines.push(`## ${m.role === 'user' ? 'User' : 'Klod'}\n\n${m.content}\n`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${conv.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'klod-chat'}.md`;
    a.click();
  };

  const composerProps = {
    isStreaming,
    onSend: handleSendMessage,
    onStop: () => abortRef.current?.abort(),
    styles,
    activeStyleId,
    onSelectStyle: (sid) => {
      setActiveStyleId(sid);
      handleSaveSettings({ generation: { activeStyleId: sid } });
    },
    webSearch,
    onToggleWebSearch: () => setWebSearch((v) => !v),
    codeExec,
    onToggleCodeExec: () => setCodeExec((v) => !v),
    artifactsEnabled,
    onToggleArtifacts: () => setArtifactsEnabled((v) => !v),
    sendWithEnter: settings?.generation?.sendWithEnter !== false,
  };

  return (
    <div className="w-screen h-screen flex overflow-hidden" style={{ backgroundColor: 'var(--bg-main)', color: 'var(--text-primary)' }}>
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        activeView={activeView}
        onNavigate={(view) => {
          setActiveView(view);
          if (view !== 'chat') setActiveArtifact(null);
        }}
        onNewChat={handleNewChat}
        onOpenSearch={() => setSearchOpen(true)}
        incognito={incognito}
        onToggleIncognito={() => {
          setIncognito((v) => !v);
          setActiveView('home');
          setActiveConversation(null);
        }}
        conversations={conversations}
        artifacts={savedArtifacts}
        activeConversationId={activeConversation?.id}
        onSelectConversation={handleOpenConversation}
        onTogglePinConversation={async (id, pinned) => {
          await apiRequest('/api/conversations', { method: 'POST', body: { id, pinned } });
          refreshAll();
        }}
        onRenameConversation={async (id, title) => {
          await apiRequest('/api/conversations', { method: 'POST', body: { id, title } });
          refreshAll();
        }}
        onDeleteConversation={async (id) => {
          await apiRequest(`/api/conversations/${id}`, { method: 'DELETE' });
          if (activeConversation?.id === id) handleNewChat();
          refreshAll();
        }}
        onExportConversation={handleExportMarkdown}
        onOpenArtifact={(art) => setActiveArtifact(art)}
        onTogglePinArtifact={async (art) => {
          await apiRequest('/api/artifacts', { method: 'POST', body: { ...art, pinned: !art.pinned } });
          refreshAll();
        }}
        settings={settings}
        systemStatus={systemStatus}
        onUpdateTheme={(theme) => handleSaveSettings({ appearance: { theme } })}
        onOpenSettings={(tab) => setSettingsTab(tab)}
        onOpenModelHub={() => setModelHubOpen(true)}
      />

      <main className="flex-1 h-full flex min-w-0 overflow-hidden">
        {activeView === 'home' && (
          <HomeView
            greetingText={greetingText}
            onCycleGreeting={() => cycleGreeting()}
            incognito={incognito}
            onToggleIncognito={() => setIncognito((v) => !v)}
            composerProps={composerProps}
            projects={projects}
            activeProjectId={activeProjectId}
            onSelectProject={setActiveProjectId}
            models={models}
            externalProviders={settings?.externalProviders || []}
            selectedModelId={selectedModelId}
            selectedEffort={selectedEffort}
            onSelectModelAndEffort={(mid, eff) => {
              setSelectedEffort(eff);
              handleSaveSettings({ generation: { defaultEffort: eff } });
              if (mid !== selectedModelId) handleLoadModel(mid);
            }}
            accelMode={accelMode}
            onSelectAccelMode={(mode) => {
              setAccelMode(mode);
              handleSaveSettings({ generation: { accelMode: mode } });
              if (selectedModelId && !selectedModelId.startsWith('ext::')) {
                handleLoadModel(selectedModelId);
              }
            }}
            systemStatus={systemStatus}
            onOpenModelHub={() => setModelHubOpen(true)}
            recentArtifacts={savedArtifacts}
            onOpenArtifact={(art) => setActiveArtifact(art)}
            onViewAllArtifacts={() => setActiveView('artifacts')}
          />
        )}

        {activeView === 'chat' && (
          <ChatView
            conversation={activeConversation}
            thread={activeThread}
            projects={projects}
            models={models}
            selectedModelId={selectedModelId}
            selectedEffort={selectedEffort}
            accelMode={accelMode}
            systemStatus={systemStatus}
            isStreaming={isStreaming}
            versionedArtifactsMap={versionedArtifactsMap}
            composerProps={composerProps}
            onOpenArtifact={(art) => setActiveArtifact(art)}
            onRegenerate={handleRegenerate}
            onEditUser={handleEditUser}
            onSwitchBranch={handleSwitchBranch}
            onExportMarkdown={() => handleExportMarkdown(activeConversation?.id)}
            onUpdateChatSystemPrompt={async (sp) => {
              const updated = { ...activeConversation, systemPrompt: sp };
              setActiveConversation(updated);
              if (!updated.incognito && updated.id) {
                await apiRequest('/api/conversations', { method: 'POST', body: updated });
              }
            }}
            onOpenModelHub={() => setModelHubOpen(true)}
          />
        )}

        {activeView === 'projects' && (
          <ProjectsView
            projects={projects}
            onRefreshProjects={refreshAll}
            conversations={conversations}
            onOpenConversation={handleOpenConversation}
            onStartChatInProject={(pid) => {
              setActiveProjectId(pid);
              setActiveConversation(null);
              setActiveView('home');
            }}
          />
        )}

        {activeView === 'artifacts' && (
          <ArtifactsGallery
            artifacts={savedArtifacts}
            onOpenArtifact={(art) => setActiveArtifact(art)}
            onTogglePinArtifact={async (art) => {
              await apiRequest('/api/artifacts', { method: 'POST', body: { ...art, pinned: !art.pinned } });
              refreshAll();
            }}
            onDeleteArtifact={async (id) => {
              await apiRequest(`/api/artifacts/${id}`, { method: 'DELETE' });
              if (activeArtifact?.id === id) setActiveArtifact(null);
              refreshAll();
            }}
          />
        )}

        {activeView === 'scheduled' && (
          <ScheduledView
            tasks={scheduledTasks}
            models={models}
            projects={projects}
            onRefreshTasks={refreshAll}
            onOpenConversation={handleOpenConversation}
          />
        )}

        {activeView === 'plugins' && (
          <PluginsView plugins={plugins} onRefreshPlugins={refreshAll} />
        )}

        {activeArtifact && (
          <ArtifactPanel
            artifact={activeArtifact}
            onClose={() => setActiveArtifact(null)}
            onSelectVersion={(ver) => setActiveArtifact({ ...activeArtifact, content: ver.content, title: ver.title, version: ver.version })}
            onTogglePin={async (art) => {
              const updated = await apiRequest('/api/artifacts', { method: 'POST', body: { ...art, pinned: !art.pinned } });
              setActiveArtifact(updated);
              refreshAll();
            }}
            onFixWithKlod={(art, errMsg) => {
              handleSendMessage({
                content: `Please fix this runtime error in artifact "${art.title}":\n\n${errMsg}`,
                attachments: [],
              });
            }}
          />
        )}
      </main>

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectConversation={handleOpenConversation}
        onSelectProject={() => {}}
        onOpenArtifact={(art) => setActiveArtifact(art)}
        onNavigate={(v) => setActiveView(v)}
      />

      <ModelHubModal
        open={modelHubOpen}
        onClose={() => setModelHubOpen(false)}
        models={models}
        systemStatus={systemStatus}
        selectedModelId={selectedModelId}
        accelMode={accelMode}
        mtpAuto={settings?.generation?.mtpAuto !== false}
        onRefreshStatus={refreshAll}
        onLoadModel={handleLoadModel}
        onSelectAccelMode={(m) => {
          setAccelMode(m);
          handleSaveSettings({ generation: { accelMode: m } });
        }}
      />

      <SettingsModal
        open={!!settingsTab}
        initialTab={settingsTab || 'profile'}
        onClose={() => setSettingsTab(null)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        memories={memories}
        onRefreshMemories={refreshAll}
        styles={styles}
        onRefreshStyles={refreshAll}
      />
    </div>
  );
}
