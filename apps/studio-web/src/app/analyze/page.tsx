import { redirect } from 'next/navigation';
import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

export default async function AnalyzeIndex() {
  const [first] = await readLibrary();
  redirect(`/analyze/${encodeURIComponent(first.clipId)}`);
}
