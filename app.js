// app.js — paper-sound（画面の操作）
'use strict';
const $ = id => document.getElementById(id);
const MAX_SIDE = 3000; // 計算に使う写真の長い辺
const NAMES = [['kawazu', '蛙'], ['haruichiban', '春一番'], ['rakka', '落花'], ['uguisu', '鶯'], ['yudachi', '夕立'], ['kaminari', '雷'],
  ['semi', '蝉'], ['himawari', '向日葵'], ['iwashigumo', '鰯雲'], ['meigetsu', '名月'], ['momiji', '紅葉'], ['mushi', '虫'],
  ['takibi', '焚火'], ['yuki', '雪'], ['shimo', '霜'], ['tsurara', '氷柱']];
const SAMPLES = [['photo_v3_page.jpg', '蛙・6本並び（撮影もどき）'], ['photo_v3_himawari.jpg', '向日葵・ひと音（撮影もどき）'], ['photo_kawazu.jpg', '蛙・第2版（撮影もどき）'],
  ...NAMES.map(([id, n]) => ['v3/' + id + '.png', n + '・ひと音']), ...NAMES.map(([id, n]) => [id + '.png', n + '・第2版'])];
const SPEC_FILES = ['spectro-spec-v3.json', 'spectro-spec.json']; // 版の決まり。写真の点の数で選ぶ
let SPECS = [];

let spec = null, img = null, corners = null, audioCtx = null, lastAudio = null, worker = null;
const view = $('view'), vctx = view.getContext('2d');
let photoCanvas = null, dispScale = 1;

Promise.all(SPEC_FILES.map(f => fetch(f).then(r => r.json()))).then(a => { SPECS = a; spec = a[0]; }).catch(() => status('決まり(JSON)が読めません'));
function chooseSpec() { if (img && corners && SPECS.length) spec = SpectroCore.identifySpec(img, corners, SPECS); return spec; }
const verName = s => s.version >= 3 ? '第' + s.version + '版・ひと音' : '第' + s.version + '版';
for (const [id, name] of SAMPLES) { const o = document.createElement('option'); o.value = id; o.textContent = name; $('sample').appendChild(o); }

function status(msg, p) { $('status').textContent = msg; $('prog').style.width = p == null ? '0' : (p * 100).toFixed(0) + '%'; }

// ---------- 写真を読む ----------
async function loadBlob(blob) {
  status('写真を読んでいます');
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(blob); }); }
  await loadDrawable(bmp, bmp.width, bmp.height);
}
// 画像・動画のコマ（drawImageできるもの）を読む
async function loadDrawable(bmp, w0, h0) {
  if (stream) closeCam();
  const sc = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  photoCanvas = document.createElement('canvas');
  photoCanvas.width = Math.round(w0 * sc); photoCanvas.height = Math.round(h0 * sc);
  const pc = photoCanvas.getContext('2d', { willReadFrequently: true });
  pc.drawImage(bmp, 0, 0, photoCanvas.width, photoCanvas.height);
  const d = pc.getImageData(0, 0, photoCanvas.width, photoCanvas.height);
  img = { width: d.width, height: d.height, data: d.data };
  $('stage').classList.remove('hidden');
  status('四隅の印を探しています');
  await new Promise(r => setTimeout(r, 30));
  const found = SpectroCore.detectMarkers(img);
  if (found) {
    corners = { TL: found.TL, TR: found.TR, BR: found.BR, BL: found.BL };
    chooseSpec();
    status((found.confident ? '四隅を見つけました' : '四隅を見つけました。右下（丸い印）が合っているか確かめてください') + '（' + verName(spec) + '）。「聴く」を押してください');
  } else {
    const W = img.width, H = img.height;
    corners = { TL: [W * .15, H * .2], TR: [W * .85, H * .2], BR: [W * .85, H * .8], BL: [W * .15, H * .8] };
    status('四隅が見つかりません。点を指で動かして、四隅の印の中心に合わせてください');
  }
  $('listen').disabled = false;
  draw();
}
// ---------- ページの中のカメラ（パソコンのカメラも使える。https か localhost が要る） ----------
let stream = null;
const video = $('video');
$('live').onclick = async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { status('このブラウザではページの中のカメラが使えません。「撮る」か「写真を選ぶ」を使ってください'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch (e) {
    status(e.name === 'NotAllowedError' ? 'カメラの使用が許可されませんでした。ブラウザの設定で許可してください' : 'カメラを開けませんでした（' + e.name + '）');
    return;
  }
  video.srcObject = stream; await video.play().catch(() => {});
  $('livebox').classList.remove('hidden'); $('stage').classList.add('hidden');
  status('枠に印刷の帯を合わせて「シャッター」を押してください。四隅の黒い印が枠の角に来るように');
};
function closeCam() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; $('livebox').classList.add('hidden'); }
$('closecam').onclick = () => { closeCam(); status(''); };
$('shutter').onclick = async () => {
  if (!video.videoWidth) return;
  const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  closeCam();
  await loadDrawable(c, c.width, c.height);
};

