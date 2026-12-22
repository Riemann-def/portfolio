/* Timing of the track, measured offline. The page never analyses or touches
   the audio signal: the scene only reads audio.currentTime. */

const BEAT = 60 / 130.02;
const FIRST_DOWNBEAT = 1.345;

export const DURATION = 90;
/** Two bars: the interval between street lamps on the near side. */
export const PHRASE = BEAT * 8;

/** Loudness of the song, two samples per second, 0 to 9. */
const ENERGY =
  "004689998888888888899898888778887889988888877788888877776666678899989888888888999999878999999998887643433468898776533321035678999998888888888899998888888877566766666566766667776666";

/** When near lamp n goes by. */
export const lampTime = (n: number) => FIRST_DOWNBEAT + n * PHRASE;

/** The lit stretch of road ends when the song drops, and returns with it. */
export const isLit = (t: number) => t < 49.6 || t > 60.2;

export function energyAt(t: number) {
  const p = Math.max(0, Math.min(ENERGY.length - 1.001, t * 2));
  const i = Math.floor(p);
  const a = ENERGY.charCodeAt(i) - 48;
  const b = ENERGY.charCodeAt(i + 1) - 48;
  return (a + (b - a) * (p - i)) / 9;
}

/** Indicator lights blink once every two beats, like a real one at 65/min. */
export const blinkOn = (t: number) => {
  const p = (t - FIRST_DOWNBEAT) / (BEAT * 2);
  return p - Math.floor(p) < 0.52;
};

/** Small deterministic generator, so the drive is the same every time. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
