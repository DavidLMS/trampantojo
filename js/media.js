// Importar, preparar y dibujar material: vídeos, imágenes, fondos de ejemplo y rótulos.
import * as MB from '../vendor/mediabunny.min.mjs';
import { saveMedia, uid } from './store.js';

const urls = new Map(), bitmaps = new Map();
export const media = new Map();           // id -> { id, p, kind, name, blob, w, h, dur, thumb }

export const urlOf = id => {
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(media.get(id).blob));
  return urls.get(id);
};
export function forget() {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  for (const b of bitmaps.values()) b.close?.();
  urls.clear(); bitmaps.clear(); media.clear();
}

export async function bitmapOf(id) {
  if (id.startsWith('s:')) return sample(id);
  if (!bitmaps.has(id)) {
    const m = media.get(id), k = Math.min(1, 1920 / Math.max(m.w, m.h));
    bitmaps.set(id, await createImageBitmap(m.blob, { resizeWidth: Math.round(m.w * k), resizeHeight: Math.round(m.h * k), resizeQuality: 'high' }));
  }
  return bitmaps.get(id);
}

const once = (el, ok, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('El archivo tarda demasiado en abrirse.')), ms);
  el.addEventListener(ok, () => { clearTimeout(t); res(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(t); rej(new Error('Este dispositivo no puede abrir ese formato. Prueba con MP4 (H.264).')); }, { once: true });
});

export function thumbOf(src, w, h) {
  const c = document.createElement('canvas'); c.width = 160; c.height = 90;
  const k = Math.max(160 / w, 90 / h);
  c.getContext('2d').drawImage(src, (160 - w * k) / 2, (90 - h * k) / 2, w * k, h * k);
  return c.toDataURL('image/jpeg', .7);
}

// Las grabaciones del navegador salen sin duración ni índice: las reempaquetamos sin recodificar.
export async function remux(blob) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack(), h264 = track?.codec === 'avc';
    const output = new MB.Output({ format: h264 ? new MB.Mp4OutputFormat() : new MB.WebMOutputFormat(), target: new MB.BufferTarget() });
    const conv = await MB.Conversion.init({ input, output });
    if (!conv.isValid) throw new Error('No se puede reempaquetar');
    await conv.execute();
    return new Blob([output.target.buffer], { type: h264 ? 'video/mp4' : 'video/webm' });
  } finally { input.dispose(); }
}

// Fotogramas por segundo reales del archivo.
async function rateOf(blob) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  try { const t = await input.getPrimaryVideoTrack(); return { fps: (await t.computePacketStats(200)).averagePacketRate || 30, dur: await t.computeDuration() }; } catch { return { fps: 30, dur: 0 }; } finally { input.dispose(); }
}

// Recorta un trozo (para enviar a la IA solo lo que se va a usar).
export async function cutBlob(blob, start, end) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  try {
    const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
    const conv = await MB.Conversion.init({ input, output, trim: { start, end } });
    if (!conv.isValid) throw new Error('No se puede recortar este vídeo.');
    await conv.execute();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } finally { input.dispose(); }
}

export async function addMedia(pid, blob, name, extra = {}) {
  const kind = blob.type.split('/')[0];
  const m = { id: uid(), p: pid, kind, name, blob, w: 0, h: 0, dur: 0, thumb: '', ...extra };
  if (kind === 'image') {
    const b = await createImageBitmap(blob).catch(() => { throw new Error('No se puede abrir esa imagen.'); });
    Object.assign(m, { w: b.width, h: b.height, dur: 0, thumb: thumbOf(b, b.width, b.height) }); b.close();
  } else if (kind === 'video' || kind === 'audio') {
    const u = URL.createObjectURL(blob), v = document.createElement(kind);
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    try {
      const ready = once(v, kind === 'video' ? 'loadeddata' : 'loadedmetadata'); v.src = u; await ready;
      if (!isFinite(v.duration)) { const s = once(v, 'durationchange'); v.currentTime = 1e8; await s; }
      m.dur = v.duration;
      if (kind === 'video') {
        const s = once(v, 'seeked'); v.currentTime = Math.min(m.dur * .3, 2); await s;
        const r = await rateOf(blob); m.fps = r.fps; if (r.dur) m.dur = Math.min(m.dur, r.dur);   // sin la cola de audio
        Object.assign(m, { w: v.videoWidth, h: v.videoHeight, thumb: thumbOf(v, v.videoWidth, v.videoHeight) });
      }
    } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); }
  } else throw new Error('Ese tipo de archivo no sirve aquí. Usa vídeo, imagen o audio.');
  await saveMedia(m).catch(e => { throw new Error(e?.name === 'QuotaExceededError' ? 'No queda espacio en el dispositivo. Borra algún proyecto antiguo.' : 'No se ha podido guardar el archivo.'); });
  media.set(m.id, m);
  return m;
}

