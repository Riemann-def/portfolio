/* Colours are authored in linear light; only the final pass encodes them. */

export const FULLSCREEN_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
out vec2 vUv;
void main() {
  vUv = aCorner * 0.5 + 0.5;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}`;

/* ---------- The road, out of focus ---------- */

// uCam: focal length, aspect ratio, horizon height, light size.
export const ROAD_FS = `#version 300 es
precision highp float;
uniform vec4 uCam;
uniform vec2 uYaw;
uniform float uTravel, uWash, uGlow;
uniform sampler2D uNoise;
in vec2 vUv;
out vec4 outColor;

float line(float l, float at, float w) {
  float d = (l - at) / w;
  return exp(-d * d) * 0.1 / w;
}

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uCam.y, 1.0);
  float X = p.x / uCam.x;
  float Y = (p.y - uCam.z) / uCam.x;
  float bearing = atan(X);

  // Sky, lit from below by towns that come and go along the way.
  float up = max(Y, 0.0);
  float town = 0.35 + 0.65 * texture(uNoise, vec2(bearing * 0.11 + uTravel * 0.00016, 0.37)).r;
  float cloud = texture(uNoise, vec2(bearing * 0.34 + uTravel * 0.00004, up * 0.9 + 0.1)).r;
  vec3 sky = mix(vec3(0.021, 0.024, 0.043), vec3(0.0034, 0.0058, 0.0155), smoothstep(0.0, 0.45, up));
  sky += vec3(0.17, 0.066, 0.034) * exp(-up * 8.5) * town * uGlow;
  sky += vec3(0.05, 0.024, 0.021) * exp(-up * 3.0) * cloud * cloud * town * uGlow;

  // Hills.
  float far = 0.02 + 0.085 * texture(uNoise, vec2(bearing * 0.21 + uTravel * 0.00007, 0.71)).r;
  float close = -0.004 + 0.045 * texture(uNoise, vec2(bearing * 0.33 + uTravel * 0.0003, 0.13)).r;
  vec3 c = mix(vec3(0.012, 0.0105, 0.0135) + sky * 0.22, sky, smoothstep(-0.008, 0.008, Y - far));
  c = mix(vec3(0.0042, 0.0043, 0.0058), c, smoothstep(-0.006, 0.006, Y - close));

  // Wet asphalt.
  float below = smoothstep(0.002, -0.006, Y);
  if (below > 0.0) {
    float z = 1.2 / max(-Y, 0.004);
    float side = X * z;
    float f = z * uYaw.x + side * uYaw.y;
    float l = z * uYaw.y - side * uYaw.x;
    vec3 road = vec3(0.0046, 0.0050, 0.0074);
    road += vec3(0.075, 0.032, 0.019) * exp(Y * 9.0) * town * uGlow;
    road += vec3(0.05, 0.021, 0.006) * uWash * exp(Y * 2.6);
    float w = 0.12 + z * 0.022;
    float dash = 0.5 + 0.5 * sin((f + uTravel) * 0.5236);
    vec3 paint = vec3(0.045, 0.043, 0.042) * (0.5 + 1.6 * uWash);
    road += paint * line(l, 2.15, w) * smoothstep(0.35, 0.8, dash);
    road += paint * line(l, 6.9, w) * 0.8;
    c = mix(c, road, below * smoothstep(-9.0, -6.0, l));
  }

  // Crash barrier along the central reservation.
  float den = uYaw.y - X * uYaw.x;
  if (den > 0.03) {
    float f = 8.4 * (X * uYaw.y + uYaw.x) / den;
    float z = f * uYaw.x + 8.4 * uYaw.y;
    float u = Y * z + 1.2;
    float soft = 0.09 + z * 0.012;
    float rail = smoothstep(0.42 - soft, 0.42 + soft, u) * smoothstep(0.78 + soft, 0.78 - soft, u);
    float sheen = 0.75 + 0.25 * sin((f + uTravel) * 0.52);
    vec3 metal = vec3(0.013, 0.013, 0.017) + vec3(0.085, 0.038, 0.012) * uWash * sheen;
    c = mix(c, metal, rail * 0.8 * smoothstep(120.0, 40.0, z));
  }
  outColor = vec4(c, 1.0);
}`;

export const LIGHT_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aPlace;
layout(location=2) in vec4 aColor;
uniform vec4 uCam;
uniform vec2 uYaw;
uniform float uShine;
out vec2 vP;
out vec3 vColor;
out vec2 vEye;
flat out float vKind;
void main() {
  float z = aPlace.x * uYaw.x + aPlace.y * uYaw.y;
  float side = aPlace.x * uYaw.y - aPlace.y * uYaw.x;
  float k = uCam.x / max(z, 0.5);
  vec2 centre = vec2(side * k, (aPlace.z - 1.2) * k + uCam.z);
  float r = aPlace.w * uCam.w;
  vec2 size = vec2(r);
  if (aColor.a > 0.5 && aColor.a < 1.5) {
    float foot = -1.2 * k + uCam.z;
    float mirror = -(aPlace.z + 1.2) * k + uCam.z;
    centre.y = mix(foot, mirror, 0.7);
    size = vec2(r * 1.05, (foot - mirror) * 0.75 + r * 1.9);
  }
  vP = aCorner;
  vEye = centre / vec2(uCam.y, 1.0);
  vColor = aColor.rgb * (aColor.a > 0.5 && aColor.a < 1.5 ? uShine : 1.0);
  vKind = aColor.a;
  gl_Position = vec4((centre + aCorner * size) / vec2(uCam.y, 1.0), 0.0, 1.0);
}`;

