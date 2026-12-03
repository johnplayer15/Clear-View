import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  ImageOff,
  Loader2,
  MoveHorizontal,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { CropRect, PrivacyBrushStroke, ResultItem, UploadItem } from '../types.ts';
import { calcSavingsPercent, formatBytes } from '../utils/format.ts';

export type PreviewMode = 'side-by-side' | 'split' | 'result' | 'crop' | 'redact';

interface CompareCanvasProps {
  upload: UploadItem;
  result: ResultItem | null;
  mode: PreviewMode;
  isProcessing: boolean;
  cropRect: CropRect | null;
  onCropChange: (rect: CropRect | null) => void;
  onApplyCrop: () => void;
  privacyStrokes: PrivacyBrushStroke[];
  onPrivacyStrokesChange: (strokes: PrivacyBrushStroke[]) => void;
  onApplyPrivacy: () => void;
  onUploadNewClick: () => void;
}

const ASPECT_PRESETS: Array<{ label: string; ratio: number | null }> = [
  { label: 'Free', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:5', ratio: 4 / 5 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '9:16', ratio: 9 / 16 },
  { label: '3:2', ratio: 3 / 2 },
];

export function CompareCanvas({
  upload,
  result,
  mode,
  isProcessing,
  cropRect,
  onCropChange,
  onApplyCrop,
  privacyStrokes,
  onPrivacyStrokesChange,
  onApplyPrivacy,
  onUploadNewClick,
}: CompareCanvasProps) {
  const [splitPercent, setSplitPercent] = useState(50);
  const [origImgError, setOrigImgError] = useState(false);
  const [resImgError, setResImgError] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  // Crop interaction state
  const [cropAspect, setCropAspect] = useState<number | null>(null);
  const cropDragRef = useRef<{
    type: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    startRect: CropRect;
    stageRect: DOMRect;
  } | null>(null);

  // Privacy brush state
  const brushCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [brushMode, setBrushMode] = useState<'pixelate' | 'blur'>('pixelate');
  const [brushSize, setBrushSize] = useState<number>(0.065);
  const activeStrokeRef = useRef<PrivacyBrushStroke | null>(null);

  useEffect(() => {
    setOrigImgError(false);
  }, [upload.previewUrl]);

  useEffect(() => {
    setResImgError(false);
  }, [result?.previewUrl]);

  const canShowOriginal = !upload.deleted && Boolean(upload.previewUrl) && !origImgError;
  const canShowResult = Boolean(result && !result.deleted && result.previewUrl && !resImgError);

  const updateSplitFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.min(96, Math.max(4, pct)));
  };

  // Measure stage dimensions so crop & brush overlays match the exact rendered image box
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const redactStageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 640, h: 368 });

  useEffect(() => {
    const el = mode === 'crop' ? cropStageRef.current : mode === 'redact' ? redactStageRef.current : null;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setStageSize({ w: r.width, h: r.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, upload.id]);

  // Compute fitted image bounds inside a stage element (with 16px inset)
  const getFittedBox = useCallback(
    (stageW: number, stageH: number) => {
      const pad = 16;
      const availW = Math.max(1, stageW - pad * 2);
      const availH = Math.max(1, stageH - pad * 2);
      const imgAspect = upload.width / Math.max(1, upload.height);
      const stageAspect = availW / availH;
      let drawW = availW;
      let drawH = availH;
      if (imgAspect > stageAspect) {
        drawH = availW / imgAspect;
      } else {
        drawW = availH * imgAspect;
      }
      const left = (stageW - drawW) / 2;
      const top = (stageH - drawH) / 2;
      return { left, top, width: drawW, height: drawH };
    },
    [upload.width, upload.height]
  );

  // Sync Privacy Brush preview overlay
  const drawBrushOverlay = useCallback(
    (strokesToDraw: PrivacyBrushStroke[]) => {
      const canvas = brushCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const box = getFittedBox(rect.width, rect.height);
      const minDim = Math.min(box.width, box.height);

      for (const stroke of strokesToDraw) {
        if (stroke.points.length === 0) continue;
        const lw = Math.max(8, stroke.radiusRatio * minDim);
        ctx.save();
        ctx.strokeStyle = stroke.mode === 'pixelate' ? 'rgba(215, 25, 33, 0.58)' : 'rgba(24, 24, 27, 0.55)';
        ctx.fillStyle = stroke.mode === 'pixelate' ? 'rgba(215, 25, 33, 0.58)' : 'rgba(24, 24, 27, 0.55)';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = lw;

        const first = stroke.points[0];
        const fx = box.left + first.x * box.width;
        const fy = box.top + first.y * box.height;

        ctx.beginPath();
        if (stroke.points.length === 1) {
          ctx.arc(fx, fy, lw / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.moveTo(fx, fy);
          for (let i = 1; i < stroke.points.length; i++) {
            const p = stroke.points[i];
            ctx.lineTo(box.left + p.x * box.width, box.top + p.y * box.height);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
    },
    [getFittedBox]
  );

  useEffect(() => {
    if (mode !== 'redact') return;
    drawBrushOverlay(privacyStrokes);
    const onResize = () => drawBrushOverlay(privacyStrokes);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mode, privacyStrokes, drawBrushOverlay, stageSize]);

  // CROP MODE
  if (mode === 'crop') {
    const activeCrop: CropRect = cropRect ?? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
    const fittedBox = getFittedBox(stageSize.w, stageSize.h);

    const applyAspectRatio = (ratio: number | null) => {
      setCropAspect(ratio);
      if (ratio === null) {
        onCropChange(activeCrop);
        return;
      }
      const imgAspect = upload.width / Math.max(1, upload.height);
      const normRatio = ratio / imgAspect;
      let w = activeCrop.w;
      let h = w / normRatio;
      if (h > 0.9) {
        h = 0.9;
        w = h * normRatio;
      }
      if (w > 0.9) {
        w = 0.9;
        h = w / normRatio;
      }
      const x = Math.max(0, Math.min(1 - w, activeCrop.x + (activeCrop.w - w) / 2));
      const y = Math.max(0, Math.min(1 - h, activeCrop.y + (activeCrop.h - h) / 2));
      onCropChange({ x, y, w, h });
    };

    const startCropDrag = (
      type: 'move' | 'nw' | 'ne' | 'sw' | 'se',
      clientX: number,
      clientY: number
    ) => {
      const stage = cropStageRef.current;
      if (!stage) return;
      cropDragRef.current = {
        type,
        startX: clientX,
        startY: clientY,
        startRect: { ...activeCrop },
        stageRect: stage.getBoundingClientRect(),
      };
    };

    const handleCropPointerMove = (clientX: number, clientY: number) => {
      const drag = cropDragRef.current;
      if (!drag) return;
      const box = getFittedBox(drag.stageRect.width, drag.stageRect.height);
      if (box.width <= 0 || box.height <= 0) return;

      const dx = (clientX - drag.startX) / box.width;
      const dy = (clientY - drag.startY) / box.height;
      const s = drag.startRect;
      const minSize = 0.08;

      if (drag.type === 'move') {
        const nx = Math.max(0, Math.min(1 - s.w, s.x + dx));
        const ny = Math.max(0, Math.min(1 - s.h, s.y + dy));
        onCropChange({ ...s, x: nx, y: ny });
        return;
      }

      let x = s.x;
      let y = s.y;
      let w = s.w;
      let h = s.h;

      if (drag.type.includes('e')) {
        w = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
      }
      if (drag.type.includes('w')) {
        const maxShift = s.w - minSize;
        const shift = Math.max(-s.x, Math.min(maxShift, dx));
        x = s.x + shift;
        w = s.w - shift;
      }
      if (drag.type.includes('s')) {
        h = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
      }
      if (drag.type.includes('n')) {
        const maxShift = s.h - minSize;
        const shift = Math.max(-s.y, Math.min(maxShift, dy));
        y = s.y + shift;
        h = s.h - shift;
      }

      if (cropAspect !== null) {
        const imgAspect = upload.width / Math.max(1, upload.height);
        const normRatio = cropAspect / imgAspect;
        h = w / normRatio;
        if (y + h > 1) {
          h = 1 - y;
          w = h * normRatio;
        }
      }

      onCropChange({ x, y, w, h });
    };

    const cropPxW = Math.max(1, Math.round(activeCrop.w * upload.width));
    const cropPxH = Math.max(1, Math.round(activeCrop.h * upload.height));

    return (
      <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-1">
            {ASPECT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyAspectRatio(preset.ratio)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  cropAspect === preset.ratio
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
            <span className="ml-2 font-mono-tabular text-[11px] text-zinc-500 dark:text-zinc-400">
              {cropPxW}×{cropPxH} px
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCropAspect(null);
                onCropChange(null);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Clear Crop</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!cropRect) onCropChange(activeCrop);
                onApplyCrop();
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#D71921] px-3 py-1 text-xs font-semibold text-white hover:bg-[#b8141b] whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply Crop</span>
            </button>
          </div>
        </div>

        <div
          ref={cropStageRef}
          className="relative h-[400px] w-full select-none overflow-hidden bg-checkerboard"
          onPointerMove={(e) => handleCropPointerMove(e.clientX, e.clientY)}
          onPointerUp={() => {
            cropDragRef.current = null;
          }}
          onPointerCancel={() => {
            cropDragRef.current = null;
          }}
        >
          {canShowOriginal ? (
            <div
              className="absolute"
              style={{
                left: `${fittedBox.left}px`,
                top: `${fittedBox.top}px`,
                width: `${fittedBox.width}px`,
                height: `${fittedBox.height}px`,
              }}
            >
              <img
                src={upload.previewUrl!}
                alt={`Crop ${upload.originalName}`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-fill"
                draggable={false}
              />

              {/* Crop selection overlay relative to exact fitted image box */}
              <div
                className="absolute border-2 border-[#D71921] shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] cursor-move touch-none"
                style={{
                  left: `${activeCrop.x * 100}%`,
                  top: `${activeCrop.y * 100}%`,
                  width: `${activeCrop.w * 100}%`,
                  height: `${activeCrop.h * 100}%`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  startCropDrag('move', e.clientX, e.clientY);
                }}
              >
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                  <div className="border-r border-b border-white/30" />
                  <div className="border-r border-b border-white/30" />
                  <div className="border-b border-white/30" />
                  <div className="border-r border-b border-white/30" />
                  <div className="border-r border-b border-white/30" />
                  <div className="border-b border-white/30" />
                  <div className="border-r border-white/30" />
                  <div className="border-r border-white/30" />
                  <div />
                </div>

                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
                  const posClass =
                    corner === 'nw'
                      ? '-top-2 -left-2 cursor-nwse-resize'
                      : corner === 'ne'
                        ? '-top-2 -right-2 cursor-nesw-resize'
                        : corner === 'sw'
                          ? '-bottom-2 -left-2 cursor-nesw-resize'
                          : '-bottom-2 -right-2 cursor-nwse-resize';
                  return (
                    <div
                      key={corner}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        startCropDrag(corner, e.clientX, e.clientY);
                      }}
                      className={`absolute h-4 w-4 rounded-xs border border-zinc-950 bg-white ${posClass}`}
                    />
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center">
              <ExpiredFrame
                title="Original deleted"
                subtitle="Upload a new picture to crop."
                showUploadButton
                onUploadNewClick={onUploadNewClick}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // PRIVACY BRUSH MODE
  if (mode === 'redact') {
    const fittedBox = getFittedBox(stageSize.w, stageSize.h);
    const toNormalizedPoint = (clientX: number, clientY: number) => {
      const canvas = brushCanvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const box = getFittedBox(rect.width, rect.height);
      const x = (clientX - rect.left - box.left) / Math.max(1, box.width);
      const y = (clientY - rect.top - box.top) / Math.max(1, box.height);
      if (x < 0 || x > 1 || y < 0 || y > 1) return null;
      return { x, y };
    };

    return (
      <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900">
              {(['pixelate', 'blur'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setBrushMode(m)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    brushMode === m
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900">
              {[
                { label: 'S', val: 0.035 },
                { label: 'M', val: 0.065 },
                { label: 'L', val: 0.11 },
              ].map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={() => setBrushSize(b.val)}
                  className={`rounded-md px-2 py-1 font-mono-tabular text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    brushSize === b.val
                      ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                      : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={privacyStrokes.length === 0}
              onClick={() => onPrivacyStrokesChange(privacyStrokes.slice(0, -1))}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
            >
              <Undo2 className="h-3 w-3" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              disabled={privacyStrokes.length === 0}
              onClick={() => onPrivacyStrokesChange([])}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={onApplyPrivacy}
              className="inline-flex items-center gap-1 rounded-md bg-[#D71921] px-3 py-1 text-xs font-semibold text-white hover:bg-[#b8141b] whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply Mask</span>
            </button>
          </div>
        </div>

        <div ref={redactStageRef} className="relative h-[400px] w-full select-none overflow-hidden bg-checkerboard">
          {canShowOriginal ? (
            <>
              <img
                src={upload.previewUrl!}
                alt={`Privacy brush ${upload.originalName}`}
                referrerPolicy="no-referrer"
                className="absolute object-fill"
                style={{
                  left: `${fittedBox.left}px`,
                  top: `${fittedBox.top}px`,
                  width: `${fittedBox.width}px`,
                  height: `${fittedBox.height}px`,
                }}
                draggable={false}
              />
              <canvas
                ref={brushCanvasRef}
                className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
                onPointerDown={(e) => {
                  const pt = toNormalizedPoint(e.clientX, e.clientY);
                  if (!pt) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const stroke: PrivacyBrushStroke = {
                    mode: brushMode,
                    radiusRatio: brushSize,
                    points: [pt],
                  };
                  activeStrokeRef.current = stroke;
                  drawBrushOverlay([...privacyStrokes, stroke]);
                }}
                onPointerMove={(e) => {
                  if (!activeStrokeRef.current) return;
                  const pt = toNormalizedPoint(e.clientX, e.clientY);
                  if (!pt) return;
                  activeStrokeRef.current = {
                    ...activeStrokeRef.current,
                    points: [...activeStrokeRef.current.points, pt],
                  };
                  drawBrushOverlay([...privacyStrokes, activeStrokeRef.current]);
                }}
                onPointerUp={() => {
                  if (!activeStrokeRef.current) return;
                  const finalized = activeStrokeRef.current;
                  activeStrokeRef.current = null;
                  onPrivacyStrokesChange([...privacyStrokes, finalized]);
                }}
                onPointerCancel={() => {
                  activeStrokeRef.current = null;
                  drawBrushOverlay(privacyStrokes);
                }}
              />
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-zinc-950/85 px-3 py-1 text-[11px] font-medium text-white whitespace-nowrap">
                Paint over faces, plates, or sensitive text ({privacyStrokes.length} strokes)
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center">
              <ExpiredFrame
                title="Original deleted"
                subtitle="Upload a new picture to apply privacy masks."
                showUploadButton
                onUploadNewClick={onUploadNewClick}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // SPLIT SLIDER MODE
  if (mode === 'split' && canShowOriginal && canShowResult && result) {
    return (
      <div
        ref={containerRef}
        className="relative h-[440px] w-full select-none overflow-hidden rounded-xl border border-zinc-200 bg-checkerboard dark:border-zinc-800"
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSplitFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateSplitFromClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      >
        <img
          src={result.previewUrl!}
          alt={`Processed result ${result.downloadFilename}`}
          referrerPolicy="no-referrer"
          onError={() => setResImgError(true)}
          className="h-full w-full object-contain p-4"
          draggable={false}
        />

        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
        >
          <img
            src={upload.previewUrl!}
            alt={`Original upload ${upload.originalName}`}
            referrerPolicy="no-referrer"
            onError={() => setOrigImgError(true)}
            className="h-full w-full object-contain p-4"
            draggable={false}
          />
        </div>

        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-zinc-950 dark:bg-white"
          style={{ left: `${splitPercent}%` }}
        >
          <div className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-300 bg-white text-zinc-900 shadow-md dark:border-zinc-700 dark:bg-zinc-900 dark:text-white">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>

        <div className="pointer-events-none absolute top-3 left-3 rounded-md bg-zinc-950/90 px-2.5 py-1 font-mono-tabular text-xs font-medium text-white dark:bg-zinc-900/95">
          Original · {upload.width}×{upload.height} · {formatBytes(upload.sizeBytes)}
        </div>
        <div className="pointer-events-none absolute top-3 right-3 rounded-md bg-[#D71921]/95 px-2.5 py-1 font-mono-tabular text-xs font-medium text-white">
          {result.format.toUpperCase()} · {result.width}×{result.height} · {formatBytes(result.sizeBytes)}
        </div>

        {isProcessing && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/75 backdrop-blur-[1px] dark:bg-black/75">
            <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 shadow-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
              <Loader2 className="h-4 w-4 animate-spin text-[#D71921]" />
              <span>Rendering studio output...</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  // RESULT ONLY MODE
  if (mode === 'result') {
    return (
      <div className="relative flex h-[440px] w-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-checkerboard dark:border-zinc-800">
        <div className="flex items-center justify-between border-b border-zinc-200 bg-white/95 px-4 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-400">
          <span className="font-semibold text-zinc-950 dark:text-white">Processed Output</span>
          {result && !result.deleted ? (
            <span className="font-mono-tabular">
              {result.width} × {result.height} px · {result.format.toUpperCase()} · {formatBytes(result.sizeBytes)}
            </span>
          ) : (
            <span>No active result</span>
          )}
        </div>

        <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
          {canShowResult && result ? (
            <img
              src={result.previewUrl!}
              alt={`Processed result ${result.downloadFilename}`}
              referrerPolicy="no-referrer"
              onError={() => setResImgError(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <ExpiredFrame
              title={result?.deleted ? 'Processed result deleted' : 'Ready to process'}
              subtitle={
                result?.deleted
                  ? 'This result expired automatically 5 minutes after download.'
                  : 'Adjust settings and apply changes to preview the result.'
              }
              showUploadButton={upload.deleted && (!result || result.deleted)}
              onUploadNewClick={onUploadNewClick}
            />
          )}

          {isProcessing && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/75 backdrop-blur-[1px] dark:bg-black/75">
              <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 shadow-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
                <Loader2 className="h-4 w-4 animate-spin text-[#D71921]" />
                <span>Rendering studio output...</span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // SIDE BY SIDE MODE
  const deltaPct = result && !result.deleted ? calcSavingsPercent(upload.sizeBytes, result.sizeBytes) : null;
  const isUpscaled = Boolean(
    result && !result.deleted && (result.width > upload.width || result.height > upload.height)
  );

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="flex h-[390px] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-checkerboard dark:border-zinc-800">
        <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
          <span className="font-semibold text-zinc-950 dark:text-white">Uploaded Original</span>
          <span className="font-mono-tabular text-zinc-600 dark:text-zinc-400">
            {upload.width} × {upload.height} · {formatBytes(upload.sizeBytes)}
          </span>
        </div>
        <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
          {canShowOriginal ? (
            <img
              src={upload.previewUrl!}
              alt={`Original image ${upload.originalName}`}
              referrerPolicy="no-referrer"
              onError={() => setOrigImgError(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <ExpiredFrame
              title={upload.deleted ? 'Original deleted' : 'Preview unavailable'}
              subtitle={
                upload.deletionReason === 'downloaded-3m'
                  ? 'Automatically deleted 3 minutes after download.'
                  : upload.deletionReason === 'manual'
                    ? 'Deleted manually from temporary vault.'
                    : 'Original source image is no longer in temporary storage.'
              }
              showUploadButton={upload.deleted && (!result || result.deleted)}
              onUploadNewClick={onUploadNewClick}
            />
          )}
        </div>
      </div>

      <div className="flex h-[390px] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-checkerboard dark:border-zinc-800">
        <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
          <span className="font-semibold text-zinc-950 dark:text-white">
            {isUpscaled ? 'Upscaled Result' : 'Compressed Result'}
          </span>
          {result && !result.deleted ? (
            <span className="font-mono-tabular text-zinc-700 dark:text-zinc-300">
              {result.width} × {result.height} · {formatBytes(result.sizeBytes)}
              {deltaPct !== null && deltaPct > 0 ? (
                <span className="ml-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                  (-{deltaPct}%)
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-zinc-500 dark:text-zinc-400">Pending</span>
          )}
        </div>
        <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
          {canShowResult && result ? (
            <img
              src={result.previewUrl!}
              alt={`Processed image ${result.downloadFilename}`}
              referrerPolicy="no-referrer"
              onError={() => setResImgError(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <ExpiredFrame
              title={result?.deleted ? 'Result deleted' : 'Awaiting processing'}
              subtitle={
                result?.deletionReason === 'downloaded-5m'
                  ? 'Automatically deleted 5 minutes after download.'
                  : result?.deleted
                    ? 'Removed from temporary vault.'
                    : 'Click Apply Studio Changes to generate output.'
              }
              showUploadButton={false}
              onUploadNewClick={onUploadNewClick}
            />
          )}

          {isProcessing && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/75 backdrop-blur-[1px] dark:bg-black/75">
              <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 shadow-xs dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
                <Loader2 className="h-4 w-4 animate-spin text-[#D71921]" />
                <span>Processing image...</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface ExpiredFrameProps {
  title: string;
  subtitle: string;
  showUploadButton: boolean;
  onUploadNewClick: () => void;
}

function ExpiredFrame({ title, subtitle, showUploadButton, onUploadNewClick }: ExpiredFrameProps) {
  return (
    <div className="flex max-w-xs flex-col items-center rounded-xl border border-zinc-200 bg-white/95 px-6 py-6 text-center shadow-xs dark:border-zinc-800 dark:bg-zinc-950/95">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
        {title.toLowerCase().includes('deleted') ? (
          <Trash2 className="h-5 w-5" />
        ) : (
          <ImageOff className="h-5 w-5" />
        )}
      </div>
      <p className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">{subtitle}</p>
      {showUploadButton && (
        <button
          type="button"
          onClick={onUploadNewClick}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#D71921] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#b8141b] whitespace-nowrap shrink-0"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>Upload New Picture</span>
        </button>
      )}
    </div>
  );
}
