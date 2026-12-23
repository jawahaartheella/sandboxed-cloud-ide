import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { FileTree } from './components/Sidebar/FileTree';
import { TabBar } from './components/Editor/TabBar';
import { CodeEditor } from './components/Editor/CodeEditor';
import { TerminalPanel, type DockTab, type OutputLogLine } from './components/Terminal/TerminalPanel';
import { Header } from './components/Header';
import { StatusBar } from './components/StatusBar';
import type { FileNode, EditorTab } from './types/fileSystem';
import { initialWorkspaceFiles } from './initialWorkspace';
import { getLanguageFromFilename } from './utils/fileIcons';
import { checkServerHealth, runWorkspaceStream } from './services/api';
import { runInBrowserSandbox } from './services/browserRunner';
import { collabClient, type PeerPresence } from './services/collabClient';

function findNodeById(nodes: FileNode[], id: string): FileNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.children) {
      const found = findNodeById(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

function collectSubtreeIds(node: FileNode): Set<string> {
  const ids = new Set<string>([node.id]);
  if (node.children) {
    for (const child of node.children) {
      for (const id of collectSubtreeIds(child)) {
        ids.add(id);
      }
    }
  }
  return ids;
}

function updateNodeContent(nodes: FileNode[], fileId: string, newContent: string): FileNode[] {
  return nodes.map((node) => {
    if (node.id === fileId) {
      return { ...node, content: newContent };
    }
    if (node.children) {
      return { ...node, children: updateNodeContent(node.children, fileId, newContent) };
    }
    return node;
  });
}

function insertNode(nodes: FileNode[], parentId: string | null, newNode: FileNode): FileNode[] {
  if (parentId === null) {
    return [...nodes, newNode];
  }
  return nodes.map((node) => {
    if (node.id === parentId && node.type === 'folder') {
      return {
        ...node,
        isExpanded: true,
        children: [...(node.children || []), newNode],
      };
    }
    if (node.children) {
      return { ...node, children: insertNode(node.children, parentId, newNode) };
    }
    return node;
  });
}

function removeNode(nodes: FileNode[], nodeId: string): FileNode[] {
  return nodes
    .filter((node) => node.id !== nodeId)
    .map((node) => {
      if (node.children) {
        return { ...node, children: removeNode(node.children, nodeId) };
      }
      return node;
    });
}

function toggleFolderState(nodes: FileNode[], folderId: string): FileNode[] {
  return nodes.map((node) => {
    if (node.id === folderId) {
      return { ...node, isExpanded: !node.isExpanded };
    }
    if (node.children) {
      return { ...node, children: toggleFolderState(node.children, folderId) };
    }
    return node;
  });
}

function collapseAllFolders(nodes: FileNode[]): FileNode[] {
  return nodes.map((node) => {
    const updated = { ...node, isExpanded: false };
    if (updated.children) {
      updated.children = collapseAllFolders(updated.children);
    }
    return updated;
  });
}

export function App() {
  const [files, setFiles] = useState<FileNode[]>(() => {
    const saved = localStorage.getItem('cloud_ide_workspace');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return initialWorkspaceFiles;
      }
    }
    return initialWorkspaceFiles;
  });

  const [tabs, setTabs] = useState<EditorTab[]>(() => {
    const savedTabs = localStorage.getItem('cloud_ide_tabs');
    if (savedTabs !== null) {
      try {
        const parsed = JSON.parse(savedTabs) as EditorTab[];
        return parsed
          .filter((t) => findNodeById(files, t.fileId))
          .map((t) => ({ ...t, isDirty: false }));
      } catch {
        return [];
      }
    }
    return [
      {
        id: 'index-ts',
        fileId: 'index-ts',
        name: 'index.ts',
        path: '/src/index.ts',
        language: 'typescript',
        isDirty: false,
      },
    ];
  });

  const [activeTabId, setActiveTabId] = useState<string | null>(() => {
    const savedActive = localStorage.getItem('cloud_ide_active_tab');
    if (savedActive !== null) {
      if (!savedActive) return null;
      return tabs.some((t) => t.id === savedActive) ? savedActive : (tabs[0]?.id ?? null);
    }
    return tabs[0]?.id ?? null;
  });

  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [isSaving, setIsSaving] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [sandboxStatus, setSandboxStatus] = useState('Standby');
  const [isTerminalOpen, setIsTerminalOpen] = useState(true);
  const [isTerminalMaximized, setIsTerminalMaximized] = useState(false);
  const [activeDockTab, setActiveDockTab] = useState<DockTab>('terminal');
  const [outputLines, setOutputLines] = useState<OutputLogLine[]>([]);
  const [isRunningScript, setIsRunningScript] = useState(false);
  const [lastRunDurationMs, setLastRunDurationMs] = useState<number | null>(null);
  const [peers, setPeers] = useState<PeerPresence[]>([]);

  const roomId = useMemo(() => {
    const param = new URLSearchParams(window.location.search).get('room');
    return param && param.trim() ? param.trim() : 'workspace-default';
  }, []);

  const filesRef = useRef(files);
  const tabsRef = useRef(tabs);

  useEffect(() => {
    filesRef.current = files;
    tabsRef.current = tabs;
  }, [files, tabs]);

  useEffect(() => {
    checkServerHealth().then(setServerOnline);

    collabClient.connect(roomId);
    const unsubPresence = collabClient.onPresenceChange(setPeers);
    const unsubRemote = collabClient.onRemoteFileChange((fileId, remoteContent) => {
      setFiles((prev) => updateNodeContent(prev, fileId, remoteContent));
    });

    return () => {
      unsubPresence();
      unsubRemote();
      collabClient.disconnect();
    };
  }, [roomId]);

  useEffect(() => {
    const serializableTabs = tabs.map((tab) => ({ ...tab, isDirty: false }));
    localStorage.setItem('cloud_ide_tabs', JSON.stringify(serializableTabs));
  }, [tabs]);

  useEffect(() => {
    localStorage.setItem('cloud_ide_active_tab', activeTabId ?? '');
  }, [activeTabId]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || null,
    [tabs, activeTabId]
  );

  const activeFile = useMemo(() => {
    if (!activeTab) return null;
    return findNodeById(files, activeTab.fileId);
  }, [files, activeTab]);

  const hasUnsavedChanges = useMemo(() => tabs.some((t) => t.isDirty), [tabs]);

  const handleSelectFile = useCallback((file: FileNode) => {
    if (file.type === 'folder') return;

    setTabs((prevTabs) => {
      const exists = prevTabs.find((t) => t.fileId === file.id);
      if (exists) return prevTabs;

      const newTab: EditorTab = {
        id: file.id,
        fileId: file.id,
        name: file.name,
        path: file.path,
        language: file.language || getLanguageFromFilename(file.name),
        isDirty: false,
      };
      return [...prevTabs, newTab];
    });

    setActiveTabId(file.id);
  }, []);

  const handleSave = useCallback(() => {
    setIsSaving(true);
    const latestFiles = filesRef.current;
    localStorage.setItem('cloud_ide_workspace', JSON.stringify(latestFiles));
    setTabs((prev) => prev.map((tab) => ({ ...tab, isDirty: false })));

    setTimeout(() => {
      setIsSaving(false);
    }, 300);
  }, []);

  const handleCloseTab = useCallback(
    (tabId: string, e: React.MouseEvent) => {
      e.stopPropagation();

      const currentTabs = tabsRef.current;
      const tabToClose = currentTabs.find((t) => t.id === tabId);
      if (tabToClose?.isDirty) {
        const shouldSave = confirm(`Save changes to ${tabToClose.name} before closing?`);
        if (shouldSave) {
          handleSave();
        }
      }

      const remaining = currentTabs.filter((t) => t.id !== tabId);
      setTabs(remaining);

      if (activeTabId === tabId) {
        const index = currentTabs.findIndex((t) => t.id === tabId);
        const nextTab = remaining[index] || remaining[index - 1] || null;
        setActiveTabId(nextTab ? nextTab.id : null);
      }
    },
    [activeTabId, handleSave]
  );

  const handleCodeChange = useCallback(
    (newCode: string) => {
      if (!activeTab) return;

      setFiles((prev) => updateNodeContent(prev, activeTab.fileId, newCode));
      setTabs((prev) =>
        prev.map((tab) => (tab.id === activeTab.id ? { ...tab, isDirty: true } : tab))
      );
      collabClient.applyLocalEdit(activeTab.fileId, newCode);
    },
    [activeTab]
  );

  const handleCreateFile = useCallback(
    (name: string, parentFolderId: string | null) => {
      const parentNode = parentFolderId ? findNodeById(filesRef.current, parentFolderId) : null;
      const parentPath = parentNode ? parentNode.path : '';
      const fullPath = `${parentPath}/${name}`.replace(/\/+/g, '/');

      const newFile: FileNode = {
        id: `file-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name,
        path: fullPath,
        type: 'file',
        language: getLanguageFromFilename(name),
        content: `// ${name}\n`,
      };

      const nextFiles = insertNode(filesRef.current, parentFolderId, newFile);
      setFiles(nextFiles);
      localStorage.setItem('cloud_ide_workspace', JSON.stringify(nextFiles));
      handleSelectFile(newFile);
    },
    [handleSelectFile]
  );

  const handleCreateFolder = useCallback((name: string, parentFolderId: string | null) => {
    const parentNode = parentFolderId ? findNodeById(filesRef.current, parentFolderId) : null;
    const parentPath = parentNode ? parentNode.path : '';
    const fullPath = `${parentPath}/${name}`.replace(/\/+/g, '/');

    const newFolder: FileNode = {
      id: `folder-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name,
      path: fullPath,
      type: 'folder',
      isExpanded: true,
      children: [],
    };

    const nextFiles = insertNode(filesRef.current, parentFolderId, newFolder);
    setFiles(nextFiles);
    localStorage.setItem('cloud_ide_workspace', JSON.stringify(nextFiles));
  }, []);

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const targetNode = findNodeById(filesRef.current, nodeId);
      const idsToClose = targetNode ? collectSubtreeIds(targetNode) : new Set([nodeId]);

      const remainingTabs = tabsRef.current.filter((t) => !idsToClose.has(t.fileId));
      setTabs(remainingTabs);

      if (activeTabId && idsToClose.has(activeTabId)) {
        setActiveTabId(remainingTabs[0]?.id ?? null);
      }

      const nextFiles = removeNode(filesRef.current, nodeId);
      setFiles(nextFiles);
      localStorage.setItem('cloud_ide_workspace', JSON.stringify(nextFiles));
    },
    [activeTabId]
  );

  const handleToggleFolder = useCallback((folderId: string) => {
    setFiles((prev) => toggleFolderState(prev, folderId));
  }, []);

  const handleCollapseAll = useCallback(() => {
    setFiles((prev) => collapseAllFolders(prev));
  }, []);

  const appendOutputLine = useCallback((stream: OutputLogLine['stream'], text: string) => {
    setOutputLines((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, stream, text },
    ]);
  }, []);

  const handleRunCode = useCallback(async () => {
    if (!activeFile) {
      return;
    }

    setIsTerminalOpen(true);
    setActiveDockTab('output');
    setIsRunningScript(true);
    setLastRunDurationMs(null);
    setOutputLines([]);
    setSandboxStatus('Running...');

    const streamed = await runWorkspaceStream(filesRef.current, activeFile.path, (event) => {
      if (event.type === 'start') {
        setSandboxStatus('Active');
        appendOutputLine('info', `[Running] ${event.target} (${event.runtime})`);
      } else if (event.type === 'compile') {
        appendOutputLine('info', `[Compiled] ${event.target} in ${event.durationMs}ms`);
      } else if (event.type === 'stdout') {
        appendOutputLine('stdout', event.data);
      } else if (event.type === 'stderr') {
        appendOutputLine('stderr', event.data);
      } else if (event.type === 'exit') {
        setLastRunDurationMs(event.durationMs);
        appendOutputLine('info', `[Exited] code ${event.exitCode} in ${event.durationMs}ms`);
      }
    });

    if (!streamed) {
      setSandboxStatus('Active');
      appendOutputLine('info', `[Running] ${activeFile.path} (browser worker fallback)`);
      const result = await runInBrowserSandbox(activeFile.content || '', activeFile.name);
      if (result.stdout) appendOutputLine('stdout', result.stdout);
      if (result.stderr) appendOutputLine('stderr', result.stderr);
      setLastRunDurationMs(result.durationMs);
      appendOutputLine('info', `[Exited] code ${result.exitCode} in ${result.durationMs}ms`);
    }

    setIsRunningScript(false);
    setSandboxStatus('Standby');
  }, [activeFile, appendOutputLine]);

  const remotePeers = useMemo(
    () => peers.filter((p) => p.clientId !== collabClient.getClientId()),
    [peers]
  );

  return (
    <div className="ide-container">
      <Header
        onSave={handleSave}
        isSaving={isSaving}
        hasUnsavedChanges={hasUnsavedChanges}
        onRun={handleRunCode}
        onToggleTerminal={() => setIsTerminalOpen((prev) => !prev)}
        isTerminalOpen={isTerminalOpen}
        serverOnline={serverOnline}
        roomId={roomId}
        peerCount={Math.max(1, peers.length)}
      />

      <div className="ide-main-body">
        <aside className="ide-sidebar">
          <FileTree
            files={files}
            activeFileId={activeFile?.id || null}
            onSelectFile={handleSelectFile}
            onCreateFile={handleCreateFile}
            onCreateFolder={handleCreateFolder}
            onDeleteNode={handleDeleteNode}
            onToggleFolder={handleToggleFolder}
            onCollapseAll={handleCollapseAll}
          />
        </aside>

        <main className="ide-editor-area">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={setActiveTabId}
            onCloseTab={handleCloseTab}
          />

          <div className="editor-container">
            <CodeEditor
              fileId={activeFile?.id || null}
              filename={activeFile?.name || ''}
              filePath={activeFile?.path || ''}
              code={activeFile?.content || ''}
              language={activeFile?.language || 'plaintext'}
              remotePeers={remotePeers}
              onChange={handleCodeChange}
              onSave={handleSave}
              onCursorChange={(line, column) => setCursorPos({ line, column })}
            />
          </div>

          <TerminalPanel
            isOpen={isTerminalOpen}
            isMaximized={isTerminalMaximized}
            activeDockTab={activeDockTab}
            onSelectDockTab={setActiveDockTab}
            outputLines={outputLines}
            isRunningScript={isRunningScript}
            lastRunDurationMs={lastRunDurationMs}
            onClearOutput={() => {
              setOutputLines([]);
              setLastRunDurationMs(null);
            }}
            workspaceId="default"
            onToggleMaximize={() => setIsTerminalMaximized((prev) => !prev)}
            onClose={() => setIsTerminalOpen(false)}
          />
        </main>
      </div>

      <StatusBar
        activeLanguage={activeFile?.language || 'Plain Text'}
        cursorLine={cursorPos.line}
        cursorColumn={cursorPos.column}
        activeFilePath={activeFile?.path || ''}
        sandboxStatus={sandboxStatus}
      />
    </div>
  );
}

export default App;
