// Reproduce el montaje: encadena los clips con sus fondos y la música.
import { layout, total, frames } from './store.js';
import { media, urlOf, bitmapOf } from './media.js';

function video(id, muted, loop) {
  const v = document.createElement('video');
  Object.assign(v, { src: urlOf(id), muted, loop, playsInline: true, preload: 'auto' });
  return v;
}
function free(v) { if (v instanceof HTMLVideoElement) { v.pause(); v.removeAttribute('src'); v.load(); } }

// Fondo de un "look": color, imagen o vídeo en bucle.
export class Backdrop {
  constructor(onready) { this.id = null; this.src = null; this.onready = onready; }
  set(look) {
    const id = look.bg.type === 'media' ? look.bg.id : null;
    if (id === this.id) return;
    free(this.src); this.id = id; this.src = null;
    if (!id) return this.onready();
    if (media.get(id)?.kind === 'video') {
      this.src = video(id, true, true);
      this.src.addEventListener('loadeddata', this.onready); this.src.addEventListener('seeked', this.onready);
    } else if (id.startsWith('s:') || media.has(id)) bitmapOf(id).then(b => { if (this.id === id) { this.src = b; this.onready(); } });
  }
  get isVideo() { return this.src instanceof HTMLVideoElement; }
  frame() { return this.isVideo ? (this.src.readyState >= 2 ? this.src : null) : this.src; }
  stamp() { return this.isVideo ? this.src.currentTime : 0; }
  at(t) { if (this.isVideo && this.src.duration) { const x = t % this.src.duration; if (Math.abs(this.src.currentTime - x) > .002) this.src.currentTime = x; } }
  play() { if (this.isVideo) this.src.play().catch(() => {}); }
  pause() { if (this.isVideo) this.src.pause(); }
  free() { free(this.src); this.id = this.src = null; }
}

export class Player {
  constructor() { this.p = null; this.t = 0; this.playing = false; this.dirty = true; this.slots = new Map(); this.music = null; this.musicId = null; this.last = 0; }

  setProject(p) { this.p = p; this.t = Math.min(this.t, total(p)); this.sync(); }
  close() { this.pause(); for (const s of this.slots.values()) this.drop(s); this.slots.clear(); if (this.music) { this.music.pause(); this.music = this.musicId = null; } }
  drop(s) { free(s.fg); s.back.free(); }

  // Fotograma del montaje que se está viendo.
  get f() { return Math.max(0, Math.min(frames(this.p) - 1, Math.floor(this.t * this.p.fps + .001))); }
  at() {
    const l = layout(this.p), f = this.f; if (!l.length) return null;
    return l.find(r => f < r.f0 + r.n) || l.at(-1);
  }

  slot(c) {
    let s = this.slots.get(c.id);
    if (s && s.mediaId !== c.mediaId) { this.drop(s); s = null; }
    if (!s) {
      const mark = () => { this.dirty = true; };
      s = { mediaId: c.mediaId, fg: null, back: new Backdrop(mark) };
      if (media.get(c.mediaId)?.kind === 'video') {
        s.fg = video(c.mediaId, false, false);
        s.fg.addEventListener('loadeddata', mark);
        s.fg.addEventListener('seeked', () => { mark(); if (s.want != null) { const w = s.want; s.want = null; s.fg.currentTime = w; } });
      } else if (media.has(c.mediaId)) bitmapOf(c.mediaId).then(b => { s.fg = b; mark(); });
      this.slots.set(c.id, s);
    }
    s.back.set(c.look);
    return s;
  }

  // Coloca todos los elementos en el instante actual y precarga el clip siguiente.
  sync() {
    this.dirty = true;
    if (!this.p) return;
    const cur = this.at(), l = layout(this.p), next = cur && l[l.findIndex(r => r.c === cur.c) + 1];
    const keep = new Set([cur?.c.id, next?.c.id]);
    for (const [id, s] of this.slots) if (!keep.has(id)) { this.drop(s); this.slots.delete(id); }
    if (cur) {
      // Siempre al centro del fotograma: justo en el borde, el navegador puede dar el anterior.
      const s = this.slot(cur.c), lt = (this.f - cur.f0 + .5) / this.p.fps;
      this.seekEl(s, cur.c.in + lt); s.back.at(cur.c.bgOff + lt);
    }
    if (next) { const s = this.slot(next.c), h = .5 / this.p.fps; this.seekEl(s, next.c.in + h); s.back.at(next.c.bgOff + h); s.back.pause(); s.fg?.pause?.(); }
    const mid = this.p.music?.id || null;
    if (mid !== this.musicId) { this.music?.pause(); this.music = mid && media.has(mid) ? new Audio(urlOf(mid)) : null; this.musicId = mid; }
  }
  seekEl(s, t) {
    if (!(s.fg instanceof HTMLVideoElement) || (!s.fg.seeking && Math.abs(s.fg.currentTime - t) < .002)) return;
    if (s.fg.seeking) s.want = t; else s.fg.currentTime = t;
  }

  seek(t) { this.seekFrame(Math.floor(t * this.p.fps + .001)); }
  seekFrame(f) { this.t = Math.max(0, Math.min(f, frames(this.p) - 1)) / this.p.fps; this.sync(); if (this.playing) this.start(); }
  step(d) { this.pause(); this.seekFrame(this.f + d); }

  play() {
    if (!this.p.clips.length) return;
    if (this.f >= frames(this.p) - 1) this.t = 0;
    this.playing = true; this.sync(); this.start();
  }
  start() {
    const cur = this.at(), s = this.slot(cur.c);
    if (s.fg instanceof HTMLVideoElement) { s.fg.volume = Math.min(1, cur.c.vol); s.fg.play().catch(() => {}); }
    s.back.play(); this.last = performance.now();
    if (this.music) {
      const d = this.music.duration || media.get(this.musicId).dur, x = this.t % d;
      if (Math.abs(this.music.currentTime - x) > .25) this.music.currentTime = x;
      this.music.loop = true; this.music.play().catch(() => {});
    }
  }
  pause() {
    const was = this.playing; this.playing = false; this.music?.pause();
    for (const s of this.slots.values()) { s.fg?.pause?.(); s.back.pause(); }
    if (was && this.p?.clips.length) this.seekFrame(this.f);   // se queda clavado en un fotograma exacto
  }

  tick(now) {
    if (!this.playing) return;
    const cur = this.at(), s = this.slot(cur.c), v = s.fg instanceof HTMLVideoElement ? s.fg : null;
    let lt = v ? v.currentTime - cur.c.in : this.t - cur.start + Math.min(.25, (now - this.last) / 1000);
    this.last = now;
    if (v && v.seeking) lt = this.t - cur.start;
    if (lt >= cur.len - .001 || v?.ended) {
      this.t = cur.start + cur.len;
      if (cur.f0 + cur.n >= frames(this.p)) { this.pause(); this.dirty = true; this.onend?.(); return; }
      v?.pause(); s.back.pause(); this.sync(); this.start();
    } else this.t = cur.start + Math.max(0, lt);
    if (this.music) this.music.volume = musicGain(this.p.music, this.t, total(this.p));
    this.dirty = true;
  }
}

export const musicGain = (m, t, tot) => Math.max(0, Math.min(1, m.vol * Math.min(1, t / 1, (tot - t) / 2)));
export const dimOf = (c, lt, len) => c.fade ? Math.max(0, Math.min(1, lt / .4, (len - lt) / .4)) : 1;
