#!/usr/bin/env node
// encode.js — wav → 印刷用スペクトログラム
// 使い方:  node 03_work/spectro-app/encode.js                  （第2版: sound/ → spectro-v2/）
//          node 03_work/spectro-app/encode.js --v3             （第3版・ひと音: sound-v3/ → spectro-v3/）
//          node 03_work/spectro-app/encode.js --v3 kawazu semi （一部だけ）
'use strict';
const fs = require('fs');
const path = require('path');
const core = require('./spectro-core.js');
const io = require('./node-io.js');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2), v3 = args.includes('--v3');
const specFile = v3 ? 'spectro-spec-v3.json' : 'spectro-spec.json';
const spec = JSON.parse(fs.readFileSync(path.join(__dirname, specFile), 'utf8'));
const SRC = path.join(ROOT, (spec.source && spec.source.sound_dir) || '02_assets/sound');
const OUT = path.join(ROOT, spec.output_dir || '02_assets/spectro-v2');
fs.mkdirSync(OUT, { recursive: true });

// id → 季語 → 色
const kigo = {}; for (const l of fs.readFileSync(path.join(ROOT, '03_work', 'ids.txt'), 'utf8').split('\n')) { const [id, k] = l.trim().split(/\s+/); if (id) kigo[id] = k; }
const color = {}; for (const l of fs.readFileSync(path.join(ROOT, '03_work', 'colors.csv'), 'utf8').split('\n')) { const [k, name, hex] = l.trim().split(','); if (k) color[k] = { name, hex }; }

// --v3 --all: 各楽器の murmur/0〜5.wav をぜんぶ → spectro-v3/<id>/<n>.png と list.csv（音も sound-v3/<id>/<n>.wav に写す）
if (v3 && args.includes('--all')) {
  const DATA = path.resolve(ROOT, '..', '40_shimizu-semi-gakki-web', '03_work', 'site', 'data');
  const NOTE = ['ド', 'ド#', 'レ', 'レ#', 'ミ', 'ファ', 'ファ#', 'ソ', 'ソ#', 'ラ', 'ラ#', 'シ'];
  const sel = args.filter(a => !a.startsWith('--'));
  for (const id of (sel.length ? sel : Object.keys(kigo))) {
    const c = color[kigo[id]], dir = path.join(DATA, id, 'murmur');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'murmur.json'), 'utf8'));
    const od = path.join(OUT, id), sd = path.join(SRC, id);
    fs.mkdirSync(od, { recursive: true }); fs.mkdirSync(sd, { recursive: true });
    const rows = ['n,音名,MIDI,長さ秒'];
    for (const m of meta) {
      const n = m.file.replace('.wav', ''), { samples, sr } = io.readWav(path.join(dir, m.file));
      const v = core.encodeMatrix(samples, sr, spec);
      io.writePng(path.join(od, n + ".png"), core.renderImage(v, c.hex, spec), spec.layout.width * spec.print.px_per_unit / (spec.print.target_width_mm / 25.4));
      fs.copyFileSync(path.join(dir, m.file), path.join(sd, n + '.wav'));
      rows.push(`${n},${NOTE[m.note % 12]},${m.note},${(samples.length / sr).toFixed(3)}`);
    }
    fs.writeFileSync(path.join(od, 'list.csv'), rows.join('\n') + '\n');
    console.log(`${id}\t${meta.length}本\t${rows.slice(1).map(r => r.split(',')[1]).join('・')}`);
  }
  fs.copyFileSync(path.join(__dirname, specFile), path.join(OUT, specFile));
  process.exit(0);
}
const pick = args.filter(a => !a.startsWith('--'));
const ids = pick.length ? pick : Object.keys(kigo);
const dpi = spec.layout.width * spec.print.px_per_unit / (spec.print.target_width_mm / 25.4);
for (const id of ids) {
  const k = kigo[id], c = color[k];
  if (!c) { console.error('色が見つからない:', id); continue; }
  const { samples, sr } = io.readWav(path.join(SRC, id + '.wav'));
  const dur = samples.length / sr;
  if (dur > spec.time.seconds) console.warn(`  ${id}: ${dur.toFixed(2)}秒。${spec.time.seconds}秒より後は切れる`);
  const v = core.encodeMatrix(samples, sr, spec);
  const img = core.renderImage(v, c.hex, spec);
  io.writePng(path.join(OUT, id + '.png'), img, dpi);
  console.log(`${id}\t${k}\t${c.name}\t${c.hex}\t${dur.toFixed(2)}秒\t→ ${path.relative(ROOT, OUT)}/${id}.png`);
}
fs.copyFileSync(path.join(__dirname, specFile), path.join(OUT, specFile));
// アプリのお試し用にも写す
const SAMP = path.join(__dirname, 'samples', v3 ? 'v3' : '');
fs.mkdirSync(SAMP, { recursive: true });
for (const id of ids) fs.copyFileSync(path.join(OUT, id + '.png'), path.join(SAMP, id + '.png'));