$('cam').onchange = e => { if (e.target.files[0]) loadBlob(e.target.files[0]); e.target.value = ''; };
$('pick').onchange = e => { if (e.target.files[0]) loadBlob(e.target.files[0]); e.target.value = ''; };
$('sample').onchange = async e => {
  const id = e.target.value; if (!id) return;
  const r = await fetch('samples/' + id); loadBlob(await r.blob());
};

// ---------- 表示と四隅の手直し ----------
function draw() {
  if (!photoCanvas) return;
  const cssW = view.clientWidth || 600, dpr = window.devicePixelRatio || 1;
  dispScale = cssW / photoCanvas.width;
  view.width = Math.round(cssW * dpr); view.height = Math.round(photoCanvas.height * dispScale * dpr);
  vctx.setTransform(dpr * dispScale, 0, 0, dpr * dispScale, 0, 0);
  vctx.drawImage(photoCanvas, 0, 0);
  if (!corners) return;
  const k = 1 / dispScale; // 画面上で一定の太さ
  // 読み取る範囲（スペクトログラムと目盛り）を射影して描く
  const L = spec && spec.layout;
  if (L) {
    const c = L.markers.centers, H = SpectroCore.homography([c.TL, c.TR, c.BR, c.BL], [corners.TL, corners.TR, corners.BR, corners.BL]);
    const rect = (x, y, w, h, col) => {
      vctx.beginPath();
      [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].forEach(([u, v], i) => { const [px, py] = SpectroCore.applyH(H, u, v); i ? vctx.lineTo(px, py) : vctx.moveTo(px, py); });
      vctx.closePath(); vctx.strokeStyle = col; vctx.lineWidth = 2 * k; vctx.stroke();
    };
    const G = L.spectrogram, S = L.scale;
    rect(G.x, G.y, G.w, G.h, 'rgba(255,80,40,.9)');
    for (let i = 0; i < spec.color.scale_steps; i++) rect(S.x + i * S.pitch, S.y, S.swatch_w, S.swatch_h, 'rgba(40,120,255,.9)');
  }
  for (const key of ['TL', 'TR', 'BR', 'BL']) {
    const [x, y] = corners[key];
    vctx.beginPath(); vctx.arc(x, y, 14 * k, 0, Math.PI * 2);
    vctx.fillStyle = key === 'BR' ? 'rgba(255,200,0,.55)' : 'rgba(255,80,40,.45)'; vctx.fill();
    vctx.lineWidth = 2 * k; vctx.strokeStyle = '#fff'; vctx.stroke();
    vctx.beginPath(); vctx.moveTo(x - 6 * k, y); vctx.lineTo(x + 6 * k, y); vctx.moveTo(x, y - 6 * k); vctx.lineTo(x, y + 6 * k); vctx.stroke();
  }
}
window.addEventListener('resize', draw);

