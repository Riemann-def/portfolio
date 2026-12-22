import { DURATION, PHRASE, blinkOn, energyAt, isLit, lampTime, seeded } from "./score";

/* The motorway at night, as a list of lights in metres:
     f = ahead of the car, l = to the left of the car, u = above the ground.
   The camera looks out of a left-hand window, turned towards the road ahead. */

const SPEED = 17;
const YAW = (27 * Math.PI) / 180;
export const YAW_COS = Math.cos(YAW);
export const YAW_SIN = Math.sin(YAW);

/** Distance ahead at which something l metres to the left crosses mid-frame. */
const crossing = (l: number) => (l * YAW_COS) / YAW_SIN;

export const DISC = 0;
export const REFLECTION = 1;
export const SOFT = 2;

export const LIGHT_STRIDE = 8;
export const MAX_LIGHTS = 640;

type Rgb = readonly [number, number, number];

const SODIUM: Rgb = [1.0, 0.33, 0.055];
const GOLD: Rgb = [1.0, 0.47, 0.14];
const HEADLIGHT: Rgb = [1.0, 0.8, 0.54];
const XENON: Rgb = [0.72, 0.84, 1.0];
const TAIL: Rgb = [1.0, 0.045, 0.03];
const INDICATOR: Rgb = [1.0, 0.36, 0.02];
const FLAKE: Rgb = [0.62, 0.7, 0.86];

interface TownLight {
  f: number;
  l: number;
  u: number;
  size: number;
  power: number;
  color: Rgb;
  phase: number;
}

interface Oncoming {
  at: number;
  l: number;
  speed: number;
  color: Rgb;
  truck: boolean;
}

interface Overtaking {
  at: number;
  speed: number;
  indicator: boolean;
}

export interface RoadFrame {
  count: number;
  /** Warm light entering the car as a lamp goes by, 0 to 1. */
  wash: number;
  /** Push of air from passing traffic, 0 to 1. */
  gust: number;
}

export class Road {
  readonly data = new Float32Array(MAX_LIGHTS * LIGHT_STRIDE);
  private count = 0;
  private town: TownLight[] = [];
  private oncoming: Oncoming[] = [];
  private overtaking: Overtaking[] = [];
  private flakes: { f: number; l: number; u: number; size: number; sway: number }[] = [];

  constructor() {
    const rnd = seeded(24);

    // Villages: loose clusters scattered over the hills beyond the road.
    const reach = SPEED * (DURATION + 15) + 3400;
    for (let f = 60; f < reach; f += 50 + rnd() * 190) {
      const l = 170 + Math.pow(rnd(), 1.5) * 760;
      const base = l * (0.002 + Math.pow(rnd(), 1.4) * 0.062);
      const lights = 2 + Math.floor(rnd() * 9);
      for (let i = 0; i < lights; i++) {
        const pick = rnd();
        this.town.push({
          f: f + l * 0.4 + (rnd() - 0.5) * l * 0.42,
          l: l * (0.9 + rnd() * 0.2),
          u: base + rnd() * l * 0.026,
          size: 0.015 + rnd() * 0.017,
          power: 0.14 + Math.pow(rnd(), 2) * 0.6,
          color: pick < 0.62 ? GOLD : pick < 0.8 ? HEADLIGHT : pick < 0.93 ? SODIUM : pick < 0.97 ? [0.2, 0.9, 0.55] : TAIL,
          phase: rnd() * 6.28,
        });
      }
    }

    for (let at = 3.1; at < DURATION + 6; at += 1.1 + Math.pow(rnd(), 1.6) * 4.6) {
      if (at > 50.5 && at < 59) continue;
      this.oncoming.push({
        at,
        l: 18 + (rnd() < 0.35 ? 3.6 : 0),
        speed: 25 + rnd() * 7,
        color: rnd() < 0.72 ? HEADLIGHT : XENON,
        truck: rnd() < 0.16,
      });
    }

    this.overtaking = [8.2, 17.5, 24.6, 34.8, 43.6, 54.2, 65.5, 72.8, 81.4].map((at, i) => ({
      at,
      speed: 3.5 + rnd() * 2.2,
      indicator: i === 1 || i === 5 || i === 7,
    }));

    for (let i = 0; i < 34; i++) {
      this.flakes.push({
        f: rnd() * 16,
        l: 2.2 + rnd() * 6,
        u: rnd() * 7,
        size: 0.007 + rnd() * 0.013,
        sway: rnd() * 6.28,
      });
    }
  }

  private put(f: number, l: number, u: number, size: number, c: Rgb, power: number, kind: number) {
    if (this.count >= MAX_LIGHTS || power < 0.002) return;
    // Behind the glass, or well outside even the widest view used by the drops.
    const z = f * YAW_COS + l * YAW_SIN;
    if (z < 1.5) return;
    const o = this.count++ * LIGHT_STRIDE;
    const d = this.data;
    d[o] = f;
    d[o + 1] = l;
    d[o + 2] = u;
    d[o + 3] = size;
    d[o + 4] = c[0] * power;
    d[o + 5] = c[1] * power;
    d[o + 6] = c[2] * power;
    d[o + 7] = kind;
  }

