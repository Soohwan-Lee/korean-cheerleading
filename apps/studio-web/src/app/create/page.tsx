import type { Metadata } from 'next';
import { CreateStudio } from '@/components/create/studio/CreateStudio';

export const metadata: Metadata = { title: '안무 만들기 · CheerSync' };

export default function CreatePage() {
  return <CreateStudio />;
}
