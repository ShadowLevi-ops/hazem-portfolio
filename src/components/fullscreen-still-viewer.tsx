'use client';

import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { OverlayBackButton } from '@/components/overlay-back-button';
import { useBackToClose } from '@/hooks/use-back-to-close';

/** Fullscreen viewer for a single still, layered above everything (including the lightbox). */
export function FullscreenStillViewer({
  src,
  onBack,
}: {
  src: string;
  onBack: () => void;
}) {
  const requestBack = useBackToClose(true, onBack);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Capture phase + stopPropagation so a lightbox behind stays open.
        event.stopPropagation();
        event.preventDefault();
        requestBack();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [requestBack]);

  return (
    <motion.div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/95 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      {/* Click-to-dismiss backdrop; keyboard users close via the Back button or Escape. */}
      <div
        className="absolute inset-0"
        aria-hidden="true"
        onClick={requestBack}
      />
      <OverlayBackButton onClick={requestBack} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="Still fullscreen"
        draggable={false}
        className="pointer-events-none relative max-h-[calc(100dvh-7rem)] max-w-[94vw] rounded-md object-contain shadow-2xl select-none sm:max-h-[92dvh]"
      />
    </motion.div>
  );
}
