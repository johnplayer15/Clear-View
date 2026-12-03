import type {
  BackgroundConfig,
  CropRect,
  OutputFormat,
  PrivacyBrushStroke,
  ResizeFit,
  RotationDegrees,
  WatermarkConfig,
} from '../types.ts';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB client-side limit
export const MAX_OUTPUT_DIMENSION = 8000;

const FORMAT_META: Record<OutputFormat, { mime: string; ext: string }> = {
  webp: { mime: 'image/webp', ext: 'webp' },
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  avif: { mime: 'image/avif', ext: 'avif' },
};

const MIME_TO_INPUT_FORMAT: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export interface InspectedImage {
  width: number;
  height: number;
  format: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
}

export interface ProcessImageOptions {
  width: number | null;
  height: number | null;
  format: OutputFormat;
  quality: number; // 10 - 100
  targetMaxBytes: number | null;
  autoScaleToTarget?: boolean;
  fit: ResizeFit;
  withoutEnlargement: boolean;
  sharpen: number; // 0 - 100
  rotation: RotationDegrees;
  flipH: boolean;
  flipV: boolean;
  brightness: number; // 50 - 150 (100 default)
  contrast: number; // 50 - 150 (100 default)
  saturation: number; // 0 - 200 (100 default)
  grayscale: boolean;
  cropRect?: CropRect | null;
  privacyStrokes?: PrivacyBrushStroke[];
  background?: BackgroundConfig;
  watermark?: WatermarkConfig;
}

export interface ProcessedImageResult {
  blob: Blob;
  width: number;
  height: number;
  format: OutputFormat;
  mimeType: string;
  sizeBytes: number;
  effectiveQuality: number;
  hitTargetSize: boolean;
  downloadFilename: string;
}

function sanitizeFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() || 'image';
  const cleaned = base.replace(/[^\w.\- ]+/g, '_').trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 120) : 'image';
}

async function decodeImageDimensions(blob: Blob): Promise<{
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  img?: HTMLImageElement;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { width: bitmap.width, height: bitmap.height, bitmap };
      }
      bitmap.close();
    } catch {
      // Fall through to HTMLImageElement fallback
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = url;
    });
    return { width: img.naturalWidth, height: img.naturalHeight, img };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function inspectImageFile(file: File): Promise<InspectedImage> {
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 50 MB upload limit.');
  }

  const mimeType = file.type.toLowerCase();
  const mappedFormat = MIME_TO_INPUT_FORMAT[mimeType];
  if (!mappedFormat && !mimeType.startsWith('image/')) {
    throw new Error('Unsupported file type. Please choose a JPEG, PNG, WebP, AVIF, GIF, or BMP image.');
  }

  const decoded = await decodeImageDimensions(file);
  try {
    if (!decoded.width || !decoded.height) {
      throw new Error('Could not determine image dimensions.');
    }

    const extFallback = file.name.split('.').pop()?.toLowerCase() || 'image';
    return {
      width: decoded.width,
      height: decoded.height,
      format: mappedFormat || extFallback,
      mimeType: file.type || 'image/png',
      sizeBytes: file.size,
      originalName: sanitizeFilename(file.name),
    };
  } finally {
    decoded.bitmap?.close();
  }
}

