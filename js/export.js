// Exportación fotograma a fotograma con WebCodecs. No depende de lo rápida que sea la tablet:
// si va justa tarda más, pero no se pierden fotogramas.
import * as MB from '../vendor/mediabunny.min.mjs';
import { Keyer } from './keyer.js';
import { layout, total, frames as count, outSize } from './store.js';
import { media, bitmapOf, TextLayer } from './media.js';
import { dimOf } from './player.js';

const RATE = 48000;
export const BITRATE = { 480: 2.5e6, 720: 5e6, 1080: 9e6 };
const open = blob => new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });

export async function pickCodecs(w, h, bitrate) {
  if (typeof VideoEncoder === 'undefined') throw new Error('Este navegador no puede exportar. Usa Chrome actualizado.');
  const quality = new MB.Quality({ bitrate });
  const video = await MB.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: w, height: h, quality });
  if (!video) throw new Error('El dispositivo no puede codificar a esta calidad. Prueba con una menor.');
  let audio;
  if (video === 'avc') {
    audio = await MB.getFirstEncodableAudioCodec(['aac'], { numberOfChannels: 2, sampleRate: RATE });
    if (!audio) { // Hay Android sin codificador AAC: se carga uno en WebAssembly.
      (await import('../vendor/mediabunny-aac-encoder.min.mjs')).registerAacEncoder();
      audio = 'aac';
    }
  } else audio = await MB.getFirstEncodableAudioCodec(['opus'], { numberOfChannels: 2, sampleRate: RATE });
  return { video, audio, quality };
}

// Mezcla de sonido completa: clips + música.
async function mixAudio(p, check) {
  const len = total(p), ctx = new OfflineAudioContext(2, Math.ceil(len * RATE), RATE);
  let any = false;
  for (const { c, start } of layout(p)) {
    const m = media.get(c.mediaId);
    if (m.kind !== 'video' || c.vol <= 0) continue;
    const input = open(m.blob);
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) continue;
      const g = ctx.createGain(); g.gain.value = c.vol; g.connect(ctx.destination);
      for await (const { buffer, timestamp } of new MB.AudioBufferSink(track).buffers(c.in, c.out)) {
        check();
        const n = ctx.createBufferSource(); n.buffer = buffer; n.connect(g);
        const skip = Math.max(0, c.in - timestamp), dur = Math.min(buffer.duration, c.out - timestamp) - skip;
        if (dur > 0) { n.start(start + Math.max(0, timestamp - c.in), skip, dur); any = true; }
      }
    } finally { input.dispose(); }
  }
  if (p.music && media.has(p.music.id)) {
    const buf = await ctx.decodeAudioData(await media.get(p.music.id).blob.arrayBuffer());
    const n = ctx.createBufferSource(), g = ctx.createGain(), v = p.music.vol, out = Math.max(0, len - 2);
    n.buffer = buf; n.loop = true; n.connect(g).connect(ctx.destination);
    g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(v, Math.min(1, len / 2));
    g.gain.setValueAtTime(v, Math.max(Math.min(1, len / 2), out)); g.gain.linearRampToValueAtTime(0, len);
    n.start(0); any = true;
  }
  return any ? ctx.startRendering() : null;
}

// Lector de fotogramas en los instantes pedidos (respeta la rotación de los vídeos de móvil).
async function frames(blob, times) {
  const input = open(blob), track = await input.getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) { input.dispose(); throw new Error('No se puede leer uno de los vídeos. Conviértelo a MP4 (H.264).'); }
  const first = await track.getFirstTimestamp(), ts = times.map(t => Math.max(first, t));
  const rot = track.rotation, it = rot
    ? new MB.CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(ts)
    : new MB.VideoSampleSink(track).samplesAtTimestamps(ts);
  let cur = null, n = 0;
  return {
    async next() {
      const { value } = await it.next();
      if (value) { cur?.close?.(); cur = rot ? value.canvas : value.toVideoFrame(); if (!rot) value.close(); n++; }
      return { src: cur, stamp: n };
    },
    async close() { await it.return?.(); cur?.close?.(); input.dispose(); },
  };
}

