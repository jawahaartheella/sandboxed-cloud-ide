const API_BASE = 'http://localhost:5000/api';

export async function checkServerHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncWorkspaceFiles(workspaceId: string, files: any[]): Promise<boolean> {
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