let cachedAvifSupport: boolean | null = null;
export async function supportsAvifEncoding(): Promise<boolean> {
  if (cachedAvifSupport !== null) return cachedAvifSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const blob = await new Promise<Blob | null>((resolve) =>
      c.toBlob((b) => resolve(b), 'image/avif', 0.8)
    );
    cachedAvifSupport = Boolean(blob && blob.type === 'image/avif');
  } catch {
    cachedAvifSupport = false;
  }
  return cachedAvifSupport;
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  reqW: number | null,
  reqH: number | null,
  fit: ResizeFit,
  withoutEnlargement: boolean
): {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dw: number;
  dh: number;
} {
  let targetW = reqW && reqW > 0 ? Math.min(MAX_OUTPUT_DIMENSION, Math.round(reqW)) : null;
  let targetH = reqH && reqH > 0 ? Math.min(MAX_OUTPUT_DIMENSION, Math.round(reqH)) : null;

  if (targetW === null && targetH === null) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: srcW, dh: srcH };
  }

  if (targetW !== null && targetH === null) {
    const effW = withoutEnlargement ? Math.min(targetW, srcW) : targetW;
    const effH = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, Math.round((effW / srcW) * srcH)));
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: effW, dh: effH };
  }

  if (targetW === null && targetH !== null) {
    const effH = withoutEnlargement ? Math.min(targetH, srcH) : targetH;
    const effW = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, Math.round((effH / srcH) * srcW)));
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: effW, dh: effH };
  }

  let w = targetW!;
  let h = targetH!;

  if (fit === 'inside') {
    let scale = Math.min(w / srcW, h / srcH);
    if (withoutEnlargement) {
      scale = Math.min(1, scale);
    }
    const dw = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, Math.round(srcW * scale)));
    const dh = Math.min(MAX_OUTPUT_DIMENSION, Math.max(1, Math.round(srcH * scale)));
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw, dh };
  }

  if (fit === 'cover') {
    if (withoutEnlargement && (w > srcW || h > srcH)) {
      const clampScale = Math.min(srcW / w, srcH / h);
      w = Math.max(1, Math.round(w * clampScale));
      h = Math.max(1, Math.round(h * clampScale));
    }
    const targetAspect = w / h;
    const srcAspect = srcW / srcH;

    let sw = srcW;
    let sh = srcH;
    let sx = 0;
    let sy = 0;

    if (srcAspect > targetAspect) {
      sw = Math.max(1, Math.round(srcH * targetAspect));
      sx = Math.round((srcW - sw) / 2);
    } else if (srcAspect < targetAspect) {
      sh = Math.max(1, Math.round(srcW / targetAspect));
      sy = Math.round((srcH - sh) / 2);
    }

    return { sx, sy, sw, sh, dw: w, dh: h };
  }

  if (withoutEnlargement) {
    w = Math.min(w, srcW);
    h = Math.min(h, srcH);
  }
  return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: Math.max(1, w), dh: Math.max(1, h) };
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Applies privacy redaction strokes (pixelation or Gaussian blur) in normalized [0..1] coordinates.
 */
function applyPrivacyStrokesToCanvas(
  baseCanvas: HTMLCanvasElement,
  strokes: PrivacyBrushStroke[]
): void {
  if (strokes.length === 0) return;
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const baseCtx = baseCanvas.getContext('2d');
  if (!baseCtx) return;

  const minDim = Math.min(w, h);

  // Build pixelate canvas once if needed
  const hasPixelate = strokes.some((s) => s.mode === 'pixelate');
  const hasBlur = strokes.some((s) => s.mode === 'blur');

  let pixelCanvas: HTMLCanvasElement | null = null;
  if (hasPixelate) {
    const blockFactor = Math.max(10, Math.round(minDim * 0.022));
    const smallW = Math.max(4, Math.round(w / blockFactor));
    const smallH = Math.max(4, Math.round(h / blockFactor));
    const tiny = createCanvas(smallW, smallH);
    const tinyCtx = tiny.getContext('2d');
    if (tinyCtx) {
      tinyCtx.imageSmoothingEnabled = true;
      tinyCtx.drawImage(baseCanvas, 0, 0, smallW, smallH);

      pixelCanvas = createCanvas(w, h);
      const pCtx = pixelCanvas.getContext('2d');
      if (pCtx) {
        pCtx.imageSmoothingEnabled = false;
        pCtx.drawImage(tiny, 0, 0, w, h);
      }
    }
  }

  let blurCanvas: HTMLCanvasElement | null = null;
  if (hasBlur) {
    blurCanvas = createCanvas(w, h);
    const bCtx = blurCanvas.getContext('2d');
    if (bCtx) {
      const blurPx = Math.max(6, Math.round(minDim * 0.028));
      if ('filter' in bCtx) {
        bCtx.filter = `blur(${blurPx}px)`;
      }
      bCtx.drawImage(baseCanvas, 0, 0, w, h);
      bCtx.filter = 'none';
    }
  }

  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    const effectSource = stroke.mode === 'pixelate' ? pixelCanvas : blurCanvas;
    if (!effectSource) continue;

    const lineWidth = Math.max(8, stroke.radiusRatio * minDim);
    baseCtx.save();
    baseCtx.beginPath();
    const first = stroke.points[0];
    baseCtx.moveTo(first.x * w, first.y * h);
    if (stroke.points.length === 1) {
      baseCtx.arc(first.x * w, first.y * h, lineWidth / 2, 0, Math.PI * 2);
    } else {
      for (let i = 1; i < stroke.points.length; i++) {
        baseCtx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
      }
      baseCtx.lineCap = 'round';
      baseCtx.lineJoin = 'round';
      baseCtx.lineWidth = lineWidth;
    }

    // Create a clip mask from the thick stroke using an offscreen alpha mask
    baseCtx.restore();

    const maskCanvas = createCanvas(w, h);
    const maskCtx = maskCanvas.getContext('2d');
    if (!maskCtx) continue;
    maskCtx.fillStyle = '#000000';
    maskCtx.strokeStyle = '#000000';
    maskCtx.lineCap = 'round';
    maskCtx.lineJoin = 'round';
    maskCtx.lineWidth = lineWidth;

    maskCtx.beginPath();
    if (stroke.points.length === 1) {
      maskCtx.arc(first.x * w, first.y * h, lineWidth / 2, 0, Math.PI * 2);
      maskCtx.fill();
    } else {
      maskCtx.moveTo(first.x * w, first.y * h);
      for (let i = 1; i < stroke.points.length; i++) {
        maskCtx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
      }
      maskCtx.stroke();
    }

    const maskedEffect = createCanvas(w, h);
    const meCtx = maskedEffect.getContext('2d');
    if (!meCtx) continue;
    meCtx.drawImage(maskCanvas, 0, 0);
    meCtx.globalCompositeOperation = 'source-in';
    meCtx.drawImage(effectSource, 0, 0);

    baseCtx.drawImage(maskedEffect, 0, 0);
  }
}

