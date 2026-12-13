/**
 * Library clips that probably dance the same song as the open clip, from the library `song` field when both have it,
 * else from a shared title word. A hint for the reference picker only: the beat-grid alignment decides (and says so)
 * whether two clips really share a choreography.
 */
export interface TitledClip {
  clipId: string;
  title: string;
  song: string | null;
}

const STOP = new Set([
  '응원단', '치어리딩', '응원제', '메인곡', '액션곡', '단체곡', '신입생', '신입생곡', '공연', '영상', '축제', '봄축제', '미리보기',
  '정모션', '정모션곡', '안무', '연습', '대학교', '학교', '제대', '메인단원', '공식', '챌린지', '축하공연', '개소식', '복합문화공간',
]);

export function titleWords(title: string): string[] {
  const words = title.match(/[가-힣A-Za-z0-9']{2,}/g) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w) && !/(대학교|대학|응원단|학교)$/.test(w) && !/^\d+$/.test(w)))];
}

export function sameSongClips<T extends TitledClip>(current: TitledClip | null, others: readonly T[]): T[] {
  if (!current) return [];
  const mine = new Set(titleWords(current.title));
  return others.filter((c) => {
    if (c.clipId === current.clipId) return false;
    if (current.song && c.song) return current.song === c.song;
    return titleWords(c.title).some((w) => mine.has(w) && w.length >= 3);
  });
}
