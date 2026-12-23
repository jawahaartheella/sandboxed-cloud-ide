import * as Y from 'yjs';

export interface PeerPresence {
  clientId: string;
  name: string;
  color: string;
  activeFileId: string | null;
  line: number;
  column: number;
}

type RemoteChangeListener = (fileId: string, content: string) => void;
type PresenceListener = (peers: PeerPresence[]) => void;

const PEER_COLORS = ['#4ec9b0', '#569cd6', '#dcdcaa', '#c586c0', '#ce9178'];

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function applyMinimalTextDiff(yText: Y.Text, nextValue: string): void {
  const current = yText.toString();
  if (current === nextValue) return;

  let start = 0;
  const minLen = Math.min(current.length, nextValue.length);
  while (start < minLen && current[start] === nextValue[start]) {
    start++;
  }

  let endCurrent = current.length;
  let endNext = nextValue.length;
  while (
    endCurrent > start &&
    endNext > start &&
    current[endCurrent - 1] === nextValue[endNext - 1]
  ) {
    endCurrent--;
    endNext--;
  }

  const deleteCount = endCurrent - start;
  const insertStr = nextValue.slice(start, endNext);

  if (deleteCount > 0) {
    yText.delete(start, deleteCount);
  }
  if (insertStr.length > 0) {
    yText.insert(start, insertStr);
  }
}

class CollabClient {
  private doc = new Y.Doc();
  private ws: WebSocket | null = null;
  private roomId = 'workspace-default';
  private hasSynced = false;
  private observedFiles = new Set<string>();
  private pendingSeeds = new Map<string, string>();
  private remoteListeners = new Set<RemoteChangeListener>();
  private presenceListeners = new Set<PresenceListener>();
  private peers: PeerPresence[] = [];

  private readonly clientId = `peer-${Math.random().toString(36).slice(2, 6)}`;
  private readonly name = `Dev-${this.clientId.slice(-4).toUpperCase()}`;
  private readonly color = PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];

  constructor() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: 'yjs-update',
            update: uint8ToBase64(update),
          })
        );
      }
    });
  }

  getClientId(): string {
    return this.clientId;
  }

  getPeers(): PeerPresence[] {
    return this.peers;
  }

  connect(roomId: string): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.roomId === roomId) return;
      this.disconnect();
    }

    this.roomId = roomId;
    this.hasSynced = false;

    const params = new URLSearchParams({
      room: roomId,
      clientId: this.clientId,
      name: this.name,
      color: this.color,
    });

    const ws = new WebSocket(`ws://localhost:5000/ws/collab?${params.toString()}`);
    this.ws = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));

        if (msg.type === 'sync-step-1') {
          if (typeof msg.update === 'string' && msg.update.length > 0) {
            Y.applyUpdate(this.doc, base64ToUint8(msg.update), 'remote');
          }
          this.hasSynced = true;

          for (const [fileId, initialText] of this.pendingSeeds.entries()) {
            this.syncOrSeedFile(fileId, initialText);
          }
          this.pendingSeeds.clear();

          if (Array.isArray(msg.peers)) {
            this.peers = msg.peers;
            this.emitPresence();
          }
        } else if (msg.type === 'yjs-update' && typeof msg.update === 'string') {
          Y.applyUpdate(this.doc, base64ToUint8(msg.update), 'remote');
        } else if (msg.type === 'presence' && Array.isArray(msg.peers)) {
          this.peers = msg.peers;
          this.emitPresence();
        }
      } catch {
        return;
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
        this.hasSynced = false;
      }
    };
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.hasSynced = false;
    this.peers = [];
    this.emitPresence();
  }

  private emitPresence(): void {
    for (const listener of this.presenceListeners) {
      listener(this.peers);
    }
  }

  private observeFile(fileId: string): Y.Text {
    const yText = this.doc.getText(fileId);
    if (!this.observedFiles.has(fileId)) {
      this.observedFiles.add(fileId);
      yText.observe((event) => {
        if (event.transaction.origin === 'remote') {
          const text = yText.toString();
          for (const listener of this.remoteListeners) {
            listener(fileId, text);
          }
        }
      });
    }
    return yText;
  }

  syncOrSeedFile(fileId: string, localContent: string): void {
    const yText = this.observeFile(fileId);

    if (!this.hasSynced) {
      this.pendingSeeds.set(fileId, localContent);
      return;
    }

    const remoteText = yText.toString();
    if (remoteText.length > 0) {
      if (remoteText !== localContent) {
        for (const listener of this.remoteListeners) {
          listener(fileId, remoteText);
        }
      }
    } else if (localContent.length > 0) {
      this.doc.transact(() => {
        yText.insert(0, localContent);
      }, 'seed');
    }
  }

  applyLocalEdit(fileId: string, nextText: string): void {
    const yText = this.observeFile(fileId);
    this.doc.transact(() => {
      applyMinimalTextDiff(yText, nextText);
    }, 'local');
  }

  updateAwareness(activeFileId: string | null, line: number, column: number): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'awareness',
          activeFileId,
          line,
          column,
        })
      );
    }
  }

  onRemoteFileChange(listener: RemoteChangeListener): () => void {
    this.remoteListeners.add(listener);
    return () => {
      this.remoteListeners.delete(listener);
    };
  }

  onPresenceChange(listener: PresenceListener): () => void {
    this.presenceListeners.add(listener);
    return () => {
      this.presenceListeners.delete(listener);
    };
  }
}

export const collabClient = new CollabClient();
