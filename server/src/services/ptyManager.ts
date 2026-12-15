import os from 'os';
import * as pty from 'node-pty';
import { containerManager } from './containerManager';

export interface CreatePtyOptions {
  sessionId: string;
  workspaceId?: string;
  containerId?: string;
  cols?: number;
  rows?: number;
  cwd?: string;
}

export interface PtySession {
  id: string;
  workspaceId: string;
  shell: string;
  ptyProcess: pty.IPty;
  createdAt: string;
}

class PtyManager {
  private sessions = new Map<string, PtySession>();

  private resolveShellConfig(containerId?: string): { file: string; args: string[] } {
    if (containerId && containerManager.isAvailable() && !containerId.startsWith('sim-')) {
      return {
        file: 'docker',
        args: ['exec', '-it', containerId, '/bin/sh'],
      };
    }

    if (os.platform() === 'win32') {
      return {
        file: 'powershell.exe',
        args: ['-NoLogo'],
      };
    }

    return {
      file: process.env.SHELL || '/bin/bash',
      args: [],
    };
  }

  createSession(options: CreatePtyOptions): PtySession {
    const {
      sessionId,
      workspaceId = 'default',
      containerId,
      cols = 80,
      rows = 24,
      cwd = process.cwd(),
    } = options;

    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }

    const { file, args } = this.resolveShellConfig(containerId);

    const ptyProcess = pty.spawn(file, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: process.env as Record<string, string>,
    });

    const session: PtySession = {
      id: sessionId,
      workspaceId,
      shell: file,
      ptyProcess,
      createdAt: new Date().toISOString(),
    };

    this.sessions.set(sessionId, session);
    return session;
  }

  getSession(sessionId: string): PtySession | undefined {
    return this.sessions.get(sessionId);
  }

  write(sessionId: string, data: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    session.ptyProcess.write(data);
    return true;
  }

  resize(sessionId: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const safeCols = Math.min(500, Math.max(10, Math.floor(cols)));
    const safeRows = Math.min(200, Math.max(4, Math.floor(rows)));
    session.ptyProcess.resize(safeCols, safeRows);
    return true;
  }

  destroySession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    try {
      session.ptyProcess.kill();
    } catch {}
    this.sessions.delete(sessionId);
  }

  getActiveCount(): number {
    return this.sessions.size;
  }

  cleanupAll(): void {
    for (const sessionId of this.sessions.keys()) {
      this.destroySession(sessionId);
    }
  }
}

export const ptyManager = new PtyManager();
