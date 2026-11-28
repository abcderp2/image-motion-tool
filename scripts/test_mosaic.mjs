import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createMockEnvironment } from './helpers/mock_canvas.mjs';

const require = createRequire(import.meta.url);
const mosaic = require('../mosaic.js');

// --- 基本値の検査 ---
assert.deepEqual(mosaic.BLOCK_SIZES, [8, 16, 32]);
assert.equal(mosaic.validBlock(8), 8);
assert.equal(mosaic.validBlock(16), 16);
assert.equal(mosaic.validBlock(32), 32);
assert.equal(mosaic.validBlock(7), 16);
assert.equal(mosaic.validBlock('16'), 16);
assert.equal(mosaic.validBlock(Number.NaN), 16);

assert.equal(mosaic.strengthFactor(0), 0);
assert.equal(mosaic.strengthFactor(100), 1);
assert.equal(mosaic.strengthFactor(50), 0.5);
assert.equal(mosaic.strengthFactor(-5), 0);
assert.equal(mosaic.strengthFactor(150), 1);
assert.equal(mosaic.strengthFactor('x'), 1);

// 360px基準のブロックサイズ
assert.equal(mosaic.blockPixels(360, 8), 8);
assert.equal(mosaic.blockPixels(360, 16), 16);
assert.equal(mosaic.blockPixels(360, 32), 32);
assert.equal(mosaic.blockPixels(720, 16), 32);
// 小さい画像でも最低2pxを保つ
assert.ok(mosaic.blockPixels(16, 8) >= 2);
assert.equal(mosaic.blockPixels(10000, 32), 889);

// --- 作業寸法の上限 ---
const big = mosaic.workDimensions(8000, 6000);
assert.ok(big.width <= mosaic.MAX_LONG_EDGE);
assert.ok(big.width * big.height <= mosaic.MAX_PIXELS);
assert.equal(big.width, 1024);
const small = mosaic.workDimensions(320, 240);
assert.deepEqual(small, { width: 320, height: 240, scale: 1 });
const lowEdge = mosaic.maxEdgeFor(2);
assert.equal(lowEdge, mosaic.LOW_MEMORY_LONG_EDGE);
assert.equal(mosaic.maxEdgeFor(4), mosaic.MAX_LONG_EDGE);
assert.equal(mosaic.maxEdgeFor(undefined), mosaic.MAX_LONG_EDGE);

// --- グリッド計算 ---
const cells = mosaic.grid(360, 360, 16);
assert.equal(cells.cell, 16);
assert.equal(cells.columns, Math.ceil(360 / 16));
assert.ok(cells.width >= 360);
assert.ok(cells.width - cells.cell < 360);

// --- ブロック平均（画像を壊さない） ---
function makeImage(width, height, painter) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const [r, g, b, a] = painter(x, y);
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return { data, width, height };
}

const gradient = makeImage(16, 16, (x, y) => [x * 16, y * 16, 0, 255]);
const original = Uint8ClampedArray.from(gradient.data);
const blocked = mosaic.pixelate(gradient, 8);
assert.equal(blocked.width, 16);
assert.equal(blocked.height, 16);
// 入力ImageDataは変更しない
assert.deepEqual(gradient.data, original);
// 2x2ブロックの左上4画素は同じ平均値になる（16px画像・8pxブロックで2x2画素）
const sample = blocked.data[0];
const right = blocked.data[(0 * 16 + 1) * 4];
assert.equal(sample, right);
// ブロック内の平均値は元の値の中間になる
const sourceCorner = gradient.data[0];
assert.ok(sample > sourceCorner);

// 強いブロックほど画素が同じ値になりやすい
const weak = mosaic.pixelate(makeImage(64, 64, (x) => [x * 4, 0, 0, 255]), 8);
const strong = mosaic.pixelate(makeImage(64, 64, (x) => [x * 4, 0, 0, 255]), 32);
function uniqueRedValues(image, row) {
  const values = new Set();
  for (let x = 0; x < image.width; x += 1) {
    values.add(image.data[(row * image.width + x) * 4]);
  }
  return values.size;
}
assert.ok(uniqueRedValues(strong, 0) < uniqueRedValues(weak, 0));

// 透過も平均される
const translucent = mosaic.pixelate(makeImage(8, 8, () => [10, 20, 30, 128]), 8);
assert.equal(translucent.data[3], 128);

