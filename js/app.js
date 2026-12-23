import * as store from './store.js';
import { Keyer, detectKey, pickColor, stageToSource, srcSize } from './keyer.js';
import { media, addMedia, remux, cutBlob, forget, bitmapOf, urlOf, TextLayer, SAMPLES } from './media.js';
import { Player, Backdrop, dimOf } from './player.js';
import { bench, Pace, LADDER } from './bench.js';
import { exportProject, BITRATE } from './export.js';
import * as ai from './ai.js';

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false)); return e;
};
const icon = d => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`; return t.content.firstChild; };
const I = { play: 'M7 4v16l13-8z', pause: 'M8 5v14M16 5v14', cut: 'M12 3v18M8 7 4 12l4 5M16 7l4 5-4 5', dup: 'M9 9h11v11H9zM5 15H4V4h11v1', del: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', add: 'M12 5v14M5 12h14', undo: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2', redo: 'M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h2', out: 'M5 12h14', drop: 'M14 4l6 6M12 6l6 6L9 21H3v-6z', prev: 'M17 6l-8 6 8 6zM6 6v12', next: 'M7 6l8 6-8 6zM18 6v12', from: 'M6 4v16M20 12H10M14 8l-4 4 4 4', to: 'M18 4v16M4 12h10M10 8l4 4-4 4' };
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// Minutos:segundos:fotogramas
const code = f => { const n = S.p.fps, s = Math.floor(f / n); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}:${String(f % n).padStart(2, '0')}`; };
const lenTxt = n => n < S.p.fps ? `${n} f` : `${Math.floor(n / S.p.fps)} s ${n % S.p.fps} f`;
const pref = (k, d) => { try { return JSON.parse(localStorage.getItem('trampantojo.' + k)) ?? d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem('trampantojo.' + k, JSON.stringify(v)); } catch {} };

const S = {
  p: null, view: 'rec', tab: 'key', sel: null, mode: 0, picking: false, zoom: 1,
  prev: pref('prev', 'auto'), auto: pref('auto', 720), recQ: pref('recQ', 0), bench: pref('bench', null),
  face: pref('face', 'environment'), mic: true, wait: 3, save: 'raw',
  stream: null, rec: null, busy: false, past: [], future: [],
};
const cam = document.createElement('video'); Object.assign(cam, { muted: true, playsInline: true });
let camFrame = 0, liveDirty = true;
const player = new Player(), text = new TextLayer(), pace = new Pace();
const liveBack = new Backdrop(() => { liveDirty = true; if (S.view === 'rec') liveBack.play(); });
let keyer;

// ---------- Avisos y diálogos ----------
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3800); };
const fail = e => { if (e?.name === 'AbortError') return; console.error(e); toast(e?.message || 'Algo ha fallado.'); };
function dialog(title, ...kids) {
  // Un <dialog> nuevo cada vez: así el cierre del anterior no se confunde con el de este.
  const old = $('#dlg'), d = el('dialog', { id: 'dlg' }); if (old.open) old.close(); old.replaceWith(d);
  d.replaceChildren(el('h2', {}, title), el('div', { class: 'stack' }, kids)); d.showModal(); return d;
}
const closeDlg = () => $('#dlg').close();
const ask = (title, msg, yes) => new Promise(ok => {
  const d = dialog(title, el('p', {}, msg), el('div', { class: 'row' }, el('button', { class: 'danger', onclick: () => { ok(true); closeDlg(); } }, yes), el('button', { onclick: closeDlg }, 'Cancelar')));
  d.addEventListener('close', () => ok(false), { once: true });
});

// ---------- Historial y guardado ----------
let saveT, snap = '';
const pic = () => JSON.stringify(S.p);
function commit() {
  const now = pic(); if (now === snap) return;
  S.past.push(snap); if (S.past.length > 60) S.past.shift(); S.future = []; snap = now; persist();
}
function persist() { clearTimeout(saveT); saveT = setTimeout(() => store.saveProject(S.p).catch(fail), 400); }
function travel(from, to) {
  if (!from.length) return;
  to.push(snap); snap = from.pop(); S.p = JSON.parse(snap);
  if (!S.p.clips.some(c => c.id === S.sel)) S.sel = S.p.clips[0]?.id || null;
  player.setProject(S.p); persist(); refresh();
}

async function openProject(p) {
  player.close(); liveBack.free(); forget();
  S.p = p; S.sel = p.clips[0]?.id || null; S.past = []; S.future = []; S.zoom = 1;
  for (const m of await store.mediaOf(p.id)) media.set(m.id, m);
  p.clips = p.clips.filter(c => media.has(c.mediaId)); store.regrid(p, media);
  snap = pic(); keep('last', p.id); player.t = 0; player.setProject(p);
  await store.saveProject(p); refresh();
}

// ---------- Vista previa ----------
const clip = () => S.p.clips.find(c => c.id === S.sel);
const look = () => S.view === 'rec' ? S.p.live : clip()?.look;
const quality = () => S.prev === 'auto' ? S.auto : S.prev;
const dirty = () => { liveDirty = true; player.dirty = true; };

