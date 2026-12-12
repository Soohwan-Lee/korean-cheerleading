import {
  BAR_COUNTS,
  parseAudioAnalysis,
  type AudioAnalysisResult,
  type SectionType,
} from '../../../packages/shared-domain/src/index.ts';

/**
 * Built-in song-structure templates. These are hand-authored bar energy profiles that mimic the
 * section layout of well-known Korean cheer songs — no audio files are bundled or required.
 * They feed `generateRoutineFromAudio` exactly like an analyzed upload would.
 */

export type SongTemplateId = 'jilpung' | 'returns';

interface BarSpec {
  section: SectionType;
  energy: number;
  density: number;
}

function buildProfile(title: string, bpm: number, specs: readonly BarSpec[]): AudioAnalysisResult {
  const barSeconds = (BAR_COUNTS * 60) / bpm;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return parseAudioAnalysis({
    schema: 'kc-audio-analysis-v1',
    title,
    bpm,
    startSeconds: 0,
    durationSeconds: round(specs.length * barSeconds),
    bars: specs.map((spec, i) => ({
      barIndex: i,
      startSeconds: round(i * barSeconds),
      endSeconds: round((i + 1) * barSeconds),
      section: spec.section,
      energy: spec.energy,
      onsetDensity: spec.density,
      motifId: spec.section === 'chorus' ? 'M1' : null,
    })),
  });
}

const chorus = (energy: number, density = 0.9): BarSpec => ({ section: 'chorus', energy, density });

export const SONG_TEMPLATES: Record<SongTemplateId, AudioAnalysisResult> = {
  // intro → pre-chorus → 6 chorus bars
  jilpung: buildProfile('질풍가도 스타일', 152, [
    { section: 'intro', energy: 0.36, density: 0.45 },
    { section: 'pre-chorus', energy: 0.62, density: 0.7 },
    chorus(0.88),
    chorus(0.93),
    chorus(0.9),
    chorus(0.96),
    chorus(0.92),
    chorus(1, 0.95),
  ]),
  // intro → 2 verse bars → 5 chorus bars
  returns: buildProfile('Returns 스타일', 152, [
    { section: 'intro', energy: 0.3, density: 0.4 },
    { section: 'verse', energy: 0.46, density: 0.55 },
    { section: 'verse', energy: 0.54, density: 0.6 },
    chorus(0.86),
    chorus(0.9),
    chorus(0.93),
    chorus(0.89),
    chorus(0.98, 0.95),
  ]),
};

export const TEMPLATE_MEMBERS: readonly string[] = ['좌2', '좌1', '센터', '우1', '우2'];
