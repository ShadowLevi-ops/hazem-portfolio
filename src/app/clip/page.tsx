import type { Metadata } from 'next';
import { ClipStudio } from '@/components/clipper/clip-studio';

export const metadata: Metadata = {
  title: 'Clipmint',
  description:
    'Turn a long video into short vertical clips with a hook, captions, and a 9:16 crop.',
  robots: { index: false, follow: false },
};

export default function ClipPage() {
  return <ClipStudio />;
}