function frame(now) {
  requestAnimationFrame(frame);
  if (!S.p || S.view === 'out' || S.busy) return;
  const rolling = !!S.rec, q = rolling && S.save === 'mix' ? recQuality() : quality();
  keyer.size(...store.outSize(S.p.aspect, q));
  if (S.view === 'rec') {
    if (!S.stream) return;
    liveBack.set(S.p.live);
    if (!liveDirty && !liveBack.isVideo) return;
    liveDirty = false;
    keyer.render({ look: S.p.live, fg: cam.readyState >= 2 ? cam : null, fgStamp: camFrame, bg: liveBack.frame(), bgStamp: liveBack.stamp(), mode: rolling && S.save === 'mix' ? 0 : S.mode, hq: q >= 720 });
  } else {
    player.tick(now);
    if (!player.dirty) return;
    player.dirty = false;
    const cur = player.at();
    if (cur) {
      const s = player.slot(cur.c), v = s.fg instanceof HTMLVideoElement, fg = v ? (s.fg.readyState >= 2 ? s.fg : null) : s.fg;
      const lt = (player.f - cur.f0 + .5) / S.p.fps;
      if (!fg && player.playing) { player.dirty = true; return; }   // se queda el último fotograma mientras carga
      const tx = text.get(cur.c.text, keyer.canvas.width, keyer.canvas.height);
      keyer.render({ look: cur.c.look, fg, fgStamp: v ? s.fg.currentTime : 0, bg: s.back.frame(), bgStamp: s.back.stamp(), text: tx, textStamp: text.stamp, dim: player.playing ? dimOf(cur.c, lt, cur.len) : 1, mode: S.mode, hq: q >= 720 });
    }
    drawHead();
  }
  if ((S.view === 'rec' || player.playing) && pace.tick(now)) {
    const i = LADDER.indexOf(S.auto);
    if (S.prev === 'auto' && i > 0 && !rolling) { S.auto = LADDER[i - 1]; keep('auto', S.auto); }
  }
  chip();
}
let chipTxt = '';
function chip() {
  const t = `${S.prev === 'auto' ? 'Auto, ' : ''}${quality()}p${pace.fps && (S.view === 'rec' || player.playing) ? `, ${pace.fps} fps` : ''}`;
  if (t !== chipTxt) $('#qual').textContent = chipTxt = t;
}
function chooseQuality() {
  const set = v => { S.prev = v; keep('prev', v); if (v === 'auto' && S.bench) { S.auto = S.bench.preview; keep('auto', S.auto); } pace.reset(); dirty(); closeDlg(); };
  const b = (v, t, s) => el('label', {}, el('input', { type: 'radio', name: 'pq', checked: S.prev === v, onchange: () => set(v) }), el('span', {}, t, el('small', {}, s)));
  dialog('Calidad de la vista previa',
    el('p', { class: 'hint' }, 'Solo cambia lo que ves mientras trabajas. El vídeo final se exporta siempre con todo el detalle.'),
    el('div', { class: 'opts' }, b('auto', 'Automática', 'Baja sola si la tablet no llega'), b(360, '360p', 'La más rápida'), b(540, '540p', 'Equilibrada'), b(720, '720p', 'Nítida'), b(1080, '1080p', 'Para revisar bordes y pelo')),
    el('div', { class: 'row' }, el('button', { onclick: () => { closeDlg(); runBench(true); } }, 'Repetir la prueba de rendimiento'), el('button', { onclick: closeDlg }, 'Cerrar')));
}
async function runBench(show) {
  S.busy = true; if (show) toast('Midiendo la tablet…');
  try { S.bench = await bench(); keep('bench', S.bench); S.auto = S.bench.preview; keep('auto', S.auto); if (show) toast(`Vista previa ${S.bench.preview}p, grabación ${S.bench.record}p.`); }
  catch (e) { fail(e); } finally { S.busy = false; pace.reset(); dirty(); panel(); }
}

// ---------- Cámara ----------
const recQuality = () => S.recQ || S.bench?.record || 720;
async function startCam() {
  stopCam(); const q = recQuality(), my = startCam.n = (startCam.n || 0) + 1;
  const v = { facingMode: S.face, width: { ideal: Math.round(q * 16 / 9) }, height: { ideal: q }, frameRate: { ideal: 30, max: 30 } };
  let st;
  try {
    if (!navigator.mediaDevices) throw new Error('insecure');
    try { st = await navigator.mediaDevices.getUserMedia({ video: v, audio: S.mic }); }
    catch (e) { if (!S.mic) throw e; st = await navigator.mediaDevices.getUserMedia({ video: v }); toast('Sin micrófono: se grabará sin sonido.'); }
  } catch (e) {
    const m = { NotAllowedError: 'El navegador tiene bloqueada la cámara. Toca el candado junto a la dirección y permite cámara y micrófono.', NotFoundError: 'No se encuentra ninguna cámara.', NotReadableError: 'Otra aplicación está usando la cámara. Ciérrala y vuelve a probar.' }[e.name] || 'No se ha podido abrir la cámara. La página tiene que abrirse por https.';
    if (S.view === 'rec') empty('Sin cámara', m, ['Reintentar', startCam], ['Importar un vídeo', () => pickFiles('video/*,image/*', addClips)], ['Usar el vídeo de ejemplo', demo]);
    return;
  }
  if (my !== startCam.n || S.view !== 'rec') { st.getTracks().forEach(t => t.stop()); return; }
  S.stream = st; cam.srcObject = st; await cam.play().catch(() => {});
  if (S.stream !== st) return;      // se ha cambiado de pantalla mientras abría
  empty(null); pace.reset(); liveBack.play();
  const tick = () => { if (S.stream !== st) return; camFrame++; liveDirty = true; cam.requestVideoFrameCallback ? cam.requestVideoFrameCallback(tick) : requestAnimationFrame(tick); };
  tick();
  if (!startCam.tuned) { startCam.tuned = true; setTimeout(() => S.stream === st && tune(S.p.live, cam, true), 900); }
}
function stopCam() { S.stream?.getTracks().forEach(t => t.stop()); S.stream = null; cam.srcObject = null; liveBack.pause(); }

const MIME = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1.640028,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
let wake;
const awake = async on => { try { if (on) wake = await navigator.wakeLock?.request('screen'); else { await wake?.release(); wake = null; } } catch {} };

async function record() {
  if (S.rec) { S.rec.state === 'recording' ? S.rec.stop() : (S.rec = null); return; }
  if (!S.stream) return;
  const token = { state: 'waiting' }; S.rec = token; document.body.classList.add('rolling');
  for (let i = S.wait; i > 0; i--) {
    $('#count').hidden = false; $('#count').textContent = i;
    await new Promise(r => setTimeout(r, 1000));
    if (S.rec !== token) { $('#count').hidden = true; document.body.classList.remove('rolling'); return; }
  }
  $('#count').hidden = true;
  const mix = S.save === 'mix', q = recQuality(); let r, st = S.stream;
  try {
    if (mix) { keyer.size(...store.outSize(S.p.aspect, q)); st = new MediaStream([...$('#view').captureStream(30).getVideoTracks(), ...S.stream.getAudioTracks()]); }
    r = new MediaRecorder(st, { mimeType: MIME.find(m => MediaRecorder.isTypeSupported(m)), videoBitsPerSecond: BITRATE[q] * 1.6, audioBitsPerSecond: 128000 });
  } catch (e) { S.rec = null; document.body.classList.remove('rolling'); return fail(e); }
  const parts = [], t0 = performance.now(); S.rec = r; awake(true);
  const tm = setInterval(() => { $('#tally span').textContent = clock((performance.now() - t0) / 1000); }, 250);
  $('#tally span').textContent = '0:00'; $('#tally').hidden = false;
  r.ondataavailable = e => e.data.size && parts.push(e.data);
  r.onerror = e => fail(e.error || new Error('La grabación se ha interrumpido.'));
  r.onstop = async () => {
    clearInterval(tm); $('#tally').hidden = true; document.body.classList.remove('rolling'); awake(false); S.rec = null;
    if (mix) st.getVideoTracks()[0].stop();
    const raw = new Blob(parts, { type: r.mimeType.split(';')[0] });
    if (!raw.size) return toast('No se ha grabado nada. Vuelve a intentarlo.');
    toast('Guardando la toma…');
    try {
      const blob = await remux(raw).catch(e => { console.warn(e); return raw; });
      const m = await addMedia(S.p.id, blob, `Toma ${S.p.clips.length + 1}`), L = structuredClone(S.p.live);
      if (mix) Object.assign(L, store.newLook(), { key: { ...L.key, on: false }, bg: { type: 'color', id: '', color: '#000000', blur: 0 } });
      matchFps(m, true); const c = store.newClip(m, L, S.p.fps); S.p.clips.push(c); S.sel = c.id; commit(); player.setProject(S.p); refresh(); toast('Toma guardada.');
    } catch (e) { fail(e); }
  };
  r.start(1000);
}

