'use client';

import { useCallback, useEffect, useRef } from 'react';

type OverlayHistoryState = { overlayDepth?: number } | null;

function currentDepth() {
  return (window.history.state as OverlayHistoryState)?.overlayDepth ?? 0;
}

/**
 * Lets the browser/phone back gesture close an overlay instead of leaving the page.
 * Stacked overlays each take one history entry, so back closes the top one first.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const depthRef = useRef<number | null>(null);
  const listenerRef = useRef<(() => void) | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const detach = useCallback(() => {
    if (listenerRef.current) {
      window.removeEventListener('popstate', listenerRef.current);
    }
    listenerRef.current = null;
    depthRef.current = null;
  }, []);

  useEffect(() => {
    if (!open || depthRef.current !== null) return;

    const depth = currentDepth() + 1;
    depthRef.current = depth;
    window.history.pushState(
      { ...(window.history.state ?? {}), overlayDepth: depth },
      ''
    );

    const onPopState = () => {
      if (currentDepth() >= depth) return;
      detach();
      onCloseRef.current();
    };
    listenerRef.current = onPopState;
    window.addEventListener('popstate', onPopState);
  }, [open, detach]);

  useEffect(() => detach, [detach]);

  return useCallback(() => {
    if (depthRef.current !== null && currentDepth() === depthRef.current) {
      window.history.back();
      return;
    }
    detach();
    onCloseRef.current();
  }, [detach]);
}
