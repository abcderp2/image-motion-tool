// mosaic.jsの制御フローとクロップ計算を検証するための軽量Canvasモック。
// 実際の画素演算はpixelate()の単体テストで確認し、ここでは描画手順と寸法を確認する。

export function createMockEnvironment() {
  const operations = [];

  class MockContext {
    constructor(canvas) {
      this.canvas = canvas;
      this.globalAlpha = 1;
      this.globalCompositeOperation = 'source-over';
      this.imageSmoothingEnabled = true;
      this.imageSmoothingQuality = 'low';
      this.filter = 'none';
      this.fillStyle = '#000000';
      this.calls = [];
    }
    setTransform() { this.calls.push(['setTransform']); }
    save() { this.calls.push(['save']); }
    restore() { this.calls.push(['restore']); }
    clearRect(x, y, w, h) { this.calls.push(['clearRect', x, y, w, h]); this.canvas.filled = false; }
    fillRect(x, y, w, h) { this.calls.push(['fillRect', x, y, w, h, this.fillStyle]); this.canvas.filled = true; }
    drawImage(source, ...args) {
      this.calls.push(['drawImage', source === this.canvas ? 'self' : 'source', ...args, this.globalCompositeOperation, this.filter]);
      operations.push({ target: this.canvas.name, source, args, alpha: this.globalAlpha, composite: this.globalCompositeOperation });
      this.canvas.drawn = true;
    }
  }

  let counter = 0;
  class MockCanvas {
    constructor() {
      this.name = `canvas-${counter++}`;
      this._width = 1;
      this._height = 1;
      this.context = new MockContext(this);
      this.drawn = false;
      this.filled = false;
    }
    get width() { return this._width; }
    set width(value) { this._width = value; }
    get height() { return this._height; }
    set height(value) { this._height = value; }
    getContext() { return this.context; }
  }

  return {
    document: { createElement: (tag) => { if (tag !== 'canvas') throw new Error(`unexpected ${tag}`); return new MockCanvas(); } },
    operations,
    MockCanvas,
  };
}
