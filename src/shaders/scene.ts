import { HEAD, NOISE } from './common';

export const METEORS = 8;
/** The part of the view plane that the path-traced picture covers. */
export const LAND = { x: 0.9, bottom: -0.304, top: 0.34 };

export const STAR_VS = `#version 300 es
layout(location = 0) in vec4 star;   // direction on the view plane, brightness, colour temperature 0..1
layout(location = 1) in float seed;
uniform vec4 view;                   // centre x, bottom, half width, height
uniform vec2 res;
uniform float time;
out vec3 col;
void main() {
  vec2 p = vec2((star.x - view.x) / view.z, (star.y - view.y) / view.w * 2.0 - 1.0);
  gl_Position = vec4(p, 0.0, 1.0);
  float px = res.y / 1080.0;
  gl_PointSize = clamp((2.2 + 1.5 * sqrt(star.z)) * max(px, .8), 2.0, 14.0);
  float el = star.y / sqrt(1.0 + dot(star.xy, star.xy));
  float tw = 1.0 + (.12 + .45 * exp(-el * 6.0)) * sin(time * (5.0 + 7.0 * fract(seed * 7.3)) + seed * 40.0) * sin(time * 3.1 + seed * 90.0);
  col = mix(mix(vec3(1.0, .72, .48), vec3(1.0, .96, .92), smoothstep(0.0, .5, star.w)), vec3(.68, .80, 1.0), smoothstep(.5, 1.0, star.w));
  col *= star.z * tw * exp(-.10 / (el + .03));
}`;
export const STAR_FS = `${HEAD}
in vec3 col;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  o = vec4(col * exp(-dot(d, d) * 4.5) * 1.15, 0.0);
}`;

/** Puts sky, stars, meteors, village and water together, in linear light. */
export const SCENE_FS = `${HEAD}${NOISE}
in vec2 uv;
out vec4 o;
uniform sampler2D sky, stars, light, left_, front_, right_, back_, lamps, masks;
uniform vec4 view;
uniform vec2 span, res;
uniform float time, ready;
uniform vec4 mA[${METEORS}];         // head x, y, tail x, y on the view plane
uniform vec4 mB[${METEORS}];         // brightness, trail brightness, start x, y

float seg(vec2 p, vec2 a, vec2 b, out float h) {
  vec2 ab = b - a; h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
  return length(p - a - ab * h);
}
vec3 meteors(vec2 p, float soft) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < ${METEORS}; i++) {
    if (mB[i].x + mB[i].y < .001) continue;
    float h, w = .00105 * soft;
    float d = seg(p, mA[i].xy, mA[i].zw, h);
    float body = pow(1.0 - h, 1.8);
    float wd = w * (.42 + .5 * sin(3.1416 * pow(1.0 - h, 2.2)));   // thickest just behind the head
    vec3 tint = mix(vec3(1.0, .97, .90), vec3(.35, 1.0, .72), smoothstep(.04, .5, h));  // magnesium white, then oxygen green
    c += tint * mB[i].x * body * exp(-d * d / (wd * wd)) / soft;
    float hd = length(p - mA[i].xy);
    c += vec3(.85, 1.0, .95) * mB[i].x * (.35 * exp(-hd * hd / (w * w * .8)) + .0012 / (1.0 + hd * hd * 9000.0)) / soft;
    float h2, d2 = seg(p, mA[i].xy, mB[i].zw, h2);                                      // the train that lingers
    c += vec3(.45, 1.0, .75) * mB[i].y * exp(-d2 * d2 / (w * w * 3.0)) * sin(3.1416 * clamp(h2, .02, .98)) * .16 / soft;
  }
  return c;
}
vec3 skyAt(vec2 p) {                 // four taps smooth out what is left of the ray-marching grain
  vec2 q = vec2(p.x / span.x * .5 + .5, p.y / span.y), t = 1.0 / vec2(textureSize(sky, 0));
  return .25 * (texture(sky, q + t * vec2(.5, 1.5)).rgb + texture(sky, q + t * vec2(-1.5, .5)).rgb
              + texture(sky, q + t * vec2(1.5, -.5)).rgb + texture(sky, q + t * vec2(-.5, -1.5)).rgb);
}
vec3 night(vec2 p) {
  float el = max(p.y, 0.0) / sqrt(1.0 + dot(p, p));
  return mix(vec3(.0030, .0048, .0088), vec3(.0060, .0092, .0125), exp(-el * 7.0));
}
vec3 lin(vec3 c) { return c * c; }
void main() {
  vec2 p = vec2(view.x + (uv.x * 2.0 - 1.0) * view.z, view.y + uv.y * view.w);
  vec3 c = vec3(0.0);
  vec2 l = vec2(p.x / ${(LAND.x * 2).toFixed(2)} + .5, (p.y - ${LAND.bottom.toFixed(4)}) / ${(LAND.top - LAND.bottom).toFixed(4)});
  float cover = 0.0, water = 0.0, mirror = 0.0;
  // masks: three greyscale pictures stacked: coverage, water, mirrored sky
  #define MASK(q, k) texture(masks, vec2((q).x, (clamp((q).y, .002, .998) + float(k)) / 3.0)).r
  if (l.y < 1.0) { cover = MASK(l, 2); water = MASK(l, 1); if (l.y > .994) cover = 0.0; }
  if (cover < .999) {
    c = night(p) + skyAt(p) + texture(stars, uv).rgb + meteors(p, 1.0);
    c *= 1.0 - cover;
  }
  if (cover > .001) {
    vec2 q = l, r = vec2(p.x, -p.y);
    if (water > .3) {
      float dist = 5.2 / max(-p.y, .004);
      vec2 w = vec2(p.x * dist, dist);
      float n1 = snoise(w * vec2(.55, .9) + vec2(time * .25, -time * .5)), n2 = snoise(w * vec2(1.7, 2.6) - vec2(time * .4, time * .7));
      float n3 = snoise(w * vec2(.10, .16) + vec2(-time * .06, time * .1));
      float fade = 1.0 / (1.0 + dist * .035);
      vec2 off = vec2(.0010, .0045) * (n1 + .6 * n2) * fade * 1.6;
      vec2 q2 = l + off * vec2(.55, 1.55);
      if (MASK(q2, 1) > .9) q = mix(l, q2, water);
      r += vec2(.10, .55) * (n1 * .012 + n2 * .010 + n3 * .010) * (.4 + fade);
      mirror = MASK(q, 0); mirror *= mirror;
    }
    vec3 a = lin(texture(left_, q).rgb) * texelFetch(light, ivec2(0, 0), 0).rgb + lin(texture(front_, q).rgb) * texelFetch(light, ivec2(1, 0), 0).rgb
           + lin(texture(right_, q).rgb) * texelFetch(light, ivec2(2, 0), 0).rgb + lin(texture(back_, q).rgb) * texelFetch(light, ivec2(3, 0), 0).rgb;
    a += (lin(texture(left_, q).rgb) + lin(texture(front_, q).rgb) + lin(texture(right_, q).rgb) + lin(texture(back_, q).rgb)) * vec3(.0040, .0060, .0100);
    vec3 lm = lin(texture(lamps, q).rgb);
    a = a * 2.6 + lm * 4.0 * .34;
    if (mirror > .0) {
      r.y = max(r.y, .003);
      vec3 s = vec3(0.0); float smear = .012 + .10 * r.y;
      for (int i = -2; i <= 2; i++) s += skyAt(r + vec2(0.0, float(i) * smear * .5)) * (i == 0 ? .3 : abs(i) == 1 ? .22 : .13);
      a += mirror * 1.45 * (s + night(r) + meteors(r, 3.5));
    }
    c += a * cover;
  }
  o = vec4(c * ready, 1.0);
}`;

