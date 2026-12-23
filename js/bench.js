// Prueba de rendimiento (unos 2 segundos) para proponer calidades razonables.
import { Keyer } from './keyer.js';
import { newLook } from './store.js';

export const LADDER = [360, 540, 720, 1080];

async function gpu(h) {
  const w = Math.round(h * 16 / 9), src = new OffscreenCanvas(1280, 720), x = src.getContext('2d');
  const k = new Keyer(document.createElement('canvas')); k.size(w, h);
  const px = new Uint8Array(4), look = newLook(); let n = 0, t0 = 0;
  for (let i = 0; i < 200; i++) {
    x.fillStyle = `hsl(${120 + i % 9} 60% 45%)`; x.fillRect(0, 0, 1280, 720);
    k.render({ look, fg: src, fgStamp: i, bg: src, bgStamp: i });
    k.gl.readPixels(0, 0, 1, 1, k.gl.RGBA, k.gl.UNSIGNED_BYTE, px);   // obliga a terminar el dibujo
    if (i === 4) t0 = performance.now(); else if (i > 4) { n++; if (performance.now() - t0 > 350) break; }
  }
  const fps = n / (performance.now() - t0) * 1000;
  k.gl.getExtension('WEBGL_lose_context')?.loseContext();
  return fps;
}

async function encode(h) {
  if (typeof VideoEncoder === 'undefined') return 0;
  const w = Math.round(h * 16 / 9), cfg = { codec: 'avc1.640028', width: w, height: h, bitrate: 6e6, framerate: 30, latencyMode: 'realtime' };
  if (!(await VideoEncoder.isConfigSupported(cfg).catch(() => ({}))).supported) return 0;
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d');
  let err = null, first = 0, outs = 0;   // el arranque del codificador no cuenta
  const e = new VideoEncoder({ output() { outs++; first ||= performance.now(); }, error(q) { err = q; } });
  try {
    e.configure(cfg);
    const t0 = performance.now(); let n = 0;
    while (n < 40 && performance.now() - (first || t0) < (first ? 700 : 2000) && !err) {
      x.fillStyle = `hsl(${n * 9} 60% 50%)`; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(n * 12, 50, 200, 200);
      const f = new VideoFrame(c, { timestamp: n * 33333 }); e.encode(f); f.close(); n++;
      if (e.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 4));
    }
    await e.flush();
    return err || outs < 5 ? 0 : (outs - 1) / (performance.now() - first) * 1000;
  } catch { return 0; } finally { if (e.state !== 'closed') e.close(); }
}

export async function bench() {
  const r = { gpu720: await gpu(720), gpu1080: await gpu(1080), enc720: await encode(720), enc1080: await encode(1080), when: Date.now() };
  r.preview = r.gpu1080 > 90 ? 1080 : r.gpu720 > 60 ? 720 : r.gpu720 > 30 ? 540 : 360;
  r.record = r.enc1080 > 60 && r.gpu720 > 60 ? 1080 : (r.enc720 > 45 || !r.enc720) && r.gpu720 > 30 ? 720 : 480;
  return r;
}

// Vigila la fluidez real y baja un escalón la vista previa si no llega.
export class Pace {
  constructor() { this.reset(); }
  reset() { this.t = []; this.prev = 0; this.fps = 0; }
  tick(now) {
    const d = now - this.prev; this.prev = now;
    if (d > 500) { this.t = []; return false; }      // pestaña oculta o pausa: no cuenta
    this.t.push(d);
    if (this.t.reduce((a, b) => a + b, 0) < 2000) return false;
    this.fps = Math.round(1000 * this.t.length / this.t.reduce((a, b) => a + b, 0)); this.t = [];
    return this.fps < 24;
  }
}