  /** A light together with its smear on the wet asphalt. */
  private wet(f: number, l: number, u: number, size: number, c: Rgb, power: number, shine: number) {
    this.put(f, l, u, size, c, power, DISC);
    this.put(f, l, u, size, c, power * shine, REFLECTION);
  }

  travel(t: number) {
    return t * SPEED;
  }

  update(t: number): RoadFrame {
    this.count = 0;
    let wash = 0;
    let gust = 0;
    const energy = energyAt(t);
    const travel = t * SPEED;

    for (const p of this.town) {
      const f = p.f - travel;
      if (f < -p.l * 0.4 || f > p.l * 6 + 200) continue;
      const twinkle = 0.86 + 0.14 * Math.sin(t * 2.1 + p.phase * 7);
      this.put(f, p.l, p.u, p.size, p.color, p.power * twinkle * (0.72 + energy * 0.42), DISC);
    }

    // Lamps: a near row on the beat and a far row halfway between.
    const first = Math.floor(t / PHRASE) - 3;
    for (let n = first; n < first + 12; n++) {
      const near = lampTime(n);
      if (isLit(near)) {
        const f = crossing(13) + (near - t) * SPEED;
        const fade = Math.min(1, Math.max(0, (175 - f) / 60));
        this.wet(f, 13, 9.4, 0.074, SODIUM, 1.5 * fade, 0.3);
        this.wet(f + 1.2, 15.6, 9.4, 0.066, SODIUM, 0.9 * fade, 0.18);
        const d = (t - near - 0.05) / 0.42;
        wash += Math.exp(-d * d);
      }
      const far = near + PHRASE / 2;
      if (isLit(far)) {
        const f = crossing(33) + (far - t) * SPEED;
        const fade = Math.min(1, Math.max(0, (260 - f) / 90));
        this.wet(f, 33, 10.5, 0.046, GOLD, 0.62 * fade, 0.2);
      }
    }

    for (const car of this.oncoming) {
      const dt = car.at - t;
      if (dt > 6 || dt < -2.4) continue;
      const f = crossing(car.l) + dt * car.speed;
      const fade = Math.min(1, Math.max(0, (190 - f) / 90));
      const beam = 1.25 * fade * (0.45 + 0.55 * Math.min(1, 34 / Math.max(f, 1)));
      const size = 0.05 + 0.02 * Math.min(1, 26 / Math.max(f, 8));
      this.wet(f, car.l - 0.75, 0.72, size, car.color, beam, 0.42);
      this.wet(f, car.l + 0.75, 0.72, size, car.color, beam, 0.42);
      if (car.truck) {
        for (let i = -1; i <= 1; i++) this.put(f, car.l + i * 0.9, 3.7, 0.026, INDICATOR, 0.7 * fade, DISC);
        for (let i = 1; i <= 4; i++) this.put(f + i * 3, car.l - 1.2, 1.1, 0.024, INDICATOR, 0.4 * fade, DISC);
      }
      if (dt < 0) gust += (car.truck ? 0.9 : 0.35) * Math.exp(dt * 2.4);
    }

    for (const car of this.overtaking) {
      const dt = t - car.at;
      if (dt < -5 || dt > 16) continue;
      const f = crossing(4.4) + dt * car.speed;
      const z = f * YAW_COS + 4.4 * YAW_SIN;
      const fade = Math.min(1, Math.max(0, (z - 2.5) / 3)) * Math.min(1, Math.max(0, (90 - f) / 40));
      const size = 0.05 + 0.034 * Math.min(1, 7 / z);
      const power = 0.95 * fade;
      this.wet(f, 3.7, 0.86, size, TAIL, power, 0.5);
      this.wet(f, 5.1, 0.86, size, TAIL, power, 0.5);
      // Its headlights brush the wet road a few metres in front.
      this.put(f + 11, 4.4, 0.02, 0.12, HEADLIGHT, 0.09 * fade, SOFT);
      if (car.indicator && dt > -1.5 && dt < 6 && blinkOn(t)) {
        this.wet(f, 3.45, 0.92, size * 0.86, INDICATOR, 1.5 * fade, 0.5);
      }
      if (dt > -0.6 && dt < 1.4) gust += 0.3;
    }

    // Snow in the air: more of it when the song goes quiet.
    wash = Math.min(1, wash);
    const amount = 0.3 + 0.7 * (1 - energy);
    const visible = Math.ceil(this.flakes.length * amount);
    for (let i = 0; i < visible; i++) {
      const p = this.flakes[i];
      const f = 1.5 + ((((p.f - t * 2.6) % 16) + 16) % 16);
      const u = -0.6 + ((((p.u - t * 0.62) % 7) + 7) % 7);
      const l = p.l + Math.sin(t * 0.9 + p.sway) * 0.25;
      const fade = Math.min(1, (f - 1.5) / 2) * Math.min(1, (17.5 - f) / 3);
      this.put(f, l, u, p.size * (1 + 4 / (f + l)), FLAKE, fade * (0.12 + wash * 0.22), SOFT);
    }

    return { count: this.count, wash, gust: Math.min(1, gust) };
  }
}
