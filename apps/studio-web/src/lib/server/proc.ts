import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

/** Starts a command in its own process group (POSIX) so the whole tree (`uv` -> python) can be stopped together. */
export function spawnTree(cmd: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: SpawnOptions['stdio'] }): ChildProcess {
  return spawn(cmd, args, { cwd: options.cwd, env: options.env ?? process.env, windowsHide: true, detached: process.platform !== 'win32', stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'] });
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });

async function waitUntilGone(isRunning: () => boolean, timeoutMs: number, pollMs = 75): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (isRunning()) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    await delay(Math.min(pollMs, left));
  }
  return !isRunning();
}

function execTaskkill(pid: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: Math.max(1000, timeoutMs), windowsHide: true }, () => resolve());
  });
}

/**
 * Terminates the process group of `pid` (and children) and waits for exit up to `waitTimeoutMs`.
 * On POSIX, sends SIGTERM then SIGKILL after `graceMs`. Resolves `true` iff a final check confirms it is gone.
 */
export async function killPid(pid: number, isRunning: () => boolean, graceMs = 4000, waitTimeoutMs = 8000): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  const stillAlive = () => isRunning() || pidExists(pid);
  if (!stillAlive()) return true;

  if (process.platform === 'win32') {
    const started = Date.now();
    await execTaskkill(pid, Math.min(waitTimeoutMs, 6000));
    const remaining = Math.max(0, waitTimeoutMs - (Date.now() - started));
    await waitUntilGone(stillAlive, remaining);
    return !stillAlive();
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

  const started = Date.now();
  signal('SIGTERM');
  const goneAfterTerm = await waitUntilGone(stillAlive, Math.min(graceMs, waitTimeoutMs));
  if (goneAfterTerm) return true;

  signal('SIGKILL');
  const remaining = Math.max(500, waitTimeoutMs - (Date.now() - started));
  await waitUntilGone(stillAlive, remaining);
  return !stillAlive();
}

/** Terminates a child we spawned and waits for it to exit (see {@link killPid}). */
export function killTree(child: ChildProcess, graceMs = 4000, waitTimeoutMs = 8000): Promise<boolean> {
  const pid = child.pid;
  const childRunning = () => child.exitCode === null && child.signalCode === null;
  if (!pid) return Promise.resolve(!childRunning());
  if (!childRunning() && !pidExists(pid)) return Promise.resolve(true);
  return killPid(pid, () => childRunning() || pidExists(pid), graceMs, waitTimeoutMs);
}

/** True when a process with this pid exists (this user's or not). */
export function pidExists(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Reads the OS command line of `pid` (POSIX `ps`, Windows PowerShell CIM), or `null` when unavailable. */
export function readCommandLine(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0 || !pidExists(pid)) return Promise.resolve(null);
  if (process.platform === 'win32') {
    const script = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); (Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`;
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 10_000, windowsHide: true }, (error, stdout) => {
        if (error) return resolve(null);
        const line = stdout.trim();
        resolve(line ? line : null);
      });
    });
  }
  return new Promise((resolve) => {
    execFile('ps', ['-p', String(pid), '-o', 'command='], { timeout: 5000 }, (error, stdout) => {
      if (error) return resolve(null);
      const line = stdout.trim();
      resolve(line ? line : null);
    });
  });
}

export interface ProcessCommandLine {
  pid: number;
  commandLine: string;
}

/** Lists live processes with their command lines (POSIX `ps`, Windows PowerShell CIM). */
export function listProcessCommandLines(): Promise<ProcessCommandLine[]> {
  if (process.platform === 'win32') {
    const script =
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { [string]$_.ProcessId + [char]9 + ($_.CommandLine -replace '[\\r\\n]+', ' ') }";
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 10_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout) => {
          if (error) return resolve([]);
          const out: ProcessCommandLine[] = [];
          for (const raw of stdout.split(/\r?\n/)) {
            const tab = raw.indexOf('\t');
            if (tab <= 0) continue;
            const pid = Number.parseInt(raw.slice(0, tab).trim(), 10);
            const commandLine = raw.slice(tab + 1).trim();
            if (Number.isInteger(pid) && pid > 0 && commandLine) out.push({ pid, commandLine });
          }
          resolve(out);
        },
      );
    });
  }
  return new Promise((resolve) => {
    execFile('ps', ['-eo', 'pid=,command='], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve([]);
      const out: ProcessCommandLine[] = [];
      for (const raw of stdout.split(/\r?\n/)) {
        const m = /^\s*(\d+)\s+(.*)$/.exec(raw);
        if (!m) continue;
        const pid = Number.parseInt(m[1], 10);
        const commandLine = m[2].trim();
        if (Number.isInteger(pid) && pid > 0 && commandLine) out.push({ pid, commandLine });
      }
      resolve(out);
    });
  });
}

/** Finds live PIDs (excluding this Node process) whose command line satisfies `predicate`. */
export async function findPidsMatching(predicate: (commandLine: string, pid: number) => boolean): Promise<number[]> {
  const list = await listProcessCommandLines();
  const matched: number[] = [];
  for (const entry of list) {
    if (entry.pid === process.pid) continue;
    if (predicate(entry.commandLine, entry.pid)) matched.push(entry.pid);
  }
  return matched;
}

/**
 * True when `pid` is alive AND its command line contains every needle: a recorded pid may have been reused by an
 * unrelated process after a reboot, and we must never signal that. Works on POSIX (`ps`) and Windows (CIM).
 */
export async function pidIsOurs(pid: number, needles: string[]): Promise<boolean> {
  const cmd = await readCommandLine(pid);
  if (!cmd) return false;
  return needles.every((n) => cmd.includes(n));
}
