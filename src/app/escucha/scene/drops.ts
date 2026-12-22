/* Water on the outside of the glass. Positions and radii are CSS pixels,
   y grows downwards. */

export interface Drop {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  seed: number;
  age: number;
  stretch: number;
  lean: number;
  limit: number;
  sliding: boolean;
  pace: number;
  hold: number;
  run: number;
  gap: number;
}

const MAX_DROPS = 460;
const CELL = 26;

export class Rain {
  drops: Drop[] = [];
  private width = 1;
  private height = 1;
  private scale = 1;
  private debt = 0;
  private columns = 1;
  private heads = new Int32Array(1);
  private links = new Int32Array(MAX_DROPS + 64);

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.scale = Math.max(0.9, Math.min(1.5, Math.min(width, height) / 390));
    this.columns = Math.ceil(width / CELL) + 2;
    this.heads = new Int32Array(this.columns * (Math.ceil(height / CELL) + 2));
  }

  /** A window that has already been out in the rain for a while. */
  seed() {
    this.drops = [];
    this.debt = 0;
    const amount = Math.min(240, (this.width * this.height) / 1500);
    for (let i = 0; i < amount; i++) {
      this.add(Math.random() * this.width, Math.random() * this.height, this.size()).age = 1;
    }
    for (let i = 0; i < 40; i++) this.merge();
  }

  private size() {
    return (1.5 + Math.pow(Math.random(), 3.3) * 9) * this.scale;
  }

  add(x: number, y: number, r: number): Drop {
    const drop: Drop = {
      x,
      y,
      r,
      vx: 0,
      vy: 0,
      seed: Math.random(),
      age: 0,
      stretch: 1.02 + Math.random() * 0.1,
      lean: (Math.random() - 0.5) * 0.5,
      limit: (6.6 + Math.random() * 5) * this.scale,
      sliding: false,
      pace: 1,
      hold: 0,
      run: 0,
      gap: 12,
    };
    this.drops.push(drop);
    return drop;
  }

  step(dt: number, rain: number, gust: number) {
    const { drops, scale } = this;

    this.debt += dt * rain * 26 * ((this.width * this.height) / 330000);
    while (this.debt > 1) {
      this.debt -= 1;
      if (drops.length < MAX_DROPS) this.add(Math.random() * this.width, Math.random() * this.height, this.size());
    }

    const shed: [number, number, number][] = [];
    for (const d of drops) {
      d.age += dt;
      if (!d.sliding) {
        d.r += dt * rain * 0.035 * scale;
        d.stretch += (1.06 + d.r * 0.012 - d.stretch) * Math.min(1, dt * 3);
        d.lean *= 1 - Math.min(1, dt * 0.6);
        const shaken = gust > 0.4 && d.r > d.limit * 0.82 && Math.random() < dt * 1.6;
        if (d.r > d.limit || shaken) {
          d.sliding = true;
          d.hold = 0;
        }
        continue;
      }

      // Stick and slip: a drop crawls, hesitates, then lets go.
      d.hold -= dt;
      if (d.hold < 0) {
        d.pace = Math.random() < 0.28 ? 0.06 : 0.45 + Math.random() * 1.05;
        d.hold = 0.18 + Math.random() * 0.9;
      }
      const pull = d.pace * Math.max(0, d.r - 2.8 * scale) * 14;
      d.vy += (pull - d.vy) * Math.min(1, dt * 4.5);
      const wander = Math.sin(d.y * 0.045 + d.seed * 40) * 0.2 + Math.sin(d.y * 0.013 + d.seed * 90) * 0.16;
      d.vx += ((wander - 0.14 - gust * 0.55) * d.vy - d.vx) * Math.min(1, dt * 5);
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      const speed = Math.hypot(d.vx, d.vy);
      d.stretch += (1.08 + Math.min(0.75, speed / 130) - d.stretch) * Math.min(1, dt * 5);
      if (speed > 4) d.lean += (Math.atan2(-d.vx, d.vy) - d.lean) * Math.min(1, dt * 6);

      d.run += speed * dt;
      if (d.run > d.gap) {
        const r = d.r * (0.17 + Math.random() * 0.24);
        shed.push([d.x + (Math.random() - 0.5) * d.r * 0.5, d.y - d.r * (d.stretch * 1.6 + 0.4), r]);
        d.r = Math.cbrt(Math.max(1, d.r ** 3 - r ** 3 * 1.5));
        d.run = 0;
        d.gap = d.r * (1.1 + Math.random() * 3.6);
      }
      if (d.r < 4.4 * scale) {
        d.sliding = false;
        d.vx = d.vy = 0;
        d.limit = (6.4 + Math.random() * 4.5) * scale;
      }
    }
    for (const [x, y, r] of shed) {
      if (drops.length < MAX_DROPS + 40 && y > 0) this.add(x, y, r).age = 0.12;
    }

    this.merge();
  }

  /** Touching drops become one, keeping their volume. */
  private merge() {
    const { drops, heads, links, columns } = this;
    const cells = heads.length;
    heads.fill(-1);
    const cellOf = (d: Drop) =>
      Math.min(cells - 1, Math.max(0, (Math.floor(d.y / CELL) + 1) * columns + Math.floor(d.x / CELL) + 1));
    for (let i = 0; i < drops.length; i++) {
      const c = cellOf(drops[i]);
      links[i] = heads[c];
      heads[c] = i;
    }

    for (let i = 0; i < drops.length; i++) {
      const a = drops[i];
      if (a.r <= 0) continue;
      const c = cellOf(a);
      for (let row = -columns; row <= columns; row += columns) {
        for (let col = -1; col <= 1; col++) {
          const cell = c + row + col;
          if (cell < 0 || cell >= cells) continue;
          for (let j = heads[cell]; j >= 0; j = links[j]) {
            const b = drops[j];
            if (j === i || b.r <= 0 || b.r > a.r) continue;
            const reach = (a.r + b.r) * 0.74;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            if (dx * dx + dy * dy > reach * reach) continue;
            const va = a.r ** 3;
            const vb = b.r ** 3;
            const share = vb / (va + vb);
            a.x += dx * share;
            a.y += dy * share;
            a.r = Math.min(Math.cbrt(va + vb), 15 * this.scale);
            // The jolt is often enough to set a hesitating drop in motion.
            if (a.sliding || b.sliding) {
              a.sliding = true;
              a.pace = Math.max(a.pace, 0.8);
              a.vy = Math.max(a.vy, b.vy);
            }
            b.r = 0;
          }
        }
      }
    }

    let kept = 0;
    for (const d of drops) {
      if (d.r > 0 && d.y < this.height + d.r * 3 && d.x > -30 && d.x < this.width + 30) drops[kept++] = d;
    }
    drops.length = kept;
  }
}
