import { HEAD, NOISE } from './common';

/** The patch of upper atmosphere that is simulated, in km: x to the right, y away from the camera. */
export const MAP = { x: -440, y: -140, size: 880 };
export const MAP_RES = 1024;

/**
 * Where electrons rain down, seen from above. Aurora arcs are thin, long sheets, so this draws a few lines
 * across the map and lets the flow fold them. A hum travels outwards along the sheets as a wave.
 */
export const FOOTPRINT_FS = `${HEAD}${NOISE}
in vec2 uv;
out vec4 o;
uniform float time, activity, surge;
uniform sampler2D hum;      // displacement history, newest at u = 0

vec2 flow(vec2 p) {
  float t = time;
  vec2 w = vec2(0.0);
  w += 58.0 * vec2(snoise(p / 210.0 + vec2(t * .011, 3.1)), snoise(p / 190.0 + vec2(7.7, -t * .013)));
  vec2 q = p + w;
  float m = .75 + .5 * activity;
  w += 31.0 * m * vec2(snoise(q / 64.0 + vec2(-t * .030, 11.0)), snoise(q / 58.0 + vec2(5.0 + t * .034, 2.0)));
  q = p + w;
  w += 8.5 * m * vec2(snoise(q / 21.0 + vec2(t * .10, 19.0)), snoise(q / 19.0 + vec2(31.0, -t * .11)));
  return w;
}
vec3 arc(vec2 q, float base, float slope, float curve, float width, float seed, float k) {
  float s = q.x;
  float delay = abs(s - 20.0 * sin(seed)) / 95.0;                   // the wave runs at 95 km a second
  float h = texture(hum, vec2(delay / 8.0, .5)).r * exp(-delay * .22);
  float f = q.y - base - slope * s - curve * s * s - h * 30.0;
  float g = length(vec2(dFdx(f), dFdy(f))) * ${(MAP_RES / MAP.size).toFixed(5)};
  float d = f / clamp(g, .45, 6.0);
  float t = time;
  // brightness patches drift along the arc; fine striations become the vertical rays
  float env = smoothstep(.34, .92, vnoise(vec2(s / 120.0 - t * .035, seed * 7.0 + t * .02)) * .72 + .33 * vnoise(vec2(s / 37.0 + t * .09, seed * 3.0)));
  float r1 = vnoise(vec2(s / 7.5 + t * .35, seed + t * .16)), r2 = vnoise(vec2(s / 2.6 - t * .5, seed * 2.0 + t * .3));
  float rays = mix(1.0, .25 + 1.75 * r1 * r1 + .75 * r2 * r2 * r1, .62 + .2 * activity);
  float sheet = exp(-d * d / (width * width));
  float glow = exp(-abs(d) / (d > 0.0 ? 26.0 : 9.0));               // soft light on the poleward side
  float tall = .55 + .9 * r1 * env + .35 * activity;
  return k * vec3(sheet * env * rays, glow * env * .035, sheet * env * tall);
}
void main() {
  vec2 p = vec2(${MAP.x.toFixed(1)}, ${MAP.y.toFixed(1)}) + uv * ${MAP.size.toFixed(1)};
  vec2 q = p + flow(p);
  vec3 a = arc(q, 205.0, .16, .00022, 1.5, 1.3, 1.35);
  a += arc(q, 330.0, -.12, -.00010, 2.0, 4.1, 1.3);
  a += arc(q, 560.0, -.03, -.00020, 4.0, 2.9, .8);
  a += arc(q, 70.0, .14, .0004, 1.5, 6.2, .5);
  a += arc(q, -70.0, -.05, .0002, 2.0, 9.4, .8);
  vec2 e = smoothstep(vec2(0.0), vec2(.09), uv) * smoothstep(vec2(1.0), vec2(.91), uv);
  o = vec4(a * e.x * e.y * (.62 + .55 * activity + 1.1 * surge), 1.0);
}`;

