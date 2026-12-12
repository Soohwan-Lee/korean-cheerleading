import { BAR_COUNTS, POSES, parseBar, type Bar, type Pose } from './index.ts';

const SESSION_VERSION = 1;

export interface SessionObservation {
  pose?: Pose | null;
  timingOffsetMs?: number | null;
}

export interface RehearsalSession {
  bar: Bar;
  observations: (SessionObservation | null)[][];
}

interface SessionInput {
  bar: Bar;
  observations: readonly (readonly (SessionObservation | null)[])[];
}

function readObject(input: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError(`${label} 항목은 객체여야 합니다.`);
  }

  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} 항목은 객체여야 합니다.`);
  }

  const unknownKey = Object.keys(input).find((key) => !keys.includes(key));
  if (unknownKey !== undefined) throw new TypeError(`${label} 항목에 알 수 없는 필드가 있습니다. (${unknownKey})`);
  return input as Record<string, unknown>;
}

function isPose(input: unknown): input is Pose {
  return POSES.some((pose) => pose === input);
}

function readObservation(input: unknown, member: number, count: number): SessionObservation | null {
  if (input === null) return null;

  const label = `${member + 1}번 단원 ${count + 1}카운트 관측`;
  const { pose, timingOffsetMs } = readObject(input, ['pose', 'timingOffsetMs'], label);
  if (pose !== undefined && pose !== null && !isPose(pose)) {
    throw new TypeError(`${label}의 자세 값이 올바르지 않습니다.`);
  }
  if (timingOffsetMs !== undefined && timingOffsetMs !== null &&
      (typeof timingOffsetMs !== 'number' || !Number.isFinite(timingOffsetMs))) {
    throw new TypeError(`${label}의 박자 편차는 유한한 숫자여야 합니다.`);
  }

  const observation: SessionObservation = {};
  if (pose !== undefined) observation.pose = pose;
  if (timingOffsetMs !== undefined) observation.timingOffsetMs = timingOffsetMs;
  return observation;
}

function readSessionData(rawBar: unknown, rawObservations: unknown): RehearsalSession {
  const bar = parseBar(readObject(rawBar, ['bpm', 'members', 'pattern', 'upper', 'lower'], '기준 안무'));
  if (!Array.isArray(rawObservations) || rawObservations.length !== bar.members.length) {
    throw new TypeError('관측 행 수가 기준 안무의 단원 수와 일치해야 합니다.');
  }

  const observations = Array.from(rawObservations, (row: unknown, member) => {
    if (!Array.isArray(row) || row.length !== BAR_COUNTS) {
      throw new TypeError(`${member + 1}번 단원의 관측 행에는 ${BAR_COUNTS}카운트가 있어야 합니다.`);
    }
    return Array.from(row, (cell: unknown, count) => readObservation(cell, member, count));
  });

  return { bar, observations };
}

export function serializeSession(session: SessionInput): string {
  const { bar, observations } = readObject(session, ['bar', 'observations'], '세션');
  return JSON.stringify({ version: SESSION_VERSION, ...readSessionData(bar, observations) }, null, 2);
}

export function parseSession(text: string): RehearsalSession {
  if (typeof text !== 'string') throw new TypeError('세션 파일은 텍스트여야 합니다.');

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new SyntaxError('세션 파일이 유효한 JSON 형식이 아닙니다.');
  }

  const { version, bar, observations } = readObject(input, ['version', 'bar', 'observations'], '세션');
  if (version !== SESSION_VERSION) throw new TypeError('지원하는 세션 버전은 1입니다.');
  return readSessionData(bar, observations);
}
