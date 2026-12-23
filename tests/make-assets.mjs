// Genera el vídeo de ejemplo (muñeco sobre tela verde con luz irregular) y los iconos.
// Uso: node tests/make-assets.mjs   (necesita Playwright y ffmpeg)
import { createRequire } from 'node:module'; import { spawn, execSync } from 'node:child_process'; import { writeFileSync, readFileSync } from 'node:fs';
const { chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright');
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage();
await p.setContent('<canvas width=1280 height=720></canvas>');
await p.evaluate(() => {
  const c = document.querySelector('canvas'), x = c.getContext('2d');
  window.draw = i => {
    const t = i / 30, g = x.createRadialGradient(560, 300, 80, 640, 380, 860); g.addColorStop(0, '#43b85c'); g.addColorStop(.6, '#2f9a49'); g.addColorStop(1, '#1d6a32');
    x.fillStyle = g; x.fillRect(0, 0, 1280, 720);
    x.strokeStyle = 'rgba(10,60,25,.22)'; x.lineWidth = 9; for (const k of [180, 930, 1090]) { x.beginPath(); x.moveTo(k, 0); x.bezierCurveTo(k + 30, 240, k - 30, 480, k + 14, 720); x.stroke(); }
    const y = Math.sin(t * 2) * 5, X = 640; x.lineCap = x.lineJoin = 'round';
    x.fillStyle = 'rgba(8,50,22,.28)'; x.beginPath(); x.ellipse(X + 70, 470, 170, 290, 0, 0, 7); x.fill();
    x.fillStyle = '#6e3b22'; x.beginPath(); x.ellipse(X, 235 + y, 112, 128, 0, 0, 7); x.fill();
    x.fillStyle = '#d99b77'; x.fillRect(X - 30, 330 + y, 60, 70);
    x.fillStyle = '#b8402f'; x.beginPath(); x.moveTo(X - 175, 720); x.quadraticCurveTo(X - 170, 400 + y, X - 40, 385 + y); x.lineTo(X + 40, 385 + y); x.quadraticCurveTo(X + 170, 400 + y, X + 175, 720); x.fill();
    const a = -1.05 + Math.sin(t * 6) * .28, ex = X + 215, ey = 470 + y; x.strokeStyle = '#a53628'; x.lineWidth = 58; x.beginPath(); x.moveTo(X + 120, 450 + y); x.lineTo(ex, ey); x.lineTo(ex + Math.cos(a) * 95, ey + Math.sin(a) * 95); x.stroke();
    x.fillStyle = '#e8ad89'; x.beginPath(); x.arc(ex + Math.cos(a) * 140, ey + Math.sin(a) * 140, 32, 0, 7); x.fill();
    x.beginPath(); x.ellipse(X, 255 + y, 84, 102, 0, 0, 7); x.fill();
    x.fillStyle = '#6e3b22'; x.beginPath(); x.ellipse(X - 14, 172 + y, 88, 40, -.15, 0, 7); x.fill();
    x.fillStyle = '#26201d'; const bl = i % 90 < 5 ? 1.5 : 9; x.beginPath(); x.ellipse(X - 32, 250 + y, 8, bl, 0, 0, 7); x.ellipse(X + 32, 250 + y, 8, bl, 0, 0, 7); x.fill();
    x.fillStyle = '#7c2f2a'; x.beginPath(); x.ellipse(X, 306 + y, 22, 5 + Math.abs(Math.sin(t * 9)) * 9, 0, 0, 7); x.fill();
    x.fillStyle = '#f3efe6'; x.font = '700 38px system-ui'; x.textAlign = 'center'; x.fillText('HOLA', X, 570 + y);
    return c.toDataURL('image/jpeg', .95).split(',')[1];
  };
});
const f = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-f', 'lavfi', '-i', 'aevalsrc=0.12*sin(2*PI*(330+110*floor(mod(t*2\\,3)))*t)*exp(-4*mod(t*2\\,1)):s=48000:d=8', '-vf', 'noise=alls=5:allf=t', '-c:v', 'libx264', '-crf', '25', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', 'assets/demo.mp4'], { stdio: ['pipe', 'inherit', 'inherit'] });
for (let i = 0; i < 240; i++) f.stdin.write(Buffer.from(await p.evaluate(i => draw(i), i), 'base64'));
f.stdin.end(); await new Promise(r => f.on('close', r));
for (const s of [192, 512]) { await p.setViewportSize({ width: s, height: s }); await p.setContent(`<style>body{margin:0}svg{width:${s}px;height:${s}px;display:block}</style>` + readFileSync('icon.svg')); await p.screenshot({ path: `assets/icon-${s}.png` }); }
await b.close();
