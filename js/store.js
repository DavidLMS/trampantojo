// Proyectos y vídeos guardados en el propio dispositivo (IndexedDB).
let db;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function open() {
  const r = indexedDB.open('trampantojo', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('projects', { keyPath: 'id' });
    r.result.createObjectStore('media', { keyPath: 'id' }).createIndex('p', 'p');
  };
  db = await req(r);
}

async function tx(stores, mode, fn) {
  const t = db.transaction(stores, mode);
  const done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
  const out = await fn(t);
  await done;
  return out;
}

export const projects = async () => (await tx(['projects'], 'readonly', t => req(t.objectStore('projects').getAll()))).sort((a, b) => b.updated - a.updated);
export const saveProject = p => tx(['projects'], 'readwrite', t => { t.objectStore('projects').put({ ...p, updated: Date.now() }); });
export const mediaOf = p => tx(['media'], 'readonly', t => req(t.objectStore('media').index('p').getAll(p)));
export const saveMedia = m => tx(['media'], 'readwrite', t => { t.objectStore('media').put(m); });
export const removeMedia = id => tx(['media'], 'readwrite', t => { t.objectStore('media').delete(id); });
export const removeProject = id => tx(['projects', 'media'], 'readwrite', async t => {
  t.objectStore('projects').delete(id);
  const m = t.objectStore('media');
  for (const k of await req(m.index('p').getAllKeys(id))) m.delete(k);
});

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const newLook = () => ({
  key: { on: true, color: [.16, .66, .27], sim: .3, smo: .18, sha: .5, spl: .7 },
  bg: { type: 'media', id: 's:plato', color: '#1f5fbf', blur: 0 },
  pos: { x: 0, y: 0, s: 1 }, crop: { l: 0, t: 0, r: 0, b: 0 },
  flip: false, bri: 0, tmp: 0,
});

export const newProject = name => ({ id: uid(), name, updated: Date.now(), aspect: '16:9', fps: 30, clips: [], music: null, live: newLook() });

// ---------- Tiempo en fotogramas ----------
// Los tiempos se guardan en segundos, pero siempre caen en un fotograma exacto del proyecto.
export const FPS = [24, 25, 30, 50, 60];
export const fr = (t, fps) => Math.round(t * fps);                      // segundos -> fotogramas
export const fitFps = rate => FPS.find(f => f >= rate - .6) || 60;     // nunca por debajo del original: no se pierde ninguno
export const mediaFrames = (m, fps) => m.kind === 'image' ? Infinity : Math.max(1, Math.floor(m.dur * fps + .01));
export function regrid(p, media) {
  p.fps ||= 30;
  for (const c of p.clips) {
    const f = p.fps, max = mediaFrames(media.get(c.mediaId), f), a = Math.min(fr(c.in, f), max - 1);
    c.in = a / f; c.out = Math.max(a + 1, Math.min(max, fr(c.out, f))) / f; c.bgOff = fr(c.bgOff, f) / f;
  }
}

export const newClip = (m, look, fps) => ({
  id: uid(), mediaId: m.id, in: 0, out: m.kind === 'image' ? 4 : mediaFrames(m, fps) / fps, bgOff: 0, vol: 1, fade: false,
  text: { v: '', pos: 'bottom', size: 7, box: true }, look: structuredClone(look),
});

// f0 = primer fotograma en el montaje, n = cuántos ocupa
export const layout = p => { let f0 = 0; return p.clips.map(c => { const n = fr(c.out - c.in, p.fps), r = { c, f0, n, start: f0 / p.fps, len: n / p.fps }; f0 += n; return r; }); };
export const frames = p => p.clips.reduce((a, c) => a + fr(c.out - c.in, p.fps), 0);
export const total = p => frames(p) / p.fps;

// q es el lado corto: 720 -> 1280x720 en horizontal, 720x1280 en vertical.
export function outSize(aspect, q) {
  const [a, b] = aspect.split(':').map(Number), even = x => Math.round(x / 2) * 2;
  return a >= b ? [even(q * a / b), q] : [q, even(q * b / a)];
}
