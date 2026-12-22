export interface BrowserExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export function runInBrowserSandbox(code: string, filename: string, timeoutMs = 2000): Promise<BrowserExecResult> {
  const start = performance.now();

  if (filename.endsWith('.json')) {
    try {
      const parsed = JSON.parse(code);
      return Promise.resolve({
        stdout: JSON.stringify(parsed, null, 2),
        stderr: '',
        exitCode: 0,
        durationMs: Math.round(performance.now() - start),
      });
    } catch (err: unknown) {
      return Promise.resolve({
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Invalid JSON',
        exitCode: 1,
        durationMs: Math.round(performance.now() - start),
      });
    }
  }

  if (filename.endsWith('.py')) {
    return Promise.resolve({
      stdout: '',
      stderr: 'Python runtime requires the Docker sandbox container.',
      exitCode: 1,
      durationMs: Math.round(performance.now() - start),
    });
  }

  return new Promise((resolve) => {
    const workerSource = `
      const logs = [];
      const errors = [];
      const formatArg = (val) => {
        if (typeof val === 'string') return val;
        if (val instanceof Error) return val.stack || val.message;
        try { return JSON.stringify(val); } catch { return String(val); }
      };

      console.log = (...args) => logs.push(args.map(formatArg).join(' '));
      console.info = (...args) => logs.push(args.map(formatArg).join(' '));
      console.warn = (...args) => logs.push('[warn] ' + args.map(formatArg).join(' '));
      console.error = (...args) => errors.push(args.map(formatArg).join(' '));

      self.onmessage = (e) => {
        try {
          const fn = new Function(e.data);
          fn();
          self.postMessage({
            stdout: logs.join('\\n'),
            stderr: errors.join('\\n'),
            exitCode: errors.length > 0 ? 1 : 0
          });
        } catch (err) {
          errors.push(err && err.message ? err.name + ': ' + err.message : String(err));
          self.postMessage({
            stdout: logs.join('\\n'),
            stderr: errors.join('\\n'),
            exitCode: 1
          });
        }
      };
    `;

    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);

    const cleanup = () => {
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve({
        stdout: '',
        stderr: `Execution timed out after ${timeoutMs}ms`,
        exitCode: 124,
        durationMs: timeoutMs,
      });
    }, timeoutMs);

    worker.onmessage = (event) => {
      clearTimeout(timer);
      cleanup();
      resolve({
        stdout: event.data.stdout || '',
        stderr: event.data.stderr || '',
        exitCode: event.data.exitCode ?? 0,
        durationMs: Math.round(performance.now() - start),
      });
    };

    worker.onerror = (err) => {
      clearTimeout(timer);
      cleanup();
      resolve({
        stdout: '',
        stderr: err.message || 'Execution error',
        exitCode: 1,
        durationMs: Math.round(performance.now() - start),
      });
    };

    worker.postMessage(code);
  });
}
