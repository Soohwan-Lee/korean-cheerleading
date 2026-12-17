import type { Metadata } from 'next';
import { CreateClient } from '@/components/create/CreateClient';

export const metadata: Metadata = { title: '예전 안무 만들기 · CheerSync' };

/** The first, rule-based generator with figure previews; kept for song upload and beat analysis until those move. */
export default function CreateClassicPage() {
  return <CreateClient />;
}
