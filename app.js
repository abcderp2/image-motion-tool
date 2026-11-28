'use strict';

if (window.top !== window.self) {
  document.documentElement.textContent = 'このツールは埋め込み表示では利用できません。公式ページを直接開いてください。';
  throw new Error('Embedded use is blocked.');
}

const core = window.ImageMotionCore;
const motionModel = window.ImageMotionModel;
const mosaicApi = window.ImageMotionMosaic;
const gifApi = window.ImageMotionGif;
const gifRetimer = window.ImageMotionGifRetimer;
if (!core || !motionModel || !gifApi || !gifRetimer) throw new Error('必要な処理ファイルを読み込めませんでした。');

const PRESET_OPTIONS = Object.freeze([
  { value: 'float', label: 'ふわふわ上下' },
  { value: 'breathe', label: '呼吸' },
  { value: 'zoom', label: 'ゆっくり拡大' },
  { value: 'sway', label: '左右に傾く' },
  { value: 'pendulum', label: '振り子' },
  { value: 'orbit', label: '円運動' },
  { value: 'bounce', label: 'ジャンプ' },
  { value: 'squash', label: '弾む伸縮' },
  { value: 'shake', label: '細かく揺れる' },
]);

function presetLabel(value) {
  const option = PRESET_OPTIONS.find((candidate) => candidate.value === value);
  return option ? option.label : PRESET_OPTIONS[0].label;
}

const elements = {
  imageInput: document.querySelector('#imageInput'),
  importSettingsInput: document.querySelector('#importSettingsInput'),
  canvas: document.querySelector('#previewCanvas'),
  canvasShell: document.querySelector('.canvas-shell'),
  playButton: document.querySelector('#playButton'),
  openPreviewButton: document.querySelector('#openPreviewButton'),
  presetList: document.querySelector('#presetList'),
  centerButton: document.querySelector('#centerButton'),
  flipButton: document.querySelector('#flipButton'),
  removeImageButton: document.querySelector('#removeImageButton'),
  undoButton: document.querySelector('#undoButton'),
  redoButton: document.querySelector('#redoButton'),
  resetButton: document.querySelector('#resetButton'),
  exportGifButton: document.querySelector('#exportGifButton'),
  exportStillButton: document.querySelector('#exportStillButton'),
  cancelExportButton: document.querySelector('#cancelExportButton'),
  exportSettingsButton: document.querySelector('#exportSettingsButton'),
  openGifPreviewLink: document.querySelector('#openGifPreviewLink'),
  gifPreviewHelp: document.querySelector('#gifPreviewHelp'),
  regenerateGifButton: document.querySelector('#regenerateGifButton'),
  regenerateGifHelp: document.querySelector('#regenerateGifHelp'),
  gifRetimeInput: document.querySelector('#gifRetimeInput'),
  gifRetimeControls: document.querySelector('#gifRetimeControls'),
  gifRetimeMultiplier: document.querySelector('#gifRetimeMultiplier'),
  gifRetimeInfo: document.querySelector('#gifRetimeInfo'),
  retimeGifButton: document.querySelector('#retimeGifButton'),
  openRetimedGifPreviewLink: document.querySelector('#openRetimedGifPreviewLink'),
  gifRetimePreviewHelp: document.querySelector('#gifRetimePreviewHelp'),
  progress: document.querySelector('#exportProgress'),
  status: document.querySelector('#status'),
  gifEstimate: document.querySelector('#gifEstimate'),
  stillEstimate: document.querySelector('#stillEstimate'),
  backgroundColor: document.querySelector('#backgroundColor'),
  stillQuality: document.querySelector('#stillQuality'),
  stillFormat: document.querySelector('#stillFormat'),
  mosaicMode: document.querySelector('#mosaicMode'),
  mosaicBlock: document.querySelector('#mosaicBlock'),
  mosaicStrength: document.querySelector('#mosaicStrength'),
};

const controlIds = [
  'amplitude', 'speed', 'rotation', 'pulse', 'zoom', 'reverse', 'loopCycles',
  'canvasRatio', 'animationFormat', 'gifSize', 'duration', 'fps', 'gifQuality', 'webpQuality', 'stillSize', 'stillFormat',
  'stillQuality', 'backgroundMode', 'backgroundColor',
  'mosaicMode', 'mosaicBlock', 'mosaicStrength',
];
for (const id of controlIds) elements[id] = document.querySelector(`#${id}`);