// ---------- Croma: detectar y elegir color ----------
function tune(L, src, quiet) {
  const k = detectKey(src);
  if (!k) { if (!quiet) toast('No encuentro un fondo verde o azul. Toca "Elegir color" y señálalo.'); return false; }
  L.key.color = k.color; L.key.sim = k.sim; dirty(); commit(); panel(); if (!quiet) toast('Croma ajustado.'); return true;
}
function currentSource() {
  if (S.view === 'rec') return S.stream && cam.readyState >= 2 ? cam : null;
  const cur = player.at(); if (!cur) return null;
  const s = player.slot(cur.c).fg; return s instanceof HTMLVideoElement && s.readyState < 2 ? null : s;
}
function picking(on) { S.picking = on; document.body.classList.toggle('pick', on); panel(); if (on) toast('Toca en la imagen el color que quieres borrar.'); }

let drag = null; const fingers = new Map();
$('#view').addEventListener('pointerdown', e => {
  const L = look(); if (!L) return;
  const r = $('#view').getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (S.picking) {
    const src = currentSource(); if (!src) return;
    const c = pickColor(src, ...stageToSource(x, y, r.width / r.height, L, src));
    if (c) { L.key.color = c; L.key.on = true; commit(); dirty(); } picking(false); return;
  }
  if (S.tab !== 'frame') return;
  $('#view').setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); drag = null;
});
$('#view').addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  const L = look(), r = $('#view').getBoundingClientRect(), f = [...fingers.values()];
  const cx = f.reduce((a, b) => a + b[0], 0) / f.length, cy = f.reduce((a, b) => a + b[1], 0) / f.length;
  const dist = f.length > 1 ? Math.hypot(f[0][0] - f[1][0], f[0][1] - f[1][1]) : 0;
  if (!drag || drag.n !== f.length) drag = { n: f.length, cx, cy, dist, pos: { ...L.pos } };
  L.pos.x = clamp(drag.pos.x + (cx - drag.cx) / r.width, -1, 1); L.pos.y = clamp(drag.pos.y + (cy - drag.cy) / r.height, -1, 1);
  if (dist) L.pos.s = clamp(drag.pos.s * dist / drag.dist, .2, 3);
  dirty();
});
for (const n of ['pointerup', 'pointercancel']) $('#view').addEventListener(n, e => { if (fingers.delete(e.pointerId)) { drag = null; if (!fingers.size) { commit(); panel(); } } });
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- Panel lateral ----------
function slider(name, o, k, min, max, fmt = x => Math.round((x - min) / (max - min) * 100), cls = '') {
  const out = el('output', {}, fmt(o[k])), st = (max - min) / 200;
  return el('label', { class: 'sl ' + cls }, el('span', {}, name), out,
    el('input', { type: 'range', min, max, step: st, value: o[k], oninput: e => { o[k] = +e.target.value; out.textContent = fmt(o[k]); dirty(); if (k === 'vol') player.playing && player.start(); }, onchange: commit }));
}
const toggle = (name, o, k, after) => el('label', { class: 'sw' }, name, el('input', { type: 'checkbox', checked: o[k], onchange: e => { o[k] = e.target.checked; dirty(); commit(); after?.(); } }));
const pc = x => `${Math.round(x * 100)} %`;
const hex = c => '#' + c.map(x => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')).join('');

const TABS = { rec: [['key', 'Croma'], ['bg', 'Fondo'], ['frame', 'Encuadre'], ['cam', 'Cámara']], edit: [['key', 'Croma'], ['bg', 'Fondo'], ['frame', 'Encuadre'], ['text', 'Texto'], ['snd', 'Sonido']] };

function panel() {
  if (S.view === 'out' || !S.p) return;
  const tabs = TABS[S.view]; if (!tabs.some(t => t[0] === S.tab)) S.tab = 'key';
  document.body.classList.toggle('move', S.tab === 'frame');
  $('#tabs').replaceChildren(...tabs.map(([id, t]) => el('button', { role: 'tab', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; panel(); } }, t)));
  const L = look(), c = S.view === 'edit' ? clip() : null, B = $('#body'), top = B.scrollTop;
  if (!L && S.tab !== 'snd') return B.replaceChildren(el('p', { class: 'hint' }, 'Añade un clip para poder ajustarlo.'));
  B.replaceChildren(...({ key: keyTab, bg: bgTab, frame: frameTab, cam: camTab, text: textTab, snd: sndTab })[S.tab](L, c).flat().filter(Boolean));
  B.scrollTop = top;
}
const applyAll = (what, k) => S.view === 'edit' && S.p.clips.length > 1 && el('button', { onclick: () => { const v = look(); for (const c of S.p.clips) for (const x of k) c.look[x] = structuredClone(v[x]); commit(); player.sync(); toast(`${what} aplicado a todos los clips.`); } }, 'Aplicar a todos los clips');

const keyTab = (L) => [
  toggle('Borrar el fondo verde', L.key, 'on', panel),
  L.key.on && [
    el('div', { class: 'row' },
      el('span', { class: 'swatch', style: `background:${hex(L.key.color)}`, title: 'Color que se borra' }),
      el('button', { class: 'grow', onclick: () => { const s = currentSource(); s ? tune(L, s) : toast('Todavía no hay imagen.'); } }, 'Detectar'),
      el('button', { class: 'grow', 'aria-pressed': String(S.picking), onclick: () => picking(!S.picking) }, icon(I.drop), 'Elegir color')),
    slider('Intensidad', L.key, 'sim', 0.02, .9, undefined, 'k'),
    slider('Suavidad del borde', L.key, 'smo', 0, .6, undefined, 'k'),
    slider('Sombras en la tela', L.key, 'sha', 0, 1, undefined, 'k'),
    slider('Quitar reflejo verde', L.key, 'spl', 0, 1, undefined, 'k'),
    el('p', { class: 'hint' }, 'En "Máscara", la persona tiene que verse blanca y el fondo negro. Si la persona se transparenta, baja la intensidad.')],
  applyAll('Croma', ['key']),
  c4ai()];
const c4ai = () => S.view === 'edit' && clip() && media.get(clip().mediaId)?.kind === 'video' && el('button', { onclick: aiCut }, 'Recortar este clip con IA');

