import type { Cue, AnimationType, AnimationState } from './types';

const INTRO_DURATION = 0.4;
const FADE_OUT_DURATION = 0.3;

export function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function getAnimationState(
  cue: Cue,
  currentTime: number,
  animType: AnimationType,
  totalChars: number = Infinity,
): AnimationState {
  const elapsed = currentTime - cue.start;
  const remaining = cue.end - currentTime;

  const introT = Math.min(1, Math.max(0, elapsed / INTRO_DURATION));

  const fadeOut = remaining < FADE_OUT_DURATION
    ? Math.max(0, remaining / FADE_OUT_DURATION)
    : 1;

  switch (animType) {
    case 'none':
      return { opacity: 1, offsetY: 0, scale: 1, revealChars: Infinity };

    case 'fadeIn':
      return { opacity: easeOut(introT) * fadeOut, offsetY: 0, scale: 1, revealChars: Infinity };

    case 'slideUp':
      return { opacity: fadeOut, offsetY: (1 - easeOut(introT)) * 40, scale: 1, revealChars: Infinity };

    case 'slideDown':
      return { opacity: fadeOut, offsetY: -(1 - easeOut(introT)) * 40, scale: 1, revealChars: Infinity };

    case 'zoomIn':
      return {
        opacity: easeOut(introT) * fadeOut,
        offsetY: 0,
        scale: 0.5 + easeOut(introT) * 0.5,
        revealChars: Infinity,
      };

    case 'typewriter': {
      const cueDuration = Math.max(0.001, cue.end - cue.start);
      const revealWindow = cueDuration * 0.6;
      const typeT = Math.min(1, Math.max(0, elapsed / revealWindow));
      return {
        opacity: 1,
        offsetY: 0,
        scale: 1,
        revealChars: Math.floor(typeT * totalChars),
      };
    }

    default:
      return { opacity: 1, offsetY: 0, scale: 1, revealChars: Infinity };
  }
}
