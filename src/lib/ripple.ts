import type React from 'react';

export type RippleTone = 'gold' | 'light' | 'navy';

const TONE_COLOR: Record<RippleTone, string> = {
  gold: 'rgba(255, 243, 204, 0.55)',
  light: 'rgba(255, 255, 255, 0.42)',
  navy: 'rgba(11, 25, 44, 0.16)',
};

/**
 * Spawns a lightweight 60fps compositor-only (transform + opacity) ripple wave
 * anchored at the exact pointer/touch contact coordinates.
 */
export function spawnTapRipple(
  event: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>,
  tone: RippleTone = 'light',
): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const target = event.currentTarget;
  if (!target || (target as HTMLButtonElement).disabled) return;

  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const hasCoords = event.clientX !== 0 || event.clientY !== 0;
  const x = hasCoords ? event.clientX - rect.left : rect.width / 2;
  const y = hasCoords ? event.clientY - rect.top : rect.height / 2;
  const diameter = Math.max(rect.width, rect.height) * 2.15;

  const wave = document.createElement('span');
  wave.className = 'tap-ripple-wave';
  wave.setAttribute('aria-hidden', 'true');
  wave.style.width = `${diameter}px`;
  wave.style.height = `${diameter}px`;
  wave.style.left = `${x}px`;
  wave.style.top = `${y}px`;
  wave.style.backgroundColor = TONE_COLOR[tone];

  target.appendChild(wave);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    wave.remove();
  };

  wave.addEventListener('animationend', cleanup, { once: true });
  window.setTimeout(cleanup, 560);
}