function bgTab(L) {
  const pick = (type, id) => { L.bg.type = type; if (id) L.bg.id = id; dirty(); commit(); player.sync(); panel(); };
  const used = new Set(S.p.clips.map(c => c.mediaId));
  const tiles = Object.entries(SAMPLES).map(([id, name]) => ({ id, name, img: thumb(id) }));
  for (const m of media.values()) if (m.role === 'bg' || (m.kind !== 'audio' && !used.has(m.id))) tiles.push({ id: m.id, name: m.name, img: m.thumb });
  return [
    el('div', { class: 'row' },
      el('button', { class: 'grow', onclick: () => pickFiles('image/*,video/*', async fs => { for (const f of fs) { const m = await addMedia(S.p.id, f, f.name, { role: 'bg' }); pick('media', m.id); } }) }, 'Subir'),
      el('button', { class: 'grow', onclick: findBg }, 'Buscar'), el('button', { class: 'grow', onclick: aiBg }, 'Crear con IA')),
    el('div', { class: 'grid' },
      el('button', { class: 'tile plain', 'aria-pressed': String(L.bg.type === 'color'), style: `background-color:${L.bg.color}`, onclick: () => pick('color') }, el('span', {}, 'Color')),
      tiles.map(t => el('button', { class: 'tile', 'aria-pressed': String(L.bg.type === 'media' && L.bg.id === t.id), style: `background-image:url(${t.img})`, onclick: () => pick('media', t.id) }, el('span', {}, t.name)))),
    L.bg.type === 'color' && el('label', { class: 'sw' }, 'Color de fondo', el('input', { type: 'color', value: L.bg.color, oninput: e => { L.bg.color = e.target.value; dirty(); }, onchange: () => { commit(); panel(); } })),
    L.bg.type === 'media' && slider('Desenfocar fondo', L.bg, 'blur', 0, 1),
    applyAll('Fondo', ['bg'])];
}
const thumbs = {}; const thumb = id => { if (!thumbs[id]) { const c = el('canvas', { width: 192, height: 108 }); bitmapOf(id).then(b => { c.getContext('2d').drawImage(b, 0, 0, 192, 108); thumbs[id] = c.toDataURL('image/jpeg', .8); if (S.tab === 'bg') panel(); }); return ''; } return thumbs[id]; };

const frameTab = L => [
  el('p', { class: 'hint' }, 'Arrastra a la persona sobre la imagen. Con dos dedos cambias el tamaño.'),
  slider('Tamaño', L.pos, 's', .2, 3, pc), toggle('Espejo', L, 'flip'),
  slider('Brillo de la persona', L, 'bri', -.3, .3, x => Math.round(x * 100)), slider('Tono frío o cálido', L, 'tmp', -1, 1, x => Math.round(x * 100)),
  el('p', { class: 'hint' }, 'Recorta los lados si se ve algo fuera de la tela.'),
  slider('Recorte izquierdo', L.crop, 'l', 0, .49, pc), slider('Recorte derecho', L.crop, 'r', 0, .49, pc), slider('Recorte superior', L.crop, 't', 0, .49, pc), slider('Recorte inferior', L.crop, 'b', 0, .49, pc),
  el('button', { onclick: () => { Object.assign(L, { pos: { x: 0, y: 0, s: 1 }, crop: { l: 0, t: 0, r: 0, b: 0 }, bri: 0, tmp: 0, flip: false }); commit(); dirty(); panel(); } }, 'Restablecer')];

const choose = (name, val, opts, on) => el('label', { class: 'f' }, name, el('select', { onchange: e => on(e.target.value) }, opts.map(([v, t]) => el('option', { value: v, selected: String(v) === String(val) }, t))));
const aspectSel = () => choose('Formato', S.p.aspect, [['16:9', 'Horizontal 16:9'], ['9:16', 'Vertical 9:16'], ['1:1', 'Cuadrado 1:1']], v => { S.p.aspect = v; commit(); shape(); dirty(); });
const camTab = () => [
  choose('Calidad de grabación', S.recQ, [[0, `Recomendada (${S.bench?.record || 720}p)`], [480, '480p, ocupa menos'], [720, '720p'], [1080, '1080p, más detalle']], v => { S.recQ = +v; keep('recQ', S.recQ); startCam(); }),
  aspectSel(),
  choose('Cuenta atrás', S.wait, [[0, 'Sin cuenta atrás'], [3, '3 segundos'], [5, '5 segundos'], [10, '10 segundos']], v => { S.wait = +v; }),
  choose('Qué guardar', S.save, [['raw', 'Original con el verde (recomendado)'], ['mix', 'Ya montado con el fondo']], v => { S.save = v; panel(); }),
  el('p', { class: 'hint' }, S.save === 'raw' ? 'Podrás cambiar el fondo y afinar el croma después.' : 'Queda listo al momento, pero ya no podrás cambiar el fondo.'),
  el('label', { class: 'sw' }, 'Micrófono', el('input', { type: 'checkbox', checked: S.mic, onchange: e => { S.mic = e.target.checked; startCam(); } }))];

const textTab = (L, c) => [
  el('label', { class: 'f' }, 'Rótulo de este clip', el('textarea', { value: c.text.v, placeholder: 'Ej.: Corresponsal en Marte', maxLength: 200, oninput: e => { c.text.v = e.target.value; dirty(); }, onchange: commit })),
  choose('Posición', c.text.pos, [['top', 'Arriba'], ['middle', 'Centro'], ['bottom', 'Abajo']], v => { c.text.pos = v; dirty(); commit(); }),
  slider('Tamaño', c.text, 'size', 3, 16), toggle('Caja oscura detrás', c.text, 'box'), toggle('Fundido al empezar y al acabar', c, 'fade')];

const sndTab = (L, c) => [
  c && slider('Volumen de este clip', c, 'vol', 0, 1, pc),
  S.p.music && media.has(S.p.music.id)
    ? [el('p', {}, 'Música: ', media.get(S.p.music.id).name), slider('Volumen de la música', S.p.music, 'vol', 0, 1, pc), el('button', { class: 'danger', onclick: () => { S.p.music = null; commit(); player.sync(); refresh(); } }, 'Quitar la música')]
    : el('button', { onclick: () => pickFiles('audio/*', async ([f]) => { const m = await addMedia(S.p.id, f, f.name); S.p.music = { id: m.id, vol: .15 }; commit(); player.sync(); refresh(); }) }, 'Añadir música'),
  el('p', { class: 'hint' }, 'Si alguien habla, deja la música entre el 10 y el 15 %. Entra y sale con un fundido.')];

