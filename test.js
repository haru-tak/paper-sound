#!/usr/bin/env node
// test.js — エンコードした画像を、そのまま／「撮影もどき」にしてデコードし、元と比べる
// 使い方: node 03_work/spectro-app/test.js [id ...]
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('./spectro-core.js');
const io = require('./node-io.js');

const ROOT = path.resolve(__dirname, '..', '..');
const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'spectro-spec.json'), 'utf8'));
const OUT = path.join(__dirname, 'test-out');
fs.mkdirSync(OUT, { recursive: true });
const ids = process.argv.slice(2).filter(a => !a.startsWith('--')).length ? process.argv.slice(2).filter(a => !a.startsWith('--'))
  : fs.readFileSync(path.join(ROOT, '03_work', 'ids.txt'), 'utf8').split('\n').map(l => l.split(/\s+/)[0]).filter(Boolean);

let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// 撮影もどき：紙の余白を足し、傾けて射影し、ぼかし、色かぶり・明るさのむら・ノイズを足す
function fakePhoto(src, o, sp) {
  const s = (sp || spec).print.px_per_unit, pad = 30 * s;
  const PW = src.width + 2 * pad, PH = src.height + 2 * pad;
  const W = o.W, H = Math.round(o.W * 3 / 4);
  // 紙の四隅が写る位置
  const cx = W / 2, cy = H / 2, sc = o.fill * W / PW, a = o.rot * Math.PI / 180;
  const quad = [[-PW / 2, -PH / 2], [PW / 2, -PH / 2], [PW / 2, PH / 2], [-PW / 2, PH / 2]].map(([x, y], i) => {
    const j = o.persp * W * [[1, 0], [-1, 0.5], [0, -1], [0.5, 1]][i][0];
    const k = o.persp * W * [[0, 1], [0.5, -1], [-1, 0], [1, 0.5]][i][1];
    return [cx + sc * (x * Math.cos(a) - y * Math.sin(a)) + j, cy + sc * (x * Math.sin(a) + y * Math.cos(a)) + k];
  });
  const Hinv = core.homography(quad, [[0, 0], [PW, 0], [PW, PH], [0, PH]]);
  const img = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [u, v] = core.applyH(Hinv, x + 0.5, y + 0.5), o3 = (y * W + x) * 3;
    if (u < 0 || v < 0 || u >= PW || v >= PH) { img[o3] = 70; img[o3 + 1] = 60; img[o3 + 2] = 55; continue; }
    const sx = Math.floor(u - pad), sy = Math.floor(v - pad);
    if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) { img[o3] = img[o3 + 1] = img[o3 + 2] = 255; continue; }
    const i4 = (sy * src.width + sx) * 4;
    img[o3] = src.data[i4]; img[o3 + 1] = src.data[i4 + 1]; img[o3 + 2] = src.data[i4 + 2];
  }
  blur(img, W, H, o.blur);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const light = 1 - o.shade * (x / W * 0.6 + y / H * 0.4), i3 = (y * W + x) * 3, i4 = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) {
      let c = img[i3 + k] / 255;
      c = o.black + (1 - o.black) * c;         // 黒が浮く（インクと紙）
      c = Math.pow(c, o.gamma) * o.gain[k] * light;
      out[i4 + k] = c * 255 + gauss() * o.noise;
    }
    out[i4 + 3] = 255;
  }
  return { width: W, height: H, data: out };
}
function blur(img, W, H, sigma) {
  if (!sigma) return;
  const r = Math.ceil(sigma * 3), k = []; let s = 0;
  for (let i = -r; i <= r; i++) { k.push(Math.exp(-i * i / (2 * sigma * sigma))); s += k[k.length - 1]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(img.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    let a = 0; for (let i = -r; i <= r; i++) a += img[(y * W + Math.min(W - 1, Math.max(0, x + i))) * 3 + c] * k[i + r]; tmp[(y * W + x) * 3 + c] = a;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    let a = 0; for (let i = -r; i <= r; i++) a += tmp[(Math.min(H - 1, Math.max(0, y + i)) * W + x) * 3 + c] * k[i + r]; img[(y * W + x) * 3 + c] = a;
  }
}

const CASES = {
  mild: { W: 2400, fill: 0.85, rot: 4, persp: 0.01, blur: 1.0, gain: [1, 0.97, 0.9], gamma: 1.05, black: 0.04, shade: 0.12, noise: 2 },
  harsh: { W: 2000, fill: 0.8, rot: -11, persp: 0.025, blur: 1.8, gain: [1, 0.9, 0.75], gamma: 1.2, black: 0.08, shade: 0.3, noise: 4 },
};

function run(img, label, id, ref, orig) {
  const t0 = Date.now();
  const corners = core.detectMarkers(img);
  if (!corners) return { label, err: '四隅が見つからない' };
  const dec = core.decodeImage(img, corners, spec);
  const gridErr = core.compareMatrices(ref, dec.v, spec);
  const M = core.matrixToMagnitude(dec.v, spec);
  const y = core.griffinLim(M, spec, 48);
  io.writeWav(path.join(OUT, `${id}_${label}.wav`), y, spec.audio.sample_rate);
  const back = core.encodeMatrix(y, spec.audio.sample_rate, spec);
  const audioErr = core.compareMatrices(orig, back, spec);
  return { label, gridErr, audioErr, conf: corners.confident, ms: Date.now() - t0 };
}


// ---- 共通のものさし（版によらない）----
// LSD: 細かいSTFT(512/64)のdBの差の平均。立ち上がりの前のにじみ(pre-echo): 鳴りはじめの40〜3ミリ秒前の大きさ(dB)
function measure(orig, rec, sr) {
  const n = 512, hop = 64, A = core.stft(orig, n, hop), B = core.stft(Float32Array.from({ length: orig.length }, (_, i) => rec[i] || 0), n, hop);
  const db = S => { const d = new Float32Array(S.re.length); let mx = -1e9; for (let i = 0; i < d.length; i++) { d[i] = 10 * Math.log10(S.re[i] ** 2 + S.im[i] ** 2 + 1e-20); if (d[i] > mx) mx = d[i]; } for (let i = 0; i < d.length; i++) d[i] = Math.max(-60, d[i] - mx); return d; };
  const a = db(A), b = db(B); let s = 0, c = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > -50 || b[i] > -50) { s += Math.abs(a[i] - b[i]); c++; }
  const env = x => { const w = Math.round(sr * 0.002), e = []; for (let i = 0; i + w <= x.length; i += w) { let q = 0; for (let j = 0; j < w; j++) q += (x[i + j] || 0) ** 2; e.push(Math.sqrt(q / w)); } return e; };
  const eo = env(orig), er = env(Float32Array.from({ length: orig.length }, (_, i) => rec[i] || 0));
  const po = Math.max(...eo), pr = Math.max(...er), on = eo.findIndex(v => v > 0.1 * po);
  let pre = 0; for (let i = Math.max(0, on - 20); i <= on - 2; i++) pre = Math.max(pre, er[i]);
  const onR = er.findIndex(v => v > 0.1 * pr);
  return { lsd: s / c, pre: on >= 2 ? 20 * Math.log10(pre / pr + 1e-9) : NaN, onsetMs: (onR - on) * 2 };
}

