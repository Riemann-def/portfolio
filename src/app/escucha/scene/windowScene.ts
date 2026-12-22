import { Rain } from "./drops";
import { LIGHT_STRIDE, MAX_LIGHTS, Road, YAW_COS, YAW_SIN } from "./road";
import { DURATION, energyAt, isLit } from "./score";
import * as glsl from "./shaders";

/* Draws the view through the car window:
     1. the road, out of focus, plus a wide sharp version for the drops
     2. the water on the glass, as a map of surface normals
     3. the pane itself: refraction, condensation, window frame, snow. */

export interface WindowScene {
  start(tap: { x: number; y: number }): void;
  stop(): void;
  wipe(x: number, y: number, pointer: number, begin: boolean): void;
  lift(pointer: number): void;
  dispose(): void;
}

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface Batch {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  data: Float32Array;
  count: number;
}

interface Program {
  handle: WebGLProgram;
  at: Record<string, WebGLUniformLocation | null>;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  turn: number;
  seed: number;
  age: number;
  life: number;
}

interface Trickle {
  x: number;
  y: number;
  r: number;
  speed: number;
  left: number;
  seed: number;
}

const STRIDE = 8;
const ENV_SIZE = 256;
const MAX_PIXEL_RATIO = 2;
const FINGER_RADIUS = 17;

const approach = (from: number, to: number, step: number) =>
  from < to ? Math.min(to, from + step) : Math.max(to, from - step);
const ease = (x: number) => x * x * (3 - 2 * x);

/** The play symbol, as the path a fingertip would follow. */
function playSymbol(): [number, number][] {
  const path: [number, number][] = [];
  const wobble = (a: number) => 1 + 0.018 * Math.sin(a * 2 + 0.6) + 0.012 * Math.sin(a * 5);
  for (let i = 0; i <= 96; i++) {
    const a = -1.9 + (i / 96) * 6.42;
    const r = 53 * wobble(a) - (i / 96) * 1.6;
    path.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const corners = [[-12, -23.5], [24.5, 0.8], [-12.6, 23], [-11.6, -20]];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      path.push([
        corners[c][0] + (corners[c + 1][0] - corners[c][0]) * t + Math.sin(t * Math.PI) * 0.9,
        corners[c][1] + (corners[c + 1][1] - corners[c][1]) * t,
      ]);
    }
  }
  return path;
}

