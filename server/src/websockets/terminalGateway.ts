import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { ptyManager } from '../services/ptyManager';

interface TerminalClientMessage {
  type: 'input' | 'resize' | 'ping';
  data?: string;
  cols?: number;
  rows?: number;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function setupTerminalWebSocket(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws/terminal',
  });

  wss.on('connection', (ws, req) => {
    const requestUrl = new URL(req.url || '/ws/terminal', 'http://localhost');
    const workspaceId = requestUrl.searchParams.get('workspaceId') || 'default';
    const containerId = requestUrl.searchParams.get('containerId') || undefined;
    const cols = Number(requestUrl.searchParams.get('cols')) || 80;
    const rows = Number(requestUrl.searchParams.get('rows')) || 24;

    const sessionId = `pty-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    let session;
    try {
      session = ptyManager.createSession({
        sessionId,
        workspaceId,
        containerId,
        cols,
        rows,
      });
    } catch (error: any) {
      sendJson(ws, {
        type: 'error',
        message: error?.message || 'Failed to spawn PTY session',
      });
      ws.close();
      return;
    }

    sendJson(ws, {
      type: 'connected',
      sessionId: session.id,
      workspaceId: session.workspaceId,
      shell: session.shell,
    });

    const dataDisposable = session.ptyProcess.onData((data) => {
      sendJson(ws, { type: 'output', data });
    });

    const exitDisposable = session.ptyProcess.onExit(({ exitCode }) => {
      sendJson(ws, { type: 'exit', exitCode });
      ptyManager.destroySession(sessionId);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    });

    ws.on('message', (rawMessage) => {
      try {
        const msg = JSON.parse(rawMessage.toString()) as TerminalClientMessage;

        if (msg.type === 'input' && typeof msg.data === 'string') {
          ptyManager.write(sessionId, msg.data);
        } else if (
          msg.type === 'resize' &&
          typeof msg.cols === 'number' &&
          typeof msg.rows === 'number'
        ) {
          ptyManager.resize(sessionId, msg.cols, msg.rows);
        } else if (msg.type === 'ping') {
          sendJson(ws, { type: 'pong' });
        }
      } catch {
        ptyManager.write(sessionId, rawMessage.toString());
      }
    });

    const cleanup = () => {
      dataDisposable.dispose();
      exitDisposable.dispose();
      ptyManager.destroySession(sessionId);
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  console.log('[WebSocket] Terminal gateway mounted at /ws/terminal');
  return wss;
}
