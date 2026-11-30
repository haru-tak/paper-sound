#!/usr/bin/env node
// test_small.js — 引き出し（A4横）に2列×3段で並べた小さな帯を、1本ねらって撮る「撮影もどき」
// 帯の幅 W mm を変えて、音に戻るかを見る。
// 使い方: node 03_work/spectro-app/test_small.js [id ...]
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('./spectro-core.js');
const io = require('./node-io.js');

const ROOT = path.resolve(__dirname, '..', '..');
const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'spectro-spec-v3.json'), 'utf8'));
const OUT = path.join(__dirname, 'test-out');
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['kawazu', 'himawari', 'iwashigumo', 'yuki', 'takibi'];
const WIDTHS = [123, 90, 70, 50];
const ASPECT = spec.layout.width / spec.layout.height;
const PAGE = [297, 210], GAP = [10, 8]; // 帯どうしのすきま（mm）。せまめにして隣が写りやすくする

let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };

function blurRGBA(img, sigma) {
  const W = img.width, H = img.height, d = img.data, r = Math.ceil(sigma * 3), k = []; let s = 0;
  for (let i = -r; i <= r; i++) { k.push(Math.exp(-i * i / (2 * sigma * sigma))); s += k[k.length - 1]; }
  const kk = k.map(x => x / s), tmp = new Float32Array(W * H * 3), out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { let a = 0; for (let i = -r; i <= r; i++) a += d[(y * W + Math.min(W - 1, Math.max(0, x + i))) * 4 + c] * kk[i + r]; tmp[(y * W + x) * 3 + c] = a; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { for (let c = 0; c < 3; c++) { let a = 0; for (let i = -r; i <= r; i++) a += tmp[(Math.min(H - 1, Math.max(0, y + i)) * W + x) * 3 + c] * kk[i + r]; out[(y * W + x) * 4 + c] = a; } out[(y * W + x) * 4 + 3] = 255; }
  return { width: W, height: H, data: out };
}

// 頁の上の点(mm) → 色。帯は2列×3段、n番目は (n%2, floor(n/2))
function makePage(strips, Wmm) {
  const Hmm = Wmm / ASPECT, x0 = (PAGE[0] - 2 * Wmm - GAP[0]) / 2, y0 = (PAGE[1] - 3 * Hmm - 2 * GAP[1]) / 2;
  const pos = strips.map((_, n) => [x0 + (n % 2) * (Wmm + GAP[0]), y0 + Math.floor(n / 2) * (Hmm + GAP[1])]);
  return {
    pos, Hmm,
    at(xm, ym, out) {
      if (xm < 0 || ym < 0 || xm > PAGE[0] || ym > PAGE[1]) { out[0] = 70; out[1] = 60; out[2] = 55; return; }
      for (let n = 0; n < strips.length; n++) {
        const [px, py] = pos[n], u = (xm - px) / Wmm, v = (ym - py) / Hmm;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) {
          const s = strips[n], x = u * s.width - 0.5, y = v * s.height - 0.5, xi = Math.max(0, Math.min(s.width - 2, Math.floor(x))), yi = Math.max(0, Math.min(s.height - 2, Math.floor(y))), fx = x - xi, fy = y - yi;
          for (let c = 0; c < 3; c++) { const g = (xx, yy) => s.data[(yy * s.width + xx) * 4 + c]; out[c] = (g(xi, yi) * (1 - fx) + g(xi + 1, yi) * fx) * (1 - fy) + (g(xi, yi + 1) * (1 - fx) + g(xi + 1, yi + 1) * fx) * fy; }
          return;
        }
      }
      out[0] = out[1] = out[2] = 255;
    },
  };
}

function shoot(page, target, Wmm, frameMm, o) {
  const W = 3000, H = 2250, [px, py] = page.pos[target], cx = px + Wmm / 2 + o.aim[0], cy = py + page.Hmm / 2 + o.aim[1];
  const mmPerPx = frameMm / W, a = o.rot * Math.PI / 180;
  // カメラの四隅 → 頁(mm)。少し台形にする
  const cam = [[0, 0], [W, 0], [W, H], [0, H]];
  const pg = cam.map(([x, y], i) => {
    const dx = (x - W / 2) * mmPerPx * (1 + o.persp * (i < 2 ? 1 : -1)), dy = (y - H / 2) * mmPerPx;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  });
  const Hm = core.homography(cam, pg), raw = new Float32Array(W * H * 3), c = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [u, v] = core.applyH(Hm, x + 0.5, y + 0.5); page.at(u, v, c); raw.set(c, (y * W + x) * 3); }
  // カメラのぼけ
  const tmp = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) { tmp.data[i * 4] = raw[i * 3]; tmp.data[i * 4 + 1] = raw[i * 3 + 1]; tmp.data[i * 4 + 2] = raw[i * 3 + 2]; }
  const b = blurRGBA(tmp, o.blur), d = b.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const light = 1 - o.shade * (x / W * 0.6 + y / H * 0.4), i = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) { let v = d[i + k] / 255; v = o.black + (1 - o.black) * v; d[i + k] = Math.pow(v, o.gamma) * o.gain[k] * light * 255 + gauss() * o.noise; }
  }
  return b;
}