// ---------- Línea de tiempo ----------
let pps = 40;
function timeline() {
  const p = S.p, l = store.layout(p), tot = store.total(p), F = p.fps, i = p.clips.findIndex(c => c.id === S.sel), c = p.clips[i];
  const b = (ic, t, on, dis, cls = '') => el('button', { class: cls, onclick: on, disabled: !!dis, title: t, 'aria-label': t }, icon(I[ic]), cls || ['undo', 'redo', 'left', 'right', 'del', 'dup'].includes(ic) ? '' : t);
  $('#tools').replaceChildren(
    b(player.playing ? 'pause' : 'play', player.playing ? 'Pausa' : 'Reproducir', playPause, !tot, 'play main'), stepBtn(-1), stepBtn(1), el('button', { id: 'time', title: 'Ir a un fotograma', onclick: timeDlg }),
    b('add', 'Añadir', () => dialog('Añadir al montaje', el('button', { onclick: () => { closeDlg(); pickFiles('video/*,image/*', addClips); } }, 'Vídeo o foto del dispositivo'), el('button', { onclick: () => { closeDlg(); go('rec'); } }, 'Grabar una toma'), el('button', { onclick: () => { closeDlg(); demo(); } }, 'Vídeo de ejemplo'), el('button', { onclick: closeDlg }, 'Cancelar'))),
    b('cut', 'Cortar', split, !c), b('from', 'Empezar aquí', () => trimTo(false), !c), b('to', 'Acabar aquí', () => trimTo(true), !c), b('dup', 'Duplicar', () => { const n = structuredClone(c); n.id = store.uid(); p.clips.splice(i + 1, 0, n); S.sel = n.id; edited(); }, !c),
    b('left', 'Mover a la izquierda', () => move(i, -1), i < 1), b('right', 'Mover a la derecha', () => move(i, 1), i < 0 || i === p.clips.length - 1),
    b('del', 'Borrar clip', () => { p.clips.splice(i, 1); S.sel = (p.clips[i] || p.clips[i - 1])?.id || null; edited(); }, !c),
    b('undo', 'Deshacer', () => travel(S.past, S.future), !S.past.length), b('redo', 'Rehacer', () => travel(S.future, S.past), !S.future.length),
    el('button', { onclick: () => zoomTo(S.zoom / 2), 'aria-label': 'Alejar' }, '−'), el('button', { onclick: () => zoomTo(S.zoom * 2), 'aria-label': 'Acercar' }, '+'),
    el('button', { 'aria-pressed': String(S.zoom > 1), onclick: () => zoomTo(S.zoom > 1 ? 1 : Infinity) }, S.zoom > 1 ? 'Ver todo' : 'Ver fotogramas'));
  const fit = clamp((($('#line').clientWidth || 600) - 40) / Math.max(tot, .2), 2, 90);
  S.zoom = clamp(S.zoom, 1, Math.max(1, 26 * F / fit)); pps = fit * S.zoom;    // al máximo, 26 px por fotograma
  $('#clips').replaceChildren(...l.map(({ c, len, n }) => {
    const d = el('div', { class: 'clip' + (c.id === S.sel ? ' sel' : ''), role: 'button', tabIndex: 0, 'aria-label': media.get(c.mediaId).name, style: `width:${len * pps}px;background-image:url(${media.get(c.mediaId).thumb})` }, el('em', {}, lenTxt(n)), el('b', { class: 'l' }), el('b', { class: 'r' }));
    d.addEventListener('click', e => { if (e.target.tagName === 'B') return; S.sel = c.id; const r = $('#clips').getBoundingClientRect(); player.seek(clamp((e.clientX ? (e.clientX - r.left) / pps : store.layout(p).find(x => x.c === c).start), 0, tot)); timeline(); panel(); });
    d.addEventListener('keydown', e => { if (e.key === 'Enter') d.click(); });
    d.querySelectorAll('b').forEach(h => trim(h, d, c)); return d;
  }));
  const m = p.music && media.get(p.music.id); $('#mus').hidden = !m; if (m) { $('#mus').textContent = 'Música: ' + m.name; $('#mus').style.width = tot * pps + 'px'; }
  $('#ruler').style.width = tot * pps + 'px'; ruler(); drawHead();
}
// Solo dibuja las marcas visibles: a nivel de fotograma habría miles.
function ruler() {
  const F = S.p.fps, L = $('#line'), N = store.frames(S.p), px = pps / F, one = px >= 8;
  const step = [1, 2, 5, 10, ...[1, 2, 5, 10, 15, 30, 60, 120, 300].map(s => s * F)].find(s => s * px > (s < F ? 62 : 50) && (s >= F || F % s === 0)) || 600 * F;
  const a = Math.max(0, Math.floor((L.scrollLeft - 100) / px / step) * step), b = Math.min(N, Math.ceil((L.scrollLeft + L.clientWidth + 100) / px)), marks = [];
  for (let f = a; f <= b; f += step) marks.push(el('span', { style: `left:${f * px}px` }, step < F ? code(f) : clock(f / F)));
  $('#ruler').replaceChildren(...marks);
  $('#ruler').style.backgroundImage = one ? `repeating-linear-gradient(90deg,var(--line) 0 1px,transparent 1px ${px}px)` : 'none';
}
$('#line').addEventListener('scroll', () => S.p && S.view === 'edit' && ruler());
function follow(center) {
  const L = $('#line'), x = 16 + player.f / S.p.fps * pps;
  if (center || x < L.scrollLeft + 20 || x > L.scrollLeft + L.clientWidth - 40) L.scrollLeft = x - L.clientWidth / 2;
  const c = player.at()?.c.id; if (c && c !== S.sel) { S.sel = c; document.querySelectorAll('.clip').forEach((d, i) => d.classList.toggle('sel', S.p.clips[i].id === c)); panel(); }
}
function zoomTo(z) { S.zoom = z; timeline(); follow(true); }
function trim(h, d, c) {
  h.addEventListener('pointerdown', e => {
    const F = S.p.fps;
    e.stopPropagation(); e.preventDefault(); player.pause(); h.setPointerCapture(e.pointerId);
    const x0 = e.clientX, a = c.in, b = c.out, off = c.bgOff, m = media.get(c.mediaId), max = store.mediaFrames(m, F), A = store.fr(a, F), B = store.fr(b, F), left = h.className === 'l';
    const mv = ev => {
      const dx = Math.round((ev.clientX - x0) / pps * F);     // siempre fotogramas enteros
      if (left && m.kind !== 'image') { c.in = clamp(A + dx, 0, B - 1) / F; c.bgOff = Math.max(0, off + c.in - a); } else c.out = clamp(left ? B - dx : B + dx, A + 1, max) / F;
      const s = store.layout(S.p).find(r => r.c === c);
      d.style.width = s.len * pps + 'px'; d.querySelector('em').textContent = lenTxt(s.n);
      player.seekFrame(left ? s.f0 : s.f0 + s.n - 1);         // se ve el primer o el último fotograma que queda
    };
    const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); edited(); };
    h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
}
function edited() { commit(); player.setProject(S.p); refresh(); }
function move(i, d) { const [c] = S.p.clips.splice(i, 1); S.p.clips.splice(i + d, 0, c); player.t = store.layout(S.p).find(r => r.c === c).start; edited(); }
function split() {
  // El fotograma que se ve pasa a ser el primero del segundo trozo.
  player.pause(); const cur = player.at(), k = player.f - cur.f0, lt = k / S.p.fps;
  if (!k) return toast('Ya hay un corte en este fotograma.');
  const c = cur.c, n = structuredClone(c); n.id = store.uid();
  if (media.get(c.mediaId).kind === 'image') { c.out = c.in + lt; n.out = n.in + cur.len - lt; } else { n.in = store.fr(c.in + lt, S.p.fps) / S.p.fps; c.out = n.in; }
  n.bgOff = c.bgOff + lt; S.p.clips.splice(S.p.clips.indexOf(c) + 1, 0, n); S.sel = n.id; edited();
}
// Quita lo que hay antes (o después) del fotograma que se ve, que se conserva.
function trimTo(end) {
  player.pause(); const cur = player.at(), c = cur.c, F = S.p.fps, k = player.f - cur.f0;
  if (end) { if (k === cur.n - 1) return; c.out = (store.fr(c.in, F) + k + 1) / F; }
  else { if (!k) return; if (media.get(c.mediaId).kind === 'image') c.out -= k / F; else c.in = (store.fr(c.in, F) + k) / F; c.bgOff += k / F; }
  S.sel = c.id; commit(); const s = store.layout(S.p).find(r => r.c === c); player.t = (end ? s.f0 + s.n - 1 : s.f0) / F; player.setProject(S.p); refresh();
}
function stepBtn(d) {
  const label = d < 0 ? 'Fotograma anterior' : 'Fotograma siguiente', b = el('button', { title: label, 'aria-label': label }, icon(I[d < 0 ? 'prev' : 'next']));
  let t; const go = () => { player.step(d); follow(); }, stop = () => { clearInterval(t); clearTimeout(t); };
  b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); if (player.playing) { player.pause(); timeline(); return; } go(); t = setTimeout(() => { t = setInterval(go, 90); }, 400); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, stop);
  b.addEventListener('keydown', e => { if (e.key === 'Enter') go(); }); return b;
}
function timeDlg() {
  const inp = el('input', { type: 'text', value: code(player.f), inputMode: 'numeric' });
  const jump = () => { const a = inp.value.split(/[:.,;\s]+/).map(Number); if (a.some(isNaN)) return toast('Escribe minutos:segundos:fotogramas, por ejemplo 0:12:07.'); const [f = 0, s = 0, m = 0] = a.reverse(); closeDlg(); player.pause(); player.seekFrame((m * 60 + s) * S.p.fps + f); follow(); };
  inp.addEventListener('keydown', e => e.key === 'Enter' && jump());
  dialog('Ir a un fotograma', el('label', { class: 'f' }, 'Minutos:segundos:fotogramas', inp), el('div', { class: 'row' }, el('button', { class: 'main', onclick: jump }, 'Ir'), el('button', { onclick: closeDlg }, 'Cancelar')),
    choose('Fotogramas por segundo del proyecto', S.p.fps, store.FPS.map(f => [f, String(f)]), v => { S.p.fps = +v; store.regrid(S.p, media); closeDlg(); edited(); }),
    el('p', { class: 'hint' }, 'Lo normal es dejar los del vídeo original. Al cambiarlos, los cortes se ajustan al fotograma más cercano.'));
}
function playPause() { player.playing ? player.pause() : player.play(); pace.reset(); timeline(); }
player.onend = () => timeline();
function drawHead() {
  // La línea roja ocupa el ancho del fotograma que se ve. El corte se hace en su borde izquierdo.
  const px = pps / S.p.fps, n = store.frames(S.p);
  $('#head').style.left = 16 + (n ? player.f : 0) * px + 'px'; $('#head').style.setProperty('--fw', Math.max(0, px - 2) + 'px');
  const t = $('#time'); if (t) t.textContent = n ? `${code(player.f)} / ${code(n)}` : '0:00:00';
  if (player.playing) {
    const L = $('#line'), x = 16 + player.t * pps; if (x > L.scrollLeft + L.clientWidth - 30 || x < L.scrollLeft) L.scrollLeft = x - 40;
    const c = player.at()?.c.id; if (c && c !== S.sel) { S.sel = c; document.querySelectorAll('.clip').forEach((d, i) => d.classList.toggle('sel', S.p.clips[i].id === c)); panel(); }
  }
}
$('#ruler').addEventListener('pointerdown', e => {
  const r = $('#ruler'), mv = ev => { player.seek((ev.clientX - r.getBoundingClientRect().left) / pps); const c = player.at()?.c.id; if (c !== S.sel) { S.sel = c; document.querySelectorAll('.clip').forEach((d, i) => d.classList.toggle('sel', S.p.clips[i].id === c)); panel(); } };
  player.pause(); r.setPointerCapture(e.pointerId); mv(e); r.addEventListener('pointermove', mv);
  const up = () => { r.removeEventListener('pointermove', mv); timeline(); }; r.addEventListener('pointerup', up, { once: true }); r.addEventListener('pointercancel', up, { once: true });
});

