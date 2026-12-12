import { PlayerClient } from '@/components/player/PlayerClient';

export default async function AnalyzePage({ params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  return <PlayerClient clipId={decodeURIComponent(clipId)} />;
}
