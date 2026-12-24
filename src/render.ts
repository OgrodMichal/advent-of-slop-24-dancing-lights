import { free, picture, Program, target, type Target } from './gl';
import { DOME_FS, FOOTPRINT_FS, LIGHT_FS, MAP_RES, SKY_FS } from './shaders/aurora';
import { DOWN_FS, FINISH_FS, LAND, METEORS, SCENE_FS, STAR_FS, STAR_VS, UP_FS } from './shaders/scene';

const HISTORY = 256;
const HISTORY_SECONDS = 8;
const LAYERS = ['left', 'front', 'right', 'back', 'lamps', 'masks'] as const;

export interface Meteor {
  /** Start and end on the view plane. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  power: number;
  age: number;
  life: number;
}

export interface State {
  time: number;
  dt: number;
  /** Sideways push on the curtains right now, -1 to 1. */
  push: number;
  activity: number;
  surge: number;
  meteors: Meteor[];
}

export class Renderer {
  /** Centre x, bottom, half width and height of what is on screen, on the view plane. */
  view = { x: 0, bottom: LAND.bottom, half: 0.9, height: 1 };
  private gl: WebGL2RenderingContext;
  private p: Record<'foot' | 'sky' | 'dome' | 'light' | 'star' | 'scene' | 'down' | 'up' | 'finish', Program>;
  private map: Target;
  private dome: Target;
  private light: Target;
  private sky?: Target;
  private stars?: Target;
  private scene?: Target;
  private chain: Target[] = [];
  private span = { x: 1, y: 1 };
  private humTex: WebGLTexture;
  private humData = new Float32Array(HISTORY);
  private humClock = 0;
  private starVao: WebGLVertexArrayObject;
  private starCount = 0;
  private land = new Map<string, WebGLTexture>();
  private ready = 0;
  private frame = 0;
  private fresh = 0;
  private quality = 0.6;
  private slow = 0;
  private fast = 0;
  private mA = new Float32Array(METEORS * 4);
  private mB = new Float32Array(METEORS * 4);

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
      throw new Error('This page needs WebGL 2 with floating-point rendering.');
    }
    this.gl = gl;
    const make = (fs: string, vs?: string) => new Program(gl, fs, vs);
    this.p = {
      foot: make(FOOTPRINT_FS), sky: make(SKY_FS), dome: make(DOME_FS), light: make(LIGHT_FS), star: make(STAR_FS, STAR_VS),
      scene: make(SCENE_FS), down: make(DOWN_FS), up: make(UP_FS), finish: make(FINISH_FS),
    };
    Object.values(this.p).forEach((p) => p.check());
    this.map = target(gl, MAP_RES, MAP_RES, true);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      gl.bindTexture(gl.TEXTURE_2D, this.map.tex);
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    this.dome = target(gl, 48, 12);
    this.light = target(gl, 4, 1);

    this.humTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.humTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, HISTORY, 1);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);

    this.starVao = this.makeStars();
  }

  async load(): Promise<void> {
    await Promise.all(LAYERS.map(async (n) => this.land.set(n, await picture(this.gl, `./village/${n}.webp`))));
  }

  /** Stars follow the real proportions: each magnitude fainter has about three times as many. */
  private makeStars(): WebGLVertexArrayObject {
    const { gl } = this;
    let s = 20261224;
    const rnd = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const data: number[] = [];
    const count = 5200;
    for (let i = 0; i < count; i++) {
      // even over the sphere, then projected
      const az = (rnd() - 0.5) * 1.8;
      const sinEl = rnd() * 0.86;
      const y = sinEl / Math.sqrt(1 - sinEl * sinEl) / Math.cos(az);
      const mag = Math.max(-0.3, 6.6 + Math.log10(rnd() + 1e-6) / 0.5);
      const warm = Math.min(1, Math.max(0, 0.62 + (rnd() + rnd() + rnd() - 1.5) * 0.55));
      data.push(Math.tan(az), y, 0.055 * 10 ** (-0.32 * (mag - 4.6)), warm, rnd());
    }
    this.starCount = count;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);
    gl.bindVertexArray(null);
    return vao;
  }

  resize(): void {
    const { gl, canvas } = this;
    const cw = Math.max(1, canvas.clientWidth);
    const ch = Math.max(1, canvas.clientHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3.4e6 / (cw * ch)));
    const w = Math.round(cw * scale);
    const h = Math.round(ch * scale);
    const sized = canvas.width === w && canvas.height === h && this.scene;
    if (!sized) {
      canvas.width = w;
      canvas.height = h;
      const height = Math.min((LAND.x * 2) / (w / h), 1.62);
      this.view = { x: 0, bottom: LAND.bottom, half: (height * w) / h / 2, height };
      this.span = { x: this.view.half * 1.06, y: Math.max(0.36, height + LAND.bottom) };
      [this.scene, this.stars, ...this.chain].forEach((t) => free(gl, t));
      this.scene = target(gl, w, h);
      this.stars = target(gl, w, h);
      this.chain = [];
      for (let i = 1; i <= 6 && Math.min(w, h) >> i > 4; i++) this.chain.push(target(gl, w / 2 ** i, h / 2 ** i));
    }
    const sw = Math.round(w * this.quality);
    const sh = Math.round(((h * this.span.y) / this.view.height) * this.quality);
    if (!this.sky || this.sky.w !== sw || this.sky.h !== sh) {
      free(gl, this.sky);
      this.sky = target(gl, sw, sh);
      this.fresh = 0;
    }
  }

  /** Lowers the resolution of the sky on slow machines; the aurora is soft, so it barely shows. */
  pace(ms: number): void {
    if (ms > 200 || this.frame < 40) return;
    this.slow = ms > 23 ? this.slow + 1 : Math.max(0, this.slow - 1);
    this.fast = ms < 17.6 ? this.fast + 1 : 0;
    if (this.slow > 24 && this.quality > 0.2) {
      this.quality = Math.max(0.2, this.quality * 0.8);
      this.slow = 0;
      this.fast = -2400;
    } else if (this.fast > 600 && this.quality < 0.6) {
      this.quality = Math.min(0.6, this.quality * 1.15);
      this.fast = 0;
    }
  }

  private pass(p: Program, t: Target | null): Program {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : this.canvas.width, t ? t.h : this.canvas.height);
    return p.use();
  }

  private fill(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  draw(s: State): void {
    const { gl, p, view, span } = this;
    this.resize();
    const { sky, stars, scene } = this;
    if (!sky || !stars || !scene) return;
    this.frame++;

    const step = HISTORY_SECONDS / HISTORY;
    this.humClock += Math.min(s.dt, 0.25);
    while (this.humClock >= step) {
      this.humClock -= step;
      this.humData.copyWithin(1, 0, HISTORY - 1);
      this.humData[0] = s.push;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.humTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HISTORY, 1, gl.RED, gl.FLOAT, this.humData);

    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    this.pass(p.foot, this.map).f('time', s.time).f('activity', s.activity).f('surge', s.surge).tex('hum', this.humTex);
    this.fill();
    gl.bindTexture(gl.TEXTURE_2D, this.map.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.fresh++;
    this.pass(p.sky, sky).tex('map', this.map.tex).f('frame', this.frame % 1024).f('span', span.x, span.y).i('steps', 88)
      .f('blend', Math.max(1 / this.fresh, Math.min(0.5, 1 - Math.exp(-s.dt / 0.07))));
    this.fill();
    this.pass(p.dome, this.dome).tex('map', this.map.tex).f('frame', this.frame % 1024);
    this.fill();
    gl.disable(gl.BLEND);
    this.pass(p.light, this.light).tex('dome', this.dome.tex);
    this.fill();

    this.pass(p.star, stars).f('view', view.x, view.bottom, view.half, view.height).f('res', scene.w, scene.h).f('time', s.time);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.starVao);
    gl.drawArrays(gl.POINTS, 0, this.starCount);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);

    const loaded = this.land.size === LAYERS.length;
    this.ready = loaded ? Math.min(1, this.ready + s.dt / 1.6) : 0;
    if (loaded) {
      this.placeMeteors(s.meteors);
      const q = this.pass(p.scene, scene).tex('sky', sky.tex).tex('stars', stars.tex).tex('light', this.light.tex);
      for (const n of LAYERS) q.tex(n === 'lamps' || n === 'masks' ? n : `${n}_`, this.land.get(n)!);
      q.f('view', view.x, view.bottom, view.half, view.height).f('span', span.x, span.y).f('time', s.time)
        .f('ready', this.ready * this.ready * (3 - 2 * this.ready)).v4('mA', this.mA).v4('mB', this.mB);
      this.fill();
    }

    let src: Target = scene;
    for (const t of this.chain) {
      this.pass(p.down, t).tex('src', src.tex).f('px', 0.5 / t.w, 0.5 / t.h);
      this.fill();
      src = t;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.chain.length - 1; i > 0; i--) {
      const from = this.chain[i]!;
      this.pass(p.up, this.chain[i - 1]!).tex('src', from.tex).f('px', 1 / from.w, 1 / from.h).f('gain', 0.72);
      this.fill();
    }
    gl.disable(gl.BLEND);
    this.pass(p.finish, null).tex('src', scene.tex).tex('bloom', this.chain[0]!.tex).f('frame', this.frame).f('exposure', 1.9);
    this.fill();
  }

  private placeMeteors(list: Meteor[]): void {
    this.mA.fill(0);
    this.mB.fill(0);
    list.slice(-METEORS).forEach((m, i) => {
      const u = Math.min(1, m.age / m.life);
      const lead = u * (1.12 - 0.12 * u);                              // air slows it down
      const back = Math.max(0, lead - 0.5 - 0.3 * m.power);
      const x = (k: number) => m.x0 + (m.x1 - m.x0) * k;
      const y = (k: number) => m.y0 + (m.y1 - m.y0) * k;
      this.mA.set([x(lead), y(lead), x(back), y(back)], i * 4);
      const flare = Math.min(1, u * 5) * (0.45 + 0.9 * u ** 2) * (u < 0.9 ? 1 : Math.max(0, (1 - u) / 0.1));
      const train = m.power * Math.min(1, u * 3) * Math.exp(-Math.max(0, m.age - m.life * 0.7) / (0.35 + m.power * 0.9));
      this.mB.set([(3 + 9 * m.power) * flare, train * 1.6, m.x0, m.y0], i * 4);
    });
  }
}
