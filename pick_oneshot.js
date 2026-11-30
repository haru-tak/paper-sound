#!/usr/bin/env node
// pick_oneshot.js — 各楽器の murmur/0〜5.wav から1音を選び、02_assets/sound-v3/<id>.wav に写す
// 選び方: エネルギー（サンプルの2乗の和＝音量×長さ）がいちばん大きいもの
// 使い方: node 03_work/spectro-app/pick_oneshot.js [murmurの親フォルダ]
'use strict';
const fs = require('fs');
const path = require('path');
const io = require('./node-io.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = process.argv[2] || path.resolve(ROOT, '..', '40_shimizu-semi-gakki-web', '03_work', 'site', 'data');
const OUT = path.join(ROOT, '02_assets', 'sound-v3');
fs.mkdirSync(OUT, { recursive: true });
const ids = fs.readFileSync(path.join(ROOT, '03_work', 'ids.txt'), 'utf8').split('\n').map(l => l.split(/\s+/)[0]).filter(Boolean);
const rows = ['id,選んだ音,長さ秒,エネルギー,候補の数'];
for (const id of ids) {
  const dir = path.join(DATA, id, 'murmur');
  const files = fs.readdirSync(dir).filter(f => /^\d+\.wav$/.test(f));
  let best = null;
  for (const f of files) {
    const { samples, sr } = io.readWav(path.join(dir, f));
    let e = 0; for (const s of samples) e += s * s;
    if (!best || e > best.e) best = { f, e, dur: samples.length / sr };
  }
  fs.copyFileSync(path.join(dir, best.f), path.join(OUT, id + '.wav'));
  rows.push(`${id},murmur/${best.f},${best.dur.toFixed(3)},${best.e.toFixed(1)},${files.length}`);
  console.log(`${id}\tmurmur/${best.f}\t${best.dur.toFixed(2)}秒`);
}
fs.writeFileSync(path.join(OUT, 'picks.csv'), rows.join('\n') + '\n');