export async function exportProject(p, q, { onprogress, signal }) {
  const check = () => { if (signal.aborted) throw new DOMException('Cancelado', 'AbortError'); };
  const FPS = p.fps, [w, h] = outSize(p.aspect, q), { video, audio, quality } = await pickCodecs(w, h, BITRATE[q]);
  const canvas = document.createElement('canvas'), keyer = new Keyer(canvas); keyer.size(w, h);
  const mp4 = video === 'avc';
  const output = new MB.Output({ format: mp4 ? new MB.Mp4OutputFormat({ fastStart: 'in-memory' }) : new MB.WebMOutputFormat(), target: new MB.BufferTarget() });
  onprogress(0, 'Mezclando el sonido');
  const mix = await mixAudio(p, check); check();
  const vs = new MB.CanvasSource(canvas, { codec: video, quality, keyFrameInterval: 2 });
  output.addVideoTrack(vs, { frameRate: FPS });
  let as = null;
  if (mix && audio) { as = new MB.AudioBufferSource({ codec: audio, quality: new MB.Quality({ bitrate: 128000 }) }); output.addAudioTrack(as); }
  await output.start();

  const text = new TextLayer(), N = count(p), t0 = performance.now();
  let f = 0, sent = 0;
  const pushAudio = async until => {
    while (as && sent < Math.min(until, mix.duration) - 1e-6) {
      const a = Math.round(sent * RATE), b = Math.min(mix.length, a + RATE); if (b <= a) break;
      const part = new AudioBuffer({ numberOfChannels: 2, length: b - a, sampleRate: RATE });
      for (let ch = 0; ch < 2; ch++) part.copyToChannel(mix.getChannelData(ch).subarray(a, b), ch);
      await as.add(part); sent = b / RATE;
    }
  };
  let fg = null, bg = null;
  try {
    for (const { c, n, len } of layout(p)) {
      // Centro de cada fotograma, igual que la vista previa.
      const times = Array.from({ length: n }, (_, i) => (i + .5) / FPS);
      const m = media.get(c.mediaId), L = c.look, bm = L.bg.type === 'media' ? media.get(L.bg.id) : null;
      const still = async id => { const src = await bitmapOf(id); return { next: async () => ({ src, stamp: id }), close: async () => {} }; };
      fg = m.kind === 'video' ? await frames(m.blob, times.map(t => c.in + t)) : await still(m.id);
      if (bm?.kind === 'video') bg = await frames(bm.blob, times.map(t => (c.bgOff + t) % bm.dur));
      else if (L.bg.type === 'media' && (bm || L.bg.id.startsWith('s:'))) bg = await still(L.bg.id);
      for (const t of times) {
        check();
        const [a, b] = await Promise.all([fg.next(), bg?.next()]);
        const tx = text.get(c.text, w, h);
        keyer.render({ look: L, fg: a.src, fgStamp: c.id + a.stamp, bg: b?.src, bgStamp: c.id + b?.stamp, text: tx, textStamp: text.stamp, dim: dimOf(c, t, len), hq: true });
        await vs.add(f / FPS, 1 / FPS);
        f++;
        if (f % FPS === 0) await pushAudio(f / FPS + 1);
        if (f % 5 === 0) onprogress(f / N, 'Montando', (performance.now() - t0) / f * (N - f) / 1000);
      }
      await fg.close(); await bg?.close(); fg = bg = null;
    }
    await pushAudio(Infinity);
    onprogress(1, 'Cerrando el archivo');
    await output.finalize();
  } catch (e) {
    await fg?.close().catch(() => {}); await bg?.close().catch(() => {});
    await output.cancel().catch(() => {});
    throw e;
  } finally { keyer.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  return new Blob([output.target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' });
}
