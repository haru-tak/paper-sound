// worker.js — 重い計算（色→強さ→Griffin-Lim）を裏で行う
importScripts('spectro-core.js');
self.onmessage = e => {
  const { img, corners, spec, iters } = e.data;
  try {
    post('色を読んでいます');
    const dec = SpectroCore.decodeImage(img, corners, spec);
    self.postMessage({ type: 'matrix', v: dec.v, ref: dec.ref });
    const M = SpectroCore.matrixToMagnitude(dec.v, spec);
    post('位相を探しています', 0);
    const y = SpectroCore.griffinLim(M, spec, iters, p => post('位相を探しています', p));
    self.postMessage({ type: 'audio', y }, [y.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.stack || err) });
  }
};
function post(msg, p) { self.postMessage({ type: 'progress', msg, p }); }
