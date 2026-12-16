import { redirect } from 'next/navigation';

/** The video list lives on the home page; `/analyze` without a clip goes there. */
export default function AnalyzeIndex() {
  redirect('/');
}