// ---------- Archivos ----------
// El primer vídeo decide los fotogramas por segundo del proyecto.
function matchFps(m, camera) {
  if (m.kind !== 'video') return;
  const want = store.fitFps(camera ? Math.max(30, m.fps) : m.fps);
  if (!S.p.clips.some(c => media.get(c.mediaId).kind === 'video')) { S.p.fps = want; store.regrid(S.p, media); }
  else if (want > S.p.fps) toast(`Este vídeo va a ${want} fotogramas por segundo y el proyecto a ${S.p.fps}. Puedes cambiarlo tocando el tiempo.`);
}
let onFiles;
function pickFiles(accept, cb) { const f = $('#file'); f.accept = accept; f.value = ''; onFiles = cb; f.click(); }
$('#file').addEventListener('change', async e => { const fs = [...e.target.files]; if (!fs.length) return; toast('Abriendo…'); try { await onFiles(fs); toast('Listo.'); } catch (x) { fail(x); } });
async function addClips(fs) {
  for (const f of fs) {
    const m = await addMedia(S.p.id, f, f.name); matchFps(m); const c = store.newClip(m, S.p.live, S.p.fps);
    const src = m.kind === 'image' ? await bitmapOf(m.id) : await grabFrame(m), k = detectKey(src);
    if (k) Object.assign(c.look.key, k); else c.look.key.on = false;
    S.p.clips.push(c); S.sel = c.id;
  }
  edited(); if (S.view !== 'edit') go('edit');
}
const grabFrame = m => new Promise((ok, no) => { const v = document.createElement('video'); v.muted = true; v.src = urlOf(m.id); v.currentTime = Math.min(1, m.dur / 2); v.onseeked = () => ok(v); v.onerror = no; });
async function demo() {
  try { const r = await fetch('assets/demo.mp4'); if (!r.ok) throw new Error('No se ha podido cargar el vídeo de ejemplo.'); await addClips([new File([await r.blob()], 'Ejemplo', { type: 'video/mp4' })]); } catch (e) { fail(e); }
}

const SITES = [['Pexels', 'https://www.pexels.com/es-es/videos/', 'Vídeos y fotos. Uso libre, sin citar'], ['Pixabay', 'https://pixabay.com/es/videos/', 'Vídeos, fotos y música'], ['Mixkit', 'https://mixkit.co/free-stock-video/', 'Vídeos y música, sin registro'], ['NASA', 'https://images.nasa.gov/', 'Espacio y ciencia. Busca en inglés'], ['Wikimedia Commons', 'https://commons.wikimedia.org/', 'Historia, arte y mapas. Mira la licencia de cada archivo']];
const findBg = () => dialog('Buscar fondos', el('p', { class: 'hint' }, 'Descarga el archivo en el dispositivo y luego añádelo con "Subir".'),
  SITES.map(([n, u, d]) => el('a', { class: 'btn', href: u, target: '_blank', rel: 'noopener', style: 'justify-content:flex-start;white-space:normal;padding:8px 14px' }, el('span', {}, el('b', {}, n), el('br'), el('small', { class: 'hint' }, d)))),
  el('p', { class: 'hint' }, 'Busca planos quietos y sin nadie en el centro: "aula vacía", "newsroom background", "static shot".'), el('button', { onclick: closeDlg }, 'Cerrar'));