let dragKey = null;
const toImg = e => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) / dispScale, (e.clientY - r.top) / dispScale]; };
view.addEventListener('pointerdown', e => {
  if (!corners) return;
  const [x, y] = toImg(e); let best = Infinity;
  for (const k of Object.keys(corners)) { const d = Math.hypot(corners[k][0] - x, corners[k][1] - y); if (d < best) { best = d; dragKey = k; } }
  if (best * dispScale > 60) { dragKey = null; return; }
  view.setPointerCapture(e.pointerId); e.preventDefault();
});
view.addEventListener('pointermove', e => { if (!dragKey) return; corners[dragKey] = toImg(e); draw(); });
view.addEventListener('pointerup', () => { if (dragKey) { dragKey = null; chooseSpec(); draw(); status('四隅を合わせました（' + verName(spec) + '）'); } });

// ---------- 聴く ----------
$('listen').onclick = () => {
  if (!img || !corners || !spec) return;
  chooseSpec();
  // 音の許可はボタンを押した瞬間に取る（iPhoneのため）。
  // <audio> で鳴らすと、iPhoneの消音スイッチが入っていても鳴る
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  player.src = SILENT; player.play().catch(() => {});

  $('listen').disabled = true; $('again').disabled = true; $('save').disabled = true;
  if (worker) worker.terminate();
  worker = new Worker('worker.js');
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'progress') status(m.msg, m.p);
    else if (m.type === 'matrix') showMatrix(m.v);
    else if (m.type === 'audio') { lastAudio = m.y; play(); $('listen').disabled = false; $('again').disabled = false; $('save').disabled = false; }
    else if (m.type === 'error') { status('うまく読めませんでした: ' + m.message.split('\n')[0]); $('listen').disabled = false; }
  };
  worker.postMessage({ img: { width: img.width, height: img.height, data: img.data }, corners, spec, iters: 48 });
};
const player = $('player');
let wavUrl = null;
function wavBlob(y, sr) {
  const n = y.length, b = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, sr, true); b.setUint32(28, sr * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(y[i] * 32767))), true);
  return new Blob([b], { type: 'audio/wav' });
}
const SILENT = URL.createObjectURL(wavBlob(new Float32Array(2205), 22050));
function play() {
  if (!lastAudio) return;
  if (wavUrl) URL.revokeObjectURL(wavUrl);
  wavUrl = URL.createObjectURL(wavBlob(lastAudio, spec.audio.sample_rate));
  player.src = wavUrl;
  $('playerbox').classList.remove('hidden');
  const info = '（' + verName(spec) + '・' + (lastAudio.length / spec.audio.sample_rate).toFixed(1) + '秒）';
  player.play().then(() => status('鳴らしました' + info), () => status('できました' + info + '。下の ▶ を押すと鳴ります'));
}
$('again').onclick = () => { if (!lastAudio) return; player.currentTime = 0; player.play().catch(() => {}); };

function showMatrix(v) {
  const T = spec.time.columns, F = spec.freq.rows, c = $('mat');
  c.width = T; c.height = F;
  const ctx = c.getContext('2d'), d = ctx.createImageData(T, F);
  for (let i = 0; i < T * F; i++) { const g = Math.round(255 * (1 - v[i])); d.data[i * 4] = g; d.data[i * 4 + 1] = g; d.data[i * 4 + 2] = g; d.data[i * 4 + 3] = 255; }
  ctx.putImageData(d, 0, 0);
  $('result').classList.remove('hidden');
}

$('save').onclick = () => {
  if (!lastAudio) return;
  const a = document.createElement('a'); a.href = URL.createObjectURL(wavBlob(lastAudio, spec.audio.sample_rate)); a.download = 'yomiai.wav'; a.click();
};