export const LIGHT_FS = `#version 300 es
precision highp float;
in vec2 vP;
in vec3 vColor;
in vec2 vEye;
flat in float vKind;
uniform float uTravel;
out vec4 outColor;
void main() {
  float d = length(vP);
  float a;
  if (vKind < 0.5) {
    // Bokeh disc: slightly brighter rim, clipped to a lens shape off-axis.
    float edge = max(fwidth(d) * 1.3, 0.05);
    float cat = length(vP + vEye * 0.34);
    a = smoothstep(1.0, 1.0 - edge * 2.0, d) * smoothstep(1.14, 1.14 - edge * 3.0, cat);
    a *= 0.72 + 0.42 * smoothstep(0.45, 0.93, d);
  } else if (vKind < 1.5) {
    float ripple = 0.78 + 0.22 * sin(vP.y * 17.0 + uTravel * 0.9 + sin(vP.x * 3.0) * 1.3);
    a = exp(-vP.x * vP.x * 3.2) * exp(-vP.y * vP.y * 2.6) * ripple * smoothstep(1.0, 0.7, abs(vP.x)) * smoothstep(1.0, 0.7, abs(vP.y));
  } else {
    a = max(0.0, 1.0 - d);
    a *= a;
  }
  outColor = vec4(vColor * a, 1.0);
}`;

export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform vec2 uStep;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uSource, vUv).rgb * 0.227027;
  c += (texture(uSource, vUv + uStep * 1.384615).rgb + texture(uSource, vUv - uStep * 1.384615).rgb) * 0.316216;
  c += (texture(uSource, vUv + uStep * 3.230769).rgb + texture(uSource, vUv - uStep * 3.230769).rgb) * 0.070270;
  outColor = vec4(c, 1.0);
}`;

/* ---------- Water: normals in RG, coverage in A, premultiplied ---------- */

// aPlace: x, y, radius, stretch. aExtra: lean, seed, strength.
export const DROP_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aPlace;
layout(location=2) in vec4 aExtra;
uniform vec2 uSize;
out vec2 vP;
flat out vec4 vShape;
flat out vec2 vAxis;
void main() {
  float tail = 2.0 * aPlace.w - 1.0;
  vec2 p = vec2(aCorner.x * 1.12, mix(-1.12, tail * 1.12, aCorner.y * 0.5 + 0.5));
  vec2 axis = vec2(sin(aExtra.x), cos(aExtra.x));
  vec2 q = vec2(axis.y, -axis.x) * p.x + axis * p.y;
  vec2 at = vec2(aPlace.x, uSize.y - aPlace.y) + q * aPlace.z * 1.24;
  vP = p;
  vShape = vec4(tail, aPlace.w, aExtra.y, aExtra.z);
  vAxis = axis;
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

export const DROP_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec4 vShape;
flat in vec2 vAxis;
out vec4 outColor;
void main() {
  float t = clamp(vP.y / vShape.x, 0.0, 1.0);
  float taper = 1.0 - 0.42 * t * t * min(1.0, (vShape.y - 1.0) * 2.4);
  vec2 m = vec2(vP.x / taper, vP.y > 0.0 ? vP.y / vShape.x : vP.y);
  float a = atan(m.y, m.x);
  float d = length(m) * (1.0 + 0.085 * sin(a * 2.0 + vShape.z * 6.28) + 0.06 * sin(a * 3.0 + vShape.z * 17.0) + 0.03 * sin(a * 5.0 + vShape.z * 41.0));
  if (d > 1.0) discard;
  float cover = min(1.0, (1.0 - d * d) * 1.15) * vShape.w;
  vec2 n = m * 1.16;
  n = vec2(vAxis.y, -vAxis.x) * n.x + vAxis * n.y;
  outColor = vec4((clamp(n, -1.0, 1.0) * 0.5 + 0.5) * cover, 0.0, cover);
}`;