/**
 * Edge-connected flood-fill background knockout from image borders.
 * Ideal for solid or studio backdrop photos and logos.
 */
function removeEdgeBackgroundFromCanvas(canvas: HTMLCanvasElement, tolerance: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Sample 4 corners to find the dominant border backdrop color
  const cornerCoords = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  let refR = 0;
  let refG = 0;
  let refB = 0;
  let samples = 0;
  for (const [cx, cy] of cornerCoords) {
    const idx = (cy * w + cx) * 4;
    if (data[idx + 3] > 20) {
      refR += data[idx];
      refG += data[idx + 1];
      refB += data[idx + 2];
      samples++;
    }
  }
  if (samples === 0) return;
  refR /= samples;
  refG /= samples;
  refB /= samples;

  const maxDistSq = Math.pow(tolerance * 2.1, 2);
  const featherDistSq = Math.pow(tolerance * 2.55, 2);
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const enqueueIfMatch = (px: number, py: number) => {
    const pos = py * w + px;
    if (visited[pos]) return;
    const idx = pos * 4;
    if (data[idx + 3] === 0) {
      visited[pos] = 1;
      queue[tail++] = pos;
      return;
    }
    const dr = data[idx] - refR;
    const dg = data[idx + 1] - refG;
    const db = data[idx + 2] - refB;
    const distSq = dr * dr + dg * dg + db * db;
    if (distSq <= maxDistSq) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  // Seed along all 4 edges
  for (let x = 0; x < w; x++) {
    enqueueIfMatch(x, 0);
    enqueueIfMatch(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    enqueueIfMatch(0, y);
    enqueueIfMatch(w - 1, y);
  }

  while (head < tail) {
    const pos = queue[head++];
    const idx = pos * 4;
    data[idx + 3] = 0;

    const px = pos % w;
    const py = (pos - px) / w;
    if (px > 0) enqueueIfMatch(px - 1, py);
    if (px < w - 1) enqueueIfMatch(px + 1, py);
    if (py > 0) enqueueIfMatch(px, py - 1);
    if (py < h - 1) enqueueIfMatch(px, py + 1);
  }

  // Soft 1px fringe smoothing for pixels adjacent to removed background
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const pos = y * w + x;
      if (visited[pos]) continue;
      const hasTransparentNeighbor =
        visited[pos - 1] || visited[pos + 1] || visited[pos - w] || visited[pos + w];
      if (!hasTransparentNeighbor) continue;
      const idx = pos * 4;
      const dr = data[idx] - refR;
      const dg = data[idx + 1] - refG;
      const db = data[idx + 2] - refB;
      const distSq = dr * dr + dg * dg + db * db;
      if (distSq <= featherDistSq) {
        data[idx + 3] = Math.round(data[idx + 3] * 0.45);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Draws crisp text watermark on output canvas.
 */
function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  watermark: WatermarkConfig
): void {
  const text = watermark.text.trim();
  if (!watermark.enabled || !text) return;

  const minDim = Math.min(w, h);
  const fontSize = Math.max(12, Math.round((watermark.sizePercent / 100) * minDim));
  const pad = Math.max(12, Math.round(minDim * 0.035));

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.1, watermark.opacity / 100));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "DM Sans", sans-serif`;

  const colorHex =
    watermark.color === 'red'
      ? '#D71921'
      : watermark.color === 'black'
        ? '#09090b'
        : '#ffffff';

  ctx.fillStyle = colorHex;
  ctx.shadowColor = watermark.color === 'black' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.14));
  ctx.shadowOffsetY = 1;

  let x = w - pad;
  let y = h - pad;
  if (watermark.position === 'bottom-right') {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    x = w - pad;
    y = h - pad;
  } else if (watermark.position === 'bottom-left') {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    x = pad;
    y = h - pad;
  } else if (watermark.position === 'top-right') {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    x = w - pad;
    y = pad;
  } else if (watermark.position === 'top-left') {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    x = pad;
    y = pad;
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    x = w / 2;
    y = h / 2;
  }

  ctx.fillText(text, x, y, Math.max(40, w - pad * 2));
  ctx.restore();
}

/**
 * Applies an edge-enhancing convolution sharpen pass directly on ImageData.
 */
function applySharpenFilter(ctx: CanvasRenderingContext2D, width: number, height: number, amount: number): void {
  if (amount <= 0) return;
  const strength = Math.min(1, Math.max(0, amount / 100)) * 0.42;
  const imgData = ctx.getImageData(0, 0, width, height);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src.length);

  const centerWeight = 1 + 4 * strength;
  const neighborWeight = -strength;

  for (let y = 0; y < height; y++) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDown = y < height - 1 ? y + 1 : height - 1;

    for (let x = 0; x < width; x++) {
      const xLeft = x > 0 ? x - 1 : 0;
      const xRight = x < width - 1 ? x + 1 : width - 1;

      const idx = (y * width + x) * 4;
      const idxUp = (yUp * width + x) * 4;
      const idxDown = (yDown * width + x) * 4;
      const idxLeft = (y * width + xLeft) * 4;
      const idxRight = (y * width + xRight) * 4;

      out[idx] =
        src[idx] * centerWeight +
        (src[idxUp] + src[idxDown] + src[idxLeft] + src[idxRight]) * neighborWeight;
      out[idx + 1] =
        src[idx + 1] * centerWeight +
        (src[idxUp + 1] + src[idxDown + 1] + src[idxLeft + 1] + src[idxRight + 1]) * neighborWeight;
      out[idx + 2] =
        src[idx + 2] * centerWeight +
        (src[idxUp + 2] + src[idxDown + 2] + src[idxLeft + 2] + src[idxRight + 2]) * neighborWeight;
      out[idx + 3] = src[idx + 3];
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

async function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  qualityPct?: number
): Promise<Blob> {
  const q = qualityPct === undefined ? undefined : Math.min(1, Math.max(0.05, qualityPct / 100));
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode compressed image.'));
      },
      mime,
      q
    );
  });
}

export async function processImageBlob(
  inputBlob: Blob,
  originalName: string,
  options: ProcessImageOptions
): Promise<ProcessedImageResult> {
  const decoded = await decodeImageDimensions(inputBlob);
  try {
    const rawW = decoded.width;
    const rawH = decoded.height;
    const source: CanvasImageSource = decoded.bitmap ?? decoded.img!;

    // Step 1a: Draw raw source so privacy strokes & crop align 1:1 with CompareCanvas original preview
    let preTransformCanvas = createCanvas(rawW, rawH);
    const preCtx = preTransformCanvas.getContext('2d');
    if (!preCtx) throw new Error('Canvas 2D context is unavailable.');
    preCtx.drawImage(source, 0, 0, rawW, rawH);

    // Step 1b: Optional privacy brush strokes (in raw source normalized coordinates)
    if (options.privacyStrokes && options.privacyStrokes.length > 0) {
      applyPrivacyStrokesToCanvas(preTransformCanvas, options.privacyStrokes);
    }

    // Step 1c: Optional interactive crop box (in raw source normalized coordinates)
    if (options.cropRect) {
      const cx = Math.max(0, Math.min(0.95, options.cropRect.x));
      const cy = Math.max(0, Math.min(0.95, options.cropRect.y));
      const cw = Math.max(0.05, Math.min(1 - cx, options.cropRect.w));
      const ch = Math.max(0.05, Math.min(1 - cy, options.cropRect.h));

      const cropX = Math.round(cx * rawW);
      const cropY = Math.round(cy * rawH);
      const cropW = Math.max(16, Math.round(cw * rawW));
      const cropH = Math.max(16, Math.round(ch * rawH));

      const croppedCanvas = createCanvas(cropW, cropH);
      const cCtx = croppedCanvas.getContext('2d');
      if (cCtx) {
        cCtx.drawImage(preTransformCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        preTransformCanvas = croppedCanvas;
      }
    }

    // Step 1d: Apply rotation, flips, and tone adjustments
    const baseW = preTransformCanvas.width;
    const baseH = preTransformCanvas.height;
    const swapped = options.rotation === 90 || options.rotation === 270;
    const orientedW = swapped ? baseH : baseW;
    const orientedH = swapped ? baseW : baseH;
    const workingBase = createCanvas(orientedW, orientedH);
    const orientedCtx = workingBase.getContext('2d');
    if (!orientedCtx) throw new Error('Canvas 2D context is unavailable.');

    const filters: string[] = [];
    if (options.brightness !== 100) filters.push(`brightness(${options.brightness}%)`);
    if (options.contrast !== 100) filters.push(`contrast(${options.contrast}%)`);
    if (options.saturation !== 100) filters.push(`saturate(${options.saturation}%)`);
    if (options.grayscale) filters.push('grayscale(100%)');
    if (filters.length > 0 && 'filter' in orientedCtx) {
      orientedCtx.filter = filters.join(' ');
    }

    orientedCtx.save();
    orientedCtx.translate(orientedW / 2, orientedH / 2);
    orientedCtx.rotate((options.rotation * Math.PI) / 180);
    orientedCtx.scale(options.flipH ? -1 : 1, options.flipV ? -1 : 1);
    orientedCtx.drawImage(preTransformCanvas, -baseW / 2, -baseH / 2, baseW, baseH);
    orientedCtx.restore();
    orientedCtx.filter = 'none';

    // Step 1e: Optional edge-connected background knockout
    if (options.background?.removeEdgeBackground) {
      removeEdgeBackgroundFromCanvas(workingBase, options.background.tolerance);
    }

    const { sx, sy, sw, sh, dw, dh } = computeTargetDimensions(
      workingBase.width,
      workingBase.height,
      options.width,
      options.height,
      options.fit,
      options.withoutEnlargement
    );

    // Step 2: Fit-crop region
    let currentCanvas = createCanvas(sw, sh);
    const cropCtx = currentCanvas.getContext('2d');
    if (!cropCtx) throw new Error('Canvas 2D context is unavailable.');
    cropCtx.imageSmoothingEnabled = true;
    cropCtx.imageSmoothingQuality = 'high';
    cropCtx.drawImage(workingBase, sx, sy, sw, sh, 0, 0, sw, sh);

    let curW = sw;
    let curH = sh;

    // Step 3a: Progressive 2x halving when downscaling significantly
    while (curW * 0.5 > dw * 1.25 && curH * 0.5 > dh * 1.25) {
      const nextW = Math.max(dw, Math.round(curW * 0.5));
      const nextH = Math.max(dh, Math.round(curH * 0.5));
      const stepCanvas = createCanvas(nextW, nextH);
      const stepCtx = stepCanvas.getContext('2d');
      if (!stepCtx) break;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
      currentCanvas = stepCanvas;
      curW = nextW;
      curH = nextH;
    }

    // Step 3b: Progressive 2x stepping when upscaling > 2x for smoother edges
    while (curW * 2 < dw && curH * 2 < dh) {
      const nextW = Math.min(dw, curW * 2);
      const nextH = Math.min(dh, curH * 2);
      const stepCanvas = createCanvas(nextW, nextH);
      const stepCtx = stepCanvas.getContext('2d');
      if (!stepCtx) break;
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
      currentCanvas = stepCanvas;
      curW = nextW;
      curH = nextH;
    }

    // Step 4: Render helper at specific output dimensions
    const renderAtDimensions = (outW: number, outH: number): HTMLCanvasElement => {
      let stepSource = currentCanvas;
      let sW = curW;
      let sH = curH;

      while (sW * 0.5 > outW * 1.25 && sH * 0.5 > outH * 1.25) {
        const nextW = Math.max(outW, Math.round(sW * 0.5));
        const nextH = Math.max(outH, Math.round(sH * 0.5));
        const stepCanvas = createCanvas(nextW, nextH);
        const stepCtx = stepCanvas.getContext('2d');
        if (!stepCtx) break;
        stepCtx.imageSmoothingEnabled = true;
        stepCtx.imageSmoothingQuality = 'high';
        stepCtx.drawImage(stepSource, 0, 0, sW, sH, 0, 0, nextW, nextH);
        stepSource = stepCanvas;
        sW = nextW;
        sH = nextH;
      }

      const canvas = createCanvas(outW, outH);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context is unavailable.');

      const bgFill = options.background?.fillMode ?? 'transparent';
      if (bgFill === 'white' || (bgFill === 'transparent' && options.format === 'jpeg')) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
      } else if (bgFill === 'black') {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, outW, outH);
      } else if (bgFill === 'custom' && options.background?.customColor) {
        ctx.fillStyle = options.background.customColor;
        ctx.fillRect(0, 0, outW, outH);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(stepSource, 0, 0, sW, sH, 0, 0, outW, outH);

      if (options.sharpen > 0) {
        applySharpenFilter(ctx, outW, outH, options.sharpen);
      }

      if (options.watermark?.enabled) {
        drawWatermarkOnCanvas(ctx, outW, outH, options.watermark);
      }
      return canvas;
    };

    let effectiveFormat: OutputFormat = options.format;
    if (effectiveFormat === 'avif' && !(await supportsAvifEncoding())) {
      effectiveFormat = 'webp';
    }

    const meta = FORMAT_META[effectiveFormat];
    let finalW = dw;
    let finalH = dh;
    let effectiveQuality = options.quality;
    let encodedBlob: Blob;
    let hitTargetSize = true;

    const findBestQualityUnderTarget = async (
      canvas: HTMLCanvasElement,
      targetBytes: number
    ): Promise<{ blob: Blob; quality: number; fits: boolean }> => {
      if (effectiveFormat === 'png') {
        const pngBlob = await encodeCanvasBlob(canvas, meta.mime);
        return { blob: pngBlob, quality: 100, fits: pngBlob.size <= targetBytes };
      }

      let low = 5;
      let high = 96;
      const minBlob = await encodeCanvasBlob(canvas, meta.mime, low);
      if (minBlob.size > targetBytes) {
        return { blob: minBlob, quality: low, fits: false };
      }

      let bestBlob = minBlob;
      let bestQuality = low;
      for (let i = 0; i < 7; i++) {
        const mid = Math.round((low + high) / 2);
        const candidate = await encodeCanvasBlob(canvas, meta.mime, mid);
        if (candidate.size <= targetBytes) {
          bestBlob = candidate;
          bestQuality = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
        if (low > high) break;
      }
      return { blob: bestBlob, quality: bestQuality, fits: true };
    };

    if (options.targetMaxBytes !== null && options.targetMaxBytes > 0) {
      const targetBytes = Math.max(1024, Math.round(options.targetMaxBytes));
      let attemptCanvas = renderAtDimensions(finalW, finalH);
      let attempt = await findBestQualityUnderTarget(attemptCanvas, targetBytes);

      if (!attempt.fits && options.autoScaleToTarget !== false) {
        for (let step = 0; step < 6 && !attempt.fits; step++) {
          const ratio = Math.sqrt(targetBytes / attempt.blob.size) * 0.92;
          const clampedRatio = Math.min(0.85, Math.max(0.25, ratio));
          const nextW = Math.max(32, Math.round(finalW * clampedRatio));
          const nextH = Math.max(32, Math.round(finalH * clampedRatio));
          if (nextW === finalW && nextH === finalH) break;
          finalW = nextW;
          finalH = nextH;
          attemptCanvas = renderAtDimensions(finalW, finalH);
          attempt = await findBestQualityUnderTarget(attemptCanvas, targetBytes);
        }
      }

      encodedBlob = attempt.blob;
      effectiveQuality = attempt.quality;
      hitTargetSize = attempt.fits;
    } else {
      const outCanvas = renderAtDimensions(finalW, finalH);
      if (effectiveFormat === 'png') {
        encodedBlob = await encodeCanvasBlob(outCanvas, meta.mime);
        effectiveQuality = 100;
      } else {
        encodedBlob = await encodeCanvasBlob(outCanvas, meta.mime, options.quality);
      }
    }

    const stem = sanitizeFilename(originalName).replace(/\.[^/.]+$/, '');
    const downloadFilename = sanitizeFilename(`${stem}-${finalW}x${finalH}.${meta.ext}`);

    return {
      blob: encodedBlob,
      width: finalW,
      height: finalH,
      format: effectiveFormat,
      mimeType: encodedBlob.type || meta.mime,
      sizeBytes: encodedBlob.size,
      effectiveQuality,
      hitTargetSize,
      downloadFilename,
    };
  } finally {
    decoded.bitmap?.close();
  }
}
