import { emptyIds, parseAnalysisV3, parseIdsV1, type AnalysisV3, type IdsV1 } from '@kc/shared-domain';
import { withMemberPalette } from '../overlay/grades.ts';

export interface AnalysisBundle {
  analysis: AnalysisV3;
  ids: IdsV1;
  hasVideo: boolean;
}

/** One clip of the local library as the pages need it: the analysis, the ids.json overrides, and whether a video file exists. */
export async function fetchBundle(clipId: string): Promise<AnalysisBundle> {
  const base = `/api/library/${encodeURIComponent(clipId)}`;
  const res = await fetch(`${base}/analysis`, { cache: 'no-store' });
  if (!res.ok) throw new Error(res.status === 404 ? '분석 결과를 찾을 수 없습니다.' : `불러오기 실패 (${res.status})`);
  const analysis = withMemberPalette(parseAnalysisV3(await res.json()));
  const hasVideo = res.headers.get('x-kc-has-video') === '1';
  const idsRes: unknown = await fetch(`${base}/ids`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : emptyIds())).catch(() => emptyIds());
  let ids: IdsV1;
  try {
    ids = parseIdsV1(idsRes);
  } catch {
    ids = emptyIds();
  }
  return { analysis, ids, hasVideo };
}
