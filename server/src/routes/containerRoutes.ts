import { Router, Request, Response } from 'express';
import { containerManager } from '../services/containerManager';
import { runSecurityAudit } from '../config/sandboxSecurity';

export const containerRouter = Router();

containerRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    success: true,
    dockerAvailable: containerManager.isAvailable(),
    mode: containerManager.isAvailable() ? 'docker' : 'simulated',
  });
});

containerRouter.get('/security/audit', (_req: Request, res: Response) => {
  const report = runSecurityAudit();
  res.json({
    success: true,
    dockerAvailable: containerManager.isAvailable(),
    data: report,
  });
});

containerRouter.post('/spawn', async (req: Request, res: Response) => {
  try {
    const { workspaceId = 'default', image = 'node:20-alpine' } = req.body;
    const container = await containerManager.spawnWorkspaceContainer(workspaceId, image);
    res.status(201).json({ success: true, data: container });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to spawn container', error: error?.message || error });
  }
});

containerRouter.post('/:id/exec', async (req: Request, res: Response) => {
  try {
    const { command } = req.body;
    if (!command || !Array.isArray(command)) {
      return res.status(400).json({ success: false, message: 'Command array is required (e.g. ["node", "src/index.ts"])' });
    }

    const containerId = String(req.params.id);
    const result = await containerManager.executeCommand(containerId, command);
    res.json({ success: true, data: result });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Execution failed', error: error?.message || error });
  }
});

containerRouter.post('/:id/stop', async (req: Request, res: Response) => {
  try {
    const containerId = String(req.params.id);
    await containerManager.stopContainer(containerId);
    res.json({ success: true, message: 'Container stopped successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to stop container', error: error?.message || error });
  }
});

containerRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const containerId = String(req.params.id);
    await containerManager.removeContainer(containerId);
    res.json({ success: true, message: 'Container removed successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to remove container', error: error?.message || error });
  }
});

containerRouter.delete('/workspace/:workspaceId', async (req: Request, res: Response) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    await containerManager.cleanupWorkspace(workspaceId);
    res.json({ success: true, message: 'Workspace containers cleaned up successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to cleanup workspace containers', error: error?.message || error });
  }
});