/** Ray-marches the sheets from 90 to 330 km up, over a curved Earth, with each gas glowing at its own altitude. */
const MARCH = `
uniform sampler2D map;
uniform float frame;
const float RE = 6371.0;
float range(float h, float s) { return -RE * s + sqrt(RE * RE * s * s + 2.0 * RE * h + h * h); }
vec3 aurora(vec3 d, float jitter, int steps) {
  float s = max(d.z, .004);
  vec2 hd = d.xy;
  vec3 sum = vec3(0.0);
  float inv = 1.0 / float(steps);
  float t0 = range(90.0, s);
  for (int i = 0; i < steps; i++) {
    float u = (float(i) + jitter) * inv, u1 = float(i + 1) * inv;
    float h = 90.0 + 240.0 * pow(u, 1.75);
    float t = range(h, s), t1 = range(90.0 + 240.0 * pow(u1, 1.75), s);
    float ds = t1 - t0; t0 = t1;
    vec2 p = hd * t;
    p.y += (h - 100.0) * .21;                                        // field lines lean 12 degrees
    vec2 m = (p - vec2(${MAP.x.toFixed(1)}, ${MAP.y.toFixed(1)})) / ${MAP.size.toFixed(1)};
    if (m.y > 1.0) break;
    if (m.x < 0.0 || m.x > 1.0 || m.y < 0.0) continue;
    vec2 g = hd * ds * ${(1 / MAP.size).toFixed(8)};
    vec3 e = textureGrad(map, m, g * .7, vec2(-g.y, g.x) * .04).rgb;
    float reach = 15.0 + 26.0 * clamp(e.z / (e.x + .15), 0.0, 1.6);
    float low = smoothstep(95.0, 103.5, h);
    float oxy = low * exp(-max(h - 104.0, 0.0) / reach);             // 557.7 nm, atomic oxygen
    float nit = exp(-pow((h - 98.5) / 3.6, 2.0));                    // N2, the pink lower hem
    float red = smoothstep(135.0, 215.0, h) * exp(-max(h - 215.0, 0.0) / 60.0); // 630 nm, thin air only
    float ion = smoothstep(112.0, 165.0, h) * exp(-max(h - 165.0, 0.0) / 55.0); // N2+, violet
    vec3 c = vec3(.15, 1.0, .235) * oxy * (e.x + e.y * 1.2);
    c += vec3(1.0, .13, .50) * nit * e.x * min(e.x, .9) * .36;
    c += vec3(1.0, .075, .17) * red * (e.z * .075 + e.y * .20);
    c += vec3(.26, .17, 1.0) * ion * (e.z * .085 + e.y * .06);
    sum += c * ds;
  }
  float air = 1.0 / (s + .06);
  return sum * .034 * exp(-vec3(.035, .055, .10) * air);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
`;

/** The visible sky; blended over the previous frames, which hides the grain of the jittered steps. */
export const SKY_FS = `${HEAD}${MARCH}
in vec2 uv;
out vec4 o;
uniform vec2 span;          // half width and height of the view plane
uniform int steps;
uniform float blend;
void main() {
  vec3 d = normalize(vec3((uv.x * 2.0 - 1.0) * span.x, 1.0, uv.y * span.y));
  float j = fract(ign(gl_FragCoord.xy) + frame * .61803399);
  o = vec4(min(aurora(d, j, steps), vec3(60.0)), blend);
}`;

/** The whole sky, tiny: only used to light the snow. u is the compass direction, v the elevation. */
export const DOME_FS = `${HEAD}${MARCH}
in vec2 uv;
out vec4 o;
void main() {
  float az = (uv.x * 2.0 - 1.0) * 3.14159265, el = (.03 + .97 * uv.y) * 1.5707963;
  vec3 d = vec3(sin(az) * cos(el), cos(az) * cos(el), sin(el));
  o = vec4(aurora(d, fract(ign(gl_FragCoord.xy) + frame * .618034), 28), .12);
}`;

/** Sums the dome into the four directions the village was path-traced with: left, front, right, back. */
export const LIGHT_FS = `${HEAD}
out vec4 o;
uniform sampler2D dome;
void main() {
  int k = int(gl_FragCoord.x);
  vec3 sum = vec3(0.0); float ws = 0.0;
  for (int y = 0; y < 12; y++) for (int x = 0; x < 48; x++) {
    float az = ((float(x) + .5) / 24.0 - 1.0) * 3.14159265, el = (.03 + .97 * (float(y) + .5) / 12.0) * 1.5707963;
    float a = k == 0 ? -az : az;
    float w = k == 1 ? max(0.0, 1.0 - abs(az) / 1.1) : k == 3 ? clamp((abs(az) - 1.1) / 1.1, 0.0, 1.0)
      : max(0.0, min(a / 1.1, (2.2 - a) / 1.1));
    w *= cos(el);
    sum += w * texelFetch(dome, ivec2(x, y), 0).rgb; ws += w;
  }
  o = vec4(sum / ws, 1.0);
}`;
