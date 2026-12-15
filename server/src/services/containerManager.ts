import Docker from 'dockerode';
import { Writable } from 'stream';
import {
  buildHardenedHostConfig,
  getSandboxLimits,
  type SandboxResourceLimits,
} from '../config/sandboxSecurity';

export interface ContainerInfo {
  id: string;
  workspaceId: string;
  image: string;
  status: 'created' | 'running' | 'stopped' | 'failed';
  mode: 'docker' | 'simulated';
  limits: SandboxResourceLimits;
  createdAt: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

class ContainerLifecycleManager {
  private docker: Docker;
  private isDockerAvailable = false;
  private simulatedContainers = new Map<string, ContainerInfo>();

  constructor() {
    this.docker = new Docker();
  }

  async initialize(): Promise<void> {
    try {
      await this.docker.ping();
      this.isDockerAvailable = true;
      console.log('[Docker] Docker Engine API connected successfully');
    } catch {
      this.isDockerAvailable = false;
      console.log('[Docker] Daemon not detected. Ephemeral container manager operating in simulated sandbox mode');
    }
  }

  isAvailable(): boolean {
    return this.isDockerAvailable;
  }

  async spawnWorkspaceContainer(workspaceId: string, image = 'node:20-alpine'): Promise<ContainerInfo> {
    const timestamp = new Date().toISOString();
    const limits = getSandboxLimits();

    if (!this.isDockerAvailable) {
      const mockId = `sim-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const info: ContainerInfo = {
        id: mockId,
        workspaceId,
        image,
        status: 'running',
        mode: 'simulated',
        limits,
        createdAt: timestamp,
      };
      this.simulatedContainers.set(mockId, info);
      return info;
    }

    try {
      const hostConfig = buildHardenedHostConfig();

      const container = (await this.docker.createContainer({
        Image: image,
        Cmd: ['/bin/sh'],
        Tty: true,
        OpenStdin: true,
        WorkingDir: '/workspace',
        User: '1000:1000',
        Labels: {
          'cloud-ide.managed': 'true',
          'cloud-ide.workspace': workspaceId,
          'cloud-ide.seccomp': limits.seccompEnabled ? 'enforced' : 'default',
        },
        HostConfig: hostConfig,
      })) as Docker.Container;

      await container.start();

      return {
        id: container.id,
        workspaceId,
        image,
        status: 'running',
        mode: 'docker',
        limits,
        createdAt: timestamp,
      };
    } catch (error) {
      console.error('[Docker] Failed to spawn container:', error);
      throw error;
    }
  }

  async executeCommand(containerId: string, cmd: string[]): Promise<ExecResult> {
    if (!this.isDockerAvailable || containerId.startsWith('sim-')) {
      return {
        stdout: `[Simulated Sandbox (${containerId})]\nExecuting: ${cmd.join(' ')}\nProgram completed with exit code 0.\n`,
        stderr: '',
        exitCode: 0,
      };
    }

    const container = this.docker.getContainer(containerId);
    const exec = await container.exec({
      Cmd: cmd,
      AttachStdout: true,
      AttachStderr: true,
    });

    return new Promise((resolve, reject) => {
      exec.start({ hijack: true, stdin: false }, (err, stream) => {
        if (err || !stream) return reject(err);

        let stdout = '';
        let stderr = '';

        const outStream = new Writable({
          write(chunk, _encoding, callback) {
            stdout += chunk.toString('utf8');
            callback();
          },
        });

        const errStream = new Writable({
          write(chunk, _encoding, callback) {
            stderr += chunk.toString('utf8');
            callback();
          },
        });

        this.docker.modem.demuxStream(stream, outStream, errStream);

        stream.on('end', async () => {
          try {
            const inspect = await exec.inspect();
            resolve({
              stdout,
              stderr,
              exitCode: inspect.ExitCode ?? 0,
            });
          } catch {
            resolve({ stdout, stderr, exitCode: 0 });
          }
        });
      });
    });
  }

  async stopContainer(containerId: string): Promise<void> {
    if (!this.isDockerAvailable || containerId.startsWith('sim-')) {
      const existing = this.simulatedContainers.get(containerId);
      if (existing) {
        existing.status = 'stopped';
      }
      return;
    }

    try {
      const container = this.docker.getContainer(containerId);
      await container.stop({ t: 2 });
    } catch (error: any) {
      if (error?.statusCode !== 304) throw error;
    }
  }

  async removeContainer(containerId: string): Promise<void> {
    if (!this.isDockerAvailable || containerId.startsWith('sim-')) {
      this.simulatedContainers.delete(containerId);
      return;
    }

    const container = this.docker.getContainer(containerId);
    await container.remove({ force: true });
  }

  async cleanupWorkspace(workspaceId: string): Promise<void> {
    for (const [id, info] of this.simulatedContainers.entries()) {
      if (info.workspaceId === workspaceId) {
        this.simulatedContainers.delete(id);
      }
    }

    if (!this.isDockerAvailable) return;

    try {
      const containers = await this.docker.listContainers({
        all: true,
        filters: JSON.stringify({
          label: [`cloud-ide.workspace=${workspaceId}`],
        }),
      });

      for (const info of containers) {
        const c = this.docker.getContainer(info.Id);
        try {
          await c.stop({ t: 1 });
        } catch {}
        await c.remove({ force: true });
      }
    } catch (error) {
      console.error(`[Docker] Cleanup failed for workspace ${workspaceId}:`, error);
    }
  }
}

export const containerManager = new ContainerLifecycleManager();
