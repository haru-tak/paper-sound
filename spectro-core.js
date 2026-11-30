// spectro-core.js — paper-sound のスペクトログラムの共通部品（ブラウザとNodeの両方で使う）
// 決まりは spectro-spec.json。外部ライブラリなし。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpectroCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- 周波数・時間の目盛り ----------
  const mel = f => 2595 * Math.log10(1 + f / 700);
  const imel = m => 700 * (Math.pow(10, m / 2595) - 1);

  function rowMel(spec, r) { // 行r（上から0）の中心のmel
    const F = spec.freq, m0 = mel(F.f_min), m1 = mel(F.f_max);
    return m0 + (F.rows - 1 - r + 0.5) / F.rows * (m1 - m0);
  }
  // 周波数f → 行の位置（小数）
  function freqToRow(spec, f) {
    const F = spec.freq, m0 = mel(F.f_min), m1 = mel(F.f_max);
    return F.rows - 1 + 0.5 - (mel(f) - m0) / (m1 - m0) * F.rows;
  }
  const colTime = (spec, c) => (c + 0.5) * spec.time.seconds / spec.time.columns;

  // ---------- FFT（2の累乗・複素数・その場で） ----------
  const fftCache = {};
  function getFFT(n) {
    if (fftCache[n]) return fftCache[n];
    const rev = new Uint32Array(n), bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
    function fft(re, im, inverse) {
      for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      const sg = inverse ? 1 : -1;
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = 0, k = 0; j < half; j++, k += step) {
            const wr = cos[k], wi = sg * sin[k];
            const a = i + j, b = a + half;
            const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
            re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          }
        }
      }
      if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
    return (fftCache[n] = fft);
  }
  function hann(n) { const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); return w; }

  // 中心合わせのSTFT。戻り値 {re, im, frames, bins}
  function stft(x, n, hop) {
    const fft = getFFT(n), w = hann(n), bins = n / 2 + 1;
    const frames = Math.floor(x.length / hop) + 1;
    const RE = new Float32Array(frames * bins), IM = new Float32Array(frames * bins);
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let j = 0; j < frames; j++) {
      const s0 = j * hop - n / 2;
      for (let i = 0; i < n; i++) { const s = s0 + i; re[i] = (s >= 0 && s < x.length) ? x[s] * w[i] : 0; im[i] = 0; }
      fft(re, im, false);
      for (let k = 0; k < bins; k++) { RE[j * bins + k] = re[k]; IM[j * bins + k] = im[k]; }
    }
    return { re: RE, im: IM, frames, bins };
  }
  function istft(S, n, hop, length) {
    const fft = getFFT(n), w = hann(n), bins = n / 2 + 1;
    const y = new Float64Array(length), wsum = new Float64Array(length);
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let j = 0; j < S.frames; j++) {
      for (let k = 0; k < bins; k++) { re[k] = S.re[j * bins + k]; im[k] = S.im[j * bins + k]; }
      for (let k = 1; k < n / 2; k++) { re[n - k] = re[k]; im[n - k] = -im[k]; }
      fft(re, im, true);
      const s0 = j * hop - n / 2;
      for (let i = 0; i < n; i++) { const s = s0 + i; if (s >= 0 && s < length) { y[s] += re[i] * w[i]; wsum[s] += w[i] * w[i]; } }
    }
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = wsum[i] > 1e-6 ? y[i] / wsum[i] : 0;
    return out;
  }

  // ---------- 音 → v の行列（エンコード） ----------
  // 44.1kHz → 22.05kHz（窓付きsincのローパスで半分に間引く）。それ以外は線形補間
  function resample(x, srIn, srOut) {
    if (srIn === srOut) return Float32Array.from(x);
    if (srIn === 2 * srOut) {
      const taps = 64, fc = 0.45 / 2 * 2; // 出力ナイキストの0.9倍（入力サンプルあたり0.225）
      const h = []; let sum = 0;
      for (let i = -taps; i <= taps; i++) {
        const t = i, s = t === 0 ? 2 * 0.225 : Math.sin(2 * Math.PI * 0.225 * t) / (Math.PI * t);
        const win = 0.42 + 0.5 * Math.cos(Math.PI * i / taps) + 0.08 * Math.cos(2 * Math.PI * i / taps);
        h.push(s * win); sum += s * win;
      }
      void fc;
      const out = new Float32Array(Math.floor(x.length / 2));
      for (let o = 0; o < out.length; o++) {
        let acc = 0; const c = o * 2;
        for (let i = -taps; i <= taps; i++) { const s = c + i; if (s >= 0 && s < x.length) acc += x[s] * h[i + taps]; }
        out[o] = acc / sum;
      }
      return out;
    }
    const L = Math.floor(x.length * srOut / srIn), out = new Float32Array(L);
    for (let o = 0; o < L; o++) { const p = o * srIn / srOut, i = Math.floor(p), f = p - i; out[o] = (x[i] || 0) * (1 - f) + (x[i + 1] || 0) * f; }
    return out;
  }

  function melWeights(spec) { // 行ごとの三角の重み（ビンに対して）
    const A = spec.audio, F = spec.freq, bins = A.n_fft / 2 + 1, binHz = A.sample_rate / A.n_fft;
    const dm = (mel(F.f_max) - mel(F.f_min)) / F.rows;
    const rows = [];
    for (let r = 0; r < F.rows; r++) {
      const mc = rowMel(spec, r), fc = imel(mc);
      const lo = Math.min(imel(mc - dm), fc - binHz), hi = Math.max(imel(mc + dm), fc + binHz);
      const ks = [], ws = []; let sum = 0;
      for (let k = Math.max(0, Math.floor(lo / binHz)); k <= Math.min(bins - 1, Math.ceil(hi / binHz)); k++) {
        const f = k * binHz; let w = 0;
        if (f > lo && f <= fc) w = (f - lo) / (fc - lo); else if (f > fc && f < hi) w = (hi - f) / (hi - fc);
        if (w > 0) { ks.push(k); ws.push(w); sum += w; }
      }
      rows.push({ ks, ws: ws.map(w => w / sum) });
    }
    return rows;
  }

  // 音（任意のsr）→ v[rows*columns]（行優先、上の行から）
  function encodeMatrix(samples, sr, spec) {
    const A = spec.audio, T = spec.time, F = spec.freq;
    const x = resample(samples, sr, A.sample_rate);
    const S = stft(x, A.n_fft, A.hop), bins = S.bins;
    const P = new Float32Array(S.frames * bins);
    for (let i = 0; i < P.length; i++) P[i] = S.re[i] * S.re[i] + S.im[i] * S.im[i];
    const W = melWeights(spec), colDur = T.seconds / T.columns, frameDur = A.hop / A.sample_rate;
    const M = new Float64Array(F.rows * T.columns);
    for (let c = 0; c < T.columns; c++) {
      const tc = colTime(spec, c);
      const j0 = Math.max(0, Math.ceil((tc - colDur) / frameDur)), j1 = Math.min(S.frames - 1, Math.floor((tc + colDur) / frameDur));
      if (j0 > j1) continue; // 音の外
      const fw = []; let fs = 0;
      for (let j = j0; j <= j1; j++) { const w = 1 - Math.abs(j * frameDur - tc) / colDur; if (w > 0) { fw.push([j, w]); fs += w; } }
      for (let r = 0; r < F.rows; r++) {
        const { ks, ws } = W[r]; let acc = 0;
        for (const [j, w] of fw) { let a = 0; for (let q = 0; q < ks.length; q++) a += P[j * bins + ks[q]] * ws[q]; acc += a * w; }
        M[r * T.columns + c] = fs > 0 ? acc / fs : 0;
      }
    }
    let ref = 0; for (const p of M) if (p > ref) ref = p;
    const dbr = spec.level.db_range, v = new Float32Array(M.length);
    for (let i = 0; i < M.length; i++) {
      const db = 10 * Math.log10(M[i] / ref + 1e-30);
      v[i] = Math.min(1, Math.max(0, (db + dbr) / dbr));
    }
    return v;
  }

  // ---------- 色 ----------
  const hexToRgb = h => { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16)); };
  function rampColor(v, rgb) {
    const white = [255, 255, 255], dark = rgb.map(c => c * 0.45);
    if (v <= 0.5) { const t = v / 0.5; return white.map((w, i) => Math.round(w + (rgb[i] - w) * t)); }
    const t = (v - 0.5) / 0.5; return rgb.map((c, i) => Math.round(c + (dark[i] - c) * t));
  }

  // v行列 → 印刷用画像 {width, height, data(RGB)}
  function renderImage(v, hex, spec, s) {
    s = s || spec.print.px_per_unit;
    const L = spec.layout, T = spec.time, F = spec.freq, rgb = hexToRgb(hex);
    const W = L.width * s, H = L.height * s, data = new Uint8Array(W * H * 3).fill(255);
    const fill = (x0, y0, x1, y1, col) => {
      for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) {
        const o = (y * W + x) * 3; data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2];
      }
    };
    // 印
    const ms = L.markers.size;
    for (const k of ['TL', 'TR', 'BL', 'BR']) {
      const [cx, cy] = L.markers.centers[k];
      if (L.markers.shapes[k] === 'circle') {
        const R = ms / 2 * s;
        for (let y = Math.floor((cy - ms / 2) * s); y < Math.ceil((cy + ms / 2) * s); y++)
          for (let x = Math.floor((cx - ms / 2) * s); x < Math.ceil((cx + ms / 2) * s); x++) {
            const dx = x + 0.5 - cx * s, dy = y + 0.5 - cy * s;
            if (dx * dx + dy * dy <= R * R) { const o = (y * W + x) * 3; data[o] = data[o + 1] = data[o + 2] = 0; }
          }
      } else fill((cx - ms / 2) * s, (cy - ms / 2) * s, (cx + ms / 2) * s, (cy + ms / 2) * s, [0, 0, 0]);
    }
    // 版の点（第3版から。版の数だけ小さな黒い四角）
    if (L.version_dots) {
      const D = L.version_dots;
      for (let i = 0; i < spec.version; i++) { const x = D.x + i * D.pitch; fill((x - D.size / 2) * s, (D.y - D.size / 2) * s, (x + D.size / 2) * s, (D.y + D.size / 2) * s, [0, 0, 0]); }
    }
    // スペクトログラム
    const G = L.spectrogram, cw = G.w / T.columns, rh = G.h / F.rows;
    for (let r = 0; r < F.rows; r++) for (let c = 0; c < T.columns; c++) {
      const val = v[r * T.columns + c]; if (val <= 0) continue;
      fill((G.x + c * cw) * s, (G.y + r * rh) * s, (G.x + (c + 1) * cw) * s, (G.y + (r + 1) * rh) * s, rampColor(val, rgb));
    }
    // 濃さの目盛り
    const K = L.scale, n = spec.color.scale_steps;
    for (let i = 0; i < n; i++) {
      const x0 = (K.x + i * K.pitch) * s, y0 = K.y * s, x1 = x0 + K.swatch_w * s, y1 = y0 + K.swatch_h * s;
      if (i === 0) { fill(x0, y0, x1, y1, [190, 190, 190]); fill(x0 + 2, y0 + 2, x1 - 2, y1 - 2, [255, 255, 255]); }
      else fill(x0, y0, x1, y1, rampColor(i / (n - 1), rgb));
    }
    return { width: W, height: H, data };
  }

  // ---------- 射影変換 ----------
  // src[i]=[x,y] → dst[i]=[x,y] の3x3行列
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const n = 8;
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      for (let r = 0; r < n; r++) if (r !== c) {
        const f = A[r][c] / A[c][c];
        for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const h = b.map((v, i) => v / A[i][i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }
  const applyH = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };

  // ---------- 四隅の印を見つける ----------
  // img = {width, height, data: RGBA}
  function toGray(img, maxSide) {
    const sc = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
    const g = new Float32Array(w * h), cnt = new Float32Array(w * h), d = img.data;
    for (let y = 0; y < img.height; y++) {
      const gy = Math.min(h - 1, Math.floor(y * sc));
      for (let x = 0; x < img.width; x++) {
        const o = (y * img.width + x) * 4, gi = gy * w + Math.min(w - 1, Math.floor(x * sc));
        g[gi] += 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]; cnt[gi]++;
      }
    }
    for (let i = 0; i < g.length; i++) g[i] /= cnt[i] || 1;
    return { g, w, h, sc };
  }

  function detectMarkers(img, aspects) {
    const { g, w, h, sc } = toGray(img, 1600);
    // 局所平均より十分暗い所を「黒」とする
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    const R = Math.max(8, Math.round(Math.max(w, h) / 12));
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
      const m = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      mask[y * w + x] = g[y * w + x] < m * 0.55 ? 1 : 0;
    }
    // つながった塊ごとに形を調べる
    const lab = new Int32Array(w * h).fill(-1), comps = [], stack = [];
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || lab[i] >= 0) continue;
      const id = comps.length; let a = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, border = false, pts = [];
      stack.push(i); lab[i] = id;
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p - x) / w;
        a++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; pts.push(p);
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
        const nb = [p - 1, p + 1, p - w, p + w];
        for (let q = 0; q < 4; q++) {
          const n = nb[q]; if (n < 0 || n >= w * h) continue;
          if ((q === 0 && x === 0) || (q === 1 && x === w - 1)) continue;
          if (mask[n] && lab[n] < 0) { lab[n] = id; stack.push(n); }
        }
      }
      const cx = sx / a, cy = sy / a, vxx = sxx / a - cx * cx, vyy = syy / a - cy * cy, vxy = sxy / a - cx * cy;
      const tr = vxx + vyy, det = vxx * vyy - vxy * vxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
      let rmax = 0; for (const p of pts) { const x = p % w, y = (p - x) / w, d2 = (x - cx) ** 2 + (y - cy) ** 2; if (d2 > rmax) rmax = d2; }
      comps.push({ a, cx, cy, border, aspect: Math.sqrt(l1 / l2), fillE: a / (4 * Math.PI * Math.sqrt(l1 * l2)), round: Math.sqrt(rmax) / Math.sqrt(a) });
    }
    const cand = comps.filter(c => !c.border && c.a >= 30 && c.aspect < 2.2 && c.fillE > 0.8 && c.fillE < 1.12);
    if (cand.length < 4) return null;
    // まず「丸い印＋3つの四角が決まりの縦横比で並ぶ組」を探す（隣の帯が写っていても、写真の真ん中の1本を選ぶ）
    let four = chooseQuad(cand, w, h, aspects || [532 / 232, 532 / 196]);
    if (!four) {
      // 見つからなければ、いちばん外側の4つ（斜め4方向の端）
      const pick = f => cand.reduce((b, c) => (f(c) > f(b) ? c : b));
      four = [pick(c => -c.cx - c.cy), pick(c => c.cx - c.cy), pick(c => c.cx + c.cy), pick(c => c.cy - c.cx)];
    }
    if (new Set(four).size < 4) return null;
    const areas = four.map(c => c.a);
    if (Math.max(...areas) / Math.min(...areas) > 4) return null;
    // 時計回りに並べ、いちばん丸いものを右下にする
    const mx = four.reduce((s, c) => s + c.cx, 0) / 4, my = four.reduce((s, c) => s + c.cy, 0) / 4;
    four.sort((p, q) => Math.atan2(p.cy - my, p.cx - mx) - Math.atan2(q.cy - my, q.cx - mx));
    // 細かい位置を元の解像度で測りなおす
    const refined = four.map(c => refineMarker(img, c.cx / sc, c.cy / sc, Math.sqrt(c.a) / sc));
    let bi = 0; refined.forEach((m, i) => { if (m.round < refined[bi].round) bi = i; });
    const order = [0, 1, 2, 3].map(k => refined[(bi + k) % 4]); // BR, BL, TL, TR
    const rs = refined.map(m => m.round).sort((a, b) => a - b);
    return { TL: order[2].p, TR: order[3].p, BR: order[0].p, BL: order[1].p, confident: rs[0] < rs[1] * 0.93 };
  }

  // 丸い候補を右下とみなし、左上の候補との対角線から右上・左下の位置を予想して、近い候補があれば組にする
  function chooseQuad(cand, w, h, aspects) {
    // 小さく写ると丸と四角の見分けがあやしいので、どの候補も対角の両端として試す（向きはあとで決める）
    let best = null;
    for (const B of cand) for (const T of cand) {
      if (T === B) continue;
      const ar = B.a / T.a; if (ar > 2.5 || ar < 0.4) continue;
      const dx = B.cx - T.cx, dy = B.cy - T.cy, D = Math.hypot(dx, dy), phi = Math.atan2(dy, dx);
      if (D < 6 * Math.sqrt(T.a)) continue;
      for (const asp of aspects) {
        const t = Math.atan2(1, asp), cw = D * Math.cos(t), ch = D * Math.sin(t);
        const pTR = [T.cx + cw * Math.cos(phi - t), T.cy + cw * Math.sin(phi - t)];
        const pBL = [T.cx + ch * Math.cos(phi + Math.PI / 2 - t), T.cy + ch * Math.sin(phi + Math.PI / 2 - t)];
        const near = p => { let bc = null, bd = Infinity; for (const c of cand) { if (c === T || c === B) continue; const r = c.a / T.a; if (r > 2.5 || r < 0.4) continue; const d = Math.hypot(c.cx - p[0], c.cy - p[1]); if (d < bd) { bd = d; bc = c; } } return [bc, bd]; };
        const [R, dr] = near(pTR), [L, dl] = near(pBL);
        if (!R || !L || R === L) continue;
        const err = (dr + dl) / D; if (err > 0.15) continue;
        // 写真の真ん中を囲む組を優先し、その中で予想との差が小さいもの
        const inside = pointInQuad([w / 2, h / 2], [T, R, B, L].map(c => [c.cx, c.cy]));
        // 真ん中を囲む組のうち、いちばん小さいもの（隣の帯をまたぐ大きな組をさける）
        const score = (inside ? 0 : 10) + D / Math.max(w, h) + err;
        if (!best || score < best.score) best = { score, four: [T, R, B, L] };
      }
    }
    return best && best.four;
  }
  function pointInQuad(p, q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      if (cr !== 0) { if (sign && Math.sign(cr) !== sign) return false; sign = Math.sign(cr); }
    }
    return true;
  }

  function refineMarker(img, cx, cy, size) {
    const W = img.width, H = img.height, d = img.data, r = Math.ceil(size * 1.2);
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
    const ww = x1 - x0 + 1, hh = y1 - y0 + 1, g = new Float32Array(ww * hh);
    let mn = 255, mxv = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const o = (y * W + x) * 4, v = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
      g[(y - y0) * ww + x - x0] = v; if (v < mn) mn = v; if (v > mxv) mxv = v;
    }
    const th = (mn + mxv) / 2, lab = new Uint8Array(ww * hh);
    // 中心にいちばん近い黒い点から塗りつぶす
    let start = -1, best = 1e18;
    for (let i = 0; i < ww * hh; i++) if (g[i] < th) { const x = i % ww + x0, y = Math.floor(i / ww) + y0, dd = (x - cx) ** 2 + (y - cy) ** 2; if (dd < best) { best = dd; start = i; } }
    if (start < 0) return { p: [cx, cy], round: 1 };
    const st = [start]; lab[start] = 1; let a = 0, sx = 0, sy = 0, sw = 0; const pts = [];
    while (st.length) {
      const p = st.pop(), x = p % ww, y = (p - x) / ww; pts.push(p);
      const wgt = Math.min(1, (th - g[p]) / (th - mn + 1e-6) * 2 + 0.0001); // ふちは軽く
      a++; sx += (x + 0.5) * wgt; sy += (y + 0.5) * wgt; sw += wgt;
      if (x > 0 && !lab[p - 1] && g[p - 1] < th) { lab[p - 1] = 1; st.push(p - 1); }
      if (x < ww - 1 && !lab[p + 1] && g[p + 1] < th) { lab[p + 1] = 1; st.push(p + 1); }
      if (y > 0 && !lab[p - ww] && g[p - ww] < th) { lab[p - ww] = 1; st.push(p - ww); }
      if (y < hh - 1 && !lab[p + ww] && g[p + ww] < th) { lab[p + ww] = 1; st.push(p + ww); }
    }
    const mx = sx / sw, my = sy / sw; let rmax = 0;
    for (const p of pts) { const x = p % ww + 0.5, y = Math.floor(p / ww) + 0.5, dd = (x - mx) ** 2 + (y - my) ** 2; if (dd > rmax) rmax = dd; }
    return { p: [mx + x0, my + y0], round: Math.sqrt(rmax) / Math.sqrt(a) };
  }

  // ---------- どの版の決まりか（左上の印の右の点を数える） ----------
  // specs: 決まりの配列。点を持つ版の決まりでその位置を見て、点の数と同じ版を返す。無ければ点の無い版
  function identifySpec(img, corners, specs) {
    const W = img.width, d = img.data;
    const lum = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= img.height) return 255; const o = (y * W + x) * 4; return 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]; };
    const meanLum = (H, u, v, r) => { let a = 0, n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const [x, y] = applyH(H, u + i * r, v + j * r); a += lum(x, y); n++; } return a / n; };
    // 1) 点が1つでも見えれば、その点を持つ版（ぼけて3つ数えられなくても取りこぼさない）
    // 2) 点が見えなければ、四隅の印の縦横比がいちばん近い版
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const ratio = (dist(corners.TL, corners.TR) + dist(corners.BL, corners.BR)) / (dist(corners.TL, corners.BL) + dist(corners.TR, corners.BR));
    const specRatio = s => { const c = s.layout.markers.centers; return (c.TR[0] - c.TL[0]) / (c.BL[1] - c.TL[1]); };
    const byRatio = specs.slice().sort((a, b) => Math.abs(Math.log(ratio / specRatio(a))) - Math.abs(Math.log(ratio / specRatio(b))));
    const dotted = [];
    for (const s of specs) {
      const D = s.layout.version_dots; if (!D) continue;
      const c = s.layout.markers.centers;
      const H = homography([c.TL, c.TR, c.BR, c.BL], [corners.TL, corners.TR, corners.BR, corners.BL]);
      let count = 0;
      for (let i = 0; i < 6; i++) {
        const x = D.x + i * D.pitch, dark = meanLum(H, x, D.y, D.size * 0.2);
        const white = (meanLum(H, x + D.pitch / 2, D.y, 0.5) + meanLum(H, x, D.y + D.pitch * 0.9, 0.5)) / 2;
        if (dark < white * 0.6) count++; else break;
      }
      if (count === s.version) return s;
      if (count > 0) dotted.push(s);
    }
    if (dotted.length) return dotted.sort((a, b) => byRatio.indexOf(a) - byRatio.indexOf(b))[0];
    return byRatio[0];
  }

  // ---------- 写真 → v の行列（デコード） ----------
  function decodeImage(img, corners, spec) {
    const L = spec.layout, T = spec.time, F = spec.freq, c = L.markers.centers;
    const H = homography([c.TL, c.TR, c.BR, c.BL], [corners.TL, corners.TR, corners.BR, corners.BL]);
    const W = img.width, Hh = img.height, d = img.data;
    const px = (x, y, out) => { // 双一次補間
      x -= 0.5; y -= 0.5;
      const x0 = Math.max(0, Math.min(W - 2, Math.floor(x))), y0 = Math.max(0, Math.min(Hh - 2, Math.floor(y)));
      const fx = Math.min(1, Math.max(0, x - x0)), fy = Math.min(1, Math.max(0, y - y0));
      for (let k = 0; k < 3; k++) {
        const a = d[(y0 * W + x0) * 4 + k], b = d[(y0 * W + x0 + 1) * 4 + k], e = d[((y0 + 1) * W + x0) * 4 + k], f = d[((y0 + 1) * W + x0 + 1) * 4 + k];
        out[k] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy;
      }
    };
    const tmp = [0, 0, 0];
    const sample = (u, v, ru, rv, n) => { // 中心(u,v)のまわり ±ru,±rv をn×nで平均
      const acc = [0, 0, 0];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const uu = u + (n === 1 ? 0 : (i / (n - 1) * 2 - 1) * ru), vv = v + (n === 1 ? 0 : (j / (n - 1) * 2 - 1) * rv);
        const [x, y] = applyH(H, uu, vv); px(x, y, tmp); acc[0] += tmp[0]; acc[1] += tmp[1]; acc[2] += tmp[2];
      }
      return acc.map(a => a / (n * n));
    };
    // 紙の白（照明のむら）を隙間で測る
    const G = L.spectrogram, WR = L.white_ref, N = 41;
    const line = (fn) => { const a = []; for (let i = 0; i < N; i++) a.push(fn(i / (N - 1))); return smoothMax(a); };
    const Top = line(s => sample(G.x + s * G.w, WR.top_y, 0.6, 1, 3));
    const Bot = line(s => sample(G.x + s * G.w, WR.bottom_y, 0.6, 1, 3));
    const Lft = line(t => sample(WR.left_x, G.y + t * G.h, 1, 0.6, 3));
    const Rgt = line(t => sample(WR.right_x, G.y + t * G.h, 1, 0.6, 3));
    const at = (arr, s) => { const p = Math.min(N - 1, Math.max(0, s * (N - 1))), i = Math.min(N - 2, Math.floor(p)), f = p - i; return [0, 1, 2].map(k => arr[i][k] * (1 - f) + arr[i + 1][k] * f); };
    const white = (u, v) => { // Coonsの面で内側を補間
      const s = Math.min(1, Math.max(0, (u - G.x) / G.w)), t = Math.min(1, Math.max(0, (v - G.y) / G.h));
      const T0 = at(Top, s), B0 = at(Bot, s), L0 = at(Lft, t), R0 = at(Rgt, t);
      const c00 = avg(Top[0], Lft[0]), c10 = avg(Top[N - 1], Rgt[0]), c01 = avg(Bot[0], Lft[N - 1]), c11 = avg(Bot[N - 1], Rgt[N - 1]);
      return [0, 1, 2].map(k => (1 - t) * T0[k] + t * B0[k] + (1 - s) * L0[k] + s * R0[k]
        - ((1 - s) * (1 - t) * c00[k] + s * (1 - t) * c10[k] + (1 - s) * t * c01[k] + s * t * c11[k]));
    };
    const norm = (rgb, u, v) => { const wh = white(u, v); return rgb.map((x, k) => x / Math.max(1, wh[k])); };
    // 濃さの目盛り
    const K = L.scale, n = spec.color.scale_steps, ref = [];
    for (let i = 0; i < n; i++) {
      const u = K.x + i * K.pitch + K.swatch_w / 2, v = K.y + K.swatch_h / 2;
      ref.push(norm(sample(u, v, K.swatch_w * 0.3, K.swatch_h * 0.25, 5), u, Math.min(v, G.y + G.h)));
    }
    // マスごとに色→v
    const cw = G.w / T.columns, rh = G.h / F.rows, out = new Float32Array(F.rows * T.columns);
    for (let r = 0; r < F.rows; r++) for (let cc = 0; cc < T.columns; cc++) {
      const u = G.x + (cc + 0.5) * cw, v = G.y + (r + 0.5) * rh;
      out[r * T.columns + cc] = colorToV(norm(sample(u, v, cw * 0.2, rh * 0.2, 2), u, v), ref);
    }
    return { v: out, ref, H };
  }
  const avg = (a, b) => a.map((x, i) => (x + b[i]) / 2);
  function smoothMax(a) { // 隙間に色がにじんだ点を除く：近所7点のうち明るい方の中央
    return a.map((_, i) => {
      const w = []; for (let j = Math.max(0, i - 3); j <= Math.min(a.length - 1, i + 3); j++) w.push(a[j]);
      w.sort((p, q) => (q[0] + q[1] + q[2]) - (p[0] + p[1] + p[2]));
      return w[Math.floor(w.length / 3)];
    });
  }
  function colorToV(c, ref) {
    let best = 1e18, bv = 0; const n = ref.length;
    for (let i = 0; i < n - 1; i++) {
      const a = ref[i], b = ref[i + 1], ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-9;
      let t = ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1] + (c[2] - a[2]) * ab[2]) / L2;
      t = Math.min(1, Math.max(0, t));
      const dd = (a[0] + t * ab[0] - c[0]) ** 2 + (a[1] + t * ab[1] - c[1]) ** 2 + (a[2] + t * ab[2] - c[2]) ** 2;
      if (dd < best) { best = dd; bv = (i + t) / (n - 1); }
    }
    return bv;
  }

  // ---------- v の行列 → 振幅 → Griffin-Lim ----------
  function matrixToMagnitude(v, spec, floor) {
    floor = floor == null ? 0.06 : floor;
    const A = spec.audio, T = spec.time, F = spec.freq, bins = A.n_fft / 2 + 1, binHz = A.sample_rate / A.n_fft, dbr = spec.level.db_range;
    // 最後に音のある列まで
    let last = 0;
    for (let c = 0; c < T.columns; c++) for (let r = 0; r < F.rows; r++) if (v[r * T.columns + c] > floor + 0.05) { last = c; break; }
    const seconds = Math.min(T.seconds, colTime(spec, last) + 0.15);
    const len = Math.round(seconds * A.sample_rate), frames = Math.floor(len / A.hop) + 1;
    const mag = new Float32Array(frames * bins);
    const rowPos = []; for (let k = 0; k < bins; k++) { const f = k * binHz; rowPos.push(f < F.f_min * 0.8 || f > F.f_max ? null : Math.min(F.rows - 1, Math.max(0, freqToRow(spec, f)))); }
    for (let j = 0; j < frames; j++) {
      const t = j * A.hop / A.sample_rate, cp = Math.min(T.columns - 1, Math.max(0, t / T.seconds * T.columns - 0.5));
      const c0 = Math.min(T.columns - 2, Math.floor(cp)), fc = cp - c0;
      for (let k = 0; k < bins; k++) {
        const rp = rowPos[k]; if (rp == null) continue;
        const r0 = Math.min(F.rows - 2, Math.floor(rp)), fr = rp - r0;
        const g = (r, c) => v[r * T.columns + c];
        let val = (g(r0, c0) * (1 - fc) + g(r0, c0 + 1) * fc) * (1 - fr) + (g(r0 + 1, c0) * (1 - fc) + g(r0 + 1, c0 + 1) * fc) * fr;
        if (val <= floor) continue;
        mag[j * bins + k] = Math.pow(10, (val * dbr - dbr) / 20);
      }
    }
    return { mag, frames, bins, length: len };
  }

  function griffinLim(M, spec, iters, onProgress) {
    iters = iters || 48;
    const A = spec.audio, n = A.n_fft, hop = A.hop, N = M.frames * M.bins, alpha = 0.99;
    let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let S = { re: new Float32Array(N), im: new Float32Array(N), frames: M.frames, bins: M.bins };
    for (let i = 0; i < N; i++) { const ph = rnd() * 2 * Math.PI; S.re[i] = M.mag[i] * Math.cos(ph); S.im[i] = M.mag[i] * Math.sin(ph); }
    let prev = null, C = S;
    for (let it = 0; it < iters; it++) {
      const Y = stft(istft(S, n, hop, M.length), n, hop);
      const c = { re: new Float32Array(N), im: new Float32Array(N), frames: M.frames, bins: M.bins };
      for (let i = 0; i < N; i++) { const a = Math.hypot(Y.re[i], Y.im[i]) || 1e-12; c.re[i] = M.mag[i] * Y.re[i] / a; c.im[i] = M.mag[i] * Y.im[i] / a; }
      if (prev) for (let i = 0; i < N; i++) { S.re[i] = c.re[i] + alpha * (c.re[i] - prev.re[i]); S.im[i] = c.im[i] + alpha * (c.im[i] - prev.im[i]); }
      else S = { re: Float32Array.from(c.re), im: Float32Array.from(c.im), frames: M.frames, bins: M.bins };
      prev = c; C = c;
      if (onProgress) onProgress((it + 1) / iters);
    }
    const y = istft(C, n, hop, M.length);
    let pk = 0; for (const s of y) pk = Math.max(pk, Math.abs(s));
    const g = pk > 0 ? 0.9 / pk : 1;
    // 頭と尻を短くフェード
    const fade = Math.round(0.005 * A.sample_rate);
    for (let i = 0; i < y.length; i++) { let e = 1; if (i < fade) e = i / fade; if (i > y.length - fade) e = (y.length - i) / fade; y[i] *= g * e; }
    return y;
  }

  // 2つのv行列の差（dB）。どちらかに音があるマスだけ
  function compareMatrices(a, b, spec) {
    const dbr = spec.level.db_range; let s = 0, n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] > 0.1 || b[i] > 0.1) { s += Math.abs(a[i] - b[i]) * dbr; n++; }
    return n ? s / n : 0;
  }

  return { mel, imel, rowMel, freqToRow, colTime, getFFT, stft, istft, resample, encodeMatrix, hexToRgb, rampColor, renderImage,
    homography, applyH, detectMarkers, identifySpec, decodeImage, colorToV, matrixToMagnitude, griffinLim, compareMatrices };
});
