// Motor de croma: un único shader WebGL2 que compone fondo + persona + rótulo.
// Lo usan por igual la cámara en directo, la vista previa y la exportación.

const VS = `#version 300 es
in vec2 p; out vec2 v;
void main(){ v = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }`;

const FS = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D fg, bg, tx;
uniform vec2 outS, fgS, bgS, pos;
uniform bool hasFg, hasBg, hasTx, keyOn, hq, flip;
uniform vec3 bgCol, key;
uniform vec4 crop;
uniform float scale, sim, smo, sha, spl, bri, tmp, blur, dim;
uniform int mode;

// RGB -> (Cb, Cr): el color sin el brillo. Aquí se decide qué es "verde".
vec2 cc(vec3 c){ return vec2(dot(c,vec3(-.1146,-.3854,.5)), dot(c,vec3(.5,-.4542,-.0458))); }
vec3 rgb(float y, vec2 q){ return vec3(y+1.5748*q.y, y-.1873*q.x-.4681*q.y, y+1.8556*q.x); }

vec2 cover(vec2 p, vec2 s){
  float oa = outS.x/outS.y, a = s.x/s.y, h = max(1., oa/a);
  return p/(h*vec2(a,1.)) + .5;
}

void main(){
  vec2 asp = vec2(outS.x/outS.y, 1.);
  vec2 p = (v-.5)*asp;
  vec3 col = bgCol;

  if (hasBg) {
    vec2 u = cover(p, bgS);
    if (blur > 0.) {
      float lod = blur*5.; vec2 st = exp2(lod)*.8/bgS; vec3 s = vec3(0.);
      for (int i=-1;i<=1;i++) for (int j=-1;j<=1;j++) s += textureLod(bg, u+vec2(i,j)*st, lod).rgb;
      col = s/9.;
    } else col = textureLod(bg, u, 0.).rgb;
  }

  float a = 0.;
  if (hasFg) {
    vec2 u = cover((p - pos*asp)/scale, fgS);
    vec2 lo = smoothstep(crop.xy-.002, crop.xy+.002, u);
    vec2 hi = smoothstep(crop.zw-.002, crop.zw+.002, 1.-u);
    a = lo.x*lo.y*hi.x*hi.y;
    if (a > 0.) {
      vec2 w = flip ? vec2(1.-u.x, u.y) : u;
      vec3 c = texture(fg, w).rgb;
      if (keyOn && mode != 2) {
        vec2 t = 1./fgS;
        vec2 q = cc(c)*2.; float n = 2.;
        q += cc(texture(fg, w+vec2(t.x,0.)).rgb) + cc(texture(fg, w-vec2(t.x,0.)).rgb)
           + cc(texture(fg, w+vec2(0.,t.y)).rgb) + cc(texture(fg, w-vec2(0.,t.y)).rgb); n += 4.;
        if (hq) {
          q += cc(texture(fg, w+t).rgb) + cc(texture(fg, w-t).rgb)
             + cc(texture(fg, w+vec2(t.x,-t.y)).rgb) + cc(texture(fg, w+vec2(-t.x,t.y)).rgb); n += 4.;
        }
        q /= n;
        vec2 kc = cc(key); float kl = max(length(kc), .001); vec2 kd = kc/kl;
        // Un verde en sombra conserva el tono pero pierde intensidad: medimos la
        // distancia a la recta del tono, no a un único punto.
        float m = mix(1., .4, sha);
        float d = length(q - kd*max(dot(q,kd), kl*m))/kl;
        float e = smoothstep(sim, sim+smo+.001, d);
        a *= e;
        // En el borde la cámara mezcla persona y tela: restamos la parte de tela.
        if (e > .02 && e < .999) c = mix(c, clamp((c-(1.-e)*key*min(1.,dot(c,vec3(.333))/max(dot(key,vec3(.333)),.01)))/e, 0., 1.), min(1.,spl*1.3));
        // Quitar el reflejo verde de la piel y del pelo.
        vec2 s = cc(c); float al = dot(s,kd);
        if (al > 0.) {
          float k = spl*smoothstep(.2, .75, al/max(length(s), .0001));
          c = rgb(dot(c, vec3(.2126,.7152,.0722)), s - kd*al*k);
        }
      }
      if (mode != 2) c = (c+bri)*vec3(1.+tmp*.18, 1., 1.-tmp*.18);
      col = mix(col, clamp(c,0.,1.), a);
    }
  }
  if (mode == 1) { o = vec4(vec3(a),1.); return; }
  if (hasTx) { vec4 t = texture(tx, v); col = col*(1.-t.a) + t.rgb; }
  o = vec4(col*dim, 1.);
}`;

const NAMES = ['fg','bg','tx','outS','fgS','bgS','pos','hasFg','hasBg','hasTx','keyOn','hq','flip','bgCol','key','crop','scale','sim','smo','sha','spl','bri','tmp','blur','dim','mode'];

export const srcSize = s => [
  s.videoWidth || s.displayWidth || s.naturalWidth || s.width || 1,
  s.videoHeight || s.displayHeight || s.naturalHeight || s.height || 1];

export const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

export class Keyer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!this.gl) throw new Error('Este dispositivo no tiene WebGL2. Prueba con Chrome actualizado.');
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.init(); this.onrestore?.(); });
    this.init();
  }

  init() {
    const gl = this.gl, pr = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(pr, s);
    }
    gl.bindAttribLocation(pr, 0, 'p');
    gl.linkProgram(pr); gl.useProgram(pr);
    this.u = Object.fromEntries(NAMES.map(n => [n, gl.getUniformLocation(pr, n)]));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tex = [0, 1, 2].map(i => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
      return { t, src: null, stamp: null, mip: false };
    });
    gl.uniform1i(this.u.fg, 0); gl.uniform1i(this.u.bg, 1); gl.uniform1i(this.u.tx, 2);
  }

  size(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  // Solo sube la textura si el fotograma ha cambiado.
  upload(i, src, stamp, mip = false) {
    const gl = this.gl, T = this.tex[i];
    if (T.src === src && T.stamp === stamp && (T.mip || !mip)) return;
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, T.t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, i === 2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    if (mip !== T.mip) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    Object.assign(T, { src, stamp, mip });
  }

  // f = { look, fg, fgStamp, bg, bgStamp, text, textStamp, dim, mode, hq }
  render(f) {
    if (this.lost) return;
    const gl = this.gl, u = this.u, L = f.look, k = L.key;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.outS, this.canvas.width, this.canvas.height);
    if (f.fg) { this.upload(0, f.fg, f.fgStamp); gl.uniform2f(u.fgS, ...srcSize(f.fg)); }
    if (f.bg) { this.upload(1, f.bg, f.bgStamp, L.bg.blur > 0); gl.uniform2f(u.bgS, ...srcSize(f.bg)); }
    if (f.text) this.upload(2, f.text, f.textStamp);
    gl.uniform1i(u.hasFg, !!f.fg); gl.uniform1i(u.hasBg, !!f.bg); gl.uniform1i(u.hasTx, !!f.text);
    gl.uniform1i(u.keyOn, k.on); gl.uniform1i(u.hq, !!f.hq); gl.uniform1i(u.flip, L.flip);
    gl.uniform3f(u.bgCol, ...(L.bg.type === 'color' ? hexRgb(L.bg.color) : [0, 0, 0]));
    gl.uniform3f(u.key, ...k.color);
    gl.uniform4f(u.crop, L.crop.l, L.crop.t, L.crop.r, L.crop.b);
    gl.uniform2f(u.pos, L.pos.x, L.pos.y);
    for (const [n, x] of [['scale', L.pos.s], ['sim', k.sim], ['smo', k.smo], ['sha', k.sha], ['spl', k.spl], ['bri', L.bri], ['tmp', L.tmp], ['blur', L.bg.blur], ['dim', f.dim ?? 1]]) gl.uniform1f(u[n], x);
    gl.uniform1i(u.mode, f.mode || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// ---------- Elegir el color ----------
const cc = ([r, g, b]) => [-.1146 * r - .3854 * g + .5 * b, .5 * r - .4542 * g - .0458 * b];

function pixels(src, w, h) {
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, w, h);
  return x.getImageData(0, 0, w, h).data;
}

// Punto del lienzo (0..1) -> punto de la imagen original (0..1)
export function stageToSource(x, y, outAR, look, src) {
  const [w, h] = srcSize(src), a = w / h, H = Math.max(1, outAR / a);
  let u = ((x - .5 - look.pos.x) * outAR / look.pos.s) / (H * a) + .5;
  const v = ((y - .5 - look.pos.y) / look.pos.s) / H + .5;
  if (look.flip) u = 1 - u;
  return [u, v];
}

export function pickColor(src, u, v) {
  if (u < 0 || v < 0 || u > 1 || v > 1) return null;
  const W = 160, H = 90, d = pixels(src, W, H), s = [0, 0, 0];
  let n = 0;
  const px = Math.round(u * (W - 1)), py = Math.round(v * (H - 1));
  for (let y = Math.max(0, py - 1); y <= Math.min(H - 1, py + 1); y++)
    for (let x = Math.max(0, px - 1); x <= Math.min(W - 1, px + 1); x++, n++)
      for (let c = 0; c < 3; c++) s[c] += d[(y * W + x) * 4 + c];
  return s.map(x => x / n / 255);
}

// Busca solo la tela verde (o azul) y propone color e intensidad.
export function detectKey(src) {
  const d = pixels(src, 96, 54), groups = { g: [], b: [] };
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < .12 || (mx - mn) / mx < .25) continue;
    if (g === mx && g > r * 1.15 && g > b * 1.08) groups.g.push([r, g, b]);
    else if (b === mx && b > r * 1.3 && b > g * 1.15) groups.b.push([r, g, b]);
  }
  const best = groups.g.length >= groups.b.length ? groups.g : groups.b;
  if (best.length < 96 * 54 * .08) return null;
  const med = [0, 1, 2].map(c => best.map(p => p[c]).sort((a, b) => a - b)[best.length >> 1]);
  const k = cc(med), kl = Math.hypot(...k), kd = k.map(x => x / kl);
  const ds = best.map(p => {
    const q = cc(p), al = Math.max(q[0] * kd[0] + q[1] * kd[1], kl * .7);
    return Math.hypot(q[0] - kd[0] * al, q[1] - kd[1] * al) / kl;
  }).sort((a, b) => a - b);
  return { color: med, sim: Math.min(.5, Math.max(.32, ds[Math.floor(ds.length * .9)] + .08)) };
}
