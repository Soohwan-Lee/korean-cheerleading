import type { Metadata } from 'next';
import { CreateNewClient } from '@/components/create/CreateNewClient';

export const metadata: Metadata = { title: '안무 생성 (Learned) · CheerSync' };

export default function CreateNewPage() {
  return <CreateNewClient />;
}