export function createWindowScene(canvas: HTMLCanvasElement, songTime: () => number): WindowScene | null {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!context) return null;
  const gl = context;

  const rain = new Rain();
  const road = new Road();
  const symbol = playSymbol();

  let width = 0;
  let height = 0;
  let quality = 1;
  let ready = false;
  let request = 0;
  let last = 0;

  let playing = false;
  let time = 0;
  let open = 0;
  let wash = 0;
  let tap = { x: 0.5, y: 0.5 };
  let traced = 0;
  let trickled = false;
  let awake = 0;
  let touched = 0;
  let breath = 0;
  let evaporation = 0;
  let mistDebt = 0;
  let flakeDebt = 0.6;
  let flakes: Flake[] = [];
  let trickles: Trickle[] = [];
  const fingers = new Map<number, { x: number; y: number; length: number }>();

  let programs: Record<"road" | "light" | "blur" | "drop" | "finger" | "flat" | "glass" | "flake", Program>;
  let targets: Record<"scene" | "env" | "blurA" | "blurB" | "water" | "beads" | "finger", Target>;
  let batches: Record<"lights" | "drops" | "beads" | "trails" | "paths" | "finger" | "flakes", Batch>;
  let noise: WebGLTexture;
  let screen: WebGLVertexArrayObject;
  let corners: WebGLBuffer;
  let deep = false;

  /* ----- GL helpers ----- */

  function program(vs: string, fs: string): Program {
    const handle = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(handle, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(handle)?.map((s) => gl.getShaderInfoLog(s)).join("\n");
      throw new Error(`Shader failed: ${gl.getProgramInfoLog(handle)}\n${logs}`);
    }
    const at: Program["at"] = {};
    const total = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < total; i++) {
      const name = gl.getActiveUniform(handle, i)!.name;
      at[name] = gl.getUniformLocation(handle, name);
    }
    return { handle, at };
  }

  function target(w: number, h: number, half: boolean, mipmaps = false): Target {
    const texture = gl.createTexture()!;
    const buffer = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, buffer, width: w, height: h };
  }

  function drop(t?: Target) {
    if (!t) return;
    gl.deleteTexture(t.texture);
    gl.deleteFramebuffer(t.buffer);
  }

  function batch(capacity: number): Batch {
    const vao = gl.createVertexArray()!;
    const buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, capacity * STRIDE * 4, gl.DYNAMIC_DRAW);
    for (const slot of [1, 2]) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, STRIDE * 4, (slot - 1) * 16);
      gl.vertexAttribDivisor(slot, 1);
    }
    gl.bindVertexArray(null);
    return { vao, buffer, data: new Float32Array(capacity * STRIDE), count: 0 };
  }

  function push(b: Batch, ...v: [number, number, number, number, number, number, number, number]) {
    if ((b.count + 1) * STRIDE > b.data.length) return;
    b.data.set(v, b.count++ * STRIDE);
  }

  function flush(b: Batch) {
    if (b.count) {
      gl.bindVertexArray(b.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data, 0, b.count * STRIDE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    }
    b.count = 0;
  }

  function into(t: Target | null) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.buffer : null);
    gl.viewport(0, 0, t ? t.width : canvas.width, t ? t.height : canvas.height);
  }

  function use(p: Program, textures: Record<string, WebGLTexture> = {}) {
    gl.useProgram(p.handle);
    let unit = 0;
    for (const name in textures) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures[name]);
      gl.uniform1i(p.at[name], unit++);
    }
  }

  function fill() {
    gl.bindVertexArray(screen);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* ----- Set-up ----- */

  function makeNoise() {
    // Tileable value noise: red is broad, green and blue finer, alpha is grain.
    const size = 256;
    const pixels = new Uint8Array(size * size * 4);
    const octave = (cells: number) => {
      const grid = Float32Array.from({ length: cells * cells }, () => Math.random());
      return (x: number, y: number) => {
        const u = (x / size) * cells;
        const v = (y / size) * cells;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const a = ease(u - i);
        const b = ease(v - j);
        const at = (p: number, q: number) => grid[(q % cells) * cells + (p % cells)];
        return (
          (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
        );
      };
    };
    const layers = [[4, 8, 16, 32], [16, 32, 64], [16, 32, 64]].map((cells) => cells.map(octave));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = (y * size + x) * 4;
        layers.forEach((octaves, channel) => {
          let sum = 0;
          let weight = 0;
          octaves.forEach((f, k) => {
            const w = 1 / (1 << k);
            sum += f(x, y) * w;
            weight += w;
          });
          pixels[o + channel] = Math.max(0, Math.min(255, ((sum / weight - 0.5) * 1.5 + 0.5) * 255));
        });
        pixels[o + 3] = Math.random() * 255;
      }
    }
    noise = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, noise);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }

  /** Half-float targets keep lights brighter than white; 8 bits is the fallback. */
  function supportsHalfFloat() {
    if (!gl.getExtension("EXT_color_buffer_half_float") && !gl.getExtension("EXT_color_buffer_float")) return false;
    while (gl.getError() !== gl.NO_ERROR);
    const probe = target(8, 8, true, true);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.generateMipmap(gl.TEXTURE_2D);
    const clean = gl.getError() === gl.NO_ERROR;
    drop(probe);
    return complete && clean;
  }

  function build() {
    corners = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    screen = gl.createVertexArray()!;
    gl.bindVertexArray(screen);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    programs = {
      road: program(glsl.FULLSCREEN_VS, glsl.ROAD_FS),
      light: program(glsl.LIGHT_VS, glsl.LIGHT_FS),
      blur: program(glsl.FULLSCREEN_VS, glsl.BLUR_FS),
      drop: program(glsl.DROP_VS, glsl.DROP_FS),
      finger: program(glsl.DROP_VS, glsl.FINGER_FS),
      flat: program(glsl.FULLSCREEN_VS, glsl.FLAT_FS),
      glass: program(glsl.FULLSCREEN_VS, glsl.GLASS_FS),
      flake: program(glsl.FLAKE_VS, glsl.FLAKE_FS),
    };
    batches = {
      lights: batch(MAX_LIGHTS),
      drops: batch(640),
      beads: batch(5200),
      trails: batch(640),
      paths: batch(640),
      finger: batch(900),
      flakes: batch(24),
    };
    makeNoise();
    deep = supportsHalfFloat();
    width = 0;
    ready = true;
    resize();
  }

  function resize() {
    if (!ready) return;
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO) * quality;
    const pw = Math.round(w * ratio);
    const ph = Math.round(h * ratio);
    if (w === width && h === height && pw === canvas.width) return;
    const sameView = w === width && h === height;
    const old = targets;
    width = w;
    height = h;
    canvas.width = pw;
    canvas.height = ph;

    const sw = Math.round(w * 0.66);
    const sh = Math.round(h * 0.66);
    const bw = Math.max(8, Math.round(w / 6));
    const bh = Math.max(8, Math.round(h / 6));
    targets = {
      scene: target(sw, sh, deep),
      env: target(ENV_SIZE, ENV_SIZE, deep, true),
      blurA: target(bw, bh, deep),
      blurB: target(bw, bh, deep),
      water: target(pw, ph, false),
      beads: target(pw, ph, false),
      finger: target(Math.round(w), Math.round(h), false),
    };
    if (sameView && old) {
      // Only the resolution changed: keep what is already on the glass.
      for (const name of ["beads", "finger"] as const) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old[name].buffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets[name].buffer);
        gl.blitFramebuffer(
          0, 0, old[name].width, old[name].height,
          0, 0, targets[name].width, targets[name].height,
          gl.COLOR_BUFFER_BIT, gl.LINEAR,
        );
      }
    } else {
      rain.resize(w, h);
      rain.seed();
      scatterBeads(Math.min(5000, (w * h) / 75));
      trickles = [];
      flakes = [];
      if (!playing) retrace(1);
    }
    if (old) Object.values(old).forEach(drop);
    wake();
  }

  /* ----- Things on the glass ----- */

  function scatterBeads(amount: number) {
    into(targets.beads);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    use(programs.drop);
    gl.uniform2f(programs.drop.at.uSize, width, height);
    const b = batches.beads;
    for (let i = 0; i < amount; i++) {
      const r = 0.55 + Math.pow(Math.random(), 2.4) * 1.5;
      push(b, Math.random() * width, Math.random() * height, r, 1, Math.random() * 6, Math.random(), 1, 0);
    }
    flush(b);
  }

  /** Draws the play symbol again, from the given share of the stroke. */
  function retrace(from: number) {
    traced = 0;
    trickled = false;
    stampSymbol(Math.floor(symbol.length * from));
  }

  function stampSymbol(until: number) {
    const b = batches.finger;
    for (; traced < Math.min(until, symbol.length); traced++) {
      const [x, y] = symbol[traced];
      const r = 5.6 + Math.sin(traced * 0.7) * 0.35;
      push(b, width / 2 + x, height / 2 + y, r, 1, 0, 0, 1, 0);
    }
  }

  function addTrickle(x: number, y: number, r: number, distance: number, speed: number) {
    if (trickles.length < 14) trickles.push({ x, y, r, speed, left: distance, seed: Math.random() * 9 });
  }

  function stepTrickles(dt: number) {
    for (const p of trickles) {
      const pace = 0.35 + 0.65 * Math.max(0, Math.sin(p.y * 0.11 + p.seed) * 0.6 + 0.5);
      const move = p.speed * pace * dt;
      p.y += move;
      p.x += Math.sin(p.y * 0.06 + p.seed) * move * 0.12;
      p.left -= move;
      push(batches.finger, p.x, p.y, p.r * 0.95, 1, 0, 0, 0.9, 0);
    }
    trickles = trickles.filter((p) => p.left > 0 && p.y < height + 10);
  }

  function stepFlakes(dt: number, energy: number) {
    flakeDebt += dt * (0.16 + 0.42 * (1 - energy)) * open;
    if (flakeDebt > 1 && flakes.length < 9) {
      flakeDebt = Math.random() * 0.4;
      flakes.push({
        x: width * (0.06 + Math.random() * 0.88),
        y: height * (0.08 + Math.random() * 0.7),
        r: 5.5 + Math.random() * 4.5,
        turn: Math.random() * 6.28,
        seed: Math.random(),
        age: 0,
        life: 3.2 + Math.random() * 3.4,
      });
    }
    for (const p of flakes) {
      p.age += dt;
      const melt = Math.max(0, (p.age / p.life - 0.45) / 0.55);
      p.y += dt * melt * 2.5;
      if (p.age >= p.life) rain.add(p.x, p.y, p.r * 0.38).age = 0.1;
    }
    flakes = flakes.filter((p) => p.age < p.life);
  }

  /* ----- Drawing ----- */

  function drawRoad(to: Target, focal: number, aspect: number, horizon: number, size: number, shine: number, lights: number, travel: number) {
    into(to);
    gl.disable(gl.BLEND);
    use(programs.road, { uNoise: noise });
    const r = programs.road.at;
    gl.uniform4f(r.uCam, focal, aspect, horizon, size);
    gl.uniform2f(r.uYaw, YAW_COS, YAW_SIN);
    gl.uniform1f(r.uTravel, travel);
    gl.uniform1f(r.uWash, wash);
    gl.uniform1f(r.uGlow, 0.72 + 0.42 * energyAt(time));
    fill();

    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    use(programs.light);
    const l = programs.light.at;
    gl.uniform4f(l.uCam, focal, aspect, horizon, size);
    gl.uniform2f(l.uYaw, YAW_COS, YAW_SIN);
    gl.uniform1f(l.uTravel, travel);
    gl.uniform1f(l.uShine, shine);
    gl.bindVertexArray(batches.lights.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lights);
  }

  function render(dt: number) {
    const energy = energyAt(time);
    const lull = isLit(time) ? 0 : 1;
    const moving = playing || open > 0;

    const frame = road.update(time);
    wash += (frame.wash - wash) * Math.min(1, dt * 14 + (moving ? 0 : 1));
    const travel = road.travel(time);

    gl.bindBuffer(gl.ARRAY_BUFFER, batches.lights.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, road.data, 0, frame.count * LIGHT_STRIDE);
    const wide = width > height;
    drawRoad(targets.scene, wide ? 1.7 : 2.1, width / height, wide ? -0.16 : -0.12, 1, 1, frame.count, travel);
    drawRoad(targets.env, 0.82, 1, 0, 0.62, 0.3, frame.count, travel);
    gl.bindTexture(gl.TEXTURE_2D, targets.env.texture);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.disable(gl.BLEND);
    let source = targets.scene;
    for (let i = 0; i < 6; i++) {
      const to = i % 2 ? targets.blurB : targets.blurA;
      into(to);
      use(programs.blur, { uSource: source.texture });
      const spread = i < 2 ? 1 : i < 4 ? 1.7 : 2.6;
      gl.uniform2f(programs.blur.at.uStep, i % 2 ? 0 : spread / to.width, i % 2 ? spread / to.height : 0);
      fill();
      source = to;
    }

    // Water. Until the music starts the drops hold still under the mist.
    if (moving && dt > 0) {
      const amount = (0.35 + 0.65 * energy) * (1 - 0.35 * lull);
      rain.step(dt, amount, frame.gust);
      stepFlakes(dt, energy);
      mistDebt += dt * 110 * amount * ((width * height) / 330000);
      const fresh = Math.floor(mistDebt);
      mistDebt -= fresh;
      if (fresh) scatterBeads(fresh);
    }

    const { drops, trails, paths, finger } = batches;
    for (const d of rain.drops) {
      const pop = Math.min(1, d.age / 0.12);
      push(drops, d.x, d.y, d.r * (0.55 + 0.45 * pop), d.stretch, d.lean, d.seed, pop, 0);
      if (d.sliding) push(trails, d.x, d.y, d.r * 0.98, d.stretch, d.lean, d.seed, 1, 0);
      if (d.sliding) push(paths, d.x, d.y - d.r * 0.5, d.r * 0.86, 1, d.lean, 0, 1, 0);
    }
    for (const p of trickles) push(drops, p.x, p.y, p.r, 1.18, 0, 0.3, 1, 0);

    use(programs.drop);
    gl.uniform2f(programs.drop.at.uSize, width, height);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    into(targets.beads);
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    flush(trails);
    into(targets.water);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    flush(drops);

    // Marks on the glass: finger strokes in red, paths of running drops in
    // green. Mist and spray slowly close over both.
    into(targets.finger);
    if (playing || open > 0) {
      evaporation += dt * (playing ? 15 : 90);
      const steps = Math.floor(evaporation);
      if (steps > 0) {
        evaporation -= steps;
        use(programs.flat);
        gl.uniform4f(programs.flat.at.uColor, steps / 255, (steps * 3) / 255, 0, 0);
        gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
        gl.blendFunc(gl.ONE, gl.ONE);
        fill();
      }
    }
    use(programs.finger);
    gl.uniform2f(programs.finger.at.uSize, width, height);
    gl.blendEquation(gl.MAX);
    gl.colorMask(true, false, false, false);
    flush(finger);
    gl.colorMask(false, true, false, false);
    flush(paths);
    gl.colorMask(true, true, true, true);
    gl.blendEquation(gl.FUNC_ADD);

    into(null);
    gl.disable(gl.BLEND);
    use(programs.glass, {
      uScene: targets.scene.texture,
      uBlur: source.texture,
      uEnv: targets.env.texture,
      uWater: targets.water.texture,
      uBeads: targets.beads.texture,
      uFinger: targets.finger.texture,
      uNoise: noise,
    });
    const g = programs.glass.at;
    const closing = Math.max(0, Math.min(1, (time - (DURATION - 7)) / 7));
    gl.uniform2f(g.uSize, width, height);
    gl.uniform2f(g.uTap, tap.x, 1 - tap.y);
    gl.uniform1f(g.uOpen, ease(open));
    gl.uniform1f(g.uMist, 0.1 + 0.06 * lull + 0.3 * closing * closing + 0.42 * ease(breath));
    gl.uniform1f(g.uWash, wash);
    gl.uniform1f(g.uTime, time);
    gl.uniform1f(g.uPixel, canvas.width / width);
    fill();

    if (flakes.length) {
      for (const p of flakes) {
        const melt = Math.max(0, (p.age / p.life - 0.45) / 0.55);
        const alpha = Math.min(1, p.age / 0.18) * (1 - melt * melt) * 0.66 * open;
        push(batches.flakes, p.x, p.y, p.r, 0, p.turn, p.seed, alpha, melt);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      use(programs.flake);
      gl.uniform2f(programs.flake.at.uSize, width, height);
      gl.uniform3f(programs.flake.at.uLight, 0.62 + 0.36 * wash, 0.68 + 0.16 * wash, 0.78 - 0.1 * wash);
      flush(batches.flakes);
    }
  }

  /* ----- Clock ----- */

  let elapsed = 0;
  let sampled = 0;
  let paceBefore = 0;
  let settled = false;

  /** Trades resolution for smoothness on phones that cannot keep up. */
  function watchPace(delta: number) {
    if (settled || !playing || delta <= 0 || delta > 0.2) return;
    elapsed += delta;
    if (++sampled < 90) return;
    const pace = elapsed / sampled;
    elapsed = sampled = 0;
    if (paceBefore && pace > paceBefore * 0.88) {
      // Fewer pixels changed nothing: the browser itself is capping the frame
      // rate (Low Power Mode does), so give the resolution back.
      quality = 1;
      settled = true;
      resize();
    } else if (pace > 0.021 && quality > 0.55) {
      paceBefore = pace;
      quality *= 0.72;
      resize();
    } else {
      paceBefore = 0;
    }
  }

  function tick(now: number) {
    request = 0;
    if (!ready) return;
    const delta = last ? (now - last) / 1000 : 0;
    last = now;
    const dt = Math.min(delta, 0.05);
    watchPace(delta);

    if (playing || open > 0) {
      time += dt;
      if (playing) {
        // Follow the song by speeding up or slowing down. Jumping is a last
        // resort, more so backwards: if the audio stalls, the car just slows.
        const off = songTime() - time;
        if (off > 1.5 || off < -6) time = songTime();
        else time += Math.max(-dt * 0.5, Math.min(dt * 0.5, off));
      }
    }

    const before = open;
    open = approach(open, playing ? 1 : 0, dt / (playing ? 5.5 : 3.2));
    if (!playing && before > 0 && open === 0) retrace(0);

    if (!playing && open === 0) {
      if (traced < symbol.length) stampSymbol(traced + Math.max(1, Math.round(dt * 130)));
      else if (!trickled) {
        trickled = true;
        const x = width / 2;
        const y = height / 2;
        addTrickle(x - 27, y + 46, 2.3, 58, 15);
        addTrickle(x + 13, y + 52, 2.7, 92, 19);
        addTrickle(x - 11, y + 24, 1.8, 15, 9);
      }
    }

    // A hand near the pane mists it a little, so what it draws can be seen.
    touched = fingers.size ? 5 : Math.max(0, touched - dt);
    breath = approach(breath, touched > 0 ? 1 : 0, dt / (touched > 0 ? 1.4 : 6));

    stepTrickles(dt);
    render(dt);
    awake = Math.max(0, awake - dt);

    const busy =
      playing || open > 0 || traced < symbol.length || trickles.length > 0 || fingers.size > 0 || awake > 0;
    if (busy) request = requestAnimationFrame(tick);
    else last = 0;
  }

  function wake() {
    awake = 0.2;
    if (!request && ready) request = requestAnimationFrame(tick);
  }

  /* ----- Life cycle ----- */

  const onLost = (event: Event) => {
    event.preventDefault();
    ready = false;
    cancelAnimationFrame(request);
    request = 0;
  };
  const onRestored = () => {
    targets = undefined as unknown as typeof targets;
    build();
  };

  try {
    build();
  } catch (error) {
    console.error(error);
    return null;
  }

  // First visit: the symbol is traced in front of the viewer.
  into(targets!.finger);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  batches!.finger.count = 0;
  traced = 0;

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  wake();

  return {
    start(at) {
      if (open === 0) {
        tap = at;
        time = songTime();
      }
      playing = true;
      last = 0;
      wake();
    },
    stop() {
      playing = false;
      wake();
    },
    wipe(x, y, pointer, begin) {
      if (!ready) return;
      const from = fingers.get(pointer);
      if (!begin && !from) return;
      const start = begin || !from ? { x, y, length: 0 } : from;
      const length = Math.hypot(x - start.x, y - start.y);
      const steps = Math.min(80, Math.max(1, Math.ceil(length / 4)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        push(batches.finger, start.x + (x - start.x) * t, start.y + (y - start.y) * t, FINGER_RADIUS * 0.8, 1, 0, 0, 1, 0);
      }
      fingers.set(pointer, { x, y, length: start.length + length });
      wake();
    },
    lift(pointer) {
      const end = fingers.get(pointer);
      fingers.delete(pointer);
      // Water gathered by the fingertip runs down from where it left the glass.
      if (end && end.length > 24) addTrickle(end.x, end.y + FINGER_RADIUS * 0.8, 2.6, 40 + Math.random() * 90, 26);
    },
    dispose() {
      ready = false;
      cancelAnimationFrame(request);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      // The context itself is left alone: React may mount the same canvas twice.
      if (targets) Object.values(targets).forEach(drop);
      Object.values(programs).forEach((p) => gl.deleteProgram(p.handle));
      for (const b of Object.values(batches)) {
        gl.deleteVertexArray(b.vao);
        gl.deleteBuffer(b.buffer);
      }
      gl.deleteTexture(noise);
      gl.deleteVertexArray(screen);
      gl.deleteBuffer(corners);
    },
  };
}
