import { open } from 'node:fs/promises';
import { lineSplitter } from './lines.ts';

/**
 * Follows a log file the way `tail -f` does (polling by byte offset, so it works on every OS and keeps working
 * after a server restart): every complete line goes to `onLine`. `stop()` reads what is left once more.
 */
export class LogTail {
  private offset = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy: Promise<void> = Promise.resolve();
  private readonly file: string;
  private readonly splitter: ReturnType<typeof lineSplitter>;

  constructor(file: string, onLine: (line: string) => void) {
    this.file = file;
    this.splitter = lineSplitter(onLine);
  }

  start(everyMs = 400): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), everyMs);
    this.timer.unref?.();
    void this.poll();
  }

  /** Reads whatever was appended since the last call. Calls are serialised. */
  poll(): Promise<void> {
    this.busy = this.busy.then(() => this.readMore()).catch(() => undefined);
    return this.busy;
  }

  /** Stops following; reads the rest of the file and emits an unterminated last line. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.poll();
    this.splitter.flush();
  }

  private async readMore(): Promise<void> {
    let handle;
    try {
      handle = await open(this.file, 'r');
    } catch {
      return; // not created yet
    }
    try {
      const buffer = Buffer.alloc(64 * 1024);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        this.splitter.push(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  }
}
