import { execFile, spawn, type ChildProcess } from 'node:child_process';

/** Starts a command in its own process group (POSIX) so the whole tree (`uv` -> python) can be stopped together. */
export function spawnTree(cmd: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }): ChildProcess {
  return spawn(cmd, args, { cwd: options.cwd, env: options.env ?? process.env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Terminates the process and its children; SIGKILL follows after a grace period on POSIX. */
export function killTree(child: ChildProcess, graceMs = 4000): void {
  const pid = child.pid;
  if (!pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => undefined);
    return;
  }
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        /* already gone */
      }
    }
  };
  signal('SIGTERM');
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) signal('SIGKILL');
  }, graceMs);
  timer.unref();
}