function compare() {
  const specs = { v2: spec, v3: JSON.parse(fs.readFileSync(path.join(__dirname, 'spectro-spec-v3.json'), 'utf8')) };
  if (process.argv.includes('--wide')) { specs.v3w = JSON.parse(JSON.stringify(specs.v3)); specs.v3w.audio.n_fft = 1024; }
  const color = {}; for (const l of fs.readFileSync(path.join(ROOT, '03_work', 'colors.csv'), 'utf8').split('\n')) { const [k, , hex] = l.trim().split(','); if (k) color[k] = hex; }
  const kigo = {}; for (const l of fs.readFileSync(path.join(ROOT, '03_work', 'ids.txt'), 'utf8').split('\n')) { const [id, k] = l.trim().split(/\s+/); if (id) kigo[id] = k; }
  const out = ['id\t版\t条件\tLSD(dB)\tにじみ(dB)\t立ち上がりのずれ(ms)\t版の判定'];
  for (const id of ids) {
    const raw = io.readWav(path.join(ROOT, '02_assets', 'sound-v3', id + '.wav')), sr = raw.sr;
    const samples = new Float32Array(raw.samples.length + Math.round(sr * 0.1)); samples.set(raw.samples, Math.round(sr * 0.1)); // 頭に0.1秒の無音
    const orig = core.resample(samples, sr, 22050);
    const m0 = measure(orig, orig, 22050);
    for (const [ver, sp] of Object.entries(specs)) {
      const v = core.encodeMatrix(samples, sr, sp);
      const png = (() => { const r = core.renderImage(v, color[kigo[id]], sp); const d = new Uint8ClampedArray(r.width * r.height * 4); for (let i = 0; i < r.width * r.height; i++) { d[i * 4] = r.data[i * 3]; d[i * 4 + 1] = r.data[i * 3 + 1]; d[i * 4 + 2] = r.data[i * 3 + 2]; d[i * 4 + 3] = 255; } return { width: r.width, height: r.height, data: d }; })();
      const imgs = { clean: png };
      for (const [name, o] of Object.entries(CASES)) imgs[name] = fakePhoto(png, o, sp);
      if (ver === 'v3' && id === 'himawari') io.writePng(path.join(OUT, 'v3_himawari_photo_harsh.png'), { ...imgs.harsh, channels: 4 });
      for (const [name, im] of Object.entries(imgs)) {
        const corners = core.detectMarkers(im);
        if (!corners) { out.push(`${id}\t${ver}\t${name}\t四隅なし`); continue; }
        const got = core.identifySpec(im, corners, [specs.v2, specs.v3]);
        const dec = core.decodeImage(im, corners, sp);
        const y = core.griffinLim(core.matrixToMagnitude(dec.v, sp), sp, 48);
        io.writeWav(path.join(OUT, `oneshot_${id}_${ver}_${name}.wav`), y, 22050);
        const m = measure(orig, y, 22050);
        out.push(`${id}\t${ver}\t${name}\t${m.lsd.toFixed(1)}\t${m.pre.toFixed(0)}\t${m.onsetMs}\t${got.version === sp.version ? 'ok' : 'NG(' + got.version + ')'}`);
      }
    }
    io.writeWav(path.join(OUT, `oneshot_${id}_orig.wav`), orig, 22050);
    console.log(out.slice(-3 * Object.keys(specs).length).join('\n'), `\n(元の音のにじみ ${m0.pre.toFixed(0)}dB)`);
  }
  fs.writeFileSync(path.join(OUT, 'compare.tsv'), out.join('\n') + '\n');
}

