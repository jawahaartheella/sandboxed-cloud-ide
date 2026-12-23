import React, { useState } from 'react';
import { Play, Save, User, Users, CheckCircle2, Terminal as TerminalIcon } from 'lucide-react';

interface HeaderProps {
  onSave: () => void;
  isSaving?: boolean;
  hasUnsavedChanges?: boolean;
  onRun?: () => void;
  onToggleTerminal?: () => void;
  isTerminalOpen?: boolean;
  serverOnline?: boolean;
  roomId?: string;
  peerCount?: number;
}

export const Header: React.FC<HeaderProps> = ({
  onSave,
  isSaving = false,
  hasUnsavedChanges = false,
  onRun,
  onToggleTerminal,
  isTerminalOpen = false,
  serverOnline = false,
  roomId = 'workspace-default',
  peerCount = 1,
}) => {
  const [copied, setCopied] = useState(false);

  const handleShareRoom = async () => {
    const shareUrl = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      alert(`Share this URL to pair-program:\n${shareUrl}`);
    }
  };

  return (
    <header className="ide-header">
      <div className="header-left">
        <div className="app-badge">
          <span className="app-title">CloudIDE</span>
          <span className="workspace-badge">{roomId}</span>
        </div>
      </div>

      <div className="header-center">
        <button
          className="header-action-btn run-btn"
          onClick={onRun}
          title="Run code in sandbox"
        >
          <Play size={14} className="fill-current" />
          <span>Run</span>
        </button>

        <button
          className={`header-action-btn save-btn ${hasUnsavedChanges ? 'unsaved' : ''}`}
          onClick={onSave}
          disabled={isSaving}
          title="Save all changes (Ctrl+S)"
        >
          <Save size={14} />
          <span>{isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save *' : 'Saved'}</span>
        </button>

        {onToggleTerminal && (
          <button
            className={`header-action-btn terminal-toggle-btn ${isTerminalOpen ? 'active' : ''}`}
            onClick={onToggleTerminal}
            title="Toggle Integrated Terminal"
          >
            <TerminalIcon size={14} />
            <span>Terminal</span>
          </button>
        )}
      </div>

      <div className="header-right">
        <button
          className={`header-action-btn collab-btn ${peerCount > 1 ? 'live' : ''}`}
          onClick={handleShareRoom}
          title="Copy live Yjs collaboration room link"
        >
          <Users size={13} style={{ color: peerCount > 1 ? '#4ec9b0' : '#adadad' }} />
          <span>{copied ? 'Link Copied!' : `Collab (${peerCount})`}</span>
        </button>

        <div className="sync-status">
          <CheckCircle2 size={13} style={{ color: serverOnline ? '#4ec9b0' : '#ffd700' }} />
          <span>{serverOnline ? 'Server Ready' : 'Local Sync'}</span>
        </div>

        <button
          className="header-action-btn signin-btn"
          onClick={() => alert('Account authentication will link this workspace to your MongoDB profile.')}
          title="Sign in to persist workspaces to cloud"
        >
          <User size={14} />
          <span>Sign In</span>
        </button>
      </div>
    </header>
  );
};
