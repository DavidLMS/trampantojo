// IA opcional con fal.ai. La clave vive solo en memoria: se olvida al cerrar o recargar.
let key = '';
export const setKey = k => { key = k.trim(); };
export const hasKey = () => !!key;

// Precios base consultados en diciembre de 2026. Compruébalos en fal.ai.
export const PRICE = { image: .003, videoSec: .025, cutSec: .05 };
const MODEL = { image: 'fal-ai/flux/schnell', video: 'minimax/h3-max-turbo/text-to-video', cut: 'bria/video/background-removal/v3' };

const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(new DOMException('Cancelado', 'AbortError')); }, { once: true });
});

async function call(url, opt = {}) {
  let r;
  try { r = await fetch(url, { ...opt, headers: { Authorization: `Key ${key}`, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error('No hay conexión con fal.ai. Puede que la red del centro lo bloquee.'); }
  if (r.status === 401) throw new Error('fal.ai no reconoce la clave. Revísala.');
  if (r.status === 402 || r.status === 403) throw new Error('fal.ai ha rechazado la petición. Comprueba el saldo y los permisos de la clave.');
  if (r.status === 422) throw new Error('fal.ai no ha aceptado la petición. Cambia la descripción y prueba otra vez.');
  if (!r.ok) throw new Error(`fal.ai ha devuelto un error (${r.status}).`);
  return r.json();
}

async function run(model, input, { signal, onstatus }) {
  const job = await call(`https://queue.fal.run/${model}`, { method: 'POST', body: JSON.stringify(input), signal });
  for (;;) {
    await sleep(1500, signal);
    const s = await call(job.status_url, { signal });
    if (s.status === 'COMPLETED') break;
    onstatus(s.status === 'IN_QUEUE' ? 'En cola' : 'Generando');
  }
  return call(job.response_url, { signal });
}

const grab = async (url, type) => { const r = await fetch(url); if (!r.ok) throw new Error('No se ha podido descargar el resultado.'); const b = await r.blob(); return b.type.startsWith(type) ? b : new Blob([b], { type: type === 'image' ? 'image/jpeg' : 'video/mp4' }); };

const sizeOf = a => ({ '16:9': 'landscape_16_9', '9:16': 'portrait_16_9', '1:1': 'square_hd' })[a];
const EMPTY = 'Empty scene used as a backdrop, no people in the foreground, clear space in the center. ';

export async function makeImage(prompt, aspect, o) {
  const r = await run(MODEL.image, { prompt: EMPTY + prompt, image_size: sizeOf(aspect), num_images: 1 }, o);
  return grab(r.images[0].url, 'image');
}
export async function makeVideo(prompt, aspect, seconds, o) {
  const r = await run(MODEL.video, { prompt: EMPTY + 'Static camera, seamless calm motion. ' + prompt, aspect_ratio: aspect, duration: seconds, resolution: '768P', generate_audio: false }, o);
  return grab(r.video.url, 'video');
}
// Pide el recorte sobre verde liso: así el resultado sigue siendo editable con el croma de la app.
export async function cutOut(blob, o) {
  o.onstatus('Subiendo el vídeo');
  const up = await call('https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3', { method: 'POST', body: JSON.stringify({ content_type: blob.type, file_name: 'clip.mp4' }), signal: o.signal });
  const put = await fetch(up.upload_url, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type }, signal: o.signal });
  if (!put.ok) throw new Error('No se ha podido subir el vídeo a fal.ai.');
  const r = await run(MODEL.cut, { video_url: up.file_url, background_color: 'Green', output_container_and_codec: 'mp4_h264', preserve_audio: true }, o);
  return grab(r.video.url, 'video');
}