const outputs = {
  amplitude: document.querySelector('#amplitudeValue'),
  speed: document.querySelector('#speedValue'),
  rotation: document.querySelector('#rotationValue'),
  pulse: document.querySelector('#pulseValue'),
  zoom: document.querySelector('#zoomValue'),
  stillQuality: document.querySelector('#stillQualityValue'),
  webpQuality: document.querySelector('#webpQualityValue'),
  mosaicStrength: document.querySelector('#mosaicStrengthValue'),
};

const presetItems = [...elements.presetList.querySelectorAll('.preset-option')];

const context = elements.canvas.getContext('2d', { alpha: true, desynchronized: true });
let settings = loadSettings();
let lastCommittedSettings = { ...settings };
let lastGeneratedGifSettings = null;
let image = null;
let imageMetadata = null;
let imageObjectUrl = '';
let gifPreviewObjectUrl = '';
let gifPreviewMediaObjectUrl = '';
let gifPreviewFormat = 'gif';
let retimedGifPreviewObjectUrl = '';
let retimedGifPreviewMediaObjectUrl = '';
let currentPreviewObjectUrl = '';
let currentPreviewMediaObjectUrl = '';
let gifRetimeBytes = null;
let gifRetimeInfo = null;
let gifRetimeFileName = '';
let playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let animationStart = performance.now();
let animationFrame = 0;
let dragging = null;
let exportCancelled = false;
let exporting = false;
let activeWorker = null;
let activeWorkerReject = null;
let mosaicController = null;
const undoStack = [];
const redoStack = [];
const supportsWebp = detectWebpSupport();

function detectWebpSupport() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    return canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

function loadSettings() {
  for (const key of [core.STORAGE_KEY, core.LEGACY_STORAGE_KEY]) {
    try {
      const stored = localStorage.getItem(key);
      if (!stored) continue;
      const sanitized = core.sanitizeSettings(JSON.parse(stored));
      if (key === core.LEGACY_STORAGE_KEY) {
        localStorage.setItem(core.STORAGE_KEY, JSON.stringify(sanitized));
        localStorage.removeItem(core.LEGACY_STORAGE_KEY);
      }
      return sanitized;
    } catch {
      // 壊れた設定は無視し、既定値で続行する。
    }
  }
  return { ...core.DEFAULTS };
}

function saveSettings() {
  try {
    localStorage.setItem(core.STORAGE_KEY, JSON.stringify(settings));
  } catch {
    setStatus('設定をブラウザへ保存できませんでした。ツール自体は利用できます。');
  }
}

function setStatus(message) {
  elements.status.textContent = message;
}

function clearCurrentPreview() {
  if (currentPreviewObjectUrl) URL.revokeObjectURL(currentPreviewObjectUrl);
  if (currentPreviewMediaObjectUrl) URL.revokeObjectURL(currentPreviewMediaObjectUrl);
  currentPreviewObjectUrl = '';
  currentPreviewMediaObjectUrl = '';
}

