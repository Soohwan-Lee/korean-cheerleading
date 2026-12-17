'use client';

import { isRoleExemptMember, type KcSheetV1, type SheetCountPhase } from '@kc/shared-domain';
import { instruction } from '@/lib/sheet/grade';
import type { CropsManifest } from '@/lib/sheet/overlay';
import { exemplarAt, spriteStyle } from '@/lib/sheet/photos';
import { rowsOfBar, shapeKo, type Fix } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');

/** Fixes that are the same slip at the same counts, done by several members, become one item ("1·2번"). */
function merge(fixes: Fix[]): (Fix & { members: string[] })[] {
  const out = new Map<string, Fix & { members: string[] }>();
  for (const f of fixes) {
    const key = `${f.from}|${f.to}|${f.side}|${f.ref}|${f.mine}|${f.near}`;
    const hit = out.get(key);
    if (hit) hit.members.push(f.member);
    else out.set(key, { ...f, members: [f.member] });
  }
  return [...out.values()];
}

/**
 * What to check in this 8-count, as instructions a member can follow at once ("오른팔: 손허리로"), each with two
 * photos from the video at that count: someone doing the part's move, and the member. Pressing the count jumps there.
 */
export function FixList({
  clipId,
  sheet,
  crops,
  fixes,
  who,
  shown,
  phase,
  onSeek,
}: {
  clipId: string;
  sheet: KcSheetV1;
  crops: CropsManifest | null;
  fixes: Fix[];
  who: string | null;
  shown: number;
  phase?: SheetCountPhase | null;
  onSeek: (i: number) => void;
}) {
  if (phase) return <p className={s.allClear}>단원들이 들어오거나 나가는 구간이라 채점하지 않아요.</p>;
  if (who && isRoleExemptMember(sheet, who)) {
    return <p className={s.allClear}>{who}번은 역할 예외 · 채점 안 함이에요.</p>;
  }
  const items = merge(fixes);
  if (!items.length) return <p className={s.allClear}>이 8카운트는 {who ? `${who}번이` : '모두'} 자기 파트 대표 동작과 맞았어요.</p>;
  return (
    <>
      <ol className={s.fixes}>
        {items.slice(0, shown).map((f) => {
          const at = sheet.counts[f.from];
          const part = rowsOfBar(sheet, at.bar).find((g) => g.members.includes(f.member))?.members ?? sheet.members;
          const model = exemplarAt(sheet, f.from, part.filter((m) => !f.members.includes(m)), null);
          const modelPhoto = model ? spriteStyle(crops, clipId, at.bar, model, at.count) : null;
          const minePhoto = spriteStyle(crops, clipId, at.bar, f.member, at.count);
          const counts = `${sheet.counts[f.from].count}${f.to > f.from ? `–${sheet.counts[f.to].count}` : ''}카운트`;
          return (
            <li key={`${f.members.join()}${f.side}${f.from}`} className={s.fix}>
              <div>
                <button type="button" className={s.fixWhen} onClick={() => onSeek(f.from)}>
                  {counts} · {f.members.join('·')}번
                </button>
                <p className={s.fixDo}>
                  {sideKo(f.side)}을 <b>{instruction(f.ref)}</b>
                </p>
                <p className={s.fixNow}>
                  지금은 {shapeKo(f.mine)}
                  {f.near ? ' (한 칸 차이)' : ''}
                </p>
              </div>
              <div className={s.pair} aria-hidden>
                <figure>
                  <span className={s.photo} style={modelPhoto ?? undefined} data-empty={!modelPhoto} />
                  <figcaption>{model ? `${model}번 (맞게 한 사람)` : '대표 동작'}</figcaption>
                </figure>
                <figure data-mark={f.near ? 'near' : 'off'}>
                  <span className={s.photo} style={minePhoto ?? undefined} data-empty={!minePhoto} />
                  <figcaption>{f.member}번</figcaption>
                </figure>
              </div>
            </li>
          );
        })}
      </ol>
      {items.length > shown && <p className={s.more}>나머지 {items.length - shown}곳은 아래 사진 악보에 테두리로 표시했어요.</p>}
    </>
  );
}
