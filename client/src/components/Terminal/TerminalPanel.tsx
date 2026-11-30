import React, { useEffect, useRef, useCallback } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Terminal as TerminalIcon, Trash2, Maximize2, Minimize2, X } from 'lucide-react';

interface TerminalPanelProps {
  isOpen: boolean;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onClose: () => void;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  isOpen,
  isMaximized,
  onToggleMaximize,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const initTerminal = useCallback(() => {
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

    setTimeout(() => {
      try {
        fitAddon.fit();
      } catch {}
    }, 50);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    term.writeln('\x1b[1;36mCloud IDE Sandboxed Terminal\x1b[0m [v1.0.0]');
    term.writeln('\x1b[90mSession ready. Live WebSocket PTY binding scheduled in Task 2.\x1b[0m');
    term.write('\r\n\x1b[1;32msandbox@cloud-ide\x1b[0m:\x1b[1;34m/workspace\x1b[0m$ ');

    let currentLine = '';
    term.onData((data) => {
      const code = data.charCodeAt(0);

      if (code === 13) {
        term.write('\r\n');
        const trimmed = currentLine.trim();
        if (trimmed === 'clear') {
          term.clear();
        } else if (trimmed === 'help') {
          term.writeln('\x1b[33mAvailable commands (Local preview):\x1b[0m clear, help, ls, pwd, whoami');
        } else if (trimmed === 'ls') {
          term.writeln('package.json  src/  README.md');
        } else if (trimmed === 'pwd') {
          term.writeln('/workspace');
        } else if (trimmed === 'whoami') {
          term.writeln('sandbox');
        } else if (trimmed.length > 0) {
          term.writeln(`bash: ${trimmed}: command will stream via node-pty in Task 2`);
        }
        currentLine = '';
        term.write('\x1b[1;32msandbox@cloud-ide\x1b[0m:\x1b[1;34m/workspace\x1b[0m$ ');
      } else if (code === 127 || code === 8) {
        if (currentLine.length > 0) {
          currentLine = currentLine.slice(0, -1);
          term.write('\b \b');
        }
      } else if (code >= 32) {
        currentLine += data;
        term.write(data);
      }
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      initTerminal();
    }
  }, [isOpen, initTerminal]);

  useEffect(() => {
    const handleResize = () => {
      if (fitAddonRef.current && isOpen) {
        try {
          fitAddonRef.current.fit();
        } catch {}
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isOpen]);

  useEffect(() => {
    if (fitAddonRef.current && isOpen) {
      setTimeout(() => {
        try {
          fitAddonRef.current?.fit();
        } catch {}
      }, 100);
    }
  }, [isMaximized, isOpen]);

  const handleClear = () => {
    if (terminalRef.current) {
      terminalRef.current.clear();
      terminalRef.current.write('\x1b[1;32msandbox@cloud-ide\x1b[0m:\x1b[1;34m/workspace\x1b[0m$ ');
    }
  };

  if (!isOpen) return null;

  return (
    <section className={`terminal-dock ${isMaximized ? 'maximized' : ''}`} aria-label="Integrated Terminal">
      <div className="terminal-header">
        <div className="terminal-tabs">
          <div className="terminal-tab active">
            <TerminalIcon size={13} style={{ color: '#4ec9b0' }} />
            <span>bash</span>
            <span className="terminal-tag">node:20</span>
          </div>
        </div>

        <div className="terminal-controls">
          <button
            className="terminal-ctrl-btn"
            onClick={handleClear}
            title="Clear Terminal"
            aria-label="Clear Terminal"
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
            title="Close Terminal Panel"
            aria-label="Close Terminal Panel"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="terminal-canvas-wrapper" ref={containerRef} />
    </section>
  );
};