if (process.argv.includes('--compare')) { compare(); return; }
const rows = [];
for (const id of ids) {
  const { samples, sr } = io.readWav(path.join(ROOT, '02_assets', 'sound', id + '.wav'));
  const orig = core.encodeMatrix(samples, sr, spec);
  const png = io.readPng(path.join(ROOT, '02_assets', 'spectro-v2', id + '.png'));
  // 参考：画像を通さずに行列から直接もどした音（Griffin-Limそのものの限界）
  const yIdeal = core.griffinLim(core.matrixToMagnitude(orig, spec), spec, 48);
  io.writeWav(path.join(OUT, `${id}_ideal.wav`), yIdeal, spec.audio.sample_rate);
  const ideal = core.compareMatrices(orig, core.encodeMatrix(yIdeal, spec.audio.sample_rate, spec), spec);
  const res = [run(png, 'clean', id, orig, orig)];
  for (const [name, o] of Object.entries(CASES)) {
    const ph = fakePhoto(png, o);
    if (id === ids[0]) io.writePng(path.join(OUT, `${id}_photo_${name}.png`), { width: ph.width, height: ph.height, data: ph.data, channels: 4 });
    res.push(run(ph, name, id, orig, orig));
  }
  const fmt = r => r.err ? `${r.label}: ${r.err}` : `${r.label}: 画像${r.gridErr.toFixed(1)}dB 音${r.audioErr.toFixed(1)}dB${r.conf ? '' : '(向き自信なし)'}`;
  const line = `${id}\t直接 音${ideal.toFixed(1)}dB\t` + res.map(fmt).join('\t');
  console.log(line); rows.push(line);
}
fs.writeFileSync(path.join(OUT, 'results.tsv'), rows.join('\n') + '\n');
