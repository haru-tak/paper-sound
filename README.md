> Claude作成 2026-11-30

# paper-sound

紙に刷って、音を記録する。

詠相楽器（清水ゼミ）のzineに刷ったスペクトログラムを、スマホで撮ると音に戻すWebアプリの試作。

- アプリ: `index.html`（ビルド不要・外部ライブラリなし）
- 画像の決まり: `spectro-spec-v3.json`（ひと音版）・`spectro-spec.json`（第2版）
- 画像を作る: `node encode.js --v3`（元の音とzineのフォルダが要る）
- 確かめ: `node test.js --compare`・`node test_small.js`
