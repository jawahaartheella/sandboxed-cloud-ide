import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Terminal as TerminalIcon, FileOutput, Trash2, Maximize2, Minimize2, X, RotateCw } from 'lucide-react';

export interface OutputLogLine {
  id: string;
  stream: 'stdout' | 'stderr' | 'info';
  text: string;
}

export type DockTab = 'terminal' | 'output';

interface TerminalPanelProps {
  isOpen: boolean;
  isMaximized: boolean;
  activeDockTab: DockTab;
  onSelectDockTab: (tab: DockTab) => void;
  outputLines: OutputLogLine[];
  isRunningScript?: boolean;
  lastRunDurationMs?: number | null;
  onClearOutput?: () => void;
  workspaceId?: string;
  containerId?: string | null;
  onToggleMaximize: () => void;
  onClose: () => void;
}

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

interface TerminalServerMessage {
  type: 'connected' | 'output' | 'exit' | 'error' | 'pong';
  sessionId?: string;
  shell?: string;
  data?: string;
  exitCode?: number;
  message?: string;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  isOpen,
  isMaximized,
  activeDockTab,
  onSelectDockTab,
  outputLines,
  isRunningScript = false,
  lastRunDurationMs = null,
  onClearOutput,
  workspaceId = 'default',
  containerId = null,
  onToggleMaximize,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const outputEndRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const dataDisposableRef = useRef<{ dispose: () => void } | null>(null);
  const resizeDisposableRef = useRef<{ dispose: () => void } | null>(null);
  const connectedContainerRef = useRef<string | null>(null);

  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [shellName, setShellName] = useState<string>('shell');

  const syncTerminalSize = useCallback(() => {
    const term = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    const ws = wsRef.current;

    if (!term || !fitAddon || !isOpen || activeDockTab !== 'terminal') return;

    try {
      fitAddon.fit();
      if (ws && ws.readyState === WebSocket.OPEN && term.cols > 0 && term.rows > 0) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    } catch {
      return;
    }
  }, [isOpen, activeDockTab]);

