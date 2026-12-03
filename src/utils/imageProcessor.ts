import type { OutputFormat, ResizeFit, RotationDegrees } from '../types.ts';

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
 * Applies an edge-enhancing convolution sharpen pass directly on ImageData.
 * Especially effective after 1.5x–4x image upscaling.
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

    // Step 1: Apply rotation, flips, and tone adjustments on an oriented base canvas
    const swapped = options.rotation === 90 || options.rotation === 270;
    const orientedW = swapped ? rawH : rawW;
    const orientedH = swapped ? rawW : rawH;
    const orientedCanvas = createCanvas(orientedW, orientedH);
    const orientedCtx = orientedCanvas.getContext('2d');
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
    orientedCtx.drawImage(source, -rawW / 2, -rawH / 2, rawW, rawH);
    orientedCtx.restore();
    orientedCtx.filter = 'none';

    const { sx, sy, sw, sh, dw, dh } = computeTargetDimensions(
      orientedW,
      orientedH,
      options.width,
      options.height,
      options.fit,
      options.withoutEnlargement
    );

    // Step 2: Crop region
    let currentCanvas = createCanvas(sw, sh);
    const cropCtx = currentCanvas.getContext('2d');
    if (!cropCtx) throw new Error('Canvas 2D context is unavailable.');
    cropCtx.imageSmoothingEnabled = true;
    cropCtx.imageSmoothingQuality = 'high';
    cropCtx.drawImage(orientedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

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

      if (options.format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(stepSource, 0, 0, sW, sH, 0, 0, outW, outH);

      if (options.sharpen > 0) {
        applySharpenFilter(ctx, outW, outH, options.sharpen);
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

      // If quality reduction alone cannot fit the target size and autoScaleToTarget is enabled,
      // progressively downscale dimensions until the file fits under targetBytes.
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