function escapeHtmlAttribute(value) {
  const replacements = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return String(value).replace(/[&<>"']/g, (character) => replacements[character]);
}

function previewPageStylesheetUrl() {
  return escapeHtmlAttribute(new URL('preview-page.css?v=1', window.location.href).href);
}

function createCenteredPreviewUrls(blob, title, alt) {
  if (!(blob instanceof Blob)) throw new Error('プレビューを作成できませんでした。');
  const mediaObjectUrl = URL.createObjectURL(blob);
  try {
    const safeMediaUrl = escapeHtmlAttribute(mediaObjectUrl);
    const safeTitle = escapeHtmlAttribute(title);
    const safeAlt = escapeHtmlAttribute(alt);
    const documentText = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; img-src blob:; style-src 'self'">
  <title>${safeTitle}</title>
  <link rel="stylesheet" href="${previewPageStylesheetUrl()}">
</head>
<body>
  <main class="preview-stage">
    <img class="preview-media" src="${safeMediaUrl}" alt="${safeAlt}">
  </main>
</body>
</html>`;
    const pageObjectUrl = URL.createObjectURL(new Blob([documentText], { type: 'text/html' }));
    return { mediaObjectUrl, pageObjectUrl };
  } catch (error) {
    URL.revokeObjectURL(mediaObjectUrl);
    throw error;
  }
}

function createLivePreviewUrl(sourceUrl) {
  if (typeof sourceUrl !== 'string' || !sourceUrl.startsWith('blob:') || sourceUrl.length > 2048) {
    throw new Error('別タブ用プレビューの画像URLを確認できませんでした。');
  }

  const safeSettings = core.sanitizeSettings(settings);
  const safeSourceUrl = escapeHtmlAttribute(sourceUrl);
  const safeSerializedSettings = escapeHtmlAttribute(JSON.stringify(safeSettings));
  const pageObjectUrl = URL.createObjectURL(new Blob([`<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; img-src blob:; object-src 'none'; script-src 'self'; style-src 'self'; worker-src 'none'">
  <title>画像モーションツールの動くプレビュー</title>
  <link rel="stylesheet" href="${previewPageStylesheetUrl()}">
</head>
<body>
  <main class="preview-stage">
    <canvas id="previewCanvas" data-source="${safeSourceUrl}" data-settings="${safeSerializedSettings}" aria-label="現在の動くプレビュー"></canvas>
    <p id="previewMessage" class="preview-message" hidden></p>
  </main>
  <script src="${escapeHtmlAttribute(new URL('app-core.js?v=7', window.location.href).href)}" defer></script>
  <script src="${escapeHtmlAttribute(new URL('motion-model.js?v=8', window.location.href).href)}" defer></script>
  <script src="${escapeHtmlAttribute(new URL('mosaic.js?v=1', window.location.href).href)}" defer></script>
  <script src="${escapeHtmlAttribute(new URL('preview-page.js?v=3', window.location.href).href)}" defer></script>
</body>
</html>`], { type: 'text/html' }));
  return { pageObjectUrl, previewUrl: pageObjectUrl };
}

function clearGifPreview() {
  if (gifPreviewObjectUrl) URL.revokeObjectURL(gifPreviewObjectUrl);
  if (gifPreviewMediaObjectUrl) URL.revokeObjectURL(gifPreviewMediaObjectUrl);
  gifPreviewObjectUrl = '';
  gifPreviewMediaObjectUrl = '';
  gifPreviewFormat = 'gif';
  elements.openGifPreviewLink.removeAttribute('href');
  elements.openGifPreviewLink.hidden = true;
  elements.openGifPreviewLink.textContent = '保存したアニメーションを別タブで開く';
  elements.gifPreviewHelp.hidden = true;
  hideGifRegeneration();
}

function hideGifRegeneration() {
  elements.regenerateGifButton.hidden = true;
  elements.regenerateGifHelp.hidden = true;
}

function setGifPreview(blob, format = 'gif') {
  clearGifPreview();
  const previewUrls = createCenteredPreviewUrls(blob, '画像モーションツールの生成プレビュー', '生成したアニメーション');
  gifPreviewObjectUrl = previewUrls.pageObjectUrl;
  gifPreviewMediaObjectUrl = previewUrls.mediaObjectUrl;
  gifPreviewFormat = format;
  elements.openGifPreviewLink.href = gifPreviewObjectUrl;
  const formatLabel = format === 'apng' ? 'APNG' : format === 'webp' ? 'アニメーションWebP' : 'GIF';
  elements.openGifPreviewLink.textContent = `保存した${formatLabel}を別タブで開く`;
  elements.gifPreviewHelp.textContent = format === 'apng'
    ? '生成したAPNGそのものを別タブで表示します。動かない場合もファイル破損とは限りません。APNG対応ブラウザまたはアプリで確認してください。一時URLは次の生成時またはページを閉じた時に破棄します。'
    : format === 'webp'
      ? '生成したアニメーションWebPそのものを別タブで表示します。動かない場合もファイル破損とは限りません。アニメーションWebP対応ブラウザまたはアプリで確認してください。一時URLは次の生成時またはページを閉じた時に破棄します。'
      : '生成したGIFそのものを別タブで表示します。ブラウザのピンチ操作や拡大機能で確認できます。一時URLは次の生成時またはページを閉じた時に破棄します。';
  elements.openGifPreviewLink.hidden = false;
  elements.gifPreviewHelp.hidden = false;
  elements.regenerateGifButton.hidden = format !== 'gif' || !lastGeneratedGifSettings;
  elements.regenerateGifHelp.hidden = format !== 'gif' || !lastGeneratedGifSettings;
}

function clearRetimedGifPreview() {
  if (retimedGifPreviewObjectUrl) URL.revokeObjectURL(retimedGifPreviewObjectUrl);
  if (retimedGifPreviewMediaObjectUrl) URL.revokeObjectURL(retimedGifPreviewMediaObjectUrl);
  retimedGifPreviewObjectUrl = '';
  retimedGifPreviewMediaObjectUrl = '';
  elements.openRetimedGifPreviewLink.removeAttribute('href');
  elements.openRetimedGifPreviewLink.hidden = true;
  elements.gifRetimePreviewHelp.hidden = true;
}

function setGifRetimeSource(bytes, info, fileName) {
  gifRetimeBytes = bytes;
  gifRetimeInfo = info;
  gifRetimeFileName = fileName;
  clearRetimedGifPreview();
  elements.gifRetimeMultiplier.value = '1';
  elements.gifRetimeControls.hidden = false;
  const loopText = info.loopCount === 0
    ? '無限ループ'
    : info.loopCount === null
      ? 'ループ情報を保持'
      : `${info.loopCount}回ループ`;
  const transparencyText = info.hasTransparency ? '透過あり' : '透過なし';
  elements.gifRetimeInfo.textContent = `${info.width}×${info.height}px、${info.frames}フレーム、${transparencyText}、${loopText}。速度倍率を選んで保存できます。`;
}

function setRetimedGifPreview(blob) {
  clearRetimedGifPreview();
  const previewUrls = createCenteredPreviewUrls(blob, '画像モーションツールの速度変更プレビュー', '速度変更後のGIF');
  retimedGifPreviewObjectUrl = previewUrls.pageObjectUrl;
  retimedGifPreviewMediaObjectUrl = previewUrls.mediaObjectUrl;
  elements.openRetimedGifPreviewLink.href = retimedGifPreviewObjectUrl;
  elements.openRetimedGifPreviewLink.hidden = false;
  elements.gifRetimePreviewHelp.hidden = false;
}

function updatePresetUi() {
  const currentPresetLabel = presetLabel(settings.preset);
  elements.presetList.setAttribute('aria-label', `動きの種類。現在は${currentPresetLabel}です。`);
  for (const item of presetItems) {
    const isCurrent = item.dataset.presetValue === settings.preset;
    item.dataset.current = String(isCurrent);
    item.setAttribute('aria-pressed', String(isCurrent));
    item.setAttribute('aria-label', isCurrent ? `${item.textContent}。選択中` : item.textContent);
  }
}

function applySettingsToControls() {
  updatePresetUi();
  for (const id of controlIds) {
    const element = elements[id];
    if (!element) continue;
    if (element.type === 'checkbox') element.checked = Boolean(settings[id]);
    else element.value = String(settings[id]);
  }
  elements.backgroundColor.disabled = settings.backgroundMode !== 'custom';
  elements.stillQuality.disabled = settings.stillFormat === 'png';
  updateAnimationFormatUi();
  elements.flipButton.setAttribute('aria-pressed', String(settings.flipped));
  updateOutputs();
  updateEstimates();
  updateHistoryButtons();
}

function readControls() {
  const candidate = { ...settings };
  for (const id of controlIds) {
    const element = elements[id];
    candidate[id] = element.type === 'checkbox' ? element.checked : element.value;
  }
  settings = core.sanitizeSettings(candidate);
  elements.backgroundColor.disabled = settings.backgroundMode !== 'custom';
  elements.stillQuality.disabled = settings.stillFormat === 'png';
  updateAnimationFormatUi();
  updateOutputs();
  updateEstimates();
  saveSettings();
}

function updateOutputs() {
  outputs.amplitude.value = `${Math.round(settings.amplitude)} px`;
  outputs.speed.value = `${settings.speed.toFixed(2)} 回毎秒`;
  outputs.rotation.value = `${Math.round(settings.rotation)} 度`;
  outputs.pulse.value = `${Math.round(settings.pulse)} %`;
  outputs.zoom.value = `${Math.round(settings.zoom)} %`;
  outputs.stillQuality.value = `${Math.round(settings.stillQuality * 100)} %`;
  outputs.webpQuality.value = `${Math.round(settings.webpQuality * 100)} %`;
  outputs.mosaicStrength.value = `${Math.round(settings.mosaicStrength)} %`;
}

function updateAnimationFormatUi() {
  const isGif = settings.animationFormat === 'gif';
  const isApng = settings.animationFormat === 'apng';
  const isWebp = settings.animationFormat === 'webp';
  const qualityControl = elements.gifQuality?.closest('label');
  const webpQualityControl = elements.webpQuality?.closest('label');
  if (qualityControl) qualityControl.hidden = !isGif;
  if (webpQualityControl) webpQualityControl.hidden = !isWebp;
  elements.exportGifButton.textContent = isApng ? 'APNGを保存' : isWebp ? 'アニメーションWebPを保存' : 'GIFを保存';
  const canRegenerate = isGif && gifPreviewFormat === 'gif' && Boolean(lastGeneratedGifSettings);
  elements.regenerateGifButton.hidden = !canRegenerate;
  elements.regenerateGifHelp.hidden = !canRegenerate;
}

function updateEstimates() {
  const animation = settings.animationFormat === 'apng'
    ? core.estimateApng(settings, navigator.deviceMemory)
    : settings.animationFormat === 'webp'
      ? core.estimateWebp(settings, navigator.deviceMemory)
      : core.estimateGif(settings);
  const formatText = settings.animationFormat === 'apng' ? 'APNG' : settings.animationFormat === 'webp' ? 'アニメーションWebP' : 'GIF';
  const qualityText = { fast: '軽量', balanced: '標準', high: '高画質' }[settings.gifQuality];
  const detail = settings.animationFormat === 'apng'
    ? `総処理画素 ${(animation.renderPixels / 1_000_000).toFixed(1)}MP、推定メモリ ${(animation.estimatedMemoryBytes / 1_048_576).toFixed(1)}MB`
    : settings.animationFormat === 'webp'
      ? `画質 ${Math.round(settings.webpQuality * 100)}%、総処理画素 ${(animation.renderPixels / 1_000_000).toFixed(1)}MP、推定メモリ ${(animation.estimatedMemoryBytes / 1_048_576).toFixed(1)}MB`
    : `色品質 ${qualityText}`;
  elements.gifEstimate.textContent = `${formatText} ${animation.width}×${animation.height}px、再生約${animation.playbackSeconds.toFixed(1)}秒、${animation.frames}フレーム、${detail}。${animation.safe ? '安全上限内です。' : '処理量または推定メモリが上限を超えています。'}`;
  const still = core.estimateStill(settings);
  const stillFormatText = settings.stillFormat === 'jpeg' ? 'JPEG' : settings.stillFormat.toUpperCase();
  elements.stillEstimate.textContent = `${still.width}×${still.height}px、${stillFormatText}。${still.safe ? '安全上限内です。' : '処理量が上限を超えています。'}`;
}

function updateHistoryButtons() {
  elements.undoButton.disabled = undoStack.length === 0;
  elements.redoButton.disabled = redoStack.length === 0;
}

function commitSettings(previousSettings) {
  const previous = core.sanitizeSettings(previousSettings);
  if (core.settingsEqual(previous, settings)) {
    lastCommittedSettings = { ...settings };
    return;
  }
  undoStack.push(previous);
  if (undoStack.length > core.LIMITS.maxHistoryEntries) undoStack.shift();
  redoStack.length = 0;
  lastCommittedSettings = { ...settings };
  saveSettings();
  updateHistoryButtons();
}

function mutateSettings(mutator) {
  const previous = { ...settings };
  const candidate = { ...settings };
  mutator(candidate);
  settings = core.sanitizeSettings(candidate);
  commitSettings(previous);
  applySettingsToControls();
  resizePreview();
  drawPreviewNow();
}

function undo() {
  const previous = undoStack.pop();
  if (!previous) return;
  redoStack.push({ ...settings });
  settings = core.sanitizeSettings(previous);
  lastCommittedSettings = { ...settings };
  saveSettings();
  applySettingsToControls();
  resizePreview();
  drawPreviewNow();
  setStatus('操作を1つ戻しました。');
}

function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push({ ...settings });
  settings = core.sanitizeSettings(next);
  lastCommittedSettings = { ...settings };
  saveSettings();
  applySettingsToControls();
  resizePreview();
  drawPreviewNow();
  setStatus('操作をやり直しました。');
}

function backgroundColor(overrideMode) {
  const mode = overrideMode || settings.backgroundMode;
  switch (mode) {
    case 'white': return '#ffffff';
    case 'black': return '#000000';
    case 'green': return '#00b140';
    case 'custom': return settings.backgroundColor;
    default: return null;
  }
}

// 画像全体モザイクの作業Canvasを1組だけ保持する。画像変更時に作り直す。
function ensureMosaicController() {
  if (!mosaicApi) return null;
  if (!mosaicController) {
    try {
      mosaicController = mosaicApi.create({ motionModel });
    } catch {
      mosaicController = null;
    }
  }
  return mosaicController;
}

function releaseMosaicController() {
  if (mosaicController) mosaicController.release();
  mosaicController = null;
}

function resetMosaicImage(source) {
  const controller = ensureMosaicController();
  if (!controller) return;
  try {
    controller.setImage(source || null, mosaicApi.maxEdgeFor(navigator.deviceMemory));
  } catch {
    releaseMosaicController();
  }
}

// 選択範囲モザイクのマスク。部分モーションが読み込まれた時だけ参照する。
let mosaicMaskProvider = null;

// モザイクCanvasはメモリ節約のため元画像より小さい。描画位置の計算には
// 元画像の寸法を使い続けるため、論理寸法をCanvasへ対応づけて保持する。
const mosaicLogicalSizes = new WeakMap();

function rememberMosaicLogicalSize(canvasSource, width, height) {
  if (!canvasSource || typeof canvasSource !== 'object') return;
  mosaicLogicalSizes.set(canvasSource, { width, height });
}

function setMosaicMaskProvider(provider) {
  mosaicMaskProvider = typeof provider === 'function' ? provider : null;
}

// drawFrameの描画元を、現在のモザイク設定に応じて差し替える。
// 事前にモザイク済みの画像を渡す保存処理では mosaicApplied を指定して二重適用を避ける。
function mosaicSourceFor(frameOptions, source) {
  if (!source || !mosaicApi) return source;
  if (frameOptions && frameOptions.mosaicApplied) return source;
  if (settings.mosaicMode === 'off' || Number(settings.mosaicStrength) <= 0) return source;
  const controller = ensureMosaicController();
  if (!controller) return source;
  const maskInfo = settings.mosaicMode === 'selection' && mosaicMaskProvider
    ? mosaicMaskProvider()
    : null;
  if (settings.mosaicMode === 'selection' && !maskInfo) return source;
  try {
    const mosaic = controller.source(settings, maskInfo);
    if (!mosaic) return source;
    const size = sourceDimensions(source);
    rememberMosaicLogicalSize(mosaic, size.width, size.height);
    return mosaic;
  } catch {
    return source;
  }
}

function sourceDimensions(source) {
  const logical = source && mosaicLogicalSizes.get(source);
  if (logical) return { width: logical.width, height: logical.height };
  return {
    width: source.naturalWidth || source.width,
    height: source.naturalHeight || source.height,
  };
}

function drawFrame(targetContext, width, height, seconds, options = {}) {
  targetContext.clearRect(0, 0, width, height);
  const fill = backgroundColor(options.backgroundMode);
  if (fill) {
    targetContext.fillStyle = fill;
    targetContext.fillRect(0, 0, width, height);
  }

  const originalSource = options.source || image;
  const source = mosaicSourceFor(options, originalSource);
  if (!source) {
    targetContext.save();
    targetContext.fillStyle = '#526174';
    targetContext.textAlign = 'center';
    targetContext.textBaseline = 'middle';
    targetContext.font = `${Math.max(14, Math.round(Math.max(width, height) / 22))}px system-ui, sans-serif`;
    targetContext.fillText('画像を選んでください', width / 2, height / 2);
    targetContext.restore();
    return;
  }

  const motion = motionModel.motionAt(settings, seconds, Boolean(options.forExport));
  const sourceSize = sourceDimensions(source);
  const fitScale = Math.min(width / sourceSize.width, height / sourceSize.height);
  const baseScale = fitScale * settings.zoom / 100;
  const baseDrawWidth = sourceSize.width * baseScale;
  const baseDrawHeight = sourceSize.height * baseScale;
  const drawWidth = baseDrawWidth * motion.scaleX;
  const drawHeight = baseDrawHeight * motion.scaleY;
  const positionScale = Math.max(width, height) / 360;
  const centerX = width / 2 + (settings.offsetX + motion.x) * positionScale;
  const centerY = height / 2 + (settings.offsetY + motion.y) * positionScale;
  const pivotX = centerX + (motion.pivotX - 0.5) * baseDrawWidth;
  const pivotY = centerY + (motion.pivotY - 0.5) * baseDrawHeight;

  targetContext.save();
  targetContext.translate(pivotX, pivotY);
  targetContext.rotate(motion.rotation * Math.PI / 180);
  targetContext.scale(settings.flipped ? -1 : 1, 1);
  targetContext.imageSmoothingEnabled = true;
  targetContext.imageSmoothingQuality = 'high';
  targetContext.drawImage(
    source,
    -motion.pivotX * drawWidth,
    -motion.pivotY * drawHeight,
    drawWidth,
    drawHeight,
  );
  targetContext.restore();
}

function drawPreviewNow() {
  drawFrame(context, elements.canvas.width, elements.canvas.height, (performance.now() - animationStart) / 1000);
}

function setPlaying(nextPlaying) {
  playing = Boolean(nextPlaying);
  if (playing) animationStart = performance.now();
  elements.playButton.textContent = playing ? '一時停止' : '再生';
  elements.playButton.setAttribute('aria-pressed', String(!playing));
}

function render(now) {
  if (playing) drawFrame(context, elements.canvas.width, elements.canvas.height, (now - animationStart) / 1000);
  animationFrame = requestAnimationFrame(render);
}

function openCurrentPreviewInNewTab() {
  if (!image) {
    setStatus('先に画像を選んでください。');
    return;
  }
  if (exporting) return;
  // 選択範囲モザイクはマスクを別タブへ渡さない方針のため、画面内で確認してもらう。
  if (settings.mosaicMode === 'selection') {
    setStatus('選択範囲モザイクは画面内プレビュー、または保存後の別タブ表示で確認してください。');
    return;
  }

  const previewWindow = window.open('about:blank', '_blank');
  if (!previewWindow) {
    setStatus('別タブを開けませんでした。ブラウザのポップアップ設定を確認してください。');
    return;
  }

  try {
    previewWindow.opener = null;
    clearCurrentPreview();
    const previewUrls = createLivePreviewUrl(imageObjectUrl);
    currentPreviewObjectUrl = previewUrls.pageObjectUrl;
    previewWindow.location.replace(previewUrls.previewUrl);
    setStatus('現在の動くプレビューを別タブで開きました。');
  } catch (error) {
    if (!previewWindow.closed) previewWindow.close();
    setStatus(error instanceof Error ? error.message : 'プレビューを別タブで開けませんでした。');
  }
}

function resizePreview() {
  const available = Math.max(220, elements.canvasShell.clientWidth - 24);
  const displayLongEdge = core.clamp(Math.floor(available), 220, 560);
  const display = core.ratioDimensions(displayLongEdge, settings.canvasRatio);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const internal = core.ratioDimensions(Math.round(displayLongEdge * pixelRatio), settings.canvasRatio);
  if (elements.canvas.width !== internal.width || elements.canvas.height !== internal.height) {
    elements.canvas.width = internal.width;
    elements.canvas.height = internal.height;
  }
  elements.canvas.style.width = `${display.width}px`;
  elements.canvas.style.height = `${display.height}px`;
  drawPreviewNow();
}