  const connectWebSocket = useCallback(() => {
    const term = terminalRef.current;
    if (!term) return;

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (dataDisposableRef.current) {
      dataDisposableRef.current.dispose();
      dataDisposableRef.current = null;
    }

    if (resizeDisposableRef.current) {
      resizeDisposableRef.current.dispose();
      resizeDisposableRef.current = null;
    }

    setStatus('connecting');

    const params = new URLSearchParams({
      workspaceId,
      cols: String(term.cols || 80),
      rows: String(term.rows || 24),
    });

    if (containerId && !containerId.startsWith('sim-')) {
      params.set('containerId', containerId);
      connectedContainerRef.current = containerId;
    } else {
      connectedContainerRef.current = null;
    }

    const wsUrl = `ws://localhost:5000/ws/terminal?${params.toString()}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    let didConnect = false;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as TerminalServerMessage;

        if (msg.type === 'connected') {
          didConnect = true;
          setStatus('connected');
          if (msg.shell) {
            const shortName = msg.shell.split(/[\\/]/).pop() || msg.shell;
            setShellName(shortName);
          }

          if (dataDisposableRef.current) {
            dataDisposableRef.current.dispose();
          }
          if (resizeDisposableRef.current) {
            resizeDisposableRef.current.dispose();
          }

          dataDisposableRef.current = term.onData((data) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'input', data }));
            }
          });

          resizeDisposableRef.current = term.onResize(({ cols, rows }) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'resize', cols, rows }));
            }
          });

          try {
            fitAddonRef.current?.fit();
            if (term.cols > 0 && term.rows > 0) {
              ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
            }
          } catch {
            return;
          }

          term.focus();
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'exit') {
          setStatus('disconnected');
          term.writeln(`\r\n\x1b[33m[Process exited with code ${msg.exitCode ?? 0}]\x1b[0m`);
        } else if (msg.type === 'error') {
          setStatus('disconnected');
          term.writeln(`\r\n\x1b[31m[Terminal error: ${msg.message || 'Unknown error'}]\x1b[0m`);
        }
      } catch {
        term.write(String(event.data));
      }
    };

    ws.onerror = () => {
      if (wsRef.current === ws && !didConnect) {
        term.writeln('\r\n\x1b[33mUnable to connect to terminal backend (ws://localhost:5000/ws/terminal).\x1b[0m');
        term.writeln('\x1b[90mStart the backend server and click Reconnect.\x1b[0m');
      }
    };

    ws.onclose = () => {
      if (dataDisposableRef.current) {
        dataDisposableRef.current.dispose();
        dataDisposableRef.current = null;
      }
      if (resizeDisposableRef.current) {
        resizeDisposableRef.current.dispose();
        resizeDisposableRef.current = null;
      }
      if (wsRef.current === ws) {
        setStatus('disconnected');
        wsRef.current = null;
      }
    };
  }, [workspaceId, containerId]);

  const connectWebSocketRef = useRef(connectWebSocket);
  useEffect(() => {
    connectWebSocketRef.current = connectWebSocket;
  }, [connectWebSocket]);

  useEffect(() => {
    if (!containerRef.current || terminalRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontSize: 13,
      fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
      lineHeight: 1.25,
      theme: {
        background: '#181818',
        foreground: '#cccccc',
        cursor: '#ffffff',
        selectionBackground: 'rgba(255, 255, 255, 0.2)',
        black: '#000000',
        red: '#cd3131',
        green: '#0dbc79',
        yellow: '#e5e510',
        blue: '#2472c8',
        magenta: '#bc3fbc',
        cyan: '#11a8cd',
        white: '#e5e5e5',
        brightBlack: '#666666',
        brightRed: '#f14c4c',
        brightGreen: '#23d18b',
        brightYellow: '#f5f543',
        brightBlue: '#3b8eea',
        brightMagenta: '#d670d6',
        brightCyan: '#29b8db',
        brightWhite: '#ffffff',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const timer = setTimeout(() => {
      try {
        fitAddon.fit();
      } catch {
        // ignore initial fit timing error
      }
      connectWebSocketRef.current();
    }, 50);

    return () => {
      clearTimeout(timer);
      if (dataDisposableRef.current) {
        dataDisposableRef.current.dispose();
        dataDisposableRef.current = null;
      }
      if (resizeDisposableRef.current) {
        resizeDisposableRef.current.dispose();
        resizeDisposableRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (
      containerId &&
      !containerId.startsWith('sim-') &&
      containerId !== connectedContainerRef.current &&
      terminalRef.current
    ) {
      connectWebSocket();
    }
  }, [containerId, connectWebSocket]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || !isOpen) return;

    const handleResize = () => {
      syncTerminalSize();
    };

    window.addEventListener('resize', handleResize);

    const observer = new ResizeObserver(() => {
      requestAnimationFrame(syncTerminalSize);
    });
    observer.observe(element);

    return () => {
      window.removeEventListener('resize', handleResize);
      observer.disconnect();
    };
  }, [isOpen, syncTerminalSize]);

  useEffect(() => {
    if (isOpen && activeDockTab === 'terminal') {
      const timer = setTimeout(() => {
        syncTerminalSize();
        terminalRef.current?.focus();
      }, 160);
      return () => clearTimeout(timer);
    }
  }, [isMaximized, isOpen, activeDockTab, syncTerminalSize]);

  useEffect(() => {
    if (activeDockTab === 'output') {
      outputEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [outputLines, activeDockTab]);

  const handleClear = () => {
    if (activeDockTab === 'output') {
      onClearOutput?.();
      return;
    }
    if (terminalRef.current) {
      terminalRef.current.clear();
      terminalRef.current.focus();
    }
  };

  return (
    <section
      className={`terminal-dock ${isMaximized ? 'maximized' : ''}`}
      style={{ display: isOpen ? 'flex' : 'none' }}
      aria-label="Integrated Terminal and Output"
    >
      <div className="terminal-header">
        <div className="terminal-tabs">
          <button
            className={`terminal-tab ${activeDockTab === 'terminal' ? 'active' : ''}`}
            onClick={() => onSelectDockTab('terminal')}
          >
            <TerminalIcon size={13} style={{ color: '#4ec9b0' }} />
            <span>{shellName}</span>
            <span className={`terminal-status-badge ${status}`}>
              <span className="terminal-status-dot" />
              {status === 'connected' ? 'Connected' : status === 'connecting' ? 'Connecting...' : 'Disconnected'}
            </span>
          </button>

          <button
            className={`terminal-tab ${activeDockTab === 'output' ? 'active' : ''}`}
            onClick={() => onSelectDockTab('output')}
          >
            <FileOutput size={13} style={{ color: '#569cd6' }} />
            <span>Output</span>
            {isRunningScript ? (
              <span className="terminal-tag">Running...</span>
            ) : lastRunDurationMs !== null ? (
              <span className="terminal-tag">{lastRunDurationMs}ms</span>
            ) : null}
          </button>
        </div>

        <div className="terminal-controls">
          {activeDockTab === 'terminal' && (
            <button
              className="terminal-ctrl-btn"
              onClick={connectWebSocket}
              title="Reconnect Terminal Session"
              aria-label="Reconnect Terminal Session"
            >
              <RotateCw size={13} />
            </button>
          )}
          <button
            className="terminal-ctrl-btn"
            onClick={handleClear}
            title={activeDockTab === 'output' ? 'Clear Output' : 'Clear Terminal'}
            aria-label="Clear"
          >
            <Trash2 size={13} />
          </button>
          <button
            className="terminal-ctrl-btn"
            onClick={onToggleMaximize}
            title={isMaximized ? 'Restore Size' : 'Maximize Panel'}
            aria-label={isMaximized ? 'Restore Size' : 'Maximize Panel'}
          >
            {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            className="terminal-ctrl-btn"
            onClick={onClose}
            title="Close Panel"
            aria-label="Close Panel"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div
        className="terminal-canvas-wrapper"
        ref={containerRef}
        style={{ display: activeDockTab === 'terminal' ? 'block' : 'none' }}
      />

      {activeDockTab === 'output' && (
        <div className="output-log-viewer">
          {outputLines.length === 0 ? (
            <div className="output-empty-notice">
              Click Run to compile and stream project execution logs.
            </div>
          ) : (
            outputLines.map((line) => (
              <pre key={line.id} className={`output-line ${line.stream}`}>
                {line.text}
              </pre>
            ))
          )}
          <div ref={outputEndRef} />
        </div>
      )}
    </section>
  );
};
