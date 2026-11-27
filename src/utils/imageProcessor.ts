import type { OutputFormat, ResizeFit } from '../types.ts';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB client-side limit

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
  fit: ResizeFit;
  withoutEnlargement: boolean;
}

export interface ProcessedImageResult {
  blob: Blob;
  width: number;
  height: number;
  format: OutputFormat;
  mimeType: string;
  sizeBytes: number;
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
  let targetW = reqW && reqW > 0 ? Math.round(reqW) : null;
  let targetH = reqH && reqH > 0 ? Math.round(reqH) : null;

  if (targetW === null && targetH === null) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: srcW, dh: srcH };
  }

  if (targetW !== null && targetH === null) {
    const effW = withoutEnlargement ? Math.min(targetW, srcW) : targetW;
    const effH = Math.max(1, Math.round((effW / srcW) * srcH));
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: effW, dh: effH };
  }

  if (targetW === null && targetH !== null) {
    const effH = withoutEnlargement ? Math.min(targetH, srcH) : targetH;
    const effW = Math.max(1, Math.round((effH / srcH) * srcW));
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dw: effW, dh: effH };
  }

  // Both targetW and targetH are set
  let w = targetW!;
  let h = targetH!;

  if (fit === 'inside') {
    let scale = Math.min(w / srcW, h / srcH);
    if (withoutEnlargement) {
      scale = Math.min(1, scale);
    }
    const dw = Math.max(1, Math.round(srcW * scale));
    const dh = Math.max(1, Math.round(srcH * scale));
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

  // fit === 'fill'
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

export async function processImageBlob(
  inputBlob: Blob,
  originalName: string,
  options: ProcessImageOptions
): Promise<ProcessedImageResult> {
  const decoded = await decodeImageDimensions(inputBlob);
  try {
    const srcW = decoded.width;
    const srcH = decoded.height;
    const source: CanvasImageSource = decoded.bitmap ?? decoded.img!;

    const { sx, sy, sw, sh, dw, dh } = computeTargetDimensions(
      srcW,
      srcH,
      options.width,
      options.height,
      options.fit,
      options.withoutEnlargement
    );

    // Step 1: extract source crop region onto an intermediate canvas
    let currentCanvas = createCanvas(sw, sh);
    const firstCtx = currentCanvas.getContext('2d');
    if (!firstCtx) throw new Error('Canvas 2D context is unavailable.');
    firstCtx.imageSmoothingEnabled = true;
    firstCtx.imageSmoothingQuality = 'high';
    firstCtx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);

    // Step 2: progressive 2x halving for crisp downscaling
    let curW = sw;
    let curH = sh;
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

    // Step 3: final target canvas (fill white background if JPEG so alpha doesn't turn black)
    const outCanvas = createCanvas(dw, dh);
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas 2D context is unavailable.');

    if (options.format === 'jpeg') {
      outCtx.fillStyle = '#ffffff';
      outCtx.fillRect(0, 0, dw, dh);
    }

    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, dw, dh);

    let effectiveFormat: OutputFormat = options.format;
    if (effectiveFormat === 'avif' && !(await supportsAvifEncoding())) {
      effectiveFormat = 'webp';
    }

    const meta = FORMAT_META[effectiveFormat];
    const normalizedQuality = Math.min(1, Math.max(0.1, options.quality / 100));

    const encodedBlob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Failed to encode compressed image.'));
        },
        meta.mime,
        effectiveFormat === 'png' ? undefined : normalizedQuality
      );
    });

    const stem = sanitizeFilename(originalName).replace(/\.[^/.]+$/, '');
    const downloadFilename = sanitizeFilename(`${stem}-${dw}x${dh}.${meta.ext}`);

    return {
      blob: encodedBlob,
      width: dw,
      height: dh,
      format: effectiveFormat,
      mimeType: encodedBlob.type || meta.mime,
      sizeBytes: encodedBlob.size,
      downloadFilename,
    };
  } finally {
    decoded.bitmap?.close();
  }
}