// 不正な入力は例外
assert.throws(() => mosaic.pixelate(null, 8), /TypeError|モザイク/);
assert.throws(() => mosaic.pixelate({ width: 0, height: 0, data: new Uint8ClampedArray(0) }, 8), /モザイク/);
const tooLarge = { width: 2000, height: 2000, data: new Uint8ClampedArray(4) };
assert.throws(() => mosaic.pixelate(tooLarge, 16), /上限/);

// 縁のぼかし倍率は部分モーションと同じ考え方
assert.equal(mosaic.maskBlur(360, 360, 0), 0);
assert.equal(mosaic.maskBlur(360, 360, 4), 4);
assert.equal(mosaic.maskBlur(720, 720, 8), 16);
assert.ok(mosaic.maskBlur(4096, 4096, 8) <= 32);

// --- Canvas制御フロー（モック） ---
const env = createMockEnvironment();
globalThis.document = env.document;
const controller = mosaic.create({ motionModel: null });
const fakeImage = { naturalWidth: 4000, naturalHeight: 3000 };
const size = controller.setImage(fakeImage, mosaic.maxEdgeFor(4));
assert.equal(size.width, 1024);
assert.equal(size.height, 768);
assert.equal(controller.width(), 1024);

// モザイク無効時はnull
assert.equal(controller.source({ mosaicMode: 'off', mosaicBlock: 16, mosaicStrength: 80 }), null);
assert.equal(controller.source({ mosaicMode: 'full', mosaicBlock: 16, mosaicStrength: 0 }), null);
assert.equal(controller.source({}), null);

// 全体モザイク
const full = controller.source({ mosaicMode: 'full', mosaicBlock: 16, mosaicStrength: 100 });
assert.ok(full);
assert.equal(full.width, 1024);
assert.equal(full.height, 768);
// 同じ設定では同じCanvasを再利用する
assert.equal(controller.source({ mosaicMode: 'full', mosaicBlock: 16, mosaicStrength: 100 }), full);
// ブロック変更では同じ結果Canvasを作り直す（参照は同じ、内容は更新）
const full32 = controller.source({ mosaicMode: 'full', mosaicBlock: 32, mosaicStrength: 100 });
assert.equal(full32, full);
const scaledDraws = full.context.calls.filter((call) => call[0] === 'drawImage' && call.length > 8);
assert.ok(scaledDraws.length >= 2, '32pxブロックの描画が追加される');

// 選択範囲モザイクはマスクなしではnull
assert.equal(controller.source({ mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 }), null);
const maskCanvas = env.document.createElement('canvas');
maskCanvas.width = 512;
maskCanvas.height = 384;
const selected = controller.source(
  { mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 },
  { canvas: maskCanvas, version: 1, feather: 4 },
);
assert.ok(selected);
assert.equal(selected.width, 1024);
// マスク版変更で作り直す
const selectedAgain = controller.source(
  { mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 },
  { canvas: maskCanvas, version: 1, feather: 4 },
);
assert.equal(selectedAgain, selected);
const selectedMoved = controller.source(
  { mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 },
  { canvas: maskCanvas, version: 2, feather: 4 },
);
assert.equal(selectedMoved, selected);

// --- 保存用の高解像度モザイク ---
const outFull = controller.renderOutput({ mosaicMode: 'full', mosaicBlock: 16, mosaicStrength: 100 }, null, 1440);
assert.ok(outFull);
assert.equal(outFull.width, 1024);
assert.equal(outFull.height, 768);
// マスクなしの選択モザイクはnull
assert.equal(controller.renderOutput({ mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 }, null, 720), null);
// マスクありは生成できる
const outMask = env.document.createElement('canvas');
outMask.width = 512; outMask.height = 384;
const outSelection = controller.renderOutput(
  { mosaicMode: 'selection', mosaicBlock: 16, mosaicStrength: 100 },
  { canvas: outMask, version: 3, feather: 8 },
  720,
);
assert.ok(outSelection);
assert.equal(outSelection.width, 720);
// 無効・強度0はnull
assert.equal(controller.renderOutput({ mosaicMode: 'off', mosaicStrength: 100 }, null, 720), null);
assert.equal(controller.renderOutput({ mosaicMode: 'full', mosaicStrength: 0 }, null, 720), null);

controller.release();
assert.equal(controller.width(), 0);
assert.equal(controller.source({ mosaicMode: 'full', mosaicBlock: 16, mosaicStrength: 100 }), null);

// documentがない環境では明確に失敗する
delete globalThis.document;
assert.throws(() => mosaic.create({}), /モザイク用のCanvas/);

console.log('mosaic tests passed');