// ---------- IA ----------
const usd = x => `${x.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} $`;
const keyField = () => el('label', { class: 'f' }, 'Clave de fal.ai', el('input', { id: 'fk', type: 'password', autocomplete: 'off', placeholder: ai.hasKey() ? 'Clave ya puesta' : 'Pega aquí tu clave' }), el('span', { class: 'hint' }, 'No se guarda: se olvida al cerrar o recargar la página. Cada uso se cobra en tu cuenta de fal.ai.'));
async function aiRun(btn, work) {
  if ($('#fk').value.trim()) ai.setKey($('#fk').value);
  if (!ai.hasKey()) return toast('Falta la clave de fal.ai.');
  const ac = new AbortController(), label = btn.textContent, stop = () => ac.abort();
  $('#dlg').addEventListener('close', stop, { once: true }); btn.disabled = true; btn.textContent = 'Enviando…';
  try { await work({ signal: ac.signal, onstatus: s => { btn.textContent = s + '…'; } }); $('#dlg').removeEventListener('close', stop); closeDlg(); }
  catch (e) { fail(e); btn.disabled = false; btn.textContent = label; }
}
function aiBg() {
  const L = look(), pid = S.p.id; let kind = 'image', secs = 5;
  const go = el('button', { class: 'main' }), price = () => { go.textContent = kind === 'image' ? `Crear imagen (unos ${usd(ai.PRICE.image)})` : `Crear vídeo de ${secs} s (unos ${usd(ai.PRICE.videoSec * secs)})`; };
  const pr = el('textarea', { placeholder: 'Inside a plant cell, organelles floating, soft light' });
  go.onclick = () => { if (!pr.value.trim()) return toast('Describe el fondo que quieres.'); aiRun(go, async o => {
    const b = kind === 'image' ? await ai.makeImage(pr.value, S.p.aspect, o) : await ai.makeVideo(pr.value, S.p.aspect, secs, o);
    if (S.p.id !== pid) return;
    const m = await addMedia(pid, b, pr.value.slice(0, 40), { role: 'bg' }); L.bg.type = 'media'; L.bg.id = m.id; commit(); player.sync(); dirty(); panel(); toast('Fondo creado.'); }); };
  price();
  dialog('Crear un fondo con IA', choose('Qué crear', kind, [['image', 'Imagen'], ['v5', 'Vídeo de 5 segundos'], ['v10', 'Vídeo de 10 segundos']], v => { kind = v === 'image' ? v : 'video'; secs = v === 'v10' ? 10 : 5; price(); }),
    el('label', { class: 'f' }, 'Descripción', pr, el('span', { class: 'hint' }, 'Suele salir mejor en inglés. Los vídeos tardan más y se repiten en bucle.')), keyField(), el('div', { class: 'row' }, go, el('button', { onclick: closeDlg }, 'Cancelar')));
}
function aiCut() {
  const c = clip(), m = media.get(c.mediaId), len = c.out - c.in, pid = S.p.id;
  const go = el('button', { class: 'main' }, `Recortar ${len.toFixed(1)} s (unos ${usd(len * ai.PRICE.cutSec)})`);
  go.onclick = () => aiRun(go, async o => {
    o.onstatus('Preparando el clip');
    const out = await ai.cutOut(await cutBlob(m.blob, c.in, c.out), o); if (S.p.id !== pid) return;
    const n = await addMedia(pid, out, m.name + ' (IA)'), k = detectKey(await grabFrame(n)), cur = S.p.clips.find(x => x.id === c.id); if (!cur) return;
    cur.mediaId = n.id; cur.in = 0; cur.out = Math.min(len, n.dur); if (k) Object.assign(cur.look.key, k, { on: true }); edited(); toast('Clip recortado con IA. Puedes deshacerlo.'); });
  dialog('Recortar con IA', el('p', {}, 'Separa a la persona del fondo aunque no haya croma, o cuando el croma no queda bien.'),
    el('p', { class: 'warn' }, 'El vídeo sale de este dispositivo y se envía a fal.ai. No lo uses con imágenes de alumnado.'), keyField(), el('div', { class: 'row' }, go, el('button', { onclick: closeDlg }, 'Cancelar')));
}

// ---------- Exportar ----------
let result = null;
function outView() {
  const O = $('#out'), tot = store.total(S.p); if (result) { URL.revokeObjectURL(result); result = null; }
  if (!tot) return O.replaceChildren(el('h1', {}, 'Exportar'), el('p', { class: 'hint' }, 'Aún no hay nada montado.'), el('button', { class: 'main', onclick: () => go('rec') }, 'Grabar una toma'));
  let q = pref('outQ', Math.min(1080, S.bench?.record || 720)); const bar = el('progress', { max: 1, value: 0 }), st = el('p', { class: 'hint' });
  const opt = (v, t, d) => el('label', {}, el('input', { type: 'radio', name: 'oq', checked: q === v, onchange: () => { q = v; keep('outQ', v); } }), el('span', {}, t, el('small', {}, `${d}, unos ${Math.max(1, Math.round((BITRATE[v] + 128e3) * tot / 8e6))} MB`)));
  const start = async () => {
    const ac = new AbortController(); S.busy = true; player.close(); awake(true); document.querySelectorAll('nav button,#proj').forEach(b => { b.disabled = true; });
    O.replaceChildren(el('h1', {}, 'Exportando'), bar, st, el('p', { class: 'hint' }, 'Deja esta pantalla abierta hasta que termine.'), el('button', { onclick: () => ac.abort() }, 'Cancelar'));
    try {
      const t0 = performance.now(), b = await exportProject(S.p, q, { signal: ac.signal, onprogress: (x, s, left) => { bar.value = x; st.textContent = `${s}: ${Math.round(x * 100)} %${left > 1 ? `, quedan unos ${left > 90 ? Math.round(left / 60) + ' min' : Math.ceil(left) + ' s'}` : ''}`; } });
      done(b, (performance.now() - t0) / 1000);
    } catch (e) { fail(e); outView(); }
    finally { S.busy = false; awake(false); document.querySelectorAll('nav button,#proj').forEach(b => { b.disabled = false; }); player.setProject(S.p); }
  };
  const done = (b, secs) => {
    result = URL.createObjectURL(b); const ext = b.type.includes('mp4') ? 'mp4' : 'webm', name = `${S.p.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'trampantojo'}.${ext}`, file = new File([b], name, { type: b.type }); window.__out = b;
    O.replaceChildren(el('h1', {}, 'Vídeo listo'), el('video', { src: result, controls: true, playsInline: true }), el('p', { class: 'hint' }, `${(b.size / 1e6).toFixed(1)} MB, exportado en ${Math.round(secs)} s.`),
      el('div', { class: 'row' }, el('a', { class: 'btn main', href: result, download: name }, 'Guardar en el dispositivo'), navigator.canShare?.({ files: [file] }) && el('button', { onclick: () => navigator.share({ files: [file] }).catch(() => {}) }, 'Compartir'), el('button', { onclick: outView }, 'Exportar otra vez')));
  };
  O.replaceChildren(el('h1', {}, 'Exportar'), el('p', { class: 'hint' }, `${S.p.clips.length} ${S.p.clips.length === 1 ? 'clip' : 'clips'}, ${clock(tot)} en total.`), el('div', { class: 'opts' }, opt(480, '480p', 'Para enviar por mensajería'), opt(720, '720p', 'Suficiente para clase'), opt(1080, '1080p', 'Para proyectar o publicar')), el('button', { class: 'main', onclick: start }, 'Exportar vídeo'));
}

