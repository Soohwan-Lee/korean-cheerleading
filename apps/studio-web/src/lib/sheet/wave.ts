import { isRoleExemptMember, type KcSheetV1, type SheetWave } from '@kc/shared-domain';

/**
 * Waves (파도타기) exported from `services/posebench/wave.py` into `kc-sheet-v1` `waves[]`.
 *
 * Wave bars are shown in neutral/orange tones only (never red): the bar gets one plain sentence naming the
 * direction and step, and a member gets a short timing note only when `|offBeats| >= 0.5` beats.
 */

export const WAVE_OFF_MIN_BEATS = 0.5;
export const WAVE_UNSEEN_TEXT = '이 구간에서는 파도 박자를 판정할 만큼 잘 보이지 않았어요.';

export interface MemberWaveNote {
  member: string;
  tone: 'orange';
  offBeats: number;
  /** Plain Korean coaching note, e.g. "파도를 약 0.6박 늦게 받았어요". */
  text: string;
  /** Compact chip label, e.g. "약 0.6박 늦음". */
  short: string;
}

export interface MemberWaveBar {
  bar: number;
  wave: SheetWave;
  offBeats: number;
  text: string;
  short: string;
  barText: string;
}

export interface WaveSummary {
  wave: SheetWave;
  /** `'orange'` when at least one relevant member was off the wave beat; `'neutral'` otherwise. */
  tone: 'neutral' | 'orange';
  /** Plain Korean sentence naming the wave direction and step. */
  barText: string;
  /** Relevant timing notes (`[note]` for a picked member who is off, or all off members in team view). */
  notes: MemberWaveNote[];
  /** Joined timing line for banners/lists (e.g. `"2번: 파도를 약 0.6박 늦게 받았어요"`), or `null`. */
  timingLine: string | null;
  /** True when the picked (non-exempt) member was missing from `wave.order` (not seen enough to judge). */
  unseen: boolean;
  /** Neutral fallback sentence for FixList when there is no timing note to show. */
  statusLine: string;
}

export function waveOf(sheet: KcSheetV1, bar: number): SheetWave | null {
  return sheet.waves?.find((w) => w.bar === bar) ?? null;
}

export function waveDirectionKo(direction: SheetWave['direction']): string {
  return direction === 'left_to_right' ? '왼쪽 → 오른쪽' : '오른쪽 → 왼쪽';
}

/** One plain Korean sentence for a wave bar. */
export function waveBarNote(wave: SheetWave): string {
  const step = Math.abs(wave.stepBeats).toFixed(1);
  return `이 8카운트는 파도타기예요 (${waveDirectionKo(wave.direction)}, 한 사람씩 약 ${step}박 늦게).`;
}

/** Per-member wave timing note, emitted only when `|offBeats| >= 0.5` beats and not role-exempt. */
export function memberWaveNote(
  wave: SheetWave,
  member: string,
  sheet?: Pick<KcSheetV1, 'roleExempt'>,
): MemberWaveNote | null {
  if (sheet && isRoleExemptMember(sheet, member)) return null;
  const off = wave.offBeats[member];
  if (typeof off !== 'number' || !Number.isFinite(off) || Math.abs(off) < WAVE_OFF_MIN_BEATS) return null;
  const beats = Math.abs(off).toFixed(1);
  const late = off > 0;
  return {
    member,
    tone: 'orange',
    offBeats: off,
    text: `파도를 약 ${beats}박 ${late ? '늦게' : '일찍'} 받았어요`,
    short: `약 ${beats}박 ${late ? '늦음' : '빠름'}`,
  };
}

/** All members in a wave bar whose timing error reaches `WAVE_OFF_MIN_BEATS`, in wave order. */
export function waveMemberNotes(sheet: KcSheetV1, wave: SheetWave): MemberWaveNote[] {
  const out: MemberWaveNote[] = [];
  for (const m of wave.order) {
    const note = memberWaveNote(wave, m, sheet);
    if (note) out.push(note);
  }
  return out;
}

/** All wave bars where `member` was early or late by at least `WAVE_OFF_MIN_BEATS`, sorted by bar. */
export function memberWaveBars(sheet: KcSheetV1, member: string): MemberWaveBar[] {
  if (isRoleExemptMember(sheet, member)) return [];
  const out: MemberWaveBar[] = [];
  for (const wave of sheet.waves ?? []) {
    const note = memberWaveNote(wave, member, sheet);
    if (!note) continue;
    out.push({
      bar: wave.bar,
      wave,
      offBeats: note.offBeats,
      text: note.text,
      short: note.short,
      barText: waveBarNote(wave),
    });
  }
  return out.sort((a, b) => a.bar - b.bar);
}

/**
 * Unified wave summary for a bar and current view (`who = null` for team view, or a member id).
 * Shared by SheetView, PhotoScore, FixList, TeamFeedback, and BarStrip.
 */
export function waveSummary(sheet: KcSheetV1, bar: number, who: string | null): WaveSummary | null {
  const wave = waveOf(sheet, bar);
  if (!wave) return null;
  const barText = waveBarNote(wave);
  if (who) {
    if (isRoleExemptMember(sheet, who)) {
      return {
        wave,
        tone: 'neutral',
        barText,
        notes: [],
        timingLine: null,
        unseen: false,
        statusLine: `${who}번은 역할 예외 · 채점 안 함이에요.`,
      };
    }
    if (!wave.order.includes(who)) {
      return {
        wave,
        tone: 'neutral',
        barText,
        notes: [],
        timingLine: null,
        unseen: true,
        statusLine: WAVE_UNSEEN_TEXT,
      };
    }
    const note = memberWaveNote(wave, who, sheet);
    if (note) {
      const line = `${who}번: ${note.text}`;
      return {
        wave,
        tone: 'orange',
        barText,
        notes: [note],
        timingLine: line,
        unseen: false,
        statusLine: line,
      };
    }
    return {
      wave,
      tone: 'neutral',
      barText,
      notes: [],
      timingLine: null,
      unseen: false,
      statusLine: `${who}번은 파도 박자에 맞게 따라갔어요.`,
    };
  }
  const notes = waveMemberNotes(sheet, wave);
  const timingLine = notes.length > 0 ? notes.map((x) => `${x.member}번: ${x.text}`).join(' · ') : null;
  return {
    wave,
    tone: notes.length > 0 ? 'orange' : 'neutral',
    barText,
    notes,
    timingLine,
    unseen: false,
    statusLine: timingLine ?? '파도타기 구간이에요. 한 번에 맞추는 팔·다리 동작으로는 채점하지 않아요.',
  };
}
