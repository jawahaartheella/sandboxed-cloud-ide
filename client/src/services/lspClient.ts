export interface LspDiagnostic {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  severity: 1 | 2 | 3 | 4;
  source: string;
  message: string;
}

export interface LspCompletionItem {
  label: string;
  kind: number;
  detail: string;
  insertText?: string;
}

type DiagnosticsListener = (uri: string, diagnostics: LspDiagnostic[]) => void;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

class LspClient {
  private ws: WebSocket | null = null;
  private isInitialized = false;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private listeners = new Set<DiagnosticsListener>();
  private connectPromise: Promise<void> | null = null;

  connect(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN && this.isInitialized) {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = new Promise<void>((resolve) => {
      try {
        const ws = new WebSocket('ws://localhost:5000/ws/lsp');
        this.ws = ws;

        ws.onopen = async () => {
          try {
            await this.sendRequest('initialize', {
              processId: null,
              rootUri: 'file:///workspace',
              capabilities: {},
            });
            this.isInitialized = true;
          } catch {
            this.isInitialized = false;
          }
          this.connectPromise = null;
          resolve();
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data));
            if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
              const req = this.pending.get(msg.id)!;
              this.pending.delete(msg.id);
              req.resolve(msg.result);
              return;
            }

            if (msg.method === 'textDocument/publishDiagnostics' && msg.params) {
              const { uri, diagnostics } = msg.params as {
                uri: string;
                diagnostics: LspDiagnostic[];
              };
              for (const listener of this.listeners) {
                listener(uri, diagnostics || []);
              }
            }
          } catch {
            return;
          }
        };

        ws.onerror = () => {
          this.connectPromise = null;
          resolve();
        };

        ws.onclose = () => {
          this.isInitialized = false;
          this.ws = null;
          this.connectPromise = null;
          for (const [, req] of this.pending) {
            req.resolve(null);
          }
          this.pending.clear();
        };
      } catch {
        this.connectPromise = null;
        resolve();
      }
    });

    return this.connectPromise;
  }

  private sendNotification(method: string, params: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', method, params }));
    }
  }

  private async sendRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return null;
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, 2000);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  onDiagnostics(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async openDocument(uri: string, languageId: string, text: string, version = 1): Promise<void> {
    await this.connect();
    this.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId, text, version },
    });
  }

  async changeDocument(uri: string, text: string, version: number): Promise<void> {
    await this.connect();
    this.sendNotification('textDocument/didChange', {
      textDocument: { uri, version },
      contentChanges: [{ text }],
    });
  }

  closeDocument(uri: string): void {
    this.sendNotification('textDocument/didClose', {
      textDocument: { uri },
    });
  }

  async getCompletions(uri: string, line: number, character: number): Promise<LspCompletionItem[]> {
    await this.connect();
    const res = (await this.sendRequest('textDocument/completion', {
      textDocument: { uri },
      position: { line, character },
    })) as { items?: LspCompletionItem[] } | null;

    return Array.isArray(res?.items) ? res.items : [];
  }

  async getHover(uri: string, line: number, character: number): Promise<string | null> {
    await this.connect();
    const res = (await this.sendRequest('textDocument/hover', {
      textDocument: { uri },
      position: { line, character },
    })) as { contents?: { value?: string } } | null;

    return res?.contents?.value ?? null;
  }
}

export const lspClient = new LspClient();
