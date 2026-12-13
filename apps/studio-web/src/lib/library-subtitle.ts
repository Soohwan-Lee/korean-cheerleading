import type { LibraryEntry } from './server/media.ts';

const squash = (v: string) => v.toLowerCase().replace(/[^0-9a-z가-힣]+/g, '');

/** Subtitle without repeating the title: a school/series text that is the title itself (or part of it) is dropped. */
export function cardSubtitle(entry: Pick<LibraryEntry, 'title' | 'school' | 'song' | 'members'>): string {
  const main = squash(entry.song ?? entry.title);
  const school = entry.school && !(main.includes(squash(entry.school)) || squash(entry.school).includes(main)) ? entry.school : null;
  const subtitle = [school, entry.members !== null ? `${entry.members}명` : null].filter(Boolean).join(' · ');
  return subtitle || (entry.song && squash(entry.title) !== main ? entry.title : '');
}
