// When somebody blinks: 0 is open, 1 is shut. It is a function of time alone, so it needs no
// state, can be tested, and gives the same face the same rhythm wherever it is drawn.
//
// Lids fall faster than they rise (about two frames down, one held and three up at 24 a second),
// one blink comes every three or four seconds at a moment that changes each time, and now and
// then two come together. These are rules of thumb from animation practice, not measurements.
const CLOSE = 0.07,
  HOLD = 0.04,
  OPEN = 0.13,
  SPAN = CLOSE + HOLD + OPEN,
  PAUSE = 0.1,
  TWICE = 0.18;

function chance(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const ease = (t: number): number => t * t * (3 - 2 * t);
function once(at: number): number {
  if (at <= 0 || at >= SPAN) return 0;
  if (at < CLOSE) return ease(at / CLOSE);
  if (at < CLOSE + HOLD) return 1;
  return 1 - ease((at - CLOSE - HOLD) / OPEN);
}

// `seed` tells people apart: no two of them keep the same rhythm.
export function blink(time: number, seed: number): number {
  const every = 2.8 + chance(seed) * 1.6,
    t = time + chance(seed + 0.5) * every,
    turn = Math.floor(t / every),
    at = t - turn * every - chance(seed * 31.7 + turn) * (every - 2 * SPAN - PAUSE);
  return Math.max(once(at), chance(seed * 17.3 + turn * 1.9) < TWICE ? once(at - SPAN - PAUSE) : 0);
}
