import type { Metadata } from 'next';
import { CreateClient } from '@/components/create/CreateClient';

export const metadata: Metadata = { title: '안무 만들기 · 칼각' };

export default function CreatePage() {
  return <CreateClient />;
}
