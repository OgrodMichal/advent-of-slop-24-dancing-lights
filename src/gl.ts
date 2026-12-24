import { QUAD_VS } from './shaders/common';

export interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

export class Program {
  readonly id: WebGLProgram;
  private places = new Map<string, WebGLUniformLocation | null>();
  private units = 0;

  constructor(private gl: WebGL2RenderingContext, fs: string, vs = QUAD_VS) {
    this.id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(this.id, s);
    }
    gl.linkProgram(this.id);
  }

  check(): void {
    const { gl, id } = this;
    if (gl.getProgramParameter(id, gl.LINK_STATUS) || gl.isContextLost()) return;
    const logs = (gl.getAttachedShaders(id) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n');
    throw new Error(`Shader: ${gl.getProgramInfoLog(id)}\n${logs}`);
  }

  use(): this {
    this.gl.useProgram(this.id);
    this.units = 0;
    return this;
  }

  private at(name: string): WebGLUniformLocation | null {
    let l = this.places.get(name);
    if (l === undefined) this.places.set(name, (l = this.gl.getUniformLocation(this.id, name)));
    return l;
  }

  f(name: string, ...v: number[]): this {
    const l = this.at(name);
    if (v.length === 1) this.gl.uniform1f(l, v[0]!);
    else if (v.length === 2) this.gl.uniform2f(l, v[0]!, v[1]!);
    else this.gl.uniform4f(l, v[0]!, v[1]!, v[2]!, v[3]!);
    return this;
  }

  i(name: string, v: number): this {
    this.gl.uniform1i(this.at(name), v);
    return this;
  }

  v4(name: string, v: Float32Array): this {
    this.gl.uniform4fv(this.at(name), v);
    return this;
  }

  tex(name: string, t: WebGLTexture): this {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + this.units);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(this.at(name), this.units++);
    return this;
  }
}

export function target(gl: WebGL2RenderingContext, w: number, h: number, mips = false): Target {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA16F, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return { tex, fbo, w, h };
}

export function free(gl: WebGL2RenderingContext, t: Target | undefined): void {
  if (!t) return;
  gl.deleteTexture(t.tex);
  gl.deleteFramebuffer(t.fbo);
}

export async function picture(gl: WebGL2RenderingContext, url: string): Promise<WebGLTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', imageOrientation: 'flipY' });
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  bmp.close();
  return tex;
}
