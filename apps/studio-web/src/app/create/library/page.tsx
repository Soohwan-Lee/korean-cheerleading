import type { Metadata } from 'next';
import { LibraryReview } from '@/components/create/LibraryReview';

export const metadata: Metadata = { title: '동작 조각 검수 · 칼각' };

export default function LibraryReviewPage() {
  return <LibraryReview />;
}