// ---------- Rótulos ----------
export class TextLayer {
  constructor() { this.c = document.createElement('canvas'); this.stamp = ''; }
  get(t, w, h) {
    if (!t.v.trim()) return null;
    const k = JSON.stringify([t, w, h]);
    if (k !== this.stamp) {
      this.stamp = k; this.c.width = w; this.c.height = h;
      const x = this.c.getContext('2d'), fs = Math.min(w, h) * t.size / 100;
      x.font = `700 ${fs}px system-ui, Roboto, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
      const lines = [];
      for (const par of t.v.split('\n')) {
        let l = '';
        for (const word of par.split(' ')) {
          if (l && x.measureText(l + ' ' + word).width > w * .84) { lines.push(l); l = word; } else l = l ? l + ' ' + word : word;
        }
        lines.push(l);
      }
      const lh = fs * 1.25, H = lines.length * lh, top = t.pos === 'top' ? h * .06 : t.pos === 'middle' ? (h - H) / 2 : h * .94 - H;
      if (t.box) {
        const W = Math.max(...lines.map(l => x.measureText(l).width)) + fs * 1.2;
        x.fillStyle = 'rgba(12,14,17,.74)'; x.beginPath(); x.roundRect((w - W) / 2, top - fs * .25, W, H + fs * .5, fs * .22); x.fill();
      } else { x.shadowColor = 'rgba(0,0,0,.75)'; x.shadowBlur = fs * .25; }
      x.fillStyle = '#fff';
      lines.forEach((l, i) => x.fillText(l, w / 2, top + lh * (i + .5)));
    }
    return this.c;
  }
}

// ---------- Fondos de ejemplo (dibujados, sin derechos ni descargas) ----------
export const SAMPLES = { 's:plato': 'Plató', 's:espacio': 'Espacio', 's:mar': 'Fondo del mar', 's:tarde': 'Atardecer', 's:pizarra': 'Pizarra' };

function sample(id) {
  if (bitmaps.has(id)) return bitmaps.get(id);
  const W = 1280, H = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const lin = (x0, y0, x1, y1, ...st) => { const g = x.createLinearGradient(x0, y0, x1, y1); st.forEach((s, i) => g.addColorStop(i / (st.length - 1), s)); return g; };
  const rad = (cx, cy, r, ...st) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); st.forEach((s, i) => g.addColorStop(i / (st.length - 1), s)); return g; };
  const all = f => { x.fillStyle = f; x.fillRect(0, 0, W, H); };
  if (id === 's:plato') {
    all(lin(0, 0, 0, H, '#16345c', '#2c679c', '#16304f'));
    for (let i = 0; i < 9; i++) { x.fillStyle = `rgba(160,210,255,${.05 + rnd() * .12})`; x.fillRect(i * 150 - 20, 0, 60 + rnd() * 60, 520); }
    x.fillStyle = 'rgba(8,20,38,.75)'; x.fillRect(820, 90, 380, 230); x.strokeStyle = '#8fc6f2'; x.lineWidth = 4; x.strokeRect(820, 90, 380, 230);
    x.beginPath(); for (let i = 0; i <= 10; i++) x.lineTo(850 + i * 32, 260 - i * 9 - rnd() * 50); x.strokeStyle = '#ffc24d'; x.lineWidth = 6; x.stroke();
    x.fillStyle = lin(0, 540, 0, H, '#d5dde6', '#76879a'); x.beginPath(); x.moveTo(0, 580); x.quadraticCurveTo(W / 2, 510, W, 580); x.lineTo(W, H); x.lineTo(0, H); x.fill();
  } else if (id === 's:espacio') {
    all(lin(0, 0, W, H, '#0a0d22', '#241a45', '#0a0d1c'));
    for (let i = 0; i < 420; i++) { x.fillStyle = `rgba(255,255,255,${.2 + rnd() * .8})`; const r = rnd() * 1.9; x.beginPath(); x.arc(rnd() * W, rnd() * H, r, 0, 7); x.fill(); }
    x.fillStyle = rad(960, 180, 260, '#ffb37a', '#c65b3c', '#53202b'); x.beginPath(); x.arc(1010, 230, 150, 0, 7); x.fill();
    x.strokeStyle = 'rgba(255,220,180,.65)'; x.lineWidth = 12; x.beginPath(); x.ellipse(1010, 230, 250, 46, -.3, .35, 2.8); x.stroke();
    x.fillStyle = lin(0, 600, 0, H, '#a7a3b5', '#4c485c'); x.beginPath(); x.moveTo(0, 640); x.quadraticCurveTo(W / 2, 560, W, 650); x.lineTo(W, H); x.lineTo(0, H); x.fill();
  } else if (id === 's:mar') {
    all(lin(0, 0, 0, H, '#57c4dc', '#13739b', '#062f4e'));
    for (let i = 0; i < 8; i++) { x.fillStyle = 'rgba(255,255,255,.07)'; const a = rnd() * W; x.beginPath(); x.moveTo(a, 0); x.lineTo(a + 70, 0); x.lineTo(a + 260, H); x.lineTo(a + 60, H); x.fill(); }
    for (let i = 0; i < 60; i++) { x.strokeStyle = 'rgba(255,255,255,.4)'; x.lineWidth = 2; x.beginPath(); x.arc(rnd() * W, rnd() * H, 2 + rnd() * 9, 0, 7); x.stroke(); }
    for (let i = 0; i < 16; i++) { const a = rnd() * W, b = 90 + rnd() * 380, s = 14 + rnd() * 24; x.fillStyle = ['#ffb545', '#ff7a59', '#ffe08a'][i % 3]; x.beginPath(); x.ellipse(a, b, s, s * .5, 0, 0, 7); x.moveTo(a - s * .8, b); x.lineTo(a - s * 1.6, b - s * .5); x.lineTo(a - s * 1.6, b + s * .5); x.fill(); }
    x.fillStyle = '#c9ad79'; x.beginPath(); x.moveTo(0, 660); x.bezierCurveTo(400, 600, 800, 700, W, 630); x.lineTo(W, H); x.lineTo(0, H); x.fill();
  } else if (id === 's:tarde') {
    all(lin(0, 0, 0, H, '#41406f', '#c8627a', '#ffc27a')); x.fillStyle = rad(420, 430, 130, '#fff3cf', '#ffd98a', 'rgba(255,200,120,0)'); x.fillRect(200, 250, 440, 360);
    ['#7a4666', '#54345a', '#2c2140'].forEach((f, k) => { x.fillStyle = f; x.beginPath(); x.moveTo(0, H); for (let i = 0; i <= 16; i++) x.lineTo(i * 80, 470 + k * 70 - rnd() * 80); x.lineTo(W, H); x.fill(); });
  } else {
    all('#33423f'); x.strokeStyle = '#8a6238'; x.lineWidth = 36; x.strokeRect(0, 0, W, H);
    for (let i = 0; i < 40; i++) { x.fillStyle = 'rgba(255,255,255,.018)'; x.beginPath(); x.ellipse(rnd() * W, rnd() * H, 160, 40, rnd() * 3, 0, 7); x.fill(); }
    x.strokeStyle = x.fillStyle = 'rgba(255,255,255,.82)'; x.lineWidth = 4; x.font = '44px Georgia, serif';
    x.fillText('a² + b² = c²', 90, 150); x.beginPath(); x.moveTo(120, 420); x.lineTo(320, 420); x.lineTo(120, 240); x.closePath(); x.stroke();
    x.fillText('E = m·c²', 940, 150); x.beginPath(); x.arc(1040, 330, 90, 0, 7); x.moveTo(1040, 330); x.lineTo(1130, 330); x.stroke();
  }
  bitmaps.set(id, c);
  return c;
}
