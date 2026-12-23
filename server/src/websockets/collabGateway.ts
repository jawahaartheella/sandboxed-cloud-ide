import { WebSocketServer, WebSocket } from 'ws';
import type * as YType from 'yjs' with { 'resolution-mode': 'import' };

const Y = require('yjs') as typeof YType;

export interface PeerPresence {
  clientId: string;
  name: string;
  color: string;
  activeFileId: string | null;
  line: number;
  column: number;
}

interface CollabRoom {
  id: string;
  doc: YType.Doc;
  clients: Map<WebSocket, PeerPresence>;
}

interface CollabClientMessage {
  type: 'yjs-update' | 'awareness';
  update?: string;
  activeFileId?: string | null;
  line?: number;
  column?: number;
}

const rooms = new Map<string, CollabRoom>();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getOrCreateRoom(roomId: string): CollabRoom {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      doc: new Y.Doc(),
      clients: new Map(),
    };
    rooms.set(roomId, room);
  }
  return room;
}

function broadcastPresence(room: CollabRoom): void {
  const peers = Array.from(room.clients.values());
  const message = JSON.stringify({ type: 'presence', peers });
  for (const client of room.clients.keys()) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

export function getActiveCollabRoomCount(): number {
  return rooms.size;
}

export function createCollabWebSocketServer(): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws, req) => {
    const requestUrl = new URL(req.url || '/ws/collab', 'http://localhost');
    const roomId = requestUrl.searchParams.get('room') || 'workspace-default';
    const clientId = requestUrl.searchParams.get('clientId') || `peer-${Math.random().toString(36).slice(2, 6)}`;
    const name = requestUrl.searchParams.get('name') || `User-${clientId.slice(-4)}`;
    const color = requestUrl.searchParams.get('color') || '#4ec9b0';

    const room = getOrCreateRoom(roomId);
    room.clients.set(ws, {
      clientId,
      name,
      color,
      activeFileId: null,
      line: 1,
      column: 1,
    });

    const initialState = Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64');
    sendJson(ws, {
      type: 'sync-step-1',
      roomId,
      update: initialState,
      peers: Array.from(room.clients.values()),
    });

    broadcastPresence(room);

    ws.on('message', (raw) => {
      let msg: CollabClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as CollabClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'yjs-update' && typeof msg.update === 'string') {
        try {
          const updateBytes = new Uint8Array(Buffer.from(msg.update, 'base64'));
          Y.applyUpdate(room.doc, updateBytes, ws);

          const broadcastPayload = JSON.stringify({
            type: 'yjs-update',
            update: msg.update,
          });

          for (const client of room.clients.keys()) {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(broadcastPayload);
            }
          }
        } catch {
          return;
        }
      } else if (msg.type === 'awareness') {
        const current = room.clients.get(ws);
        if (current) {
          current.activeFileId = msg.activeFileId ?? current.activeFileId;
          current.line = typeof msg.line === 'number' ? msg.line : current.line;
          current.column = typeof msg.column === 'number' ? msg.column : current.column;
          broadcastPresence(room);
        }
      }
    });

    const cleanup = () => {
      room.clients.delete(ws);
      if (room.clients.size === 0) {
        room.doc.destroy();
        rooms.delete(roomId);
      } else {
        broadcastPresence(room);
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  console.log('[WebSocket] Yjs Collaboration gateway ready at /ws/collab');
  return wss;
}