/* ---------- A fingertip on the misted glass ---------- */

export const FINGER_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec4 vShape;
flat in vec2 vAxis;
out vec4 outColor;
void main() {
  // The colour mask decides which channel this lands in.
  outColor = vec4(smoothstep(1.0, 0.62, length(vP)) * vShape.w);
}`;

export const FLAT_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

/* ---------- The glass ---------- */

export const GLASS_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene, uBlur, uEnv, uWater, uBeads, uFinger, uNoise;
uniform vec2 uSize, uTap;
uniform float uOpen, uMist, uWash, uTime, uPixel;
in vec2 vUv;
out vec4 outColor;

const vec3 SODIUM = vec3(1.0, 0.47, 0.15);

// A drop is a tiny wide-angle lens: it holds the whole road, upside down.
vec3 throughDrop(vec2 n, vec3 around) {
  float m = min(length(n), 1.0);
  vec2 at = 0.5 - n * (0.30 + 0.17 * m * m) + (vUv - 0.5) * vec2(0.16, 0.10);
  vec3 c = texture(uEnv, at).rgb * 1.9;
  float rim = smoothstep(0.5, 1.0, m);
  c *= 1.0 - 0.72 * rim;
  c += around * (0.2 + 0.75 * rim * smoothstep(0.1, -0.9, n.y));
  float glint = smoothstep(0.34, 0.0, length(n - vec2(0.34, 0.52)));
  c += (vec3(0.03, 0.036, 0.05) + SODIUM * uWash * 0.55) * glint;
  return c;
}

vec4 surface(sampler2D map, float at, vec2 uv) {
  vec4 s = texture(map, uv);
  float aa = max(fwidth(s.a) * 0.9, 0.02);
  return vec4(s.a > 0.01 ? s.rg / s.a * 2.0 - 1.0 : vec2(0.0), smoothstep(at - aa, at + aa, s.a), s.a);
}

float windowEdge(vec2 q) {
  // Rounded pane whose lower edge rises gently towards the front of the car.
  float w = uSize.x, h = uSize.y;
  float m = min(w, h);
  float sill = h * 0.052 + (q.x / w) * m * 0.035;
  vec2 lo = vec2(-m * 0.055, sill), hi = vec2(w + m * 0.055, h + m * 0.035);
  float r = m * 0.2;
  vec2 d = abs(q - (lo + hi) * 0.5) - (hi - lo) * 0.5 + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

vec3 film(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Half per-channel, half hue-preserving, so amber lamps do not turn yellow.
vec3 develop(vec3 c) {
  float peak = max(max(c.r, c.g), max(c.b, 1e-4));
  return mix(film(c), c / peak * film(vec3(peak)), 0.62);
}

void main() {
  vec2 q = vUv * uSize;
  vec4 cloudy = texture(uNoise, q / 760.0 + 0.13);
  vec4 grain = texture(uNoise, q / 256.0 * uPixel);

  vec3 around = texture(uBlur, vUv).rgb;
  vec4 water = surface(uWater, 0.36, vUv);
  vec4 beads = surface(uBeads, 0.42, vUv);

  // The bare pane is wet too: it bends the lights very slightly.
  vec2 marks = texture(uFinger, vUv).rg;
  vec2 bend = (cloudy.gb - 0.5) * 0.007;
  bend -= clamp(vec2(dFdx(marks.g), dFdy(marks.g)) * uPixel * 0.09, -0.02, 0.02);
  vec3 c = texture(uScene, vUv + bend).rgb;
  // Fine spray hazes the outside, except where a drop has just run through.
  c = mix(c, around * 1.06, 0.24 * (1.0 - marks.g * 0.9));
  c += around * 0.07;
  vec3 dry = c;
  float shade = texture(uWater, vUv + vec2(0.0, 2.6) / uSize).a;
  c *= 1.0 - 0.32 * smoothstep(0.15, 0.6, shade);
  c = mix(c, throughDrop(beads.xy, around), beads.z * 0.9);
  c = mix(c, throughDrop(water.xy, around), water.z);

  // Condensation on the inside: it draws back from the fingertip outwards.
  float reach = length((vUv - uTap) * uSize) / length(uSize);
  float front = uOpen * 2.0 - 0.24 - reach + (cloudy.r - 0.5) * 0.5;
  float cleared = smoothstep(0.0, 0.42, front);
  float edge = windowEdge(q);
  float corner = smoothstep(-0.30, 0.02, edge / min(uSize.x, uSize.y));
  float lingering = uMist * (0.45 + 0.9 * cloudy.r) + corner * corner * 0.5 * (0.4 + cloudy.g);
  float finger = marks.r;
  float mist = clamp(mix(1.0, lingering, cleared), 0.0, 1.0) * (1.0 - finger);

  vec2 mid = (vUv - vec2(0.5, 0.52)) * vec2(1.0, 0.86);
  float lamp = exp(-dot(mid, mid) * 5.5);
  vec3 breath = vec3(0.104, 0.090, 0.083) * (0.16 + lamp) * mix(1.0, 0.4, cleared) + SODIUM * uWash * 0.05;
  vec3 misted = around * 0.92 + breath * (0.82 + 0.36 * cloudy.r);
  misted *= 1.0 + (grain.a - 0.5) * 0.17;
  float seen = dot(c - dry, vec3(0.3, 0.5, 0.2));
  misted += clamp(seen, -0.04, 0.03) * 0.3;
  // On a closed pane the strokes read darker, like wet glass at night.
  c *= 1.0 - 0.5 * finger * (1.0 - cleared);
  c = mix(c, misted, mist * 0.96);
  // Water pushed to the sides of a finger stroke catches the light.
  float ridge = finger * (1.0 - finger) * 4.0 * clamp(mix(1.0, lingering, cleared), 0.0, 1.0);
  c += (around * 0.5 + breath * 0.35) * ridge * 0.5;

  // Rubber seal and door, barely there until a lamp goes by.
  float inside = smoothstep(0.7, -0.7, edge);
  c *= 1.0 - 0.6 * smoothstep(-0.17, 0.0, edge / min(uSize.x, uSize.y));
  float lip = exp(-pow((edge - 3.2) / 1.5, 2.0));
  vec3 door = vec3(0.0022, 0.0021, 0.0024) + (around * 0.10 + SODIUM * uWash * 0.05) * lip;
  door += SODIUM * uWash * 0.006 * exp(-edge * 0.05);
  c = mix(door, c, inside);

  c = develop(c * 1.12);
  c = pow(c, vec3(1.0 / 2.2));
  float speck = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
  c += (speck - 0.5) * 0.022;
  outColor = vec4(c, 1.0);
}`;