export const DOWN_FS = `${HEAD}
in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 px;
void main() {
  vec3 c = texture(src, uv).rgb * 4.0;
  c += texture(src, uv + px).rgb + texture(src, uv - px).rgb + texture(src, uv + vec2(px.x, -px.y)).rgb + texture(src, uv + vec2(-px.x, px.y)).rgb;
  o = vec4(min(c / 8.0, vec3(40.0)), 1.0);
}`;
export const UP_FS = `${HEAD}
in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 px; uniform float gain;
void main() {
  vec3 c = vec3(0.0);
  c += (texture(src, uv + vec2(px.x, 0)).rgb + texture(src, uv - vec2(px.x, 0)).rgb + texture(src, uv + vec2(0, px.y)).rgb + texture(src, uv - vec2(0, px.y)).rgb);
  vec2 h = px * .5;
  c += 2.0 * (texture(src, uv + h).rgb + texture(src, uv - h).rgb + texture(src, uv + vec2(h.x, -h.y)).rgb + texture(src, uv + vec2(-h.x, h.y)).rgb);
  o = vec4(c / 12.0 * gain, 1.0);
}`;

/** The camera: lens glow, exposure, film curve, a little sensor noise. */
export const FINISH_FS = `${HEAD}${NOISE}
in vec2 uv; out vec4 o; uniform sampler2D src, bloom; uniform float frame, exposure;
vec3 film(vec3 x) {                  // keeps saturated greens from clipping to neon
  float l = dot(x, vec3(.25, .60, .15));
  x = mix(x, vec3(l), .02 + .34 * smoothstep(.5, 5.0, l));
  return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0.0, 1.0);
}
void main() {
  vec3 c = texture(src, uv).rgb * .90 + texture(bloom, uv).rgb * .10;
  vec2 v = uv - .5; c *= 1.0 - .55 * dot(v, v);
  c = pow(film(c * exposure), vec3(1.0 / 2.2));
  vec2 f = gl_FragCoord.xy + vec2(mod(frame, 61.0) * 37.0, mod(frame, 53.0) * 59.0);
  float n = hash(f) + hash(f + 91.0) - 1.0;
  o = vec4(c + n * (.011 + .010 * (1.0 - c.g)), 1.0);
}`;
