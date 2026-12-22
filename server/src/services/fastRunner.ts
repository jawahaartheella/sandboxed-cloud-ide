import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import * as esbuild from 'esbuild';

export interface RunnerFileNode {
  name: string;
  path: string;
  type: 'file' | 'folder';
  content?: string;
  children?: RunnerFileNode[];
}

export type RunnerEvent =
  | { type: 'start'; target: string; runtime: string; timestamp: string }
  | { type: 'compile'; durationMs: number; target: string }
  | { type: 'stdout'; data: string; elapsedMs: number }
  | { type: 'stderr'; data: string; elapsedMs: number }
  | { type: 'exit'; exitCode: number; durationMs: number };

const EXECUTION_TIMEOUT_MS = 5000;

function materializeTree(nodes: RunnerFileNode[], runDir: string): void {
  const walk = (items: RunnerFileNode[]) => {
    for (const node of items) {
      const relative = node.path.replace(/^[/\\]+/, '');
      if (!relative) continue;

      const resolved = path.resolve(runDir, relative);
      if (!resolved.startsWith(runDir + path.sep)) {
        continue;
      }

      if (node.type === 'folder') {
        fs.mkdirSync(resolved, { recursive: true });
        if (Array.isArray(node.children)) {
          walk(node.children);
        }
      } else {
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, node.content ?? '', 'utf8');
      }
    }
  };

  walk(nodes);
}

export async function executeWorkspaceStream(
  files: RunnerFileNode[],
  entryPath: string,
  onEvent: (event: RunnerEvent) => void,
  registerCancel?: (cancelFn: () => void) => void
): Promise<void> {
  const startTime = performance.now();
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-ide-run-'));
  let activeChild: ChildProcess | null = null;
  let cancelled = false;

  const cancel = () => {
    cancelled = true;
    if (activeChild && !activeChild.killed) {
      activeChild.kill('SIGKILL');
    }
  };

  if (registerCancel) {
    registerCancel(cancel);
  }

  try {
    materializeTree(files, runDir);

    const normalizedEntry = entryPath.replace(/^[/\\]+/, '');
    const targetFile = path.resolve(runDir, normalizedEntry);

    if (!targetFile.startsWith(runDir + path.sep) || !fs.existsSync(targetFile)) {
      onEvent({
        type: 'stderr',
        data: `Entry file not found in workspace: ${entryPath}\n`,
        elapsedMs: Math.round(performance.now() - startTime),
      });
      onEvent({ type: 'exit', exitCode: 1, durationMs: Math.round(performance.now() - startTime) });
      return;
    }

    const ext = path.extname(targetFile).toLowerCase();

    if (ext === '.json') {
      onEvent({ type: 'start', target: entryPath, runtime: 'json-validator', timestamp: new Date().toISOString() });
      try {
        const raw = fs.readFileSync(targetFile, 'utf8');
        const formatted = JSON.stringify(JSON.parse(raw), null, 2);
        onEvent({ type: 'stdout', data: formatted + '\n', elapsedMs: Math.round(performance.now() - startTime) });
        onEvent({ type: 'exit', exitCode: 0, durationMs: Math.round(performance.now() - startTime) });
      } catch (err: any) {
        onEvent({ type: 'stderr', data: `${err?.message || 'Invalid JSON'}\n`, elapsedMs: Math.round(performance.now() - startTime) });
        onEvent({ type: 'exit', exitCode: 1, durationMs: Math.round(performance.now() - startTime) });
      }
      return;
    }

    let command: string;
    let args: string[];
    let runtimeLabel = 'node';

    if (ext === '.py') {
      runtimeLabel = 'python3';
      command = 'python';
      args = ['-u', targetFile];
      onEvent({ type: 'start', target: entryPath, runtime: runtimeLabel, timestamp: new Date().toISOString() });
    } else if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) {
      runtimeLabel = ext.startsWith('.ts') ? 'esbuild + node' : 'node';
      onEvent({ type: 'start', target: entryPath, runtime: runtimeLabel, timestamp: new Date().toISOString() });

      const compileStart = performance.now();
      const outBundle = path.join(runDir, '__runner_bundle.cjs');

      try {
        await esbuild.build({
          entryPoints: [targetFile],
          outfile: outBundle,
          bundle: true,
          platform: 'node',
          format: 'cjs',
          logLevel: 'silent',
        });
      } catch (compileErr: any) {
        const msg = Array.isArray(compileErr?.errors)
          ? compileErr.errors.map((e: any) => `${e.location?.file || entryPath}:${e.location?.line || 1} - ${e.text}`).join('\n')
          : compileErr?.message || 'Compilation failed';
        onEvent({ type: 'stderr', data: `${msg}\n`, elapsedMs: Math.round(performance.now() - startTime) });
        onEvent({ type: 'exit', exitCode: 1, durationMs: Math.round(performance.now() - startTime) });
        return;
      }

      onEvent({
        type: 'compile',
        durationMs: Math.round(performance.now() - compileStart),
        target: entryPath,
      });

      command = process.execPath;
      args = [outBundle];
    } else {
      onEvent({
        type: 'stderr',
        data: `Unsupported file type "${ext}". Supported: .ts, .tsx, .js, .jsx, .py, .json\n`,
        elapsedMs: Math.round(performance.now() - startTime),
      });
      onEvent({ type: 'exit', exitCode: 1, durationMs: Math.round(performance.now() - startTime) });
      return;
    }

    await new Promise<void>((resolve) => {
      const child = spawn(command, args, {
        cwd: runDir,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          NODE_ENV: 'sandbox',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      activeChild = child;
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        if (!child.killed) {
          child.kill('SIGKILL');
        }
      }, EXECUTION_TIMEOUT_MS);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (!cancelled) {
          onEvent({
            type: 'stdout',
            data: chunk.toString('utf8'),
            elapsedMs: Math.round(performance.now() - startTime),
          });
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (!cancelled) {
          onEvent({
            type: 'stderr',
            data: chunk.toString('utf8'),
            elapsedMs: Math.round(performance.now() - startTime),
          });
        }
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        if (!cancelled) {
          onEvent({
            type: 'stderr',
            data: `Failed to start runtime (${command}): ${err.message}\n`,
            elapsedMs: Math.round(performance.now() - startTime),
          });
          onEvent({
            type: 'exit',
            exitCode: 1,
            durationMs: Math.round(performance.now() - startTime),
          });
        }
        resolve();
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (!cancelled) {
          if (timedOut) {
            onEvent({
              type: 'stderr',
              data: `Execution timed out after ${EXECUTION_TIMEOUT_MS}ms\n`,
              elapsedMs: Math.round(performance.now() - startTime),
            });
          }
          onEvent({
            type: 'exit',
            exitCode: timedOut ? 124 : (code ?? 0),
            durationMs: Math.round(performance.now() - startTime),
          });
        }
        resolve();
      });
    });
  } finally {
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup lock on windows
    }
  }
}