/* ---------- Snowflakes that land on the pane ---------- */

// aExtra: rotation, seed, opacity, melt.
export const FLAKE_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aPlace;
layout(location=2) in vec4 aExtra;
uniform vec2 uSize;
out vec2 vP;
flat out vec4 vFlake;
void main() {
  float s = sin(aExtra.x), k = cos(aExtra.x);
  vP = mat2(k, s, -s, k) * aCorner;
  vFlake = vec4(aExtra.yzw, aPlace.z);
  vec2 at = vec2(aPlace.x, uSize.y - aPlace.y) + aCorner * aPlace.z;
  gl_Position = vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FLAKE_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec4 vFlake;
uniform vec3 uLight;
out vec4 outColor;
float arm(vec2 p, vec2 a, vec2 b, float w) {
  vec2 d = b - a;
  float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0);
  float x = length(p - a - d * t) / w;
  return exp(-x * x);
}
void main() {
  float melt = vFlake.z;
  float r = length(vP);
  float a = atan(vP.y, vP.x);
  float sector = 1.0471976;
  a = abs(mod(a + sector * 0.5, sector) - sector * 0.5);
  vec2 p = r * vec2(cos(a), sin(a));
  float w = 0.085 + 0.03 * vFlake.x + melt * 0.13;
  float reach = (0.86 - melt * 0.4) * (0.88 + 0.12 * sin(floor((atan(vP.y, vP.x) + sector * 0.5) / sector) * 2.4 + vFlake.x * 30.0));
  float k = arm(p, vec2(0.0), vec2(reach, 0.0), w);
  float fork = 0.40 + 0.14 * vFlake.x;
  k = max(k, arm(p, vec2(fork, 0.0) * reach, vec2(fork + 0.2, 0.22) * reach, w * 0.85));
  k = max(k, arm(p, vec2(fork + 0.27, 0.0) * reach, vec2(fork + 0.4, 0.13) * reach, w * 0.8));
  k = max(k, exp(-r * r * 16.0) * 0.8);
  k = max(k, exp(-r * r * 4.0) * 0.42) * smoothstep(1.0, 0.75, r);
  outColor = vec4(uLight, 1.0) * k * vFlake.y;
}`;
