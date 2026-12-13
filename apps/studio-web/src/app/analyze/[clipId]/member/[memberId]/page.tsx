import { MemberPracticeClient } from '@/components/practice/MemberPracticeClient';

export default async function MemberPracticePage({ params }: { params: Promise<{ clipId: string; memberId: string }> }) {
  const { clipId, memberId } = await params;
  return <MemberPracticeClient clipId={decodeURIComponent(clipId)} memberId={decodeURIComponent(memberId)} />;
}
