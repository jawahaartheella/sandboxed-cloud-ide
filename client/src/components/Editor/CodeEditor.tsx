import React, { useEffect, useRef } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { lspClient } from '../../services/lspClient';
import { collabClient, type PeerPresence } from '../../services/collabClient';

interface CodeEditorProps {
  fileId: string | null;
  filename: string;
  filePath?: string;
  code: string;
  language: string;
  remotePeers?: PeerPresence[];
  onChange: (newCode: string) => void;
  onSave: () => void;
  onCursorChange?: (line: number, column: number) => void;
}

type StandaloneEditor = Parameters<OnMount>[0];
type MonacoNamespace = Parameters<OnMount>[1];

let lspProvidersRegistered = false;

function toLspUri(filePath: string, filename: string): string {
  const normalized = (filePath || `/${filename}`).replace(/^\/+/, '');
  return `file:///workspace/${normalized}`;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  fileId,
  filename,
  filePath = '',
  code,
  language,
  remotePeers = [],
  onChange,
  onSave,
  onCursorChange,
}) => {
  const editorRef = useRef<StandaloneEditor | null>(null);
  const monacoRef = useRef<MonacoNamespace | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const onSaveRef = useRef(onSave);
  const onCursorChangeRef = useRef(onCursorChange);
  const docVersionRef = useRef(1);
  const changeTimerRef = useRef<number | null>(null);
  const isApplyingRemoteRef = useRef(false);

  const activeUri = fileId ? toLspUri(filePath, filename) : '';
  const activeUriRef = useRef(activeUri);
  const codeRef = useRef(code);

  useEffect(() => {
    onSaveRef.current = onSave;
    onCursorChangeRef.current = onCursorChange;
    activeUriRef.current = activeUri;
    codeRef.current = code;
  }, [onSave, onCursorChange, activeUri, code]);

  useEffect(() => {
    if (!activeUri) return;
    docVersionRef.current = 1;
    lspClient.openDocument(activeUri, language, codeRef.current, 1);

    return () => {
      if (changeTimerRef.current) {
        window.clearTimeout(changeTimerRef.current);
      }
    };
  }, [activeUri, language]);

  useEffect(() => {
    if (!fileId) return;
    collabClient.syncOrSeedFile(fileId, codeRef.current);
    collabClient.updateAwareness(fileId, 1, 1);
  }, [fileId]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !fileId) return;
    const currentValue = editor.getValue();
    if (currentValue !== code) {
      isApplyingRemoteRef.current = true;
      const model = editor.getModel();
      if (model) {
        const position = editor.getPosition();
        editor.executeEdits('collab-remote', [
          {
            range: model.getFullModelRange(),
            text: code,
          },
        ]);
        if (position) {
          editor.setPosition(position);
        }
      }
      isApplyingRemoteRef.current = false;
    }
  }, [code, fileId]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !fileId) return;

    const sameFilePeers = remotePeers.filter((p) => p.activeFileId === fileId);
    const nextDecorations = sameFilePeers.map((peer) => ({
      range: new monaco.Range(peer.line, peer.column, peer.line, peer.column + 1),
      options: {
        className: 'remote-peer-cursor',
        hoverMessage: { value: `**${peer.name}** (collaborator)` },
        afterContentClassName: 'remote-peer-badge',
      },
    }));

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, nextDecorations);
  }, [remotePeers, fileId]);

  useEffect(() => {
    const unsubscribe = lspClient.onDiagnostics((uri, diagnostics) => {
      const editor = editorRef.current;
      const monaco = monacoRef.current;
      if (!editor || !monaco || uri !== activeUriRef.current) return;

      const model = editor.getModel();
      if (!model) return;

      const markers = diagnostics.map((diag) => ({
        severity:
          diag.severity === 1
            ? monaco.MarkerSeverity.Error
            : diag.severity === 2
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Info,
        startLineNumber: diag.range.start.line + 1,
        startColumn: diag.range.start.character + 1,
        endLineNumber: diag.range.end.line + 1,
        endColumn: Math.max(diag.range.end.character + 1, diag.range.start.character + 2),
        message: diag.message,
        source: diag.source,
      }));

      monaco.editor.setModelMarkers(model, 'cloud-ide-lsp', markers);
    });

    return unsubscribe;
  }, []);

  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    editor.onDidChangeCursorPosition((e: { position: { lineNumber: number; column: number } }) => {
      onCursorChangeRef.current?.(e.position.lineNumber, e.position.column);
      if (fileId) {
        collabClient.updateAwareness(fileId, e.position.lineNumber, e.position.column);
      }
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current();
    });

    if (!lspProvidersRegistered) {
      lspProvidersRegistered = true;
      const languages = ['typescript', 'javascript', 'python', 'json'];

      for (const lang of languages) {
        monaco.languages.registerCompletionItemProvider(lang, {
          triggerCharacters: ['.'],
          provideCompletionItems: async (
            model: { getWordUntilPosition: (pos: { lineNumber: number; column: number }) => { startColumn: number; endColumn: number } },
            position: { lineNumber: number; column: number }
          ) => {
            const uri = activeUriRef.current;
            if (!uri) return { suggestions: [] };

            const items = await lspClient.getCompletions(
              uri,
              position.lineNumber - 1,
              position.column - 1
            );

            const word = model.getWordUntilPosition(position);
            const range = {
              startLineNumber: position.lineNumber,
              endLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endColumn: word.endColumn,
            };

            return {
              suggestions: items.map((item) => ({
                label: item.label,
                kind: item.kind,
                detail: item.detail,
                insertText: item.insertText || item.label,
                insertTextRules: item.insertText?.includes('$1')
                  ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
                  : undefined,
                range,
              })),
            };
          },
        });

        monaco.languages.registerHoverProvider(lang, {
          provideHover: async (
            _model: unknown,
            position: { lineNumber: number; column: number }
          ) => {
            const uri = activeUriRef.current;
            if (!uri) return null;

            const value = await lspClient.getHover(
              uri,
              position.lineNumber - 1,
              position.column - 1
            );
            if (!value) return null;

            return {
              contents: [{ value }],
            };
          },
        });
      }
    }

    if (activeUriRef.current) {
      lspClient.openDocument(activeUriRef.current, language, code, 1);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  if (!fileId) {
    return (
      <div className="editor-empty-state">
        <div className="empty-state-content">
          <p className="empty-title">No file is open</p>
          <p className="empty-subtitle">Select a file from the explorer on the left or create a new one.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="monaco-wrapper">
      <Editor
        key={fileId}
        height="100%"
        width="100%"
        path={filePath || filename}
        language={language}
        defaultValue={code}
        theme="vs-dark"
        onChange={(val) => {
          if (isApplyingRemoteRef.current) return;
          const updated = val ?? '';
          onChange(updated);

          if (activeUriRef.current) {
            if (changeTimerRef.current) {
              window.clearTimeout(changeTimerRef.current);
            }
            const nextVersion = ++docVersionRef.current;
            const targetUri = activeUriRef.current;
            changeTimerRef.current = window.setTimeout(() => {
              lspClient.changeDocument(targetUri, updated, nextVersion);
            }, 150);
          }
        }}
        onMount={handleEditorDidMount}
        options={{
          fontSize: 14,
          lineHeight: 22,
          fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
          minimap: { enabled: true, maxColumn: 80 },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          renderWhitespace: 'selection',
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          smoothScrolling: true,
          padding: { top: 12, bottom: 12 },
          lineNumbers: 'on',
          renderLineHighlight: 'all',
          bracketPairColorization: { enabled: true },
          folding: true,
          suggestOnTriggerCharacters: true,
        }}
      />
    </div>
  );
};
