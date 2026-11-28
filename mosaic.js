(function attachImageMotionMosaic(globalScope) {
  'use strict';

  // モザイクは端末内のCanvas画像処理だけで行う。外部送信と外部依存を持たない。
  const BLOCK_SIZES = Object.freeze([8, 16, 32]);
  const MAX_LONG_EDGE = 1024;
  const LOW_MEMORY_LONG_EDGE = 640;
  const MAX_PIXELS = 786432;
  const REFERENCE_EDGE = 360;

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function positiveNumber(value, fallback) {
    return Math.max(1, finiteNumber(value, fallback));
  }

  function validBlock(value) {
    return BLOCK_SIZES.includes(Number(value)) ? Number(value) : 16;
  }

  // 0は未適用、1は完全なモザイクとして扱う。
  function strengthFactor(strength) {
    return Math.min(1, Math.max(0, finiteNumber(strength, 100) / 100));
  }

  // 360px基準のブロック数を描画寸法へ合わせ、最低2pxを保つ。
  function blockPixels(longEdge, block) {
    const edge = positiveNumber(longEdge, REFERENCE_EDGE);
    return Math.max(2, Math.round(validBlock(block) * edge / REFERENCE_EDGE));
  }

  // 出力先と同じ寸法のCanvasを確保しないよう、処理寸法を上限へ収める。
  function workDimensions(sourceWidth, sourceHeight, maxLongEdge = MAX_LONG_EDGE, maxPixels = MAX_PIXELS) {
    const width = positiveNumber(sourceWidth, 1);
    const height = positiveNumber(sourceHeight, 1);
    const safeLongEdge = Math.max(64, finiteNumber(maxLongEdge, MAX_LONG_EDGE));
    const safeMaxPixels = Math.max(4096, finiteNumber(maxPixels, MAX_PIXELS));
    const longScale = Math.min(1, safeLongEdge / Math.max(width, height));
    const pixelScale = Math.min(1, Math.sqrt(safeMaxPixels / (width * height)));
    const scale = Math.min(longScale, pixelScale);
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      scale,
    };
  }

  function grid(width, height, block) {
    const safeWidth = Math.max(1, Math.floor(positiveNumber(width, 1)));
    const safeHeight = Math.max(1, Math.floor(positiveNumber(height, 1)));
    const cell = Math.min(
      safeWidth,
      safeHeight,
      blockPixels(Math.max(safeWidth, safeHeight), block),
    );
    const columns = Math.max(1, Math.ceil(safeWidth / cell));
    const rows = Math.max(1, Math.ceil(safeHeight / cell));
    return { cell, columns, rows, width: columns * cell, height: rows * cell };
  }

  // 元画像を壊さず、同じ寸法のブロック平均結果を返す。Nodeの自動検査でも使う。
  function pixelate(imageData, block) {
    if (!imageData || !imageData.data || imageData.width < 1 || imageData.height < 1) {
      throw new TypeError('モザイク処理の入力画像が不正です。');
    }
    const { width, height } = imageData;
    const source = imageData.data;
    if (width * height > MAX_PIXELS) {
      throw new RangeError('モザイク処理の画素数が上限を超えています。');
    }
    const cells = grid(width, height, block);
    const output = new Uint8ClampedArray(source.length);

    for (let row = 0; row < cells.rows; row += 1) {
      const top = row * cells.cell;
      const bottom = Math.min(height, top + cells.cell);
      for (let column = 0; column < cells.columns; column += 1) {
        const left = column * cells.cell;
        const right = Math.min(width, left + cells.cell);
        let red = 0;
        let green = 0;
        let blue = 0;
        let alpha = 0;
        let samples = 0;
        for (let y = top; y < bottom; y += 1) {
          let offset = (y * width + left) * 4;
          for (let x = left; x < right; x += 1) {
            red += source[offset];
            green += source[offset + 1];
            blue += source[offset + 2];
            alpha += source[offset + 3];
            samples += 1;
            offset += 4;
          }
        }
        if (samples === 0) continue;
        const averageRed = Math.round(red / samples);
        const averageGreen = Math.round(green / samples);
        const averageBlue = Math.round(blue / samples);
        const averageAlpha = Math.round(alpha / samples);
        for (let y = top; y < bottom; y += 1) {
          let offset = (y * width + left) * 4;
          for (let x = left; x < right; x += 1) {
            output[offset] = averageRed;
            output[offset + 1] = averageGreen;
            output[offset + 2] = averageBlue;
            output[offset + 3] = averageAlpha;
            offset += 4;
          }
        }
      }
    }

    const result = { data: output, width, height };
    return typeof ImageData === 'function'
      ? new ImageData(output, width, height)
      : result;
  }

  // 部分モーションの境界なじませと同じ倍率で、選択モザイクの縁をぼかす。
  function maskBlur(width, height, feather) {
    const size = [0, 4, 8].includes(Number(feather)) ? Number(feather) : 4;
    if (size <= 0) return 0;
    return Math.min(
      32,
      size * Math.max(positiveNumber(width, 1), positiveNumber(height, 1)) / REFERENCE_EDGE,
    );
  }

  // 低メモリ端末では作業Canvasを小さく保つ。
  function maxEdgeFor(deviceMemory) {
    const memory = Number(deviceMemory);
    return Number.isFinite(memory) && memory <= 2 ? LOW_MEMORY_LONG_EDGE : MAX_LONG_EDGE;
  }

  function resetCanvas(target, width, height) {
    target.width = Math.max(1, Math.floor(width));
    target.height = Math.max(1, Math.floor(height));
    return target.getContext('2d', { alpha: true });
  }

  function clearContext(context, width, height) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
    context.filter = 'none';
    context.clearRect(0, 0, width, height);
  }

  // 元画像の縮小版、全体モザイク、選択モザイクの3枚だけを端末内に保持する。
  function create(options = {}) {
    const model = options.motionModel;
    const documentRef = typeof document !== 'undefined' ? document : null;
    if (!documentRef || typeof documentRef.createElement !== 'function') {
      throw new Error('モザイク用のCanvasを作成できませんでした。');
    }

    const base = documentRef.createElement('canvas');
    const full = documentRef.createElement('canvas');
    const selection = documentRef.createElement('canvas');
    const layer = documentRef.createElement('canvas');
    const scratch = documentRef.createElement('canvas');
    let baseWidth = 0;
    let baseHeight = 0;
    let fullKey = '';
    let selectionKey = '';
    let failed = false;

    function dimensionsFor(source, maxLongEdge) {
      const width = positiveNumber(source.naturalWidth || source.width, 1);
      const height = positiveNumber(source.naturalHeight || source.height, 1);
      const dimensions = model && typeof model.maskDimensions === 'function'
        ? model.maskDimensions(width, height, maxLongEdge, MAX_PIXELS)
        : workDimensions(width, height, maxLongEdge, MAX_PIXELS);
      return { ...dimensions, sourceWidth: width, sourceHeight: height };
    }

    function setImage(source, maxLongEdge) {
      fullKey = '';
      selectionKey = '';
      failed = false;
      if (!source) {
        resetCanvas(base, 1, 1);
        resetCanvas(full, 1, 1);
        resetCanvas(selection, 1, 1);
        baseWidth = 0;
        baseHeight = 0;
        return null;
      }
      const dimensions = dimensionsFor(source, maxLongEdge);
      const context = resetCanvas(base, dimensions.width, dimensions.height);
      clearContext(context, dimensions.width, dimensions.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(
        source,
        0,
        0,
        dimensions.sourceWidth,
        dimensions.sourceHeight,
        0,
        0,
        dimensions.width,
        dimensions.height,
      );
      baseWidth = dimensions.width;
      baseHeight = dimensions.height;
      return { width: baseWidth, height: baseHeight };
    }

    // Canvas自身をブロック平均へ置き換える。縮小用の作業Canvasを経由する。
    function mosaicInPlace(context, width, height, block) {
      const cells = grid(width, height, block);
      if (cells.columns < 2 || cells.rows < 2) return false;
      const work = resetCanvas(scratch, cells.columns, cells.rows);
      clearContext(work, cells.columns, cells.rows);
      work.imageSmoothingEnabled = true;
      work.imageSmoothingQuality = 'high';
      work.drawImage(context.canvas, 0, 0, width, height, 0, 0, cells.columns, cells.rows);
      context.save();
      context.globalCompositeOperation = 'source-over';
      context.globalAlpha = 1;
      context.imageSmoothingEnabled = false;
      context.drawImage(
        scratch,
        0,
        0,
        cells.columns,
        cells.rows,
        0,
        0,
        cells.width,
        cells.height,
      );
      context.restore();
      return true;
    }

    // 強さ不足分だけ元画像を重ね、部分的な強度を表現する。
    function blendOriginal(context, width, height, factor) {
      if (factor >= 1) return;
      context.save();
      context.globalCompositeOperation = 'source-over';
      context.globalAlpha = 1 - factor;
      context.drawImage(base, 0, 0, width, height);
      context.restore();
    }

    // 全体モザイクを作り直す。元画像base自体は変更しない。
    function buildFull(block, factor) {
      const context = resetCanvas(full, baseWidth, baseHeight);
      clearContext(context, baseWidth, baseHeight);
      context.drawImage(base, 0, 0);
      if (!mosaicInPlace(context, baseWidth, baseHeight, block)) return null;
      blendOriginal(context, baseWidth, baseHeight, factor);
      return full;
    }

    // 選択モザイク版。全体モザイクをマスクで切り抜き、元画像の上へ重ねる。
    function buildSelection(block, factor, maskCanvas, feather) {
      const mosaic = buildFull(block, factor);
      if (!mosaic) return null;
      const context = resetCanvas(selection, baseWidth, baseHeight);
      clearContext(context, baseWidth, baseHeight);
      context.drawImage(base, 0, 0);
      const layerContext = resetCanvas(layer, baseWidth, baseHeight);
      clearContext(layerContext, baseWidth, baseHeight);
      layerContext.drawImage(mosaic, 0, 0);
      layerContext.save();
      layerContext.globalCompositeOperation = 'destination-in';
      layerContext.imageSmoothingEnabled = true;
      layerContext.imageSmoothingQuality = 'high';
      const blur = maskBlur(baseWidth, baseHeight, feather);
      if (blur > 0 && 'filter' in layerContext) {
        layerContext.filter = `blur(${blur.toFixed(2)}px)`;
        layerContext.drawImage(maskCanvas, 0, 0, baseWidth, baseHeight);
        layerContext.filter = 'none';
      }
      layerContext.drawImage(maskCanvas, 0, 0, baseWidth, baseHeight);
      layerContext.restore();
      context.drawImage(layer, 0, 0);
      return selection;
    }

    // 設定に応じたモザイク済みCanvasを返す。不要または失敗時はnullを返す。
    // maskInfoは{ canvas, version, feather }を受け取り、選択範囲モザイクだけが使う。
    function source(settings, maskInfo) {
      if (!baseWidth || !baseHeight || failed) return null;
      const safe = settings && typeof settings === 'object' ? settings : {};
      const mode = safe.mosaicMode === 'full' || safe.mosaicMode === 'selection' ? safe.mosaicMode : 'off';
      if (mode === 'off') return null;
      const maskCanvas = maskInfo && maskInfo.canvas ? maskInfo.canvas : null;
      if (mode === 'selection' && !maskCanvas) return null;
      const block = validBlock(safe.mosaicBlock);
      const factor = strengthFactor(safe.mosaicStrength);
      if (factor <= 0) return null;
      const maskVersion = finiteNumber(maskInfo && maskInfo.version, 0);
      const feather = finiteNumber(maskInfo && maskInfo.feather, 4);

      try {
        if (mode === 'full') {
          const key = [`full`, baseWidth, baseHeight, block, factor.toFixed(3)].join(':');
          if (key !== fullKey) {
            if (!buildFull(block, factor)) return null;
            fullKey = key;
            selectionKey = '';
          }
          return full;
        }
        const key = [
          'selection',
          baseWidth,
          baseHeight,
          block,
          factor.toFixed(3),
          feather,
          maskVersion,
        ].join(':');
        if (key !== selectionKey) {
          if (!buildSelection(block, factor, maskCanvas, feather)) return null;
          selectionKey = key;
        }
        return selection;
      } catch {
        failed = true;
        return null;
      }
    }

    // 保存用に、指定寸法へ近い解像度でモザイク結果を作る。
    // プレビュー用の縮小Canvasとは別に1回だけ作り、呼び出し側が解放する。
    function renderOutput(settings, maskInfo, targetLongEdge) {
      if (!baseWidth || !baseHeight) return null;
      const safe = settings && typeof settings === 'object' ? settings : {};
      const mode = safe.mosaicMode === 'full' || safe.mosaicMode === 'selection' ? safe.mosaicMode : 'off';
      if (mode === 'off') return null;
      const maskCanvas = maskInfo && maskInfo.canvas ? maskInfo.canvas : null;
      if (mode === 'selection' && !maskCanvas) return null;
      const factor = strengthFactor(safe.mosaicStrength);
      if (factor <= 0) return null;

      const block = validBlock(safe.mosaicBlock);
      const edge = Math.max(64, Math.min(3072, finiteNumber(targetLongEdge, 1024)));
      const target = workDimensions(baseWidth, baseHeight, edge, 8_000_000);
      const outputCanvas = documentRef.createElement('canvas');
      const context = resetCanvas(outputCanvas, target.width, target.height);
      clearContext(context, target.width, target.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      // 元画像から作った作業Canvasを、保存寸法へ近い解像度で描き直す。
      context.drawImage(base, 0, 0, target.width, target.height);

      // 縮小版をそのまま引き伸ばすとブロックがぼやけるため、出力寸法で作り直す。
      if (!mosaicInPlace(context, target.width, target.height, block)) {
        resetCanvas(outputCanvas, 1, 1);
        return null;
      }
      if (mode === 'selection' && maskCanvas) {
        const layer = documentRef.createElement('canvas');
        const layerContext = resetCanvas(layer, target.width, target.height);
        clearContext(layerContext, target.width, target.height);
        // プレビューと同じ強度の部分適用になるよう、先に元画像を重ねておく。
        if (factor < 1) {
          layerContext.drawImage(base, 0, 0, target.width, target.height);
          layerContext.save();
          layerContext.globalCompositeOperation = 'source-over';
          layerContext.globalAlpha = factor;
          layerContext.drawImage(outputCanvas, 0, 0);
          layerContext.restore();
        } else {
          layerContext.drawImage(outputCanvas, 0, 0);
        }
        layerContext.save();
        layerContext.globalCompositeOperation = 'destination-in';
        layerContext.imageSmoothingEnabled = true;
        layerContext.imageSmoothingQuality = 'high';
        const blur = maskBlur(target.width, target.height, maskInfo.feather);
        if (blur > 0 && 'filter' in layerContext) {
          layerContext.filter = `blur(${blur.toFixed(2)}px)`;
          layerContext.drawImage(maskCanvas, 0, 0, target.width, target.height);
          layerContext.filter = 'none';
        }
        layerContext.drawImage(maskCanvas, 0, 0, target.width, target.height);
        layerContext.restore();
        clearContext(context, target.width, target.height);
        context.drawImage(base, 0, 0, target.width, target.height);
        context.drawImage(layer, 0, 0);
        resetCanvas(layer, 1, 1);
        return outputCanvas;
      }
      if (factor < 1) {
        context.save();
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1 - factor;
        context.drawImage(base, 0, 0, target.width, target.height);
        context.restore();
      }
      return outputCanvas;
    }

    function release() {
      for (const target of [base, full, selection, layer, scratch]) {
        target.width = 1;
        target.height = 1;
      }
      baseWidth = 0;
      baseHeight = 0;
      fullKey = '';
      selectionKey = '';
      failed = false;
    }

    return Object.freeze({
      setImage,
      source,
      renderOutput,
      release,
      width: () => baseWidth,
      height: () => baseHeight,
    });
  }

  const api = Object.freeze({
    BLOCK_SIZES,
    MAX_LONG_EDGE,
    LOW_MEMORY_LONG_EDGE,
    MAX_PIXELS,
    REFERENCE_EDGE,
    validBlock,
    strengthFactor,
    blockPixels,
    workDimensions,
    grid,
    pixelate,
    maskBlur,
    maxEdgeFor,
    create,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  globalScope.ImageMotionMosaic = api;
}(typeof self !== 'undefined' ? self : globalThis));
