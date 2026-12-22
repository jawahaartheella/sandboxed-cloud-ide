import type { FileNode } from '../types/fileSystem';

const API_BASE = 'http://localhost:5000/api';

export type RunnerStreamEvent =
  | { type: 'start'; target: string; runtime: string; timestamp: string }
  | { type: 'compile'; durationMs: number; target: string }
  | { type: 'stdout'; data: string; elapsedMs: number }
  | { type: 'stderr'; data: string; elapsedMs: number }
  | { type: 'exit'; exitCode: number; durationMs: number };

export async function checkServerHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncWorkspaceFiles(workspaceId: string, files: FileNode[]): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/workspaces/${workspaceId}/files`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function spawnContainer(workspaceId = 'default', image = 'node:20-alpine') {
  try {
    const res = await fetch(`${API_BASE}/containers/spawn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, image }),
      signal: AbortSignal.timeout(4000),
    });
    return await res.json();
  } catch {
    return null;
  }
}

export async function executeInContainer(containerId: string, command: string[]) {
  try {
    const res = await fetch(`${API_BASE}/containers/${containerId}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command }),
      signal: AbortSignal.timeout(6000),
    });
    return await res.json();
  } catch {
    return null;
  }
}

export async function runWorkspaceStream(
  files: FileNode[],
  entryPath: string,
  onEvent: (event: RunnerStreamEvent) => void
): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/runner/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files, entryPath }),
    });

    if (!res.ok || !res.body) {
      return false;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          onEvent(JSON.parse(trimmed) as RunnerStreamEvent);
        } catch {
          continue;
        }
      }
    }

    if (buffer.trim()) {
      try {
        onEvent(JSON.parse(buffer.trim()) as RunnerStreamEvent);
      } catch {
        return true;
      }
    }

    return true;
  } catch {
    return false;
  }
}