// ---------- Proyectos ----------
async function projectsDlg() {
  clearTimeout(saveT); await store.saveProject(S.p); const list = await store.projects();
  const name = el('input', { type: 'text', value: S.p.name, maxLength: 60, onchange: e => { S.p.name = e.target.value.trim() || 'Sin nombre'; commit(); $('#projName').textContent = S.p.name; } });
  const est = await navigator.storage?.estimate?.().catch(() => null);
  dialog('Proyectos', el('label', { class: 'f' }, 'Nombre del proyecto abierto', name),
    el('button', { class: 'main', onclick: async () => { closeDlg(); const n = store.newProject(`Proyecto ${list.length + 1}`); await openProject(n); go('rec'); } }, 'Proyecto nuevo'),
    el('div', { class: 'plist' }, list.map(p => el('div', {}, el('button', { class: 'grow', disabled: p.id === S.p.id, onclick: async () => { closeDlg(); await openProject(p); go(p.clips.length ? 'edit' : 'rec'); } }, `${p.name}, ${clock(store.total(p))}`),
      el('button', { class: 'danger', 'aria-label': `Borrar ${p.name}`, onclick: async () => { if (!await ask('Borrar proyecto', `"${p.name}" y todas sus grabaciones se borrarán de este dispositivo. No se puede deshacer.`, 'Borrar')) return; const mine = p.id === S.p.id; if (mine) { clearTimeout(saveT); player.close(); } await store.removeProject(p.id); if (mine) { await openProject((await store.projects())[0] || store.newProject('Proyecto 1')); go('rec'); } toast('Proyecto borrado.'); } }, icon(I.del))))),
    el('p', { class: 'hint' }, 'Todo se guarda solo en este dispositivo.', est?.quota ? ` Ocupado: ${(est.usage / 1e6).toFixed(0)} MB.` : ''), el('button', { onclick: closeDlg }, 'Cerrar'));
}

// ---------- Navegación ----------
function empty(title, msg, ...btns) { const E = $('#empty'); E.hidden = !title; if (title) E.replaceChildren(el('h2', {}, title), el('p', {}, msg), el('div', { class: 'row', style: 'justify-content:center' }, btns.map(([t, f], i) => el('button', { class: i ? '' : 'main', onclick: () => f() }, t)))); }
function shape() { const [a, b] = S.p.aspect.split(':').map(Number); $('#stage').style.setProperty('--ar', `${a}/${b}`); $('#stage').style.setProperty('--arn', a / b); }
function go(v) {
  if (S.busy) return;
  if (S.rec) return toast('Termina antes la grabación.');
  if (S.picking) picking(false);
  player.pause(); S.view = v; document.body.dataset.view = v;
  if (v === 'rec') { empty('Abriendo la cámara', 'Si el navegador pregunta, permite usar la cámara y el micrófono.'); startCam(); } else stopCam();
  if (v === 'edit') player.setProject(S.p);
  pace.reset(); refresh();
}
function refresh() {
  $('#projName').textContent = S.p.name; shape(); dirty();
  document.querySelectorAll('[data-go]').forEach(b => b.dataset.go === S.view ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.mode === S.mode)));
  const n = S.p.clips.length; $('#takes').textContent = n ? `Montar ${n} ${n === 1 ? 'toma' : 'tomas'}` : 'Sin tomas'; $('#takes').disabled = !n;
  if (S.view === 'out') return outView();
  if (S.view === 'edit') { empty(n ? null : 'Nada que montar todavía', 'Graba una toma, importa un vídeo o prueba con el de ejemplo.', ['Grabar', () => go('rec')], ['Importar', () => pickFiles('video/*,image/*', addClips)], ['Vídeo de ejemplo', demo]); timeline(); }
  panel();
}

$('nav').addEventListener('click', e => e.target.dataset.go && go(e.target.dataset.go));
$('#modes').addEventListener('click', e => { if (e.target.dataset.mode) { S.mode = +e.target.dataset.mode; dirty(); document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.mode === S.mode))); } });
$('#qual').onclick = chooseQuality; $('#proj').onclick = () => S.rec ? toast('Termina antes la grabación.') : projectsDlg().catch(fail);
$('#recBtn').onclick = record; $('#takes').onclick = () => go('edit');
$('#camFlip').onclick = () => { if (S.rec) return; S.face = S.face === 'user' ? 'environment' : 'user'; keep('face', S.face); startCam(); };
addEventListener('resize', () => S.p && S.view === 'edit' && timeline());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { player.pause(); if (S.rec?.state === 'recording') S.rec.stop(); if (S.p) { clearTimeout(saveT); store.saveProject(S.p).catch(() => {}); } }
  else if (S.view === 'rec' && S.stream?.getVideoTracks()[0]?.readyState === 'ended') startCam();
});
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || $('#dlg').open || S.view !== 'edit' || S.busy) return;
  const jump = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (jump && S.p.clips.length) { e.preventDefault(); player.step(jump * (e.shiftKey ? S.p.fps : 1)); follow(); }
  if (e.key === 's' && !e.ctrlKey && !e.metaKey && clip()) split();
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); playPause(); }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? travel(S.future, S.past) : travel(S.past, S.future); }
});

(async () => {
  try {
    keyer = new Keyer($('#view')); keyer.onrestore = dirty;
    await store.open(); navigator.storage?.persist?.();
    const all = await store.projects();
    await openProject(all.find(p => p.id === pref('last', '')) || all[0] || store.newProject('Proyecto 1'));
    window.__croma = { S, player, media, store, cam, keyer };
    if (!S.bench) await runBench(false);
    requestAnimationFrame(frame); go('rec');
  } catch (e) { console.error(e); empty('No se puede abrir Trampantojo', e.message || 'Prueba con Chrome actualizado y sin modo incógnito.', ['Reintentar', () => location.reload()]); }
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => {});
})();
