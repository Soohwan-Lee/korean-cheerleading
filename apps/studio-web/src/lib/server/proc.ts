import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

/** Starts a command in its own process group (POSIX) so the whole tree (`uv` -> python) can be stopped together. */
export function spawnTree(cmd: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: SpawnOptions['stdio'] }): ChildProcess {
  return spawn(cmd, args, { cwd: options.cwd, env: options.env ?? process.env, windowsHide: true, detached: process.platform !== 'win32', stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'] });
}

/** Terminates the process group of `pid` (and children); SIGKILL follows after a grace period on POSIX. */
export function killPid(pid: number, isRunning: () => boolean, graceMs = 4000): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => undefined);
    return;
  }
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        process.kill(pid, sig);
      } catch {
        /* already gone */
      }
    }
  };
  signal('SIGTERM');
  const timer = setTimeout(() => {
    if (isRunning()) signal('SIGKILL');
  }, graceMs);
  timer.unref();
}

/** Terminates a child we spawned (see {@link killPid}). */
export function killTree(child: ChildProcess, graceMs = 4000): void {
  const pid = child.pid;
  if (!pid || child.exitCode !== null) return;
  killPid(pid, () => child.exitCode === null && child.signalCode === null, graceMs);
}

/** True when a process with this pid exists (this user's or not). */
export function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * True when `pid` is alive AND its command line contains every needle: a recorded pid may have been reused by an
 * unrelated process after a reboot, and we must never signal that. POSIX only (`ps`); false elsewhere.
 */
export function pidIsOurs(pid: number, needles: string[]): Promise<boolean> {
  if (process.platform === 'win32' || !pidExists(pid)) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('ps', ['-p', String(pid), '-o', 'command='], { timeout: 5000 }, (error, stdout) => {
      if (error) return resolve(false);
      resolve(needles.every((n) => stdout.includes(n)));
    });
  });
}
