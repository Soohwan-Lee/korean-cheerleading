import { StringDecoder } from 'node:string_decoder';

/** Splits a stream into lines (`\n`, `\r\n` and bare `\r` all end a line); multi-byte characters may span chunks. */
export function lineSplitter(onLine: (line: string) => void): { push(chunk: Buffer | string): void; flush(): void } {
  const decoder = new StringDecoder('utf8');
  let carry = '';
  return {
    push(chunk) {
      carry += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const lines = carry.split(/\r\n|\n|\r/);
      carry = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    },
    flush() {
      carry += decoder.end();
      if (carry) onLine(carry);
      carry = '';
    },
  };
}
