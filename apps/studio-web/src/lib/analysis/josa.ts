const DIGIT_BATCHIM = new Set(['0', '1', '3', '6', '7', '8']); // 영 일 삼 육 칠 팔

/** True when the last syllable of `word` ends in a consonant (Hangul final consonant; digits read in Korean); null when unknown. */
export function hasBatchim(word: string): boolean | null {
  const last = [...word.trim()].at(-1);
  if (!last) return null;
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (/[0-9]/.test(last)) return DIGIT_BATCHIM.has(last);
  return null;
}

/** Attaches the right particle: `withJosa('지민', '은/는')` is `지민은` (ends in a consonant), `withJosa('다은', '은/는')` is `다은은`, `withJosa('수지', '은/는')` is `수지는`; `withJosa('멤버들', '과/와')` is `멤버들과`. Unknown endings get `은(는)`. */
export function withJosa(word: string, pair: '은/는' | '이/가' | '을/를' | '과/와'): string {
  const [withB, without] = pair.split('/');
  const b = hasBatchim(word);
  return `${word}${b === null ? `${withB}(${without})` : b ? withB : without}`;
}
