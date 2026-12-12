/** Splits a stream into lines (`\n`, `\r\n` and bare `\r` all end a line). */
export function lineSplitter(onLine: (line: string) => void): { push(chunk: Buffer | string): void; flush(): void } {
  let carry = '';
  return {
    push(chunk) {
      carry += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const lines = carry.split(/\r\n|\n|\r/);
      carry = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    },
    flush() {
      if (carry) onLine(carry);
      carry = '';
    },
  };
}
