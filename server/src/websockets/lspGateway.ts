import { WebSocketServer, WebSocket } from 'ws';
import { lspService, type LspPosition } from '../services/lspService';

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: any;
}

function sendRpc(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ jsonrpc: '2.0', ...payload }));
  }
}

export function createLspWebSocketServer(): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws) => {
    const sessionUris = new Set<string>();

    ws.on('message', (raw) => {
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(raw.toString()) as JsonRpcMessage;
      } catch {
        return;
      }

      const { id, method, params } = msg;

      if (method === 'initialize' && id !== undefined) {
        sendRpc(ws, {
          id,
          result: {
            capabilities: {
              textDocumentSync: 1,
              completionProvider: {
                triggerCharacters: ['.'],
              },
              hoverProvider: true,
            },
            serverInfo: {
              name: 'cloud-ide-lsp-proxy',
              version: '1.0.0',
            },
          },
        });
        return;
      }

      if (method === 'textDocument/didOpen' && params?.textDocument) {
        const { uri, languageId, text, version } = params.textDocument;
        sessionUris.add(uri);
        const diagnostics = lspService.openDocument({
          uri,
          languageId: languageId || 'plaintext',
          text: text || '',
          version: version ?? 1,
        });
        sendRpc(ws, {
          method: 'textDocument/publishDiagnostics',
          params: { uri, diagnostics },
        });
        return;
      }

      if (method === 'textDocument/didChange' && params?.textDocument) {
        const { uri, version } = params.textDocument;
        const text = params.contentChanges?.[0]?.text ?? '';
        const diagnostics = lspService.updateDocument(uri, text, version ?? 1);
        sendRpc(ws, {
          method: 'textDocument/publishDiagnostics',
          params: { uri, diagnostics },
        });
        return;
      }

      if (method === 'textDocument/didClose' && params?.textDocument?.uri) {
        const uri = String(params.textDocument.uri);
        sessionUris.delete(uri);
        lspService.closeDocument(uri);
        return;
      }

      if (method === 'textDocument/completion' && id !== undefined) {
        const uri = String(params?.textDocument?.uri || '');
        const position = (params?.position || { line: 0, character: 0 }) as LspPosition;
        const items = lspService.getCompletions(uri, position);
        sendRpc(ws, { id, result: { isIncomplete: false, items } });
        return;
      }

      if (method === 'textDocument/hover' && id !== undefined) {
        const uri = String(params?.textDocument?.uri || '');
        const position = (params?.position || { line: 0, character: 0 }) as LspPosition;
        const contents = lspService.getHover(uri, position);
        sendRpc(ws, {
          id,
          result: contents ? { contents: { kind: 'markdown', value: contents } } : null,
        });
        return;
      }

      if (method === 'shutdown' && id !== undefined) {
        sendRpc(ws, { id, result: null });
      }
    });

    ws.on('close', () => {
      for (const uri of sessionUris) {
        lspService.closeDocument(uri);
      }
      sessionUris.clear();
    });
  });

  console.log('[WebSocket] LSP gateway ready at /ws/lsp');
  return wss;
}