function lsd(orig, rec) {
  const n = 512, hop = 64, A = core.stft(orig, n, hop), B = core.stft(Float32Array.from({ length: orig.length }, (_, i) => rec[i] || 0), n, hop);
  const db = S => { const d = new Float32Array(S.re.length); let mx = -1e9; for (let i = 0; i < d.length; i++) { d[i] = 10 * Math.log10(S.re[i] ** 2 + S.im[i] ** 2 + 1e-20); if (d[i] > mx) mx = d[i]; } for (let i = 0; i < d.length; i++) d[i] = Math.max(-60, d[i] - mx); return d; };
  const a = db(A), b = db(B); let s = 0, c = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > -50 || b[i] > -50) { s += Math.abs(a[i] - b[i]); c++; }
  return s / c;
}

const OPT = { aim: [3, -2], rot: 5, persp: 0.02, blur: 1.2, gain: [1, 0.95, 0.85], gamma: 1.1, black: 0.06, shade: 0.2, noise: 3 };
const INK = 0.08; // にじみ（mm）
const lines = ['id\t帯の幅mm\t撮り方\t結果\tLSD(dB)\t参考:画像そのまま'];
const TARGET = 2; // 2段目の左
for (const id of ids) {
  const dir = path.join(ROOT, '02_assets', 'spectro-v3', id), files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
  const pngs = files.map(f => io.readPng(path.join(dir, f)));
  const n = files[TARGET].replace('.png', '');
  const { samples, sr } = io.readWav(path.join(ROOT, '02_assets', 'sound-v3', id, n + '.wav'));
  const orig = core.resample(samples, sr, 22050);
  const refs = files.map(f => { const w = io.readWav(path.join(ROOT, '02_assets', 'sound-v3', id, f.replace('.png', '.wav'))); return core.encodeMatrix(w.samples, w.sr, spec); });
  const c0 = core.detectMarkers(pngs[TARGET]);
  const base = lsd(orig, core.griffinLim(core.matrixToMagnitude(core.decodeImage(pngs[TARGET], c0, spec).v, spec), spec, 48));
  for (const Wmm of WIDTHS) {
    const pxPerMm = pngs[0].width / Wmm, inked = pngs.map(p => blurRGBA(p, INK * pxPerMm));
    const page = makePage(inked, Wmm);
    for (const [label, frame] of [['寄って撮る', Wmm * 1.35], ['頁ぜんぶ', 320]]) {
      const ph = shoot(page, TARGET, Wmm, frame, OPT);
      if (id === ids[0] && (Wmm === 123 || Wmm === 50)) {
        const jpg = path.join(OUT, `small_${id}_${Wmm}mm_${label === '頁ぜんぶ' ? 'page' : 'close'}.png`);
        io.writePng(jpg, { ...ph, channels: 4 });
      }
      const cs = core.detectMarkers(ph);
      let res = '四隅なし', L = NaN;
      if (cs) {
        const got = core.identifySpec(ph, cs, [spec]);
        const dec = core.decodeImage(ph, cs, got);
        const y = core.griffinLim(core.matrixToMagnitude(dec.v, spec), spec, 48);
        L = lsd(orig, y);
        const errs = refs.map(r => core.compareMatrices(r, dec.v, spec)), pk = errs.indexOf(Math.min(...errs));
        res = pk === TARGET ? 'ok' : '別の帯(' + pk + ')';
        io.writeWav(path.join(OUT, `small_${id}_${n}_${Wmm}mm_${label}.wav`), y, 22050);
      }
      const line = `${id}/${n}\t${Wmm}\t${label}\t${res}\t${L.toFixed(1)}\t${base.toFixed(1)}`;
      console.log(line); lines.push(line);
    }
  }
}
fs.writeFileSync(path.join(OUT, 'small.tsv'), lines.join('\n') + '\n');
