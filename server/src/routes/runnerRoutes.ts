import { Router, Request, Response } from 'express';
import { executeWorkspaceStream, type RunnerFileNode } from '../services/fastRunner';

export const runnerRouter = Router();

runnerRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    success: true,
    service: 'fast-script-runner',
    runtimes: ['typescript', 'javascript', 'python', 'json'],
    timeoutMs: 5000,
  });
});

runnerRouter.post('/execute', async (req: Request, res: Response) => {
  const { files, entryPath } = req.body as {
    files?: RunnerFileNode[];
    entryPath?: string;
  };

  if (!Array.isArray(files) || !entryPath) {
    return res.status(400).json({
      success: false,
      message: 'Both "files" tree array and "entryPath" are required',
    });
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let cancelExecution: (() => void) | null = null;
  res.on('close', () => {
    if (!res.writableEnded && cancelExecution) {
      cancelExecution();
    }
  });

  await executeWorkspaceStream(
    files,
    entryPath,
    (event) => {
      if (!res.writableEnded) {
        res.write(JSON.stringify(event) + '\n');
      }
    },
    (cancelFn) => {
      cancelExecution = cancelFn;
    }
  );

  if (!res.writableEnded) {
    res.end();
  }
});
