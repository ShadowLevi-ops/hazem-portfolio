'use client';

import { ArrowLeft } from 'lucide-react';

type OverlayBackButtonProps = {
  onClick: () => void;
  label?: string;
};

export function OverlayBackButton({
  onClick,
  label = 'Back',
}: OverlayBackButtonProps) {
  return (
    <button
      type="button"
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
      onPointerDown={event => event.stopPropagation()}
      className="overlay-back-button"
      aria-label={label}
    >
      <ArrowLeft className="size-5 shrink-0" aria-hidden />
      <span>{label}</span>
    </button>
  );
}
