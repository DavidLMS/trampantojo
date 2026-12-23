// Prueba de extremo a extremo en Chrome con una cámara simulada.
// Uso: node tests/e2e.mjs [carpeta de capturas] [flujo|proyectos|movil|raros|fotogramas|offline]
// Las partes son independientes: se pueden lanzar a la vez (ver tests/todo.sh).
import { createRequire } from 'node:module'; import { execSync, execFileSync, spawn } from 'node:child_process'; import { mkdtempSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const { chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright');
const tmp = mkdtempSync(join(tmpdir(), 'croma-')), shots = process.argv[2] || tmp, PORT = 8123 + Math.floor(Math.random() * 500), URL_ = `http://localhost:${PORT}/`;
// Vídeo en el que cada fotograma lleva su número escrito en 10 barras blancas o negras
const numbered = (f, rate, n, codec) => { const W = 640, H = 360, buf = Buffer.alloc(W * H * n); for (let k = 0; k < n; k++) for (let y = 0; y < H; y++) for (let b = 0; b < 10; b++) if (k >> b & 1) buf.fill(255, (k * H + y) * W + b * 64, (k * H + y) * W + b * 64 + 64); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', rate, '-i', '-', ...codec, f], { input: buf }); };
if (process.argv[3] === 'fotogramas') numbered(`${tmp}/cam.mjpeg`, '30', 600, ['-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p']);
else execSync(`ffmpeg -y -loglevel error -i assets/demo.mp4 -an -c:v mjpeg -q:v 4 ${tmp}/cam.mjpeg`);
const srv = spawn('python3', ['-m', 'http.server', String(PORT)], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 600));
let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'ok ' : 'MAL'} ${n} ${x}`); if (!c) bad++; };
const b = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${tmp}/cam.mjpeg`] });
const errs = [], part = process.argv[3], run = n => !part || part === n;
async function page(opt) { const c = await b.newContext({ permissions: ['camera', 'microphone'], serviceWorkers: 'block', ...opt }), p = await c.newPage(); p.setDefaultTimeout(10000); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); return p; }
// Lee píxeles del lienzo justo después de dibujar
const px = (p, pts) => p.evaluate(pts => new Promise(r => requestAnimationFrame(() => { const { keyer, player } = __croma, c = keyer.canvas, o = keyer.gl; const old = keyer.render.bind(keyer); player.dirty = true; keyer.render = f => { old(f); keyer.render = old; const u = new Uint8Array(4); r(pts.map(([x, y]) => { o.readPixels(Math.floor(x * c.width), Math.floor((1 - y) * c.height), 1, 1, o.RGBA, o.UNSIGNED_BYTE, u); return [...u].slice(0, 3); })); }; })), pts);
const green = ([r, g, b]) => g > r * 1.25 && g > b * 1.25;
const T = (p, t) => p.getByRole('button', { name: t, exact: true });
const tab = (p, t) => p.getByRole('tab', { name: t }).click();
const PTS = [[.06, .5], [.94, .3], [.25, .12]];
const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', f]));
try {
  if (run('flujo')) {
  const p = await page({ viewport: { width: 1280, height: 752 } });
  await p.goto(URL_); await p.waitForFunction(() => window.__croma?.S.stream && __croma.cam.videoWidth, null, { timeout: 20000 }); await p.waitForTimeout(1800);
  ok('prueba de rendimiento', await p.evaluate(() => !!__croma.S.bench?.preview), JSON.stringify(await p.evaluate(() => __croma.S.bench)));
  let c = await px(p, PTS); ok('directo: el verde desaparece', !c.some(green), JSON.stringify(c));
  const col = await p.evaluate(() => __croma.S.p.live.key); ok('detecta el color', green(col.color.map(x => x * 255)), JSON.stringify(col));
  await p.screenshot({ path: `${shots}/1-grabar.png` });
  await p.getByRole('button', { name: 'Máscara' }).click(); await p.waitForTimeout(200);
  c = await px(p, [...PTS, [.5, .8]]); ok('máscara limpia', c.slice(0, 3).every(x => x[0] < 8) && c[3][0] > 247, JSON.stringify(c)); await p.screenshot({ path: `${shots}/2-mascara.png` });
  await p.getByRole('button', { name: 'Final' }).click();
  await p.evaluate(() => { __croma.S.wait = 0; });
  await p.locator('#recBtn').click(); await p.waitForTimeout(3200); await p.locator('#recBtn').click();
  await p.waitForFunction(() => __croma.S.p.clips.length === 1, null, { timeout: 15000 });
  const raw = await p.evaluate(() => { const c = __croma.S.p.clips[0], m = __croma.media.get(c.mediaId); return { t: m.blob.type, d: m.dur, w: m.w, out: c.out }; }); ok('toma guardada', raw.d > 2.5 && raw.d < 4.5 && raw.w > 0, JSON.stringify(raw));
  await tab(p, 'Cámara'); await p.getByLabel('Qué guardar').selectOption('mix'); await p.locator('#recBtn').click(); await p.waitForTimeout(2200); await p.locator('#recBtn').click();
  await p.waitForFunction(() => __croma.S.p.clips.length === 2, null, { timeout: 15000 }); ok('grabación ya montada', await p.evaluate(() => !__croma.S.p.clips[1].look.key.on));
  await p.locator('#takes').click(); await p.waitForTimeout(600); await T(p, 'Añadir').click(); await T(p, 'Vídeo de ejemplo').click(); await p.waitForFunction(() => __croma.S.p.clips.length === 3, null, { timeout: 15000 }); await p.waitForTimeout(800);
  // Ejemplo: seleccionar el tercero, cambiar de fondo, cortar y reproducir
  await p.evaluate(() => { const { player, store, S } = __croma; player.seek(store.layout(S.p)[2].start + 4); }); await p.waitForTimeout(500);
  await tab(p, 'Fondo'); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Espacio' }).click(); await p.waitForTimeout(500);
  c = await px(p, PTS); ok('montaje: fondo nuevo, sin verde', !c.some(green) && c[0][2] > c[0][0], JSON.stringify(c));
  await p.screenshot({ path: `${shots}/3-montar.png` });
  await T(p, 'Cortar').click(); ok('cortar', await p.evaluate(() => { const c = __croma.S.p.clips; return c.length === 4 && Math.abs(c[2].out - c[3].in) < 1e-6 && c[3].bgOff > 3; }));
  await tab(p, 'Texto'); await p.getByPlaceholder(/Corresponsal/).fill('Corresponsal en Saturno'); await p.locator('#ruler').click({ position: { x: 5, y: 10 } });
  ok('rótulo guardado', await p.evaluate(() => __croma.S.p.clips[3].text.v.includes('Saturno')));
  await p.getByRole('button', { name: 'Deshacer' }).click(); await p.getByRole('button', { name: 'Rehacer' }).click(); ok('deshacer y rehacer', await p.evaluate(() => __croma.S.p.clips[3].text.v.includes('Saturno')));
  const h = p.locator('.clip.sel b.r'), bx = await h.boundingBox(), o0 = await p.evaluate(() => __croma.S.p.clips.find(c => c.id === __croma.S.sel).out); await p.mouse.move(bx.x + 10, bx.y + 20); await p.mouse.down(); await p.mouse.move(bx.x - 30, bx.y + 20, { steps: 4 }); await p.mouse.up();
  ok('recortar arrastrando', await p.evaluate(o => __croma.S.p.clips[0].out < o, o0));
  await p.evaluate(() => __croma.player.seek(0)); await T(p, 'Reproducir').click(); const tt = await p.evaluate(() => __croma.store.total(__croma.S.p)); await p.waitForFunction(() => !__croma.player.playing, null, { timeout: (tt + 8) * 1000 }); ok('reproduce los cuatro clips seguidos', await p.evaluate(() => Math.abs(__croma.player.t - __croma.store.total(__croma.S.p)) < .1), `${tt.toFixed(1)} s`);
  // Fondo de vídeo en bucle y música, por la vía normal de archivos
  execSync(`ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=640x360:d=2:r=25 -pix_fmt yuv420p ${tmp}/fondo.mp4; ffmpeg -y -loglevel error -f lavfi -i sine=440:d=3 ${tmp}/musica.mp3`);
  await p.evaluate(() => { const { player, store, S } = __croma; player.seek(store.layout(S.p)[3].start + 3); }); await p.locator('.clip').nth(3).click(); await tab(p, 'Fondo');
  let fc = p.waitForEvent('filechooser'); await T(p, 'Subir').click(); await (await fc).setFiles(`${tmp}/fondo.mp4`); await p.waitForFunction(() => __croma.media.get(__croma.S.p.clips[3].look.bg.id)?.kind === 'video');
  await tab(p, 'Sonido'); fc = p.waitForEvent('filechooser'); await T(p, 'Añadir música').click(); await (await fc).setFiles(`${tmp}/musica.mp3`); await p.waitForFunction(() => !!__croma.S.p.music); await p.waitForTimeout(700);
  // Exportar
  for (const q of [480, 1080]) {
    await p.locator('[data-go=out]').click(); await p.getByLabel(new RegExp(`^${q}p`)).check(); await T(p, 'Exportar vídeo').click(); if (q === 1080) await p.screenshot({ path: `${shots}/5-exportando.png` });
    await p.getByText('Vídeo listo').waitFor({ timeout: 90000 }); const info = await p.locator('#out .hint').textContent();
    const b64 = await p.evaluate(async () => { const r = new FileReader(); r.readAsDataURL(window.__out); await new Promise(o => { r.onload = o; }); return r.result.split(',')[1]; }), f = `${tmp}/out${q}.mp4`; writeFileSync(f, Buffer.from(b64, 'base64'));
    const j = probe(f), v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio'), want = await p.evaluate(() => __croma.store.total(__croma.S.p));
    ok(`exportar ${q}p`, v.height === q && v.codec_name === 'h264' && a?.codec_name === 'aac' && +v.nb_read_frames === Math.round(want * 30) && Math.abs(j.format.duration - want) < .2, `${v.width}x${v.height} ${v.nb_read_frames} fotogramas, ${info}`);
    const vol = execSync(`ffmpeg -i ${f} -af volumedetect -vn -f null - 2>&1 | grep max_volume`).toString(); ok('lleva sonido', +vol.match(/(-?[\d.]+) dB/)[1] > -40, vol.trim().slice(-20));
    if (q === 480) { execSync(`ffmpeg -y -loglevel error -i ${f} -vf fps=1,scale=320:-1,tile=5x4 -frames:v 1 ${shots}/6-hoja.png`); }
  }
  await p.context().close(); }
  // Persistencia
  if (run('proyectos')) {
  const p = await page({ viewport: { width: 1280, height: 752 } }); await p.goto(URL_); await p.waitForFunction(() => window.__croma?.S.stream, null, { timeout: 20000 });
  await p.locator('[data-go=edit]').click(); await T(p, 'Vídeo de ejemplo').click(); await p.waitForFunction(() => __croma.S.p.clips.length === 1); await p.waitForTimeout(900);
  await p.reload(); await p.waitForFunction(() => window.__croma?.S.p.clips.length === 1, null, { timeout: 15000 }); ok('el proyecto sigue tras recargar', true);
  await p.locator('[data-go=edit]').click(); await p.waitForTimeout(900); await p.locator('#proj').click(); await p.screenshot({ path: `${shots}/7-proyectos.png` });
  await T(p, 'Proyecto nuevo').click(); await p.waitForTimeout(400); await p.locator('#proj').click(); await p.getByRole('button', { name: 'Borrar Proyecto 1' }).click(); await T(p, 'Borrar').click(); await p.waitForTimeout(500);
  ok('borrar proyecto borra sus vídeos', await p.evaluate(async () => { const l = await __croma.store.projects(); return l.length === 1 && l[0].name !== 'Proyecto 1' && await new Promise(r => { const q = indexedDB.open('trampantojo'); q.onsuccess = () => { const n = q.result.transaction('media').objectStore('media').count(); n.onsuccess = () => r(n.result === 0); }; }); }));
  await p.context().close(); }
  // Móvil en vertical
  if (run('movil')) {
  const m = await page({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await m.goto(URL_); await m.waitForFunction(() => window.__croma?.S.stream, null, { timeout: 20000 }); await m.waitForTimeout(1500); await m.screenshot({ path: `${shots}/8-movil-grabar.png` });
  await m.locator('[data-go=edit]').click(); await m.getByRole('button', { name: 'Vídeo de ejemplo' }).click(); await m.waitForFunction(() => __croma.S.p.clips.length === 1); await m.waitForTimeout(900); await m.screenshot({ path: `${shots}/9-movil-montar.png` });
  ok('móvil sin desbordes', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await m.context().close(); }
  // Caminos menos habituales
  if (run('raros')) {
    execSync(`ffmpeg -y -loglevel error -i assets/demo.mp4 -t 2 -vf "transpose=2,crop=720:1280" -c:v libx264 -pix_fmt yuv420p -c:a copy ${tmp}/v.mp4; ffmpeg -y -loglevel error -display_rotation 90 -i ${tmp}/v.mp4 -c copy ${tmp}/girado.mp4; ffmpeg -y -loglevel error -i assets/demo.mp4 -t 2 -vf "scale=640:360,drawbox=c=0x00ff00:t=0:w=10" -c:v libx264 ${tmp}/ia.mp4; ffmpeg -y -loglevel error -f lavfi -i color=c=purple:s=1280x720 -frames:v 1 ${tmp}/ia.jpg`);
    const x = await page({ viewport: { width: 1280, height: 752 } }), CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, sent = [];
    await x.addInitScript(() => { const o = AudioEncoder.isConfigSupported; AudioEncoder.isConfigSupported = c => c.codec.startsWith('mp4a') ? Promise.resolve({ supported: false, config: c }) : o.call(AudioEncoder, c); });
    await x.route(/fal\.(run|ai|media)/, r => { const q = r.request(), u = q.url(), j = o => r.fulfill({ json: o, headers: CORS }); if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
      if (u.includes('/initiate')) return j({ upload_url: 'https://v3.fal.media/up', file_url: 'https://v3.fal.media/in.mp4' }); if (u.endsWith('/up')) { sent.push(['up', q.postDataBuffer().length]); return r.fulfill({ status: 200, headers: CORS }); }
      if (u.endsWith('.mp4')) return r.fulfill({ path: `${tmp}/ia.mp4`, contentType: 'video/mp4', headers: CORS }); if (u.endsWith('.jpg')) return r.fulfill({ path: `${tmp}/ia.jpg`, contentType: 'image/jpeg', headers: CORS });
      if (u.endsWith('/status')) return j({ status: 'COMPLETED' }); if (u.endsWith('/res-img')) return j({ images: [{ url: 'https://v3.fal.media/o.jpg' }] }); if (u.endsWith('/res-vid')) return j({ video: { url: 'https://v3.fal.media/o.mp4' } });
      sent.push([u, q.postDataJSON(), q.headers().authorization]); return j({ status_url: 'https://queue.fal.run/x/status', response_url: 'https://queue.fal.run/x/' + (u.includes('flux') ? 'res-img' : 'res-vid') }); });
    await x.goto(URL_); await x.waitForFunction(() => window.__croma?.S.stream, null, { timeout: 20000 }); await x.locator('[data-go=edit]').click();
    let fc = x.waitForEvent('filechooser'); await T(x, 'Importar').click(); await (await fc).setFiles(`${tmp}/girado.mp4`); await x.waitForFunction(() => __croma.S.p.clips.length === 1); await x.waitForTimeout(700);
    await x.evaluate(() => { __croma.S.p.aspect = '16:9'; }); const PT = [[.05, .5], [.5, .8], [.5, .2]], prev = await px(x, PT);
    await tab(x, 'Fondo'); await T(x, 'Crear con IA').click(); await x.getByLabel('Descripción').fill('un aula'); await x.locator('#fk').fill('clave-falsa'); await x.getByRole('button', { name: /^Crear imagen/ }).click(); await x.waitForFunction(() => __croma.media.get(__croma.S.p.clips[0].look.bg.id)?.kind === 'image', null, { timeout: 15000 });
    ok('IA: crear imagen', sent.at(-1)[2] === 'Key clave-falsa' && sent.at(-1)[1].image_size === 'landscape_16_9');
    await T(x, 'Crear con IA').click(); await x.getByLabel('Qué crear').selectOption('v5'); await x.getByLabel('Descripción').fill('olas'); await x.getByRole('button', { name: /^Crear vídeo/ }).click(); await x.waitForFunction(() => __croma.media.get(__croma.S.p.clips[0].look.bg.id)?.kind === 'video', null, { timeout: 15000 }); ok('IA: crear vídeo', sent.at(-1)[1].duration === 5);
    await x.evaluate(() => { const c = __croma.S.p.clips[0]; c.look.bg = { type: 'color', id: '', color: '#ff00ff', blur: 0 }; }); await x.waitForTimeout(300); const pv = await px(x, PT);
    const exp = async f => { await x.locator('[data-go=out]').click(); await x.getByLabel(/^480p/).check(); await T(x, 'Exportar vídeo').click(); await x.getByText('Vídeo listo').waitFor({ timeout: 60000 }); const b64 = await x.evaluate(async () => { const r = new FileReader(); r.readAsDataURL(window.__out); await new Promise(o => { r.onload = o; }); return r.result.split(',')[1]; }); writeFileSync(f, Buffer.from(b64, 'base64')); return probe(f); };
    const j = await exp(`${tmp}/g.mp4`); ok('sin AAC propio usa el de reserva', j.streams.some(s => s.codec_name === 'aac'));
    const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', `${tmp}/g.mp4`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 }), W = 854, at = ([u, v]) => { const i = (Math.floor(v * 480) * W + Math.floor(u * W)) * 3; return [...raw.subarray(i, i + 3)]; }, ex = PT.map(at);
    ok('vídeo girado: exportación igual que la vista previa', ex.every((c, i) => c.every((k, n) => Math.abs(k - pv[i][n]) < 40)), JSON.stringify({ pv, ex }));
    await x.locator('[data-go=edit]').click(); await tab(x, 'Croma'); await T(x, 'Recortar este clip con IA').click(); await x.screenshot({ path: `${shots}/10-ia.png` }); const id0 = await x.evaluate(() => __croma.S.p.clips[0].mediaId); await x.getByRole('button', { name: /^Recortar \d/ }).click(); await x.waitForFunction(i => __croma.S.p.clips[0].mediaId !== i, id0, { timeout: 20000 }); ok('IA: recortar clip', sent.some(s => s[0] === 'up' && s[1] > 1000) && sent.at(-1)[1].background_color === 'Green');
    await x.locator('[data-go=rec]').click(); await x.evaluate(() => { __croma.S.prev = 'auto'; __croma.S.auto = 1080; window.__slow = setInterval(() => { const t = performance.now(); while (performance.now() - t < 70); }, 75); }); await x.waitForFunction(() => __croma.S.auto < 1080, null, { timeout: 15000 }); ok('baja la calidad si va lenta', true); await x.evaluate(() => clearInterval(window.__slow)); await x.context().close();
  }
  // Precisión de fotograma
  if (run('fotogramas')) {
    const BARS = Array.from({ length: 10 }, (_, b) => [(b + .5) / 10, .5]), num = c => c.reduce((a, x, b) => a + (x[0] > 128 ? 1 << b : 0), 0);
    const seen = async (p, f) => { await p.evaluate(f => __croma.player.seekFrame(f), f); await p.waitForFunction(() => { const s = __croma.player.slot(__croma.player.at().c); return s.fg.readyState >= 2 && !s.fg.seeking && s.want == null; }); return num(await px(p, BARS)); };
    const exported = async (p, q) => { await p.locator('[data-go=out]').click(); await p.getByLabel(new RegExp(`^${q}p`)).check(); await T(p, 'Exportar vídeo').click(); await p.getByText('Vídeo listo').waitFor({ timeout: 60000 }); const b64 = await p.evaluate(async () => { const r = new FileReader(); r.readAsDataURL(window.__out); await new Promise(o => { r.onload = o; }); return r.result.split(',')[1]; }), f = `${tmp}/n.mp4`; writeFileSync(f, Buffer.from(b64, 'base64')); const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', f, '-fps_mode', 'passthrough', '-vf', 'scale=100:10', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e8 }); return Array.from({ length: raw.length / 1000 }, (_, k) => BARS.reduce((a, _x, b) => a + (raw[k * 1000 + 505 + b * 10] > 128 ? 1 << b : 0), 0)); };
    const p = await page({ viewport: { width: 1280, height: 752 } }); await p.goto(URL_); await p.waitForFunction(() => window.__croma?.S.stream, null, { timeout: 20000 });
    for (const [rate, fps] of [['30', 30], ['25', 25], ['24', 24], ['30000/1001', 30], ['60', 60]]) {
      const f = `${tmp}/n${fps}.mp4`, n = 90; numbered(f, rate, n, ['-c:v', 'libx264', '-bf', '2', '-g', '45', '-pix_fmt', 'yuv420p']);
      await p.locator('#proj').click(); await T(p, 'Proyecto nuevo').click(); await p.waitForTimeout(200); await p.locator('[data-go=edit]').click(); const fc = p.waitForEvent('filechooser'); await T(p, 'Importar').click(); await (await fc).setFiles(f); await p.waitForFunction(() => __croma.S.p.clips.length === 1);
      const st = await p.evaluate(() => [__croma.S.p.fps, __croma.store.frames(__croma.S.p)]), bad = []; for (let k = 0; k < n; k += fps === 30 ? 1 : 3) { const v = await seen(p, k); if (v !== k) bad.push([k, v]); }
      ok(`${rate} fps: se ve cada fotograma pedido`, st[0] === fps && st[1] === n && !bad.length, JSON.stringify([st, bad.slice(0, 5)]));
      // Cortar en el 37, quitar el 38..40 y acabar en el 71, todo con los botones
      await seen(p, 37); await T(p, 'Cortar').click(); await p.waitForTimeout(80); const first = await seen(p, 37), last = await seen(p, 36); await seen(p, 38); await T(p, 'Cortar').click(); await seen(p, 41); await T(p, 'Empezar aquí').click(); await p.waitForTimeout(80); await seen(p, 38 + 30); await T(p, 'Acabar aquí').click(); await p.waitForTimeout(80);
      const want = [...Array(38).keys(), ...Array.from({ length: 31 }, (_, i) => 41 + i)], len = await p.evaluate(() => __croma.store.layout(__croma.S.p).map(r => r.n));
      const see = []; for (const k of [0, 36, 37, 38, 39, 67, 68]) see.push(await seen(p, k)); const out = await exported(p, 480);
      ok(`${rate} fps: cortes exactos`, first === 37 && last === 36 && JSON.stringify(len) === '[37,1,31]' && JSON.stringify(see) === JSON.stringify([0, 36, 37, 38, 39, 67, 68].map(k => want[k])), JSON.stringify([len, see]));
      ok(`${rate} fps: el vídeo exportado tiene justo esos fotogramas`, JSON.stringify(out) === JSON.stringify(want), out.length === want.length ? '' : `${out.length} y no ${want.length}`);
      if (rate === '30') {
        await p.locator('[data-go=edit]').click(); await seen(p, 20); await p.getByRole('button', { name: 'Fotograma siguiente' }).click(); await p.getByRole('button', { name: 'Fotograma siguiente' }).click(); await p.getByRole('button', { name: 'Fotograma anterior' }).click(); ok('botones de avanzar uno a uno', await p.evaluate(() => __croma.player.f) === 21); await p.keyboard.press('ArrowRight'); ok('flechas del teclado', await p.evaluate(() => __croma.player.f) === 22);
        await T(p, 'Ver fotogramas').click(); await p.waitForTimeout(200); await p.screenshot({ path: `${shots}/11-fotogramas.png` });
        const h = await p.locator('.clip.sel b.r').boundingBox(); await p.locator('#line').evaluate((e, x) => { e.scrollLeft += x - 500; }, h.x); const h2 = await p.locator('.clip.sel b.r').boundingBox(); await p.mouse.move(h2.x + 11, h2.y + 20); await p.mouse.down(); await p.mouse.move(h2.x + 11 - 26 * 3, h2.y + 20, { steps: 5 }); await p.mouse.up(); ok('arrastrar el borde tres fotogramas', await p.evaluate(() => __croma.store.layout(__croma.S.p)[0].n) === 34, String(await p.evaluate(() => __croma.store.layout(__croma.S.p)[0].n)));
        await p.locator('#time').click(); await p.getByLabel('Minutos:segundos:fotogramas').fill('0:01:05'); await T(p, 'Ir').click(); ok('ir a un tiempo exacto', await p.evaluate(() => __croma.player.f) === 35);
        await p.evaluate(() => __croma.player.seekFrame(0)); await T(p, 'Reproducir').click(); await p.waitForTimeout(700); await T(p, 'Pausa').click(); const f = await p.evaluate(() => __croma.player.f); ok('al pausar queda en un fotograma exacto', f > 5 && await seen(p, f) === f, String(f));
      }
    }
    // Toma grabada con la cámara: lo exportado coincide con lo visto, fotograma a fotograma
    await p.locator('#proj').click(); await T(p, 'Proyecto nuevo').click(); await p.waitForFunction(() => __croma.S.stream && __croma.cam.videoWidth); await p.waitForTimeout(500); await p.evaluate(() => { __croma.S.wait = 0; __croma.S.p.live.key.on = false; }); await p.locator('#recBtn').click(); await p.waitForTimeout(2300); await p.locator('#recBtn').click(); await p.waitForFunction(() => __croma.S.p.clips.length === 1, null, { timeout: 15000 }); await p.locator('#takes').click();
    const N = await p.evaluate(() => __croma.store.frames(__croma.S.p)), a = []; for (let k = 0; k < N; k++) a.push(await seen(p, k)); const z = await exported(p, 480), jumps = a.slice(1).map((v, i) => v - a[i]).filter(d => d !== 1).length;
    ok('toma de cámara: vista previa y exportación iguales', JSON.stringify(a) === JSON.stringify(z), `${N} fotogramas; ${jumps} repetidos o saltados por la cámara`);
    await p.context().close();
  }
  // Sin conexión
  if (run('offline')) { const o = await page({ serviceWorkers: 'allow' }); await o.goto(URL_); await o.evaluate(() => navigator.serviceWorker.ready); await o.waitForTimeout(1500); await o.context().setOffline(true); await o.reload(); await o.waitForFunction(() => window.__croma?.S.p, null, { timeout: 15000 }); ok('abre sin conexión', true); await o.context().close(); }
} catch (e) { ok('ejecución', false, e.stack); } finally { const real = errs.filter(e => !/favicon|ERR_INTERNET_DISCONNECTED/.test(e)); ok('sin errores en consola', !real.length, real.slice(0, 5).join(' | ')); await Promise.race([b.close(), new Promise(r => setTimeout(r, 4000))]); srv.kill(); console.log('Capturas:', shots); process.exit(bad ? 1 : 0); }
