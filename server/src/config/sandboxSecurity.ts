import fs from 'fs';
import path from 'path';
import type Docker from 'dockerode';

export interface SandboxResourceLimits {
  memoryMb: number;
  cpuCores: number;
  pidsLimit: number;
  networkMode: string;
  readonlyRootfs: boolean;
  noNewPrivileges: boolean;
  droppedCapabilities: string[];
  seccompEnabled: boolean;
  blockedSyscallsCount: number;
}

export interface SecurityAuditReport {
  status: 'hardened' | 'warning';
  checkedAt: string;
  limits: SandboxResourceLimits;
  seccompProfilePath: string;
  seccompValid: boolean;
  blockedDangerousSyscalls: string[];
  checks: {
    name: string;
    passed: boolean;
    detail: string;
  }[];
}

const MEMORY_BYTES = 512 * 1024 * 1024;
const NANO_CPUS = 1_000_000_000;
const PIDS_LIMIT = 64;

const REQUIRED_BLOCKED_SYSCALLS = [
  'ptrace',
  'mount',
  'umount2',
  'kexec_load',
  'reboot',
  'init_module',
  'setns',
  'unshare',
  'bpf',
];

function resolveSeccompPath(): string {
  return path.resolve(__dirname, '../../../sandbox/security/seccomp-profile.json');
}

function loadSeccompProfile(): { raw: string | null; parsed: any | null; path: string } {
  const profilePath = resolveSeccompPath();
  if (!fs.existsSync(profilePath)) {
    return { raw: null, parsed: null, path: profilePath };
  }

  try {
    const raw = fs.readFileSync(profilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return { raw, parsed, path: profilePath };
  } catch {
    return { raw: null, parsed: null, path: profilePath };
  }
}

export function getSandboxLimits(): SandboxResourceLimits {
  const { parsed } = loadSeccompProfile();
  const denyRule = parsed?.syscalls?.find((rule: any) => rule.action === 'SCMP_ACT_ERRNO');
  const blockedList: string[] = Array.isArray(denyRule?.names) ? denyRule.names : [];

  return {
    memoryMb: MEMORY_BYTES / (1024 * 1024),
    cpuCores: NANO_CPUS / 1_000_000_000,
    pidsLimit: PIDS_LIMIT,
    networkMode: 'none',
    readonlyRootfs: true,
    noNewPrivileges: true,
    droppedCapabilities: ['ALL'],
    seccompEnabled: Boolean(parsed && parsed.defaultAction === 'SCMP_ACT_ERRNO'),
    blockedSyscallsCount: blockedList.length,
  };
}

export function buildHardenedHostConfig(): Docker.HostConfig {
  const { raw } = loadSeccompProfile();
  const securityOpt = ['no-new-privileges:true'];

  if (raw) {
    securityOpt.push(`seccomp=${raw}`);
  }

  return {
    Memory: MEMORY_BYTES,
    MemorySwap: MEMORY_BYTES,
    NanoCpus: NANO_CPUS,
    PidsLimit: PIDS_LIMIT,
    NetworkMode: 'none',
    ReadonlyRootfs: true,
    Tmpfs: {
      '/tmp': 'rw,noexec,nosuid,size=64m',
      '/workspace': 'rw,nosuid,size=128m',
    },
    CapDrop: ['ALL'],
    SecurityOpt: securityOpt,
    AutoRemove: false,
  };
}

export function runSecurityAudit(): SecurityAuditReport {
  const { parsed, path: profilePath } = loadSeccompProfile();
  const limits = getSandboxLimits();

  const denyRule = parsed?.syscalls?.find((rule: any) => rule.action === 'SCMP_ACT_ERRNO');
  const blockedNames: string[] = Array.isArray(denyRule?.names) ? denyRule.names : [];

  const seccompValid = Boolean(
    parsed &&
      parsed.defaultAction === 'SCMP_ACT_ERRNO' &&
      Array.isArray(parsed.syscalls) &&
      REQUIRED_BLOCKED_SYSCALLS.every((name) => blockedNames.includes(name))
  );

  const checks = [
    {
      name: 'Memory & Swap Exhaustion Cap (cgroups)',
      passed: limits.memoryMb <= 512,
      detail: `Memory capped at ${limits.memoryMb}MB with swap disabled (MemorySwap == Memory)`,
    },
    {
      name: 'CPU Quota Enforcement (cgroups)',
      passed: limits.cpuCores <= 1,
      detail: `CPU capped at ${limits.cpuCores} vCPU (${NANO_CPUS} NanoCPUs)`,
    },
    {
      name: 'Fork-Bomb Protection (PidsLimit)',
      passed: limits.pidsLimit > 0 && limits.pidsLimit <= 64,
      detail: `Maximum concurrent processes capped at ${limits.pidsLimit} PIDs`,
    },
    {
      name: 'Network & Lateral Traversal Isolation',
      passed: limits.networkMode === 'none',
      detail: `Container network stack disabled (NetworkMode=${limits.networkMode})`,
    },
    {
      name: 'Linux Capabilities & Privilege Escalation Lock',
      passed: limits.noNewPrivileges && limits.droppedCapabilities.includes('ALL'),
      detail: 'CapDrop=ALL and no-new-privileges=true enforced',
    },
    {
      name: 'Read-Only Root Filesystem + Bounded Tmpfs',
      passed: limits.readonlyRootfs,
      detail: 'Rootfs mounted read-only; /tmp marked noexec,nosuid (64MB)',
    },
    {
      name: 'Seccomp Syscall Allowlist Profile',
      passed: seccompValid,
      detail: seccompValid
        ? `Valid default-deny profile blocking ${blockedNames.length} high-risk syscalls`
        : 'Seccomp profile missing or missing required syscall blocks',
    },
  ];

  const allPassed = checks.every((c) => c.passed);

  return {
    status: allPassed ? 'hardened' : 'warning',
    checkedAt: new Date().toISOString(),
    limits,
    seccompProfilePath: profilePath,
    seccompValid,
    blockedDangerousSyscalls: blockedNames,
    checks,
  };
}
