import { useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2, MoveHorizontal, Trash2, Upload } from 'lucide-react';
import type { ResultItem, UploadItem } from '../types.ts';
import { calcSavingsPercent, formatBytes } from '../utils/format.ts';

export type PreviewMode = 'side-by-side' | 'split' | 'result';

interface CompareCanvasProps {
  upload: UploadItem;
  result: ResultItem | null;
  mode: PreviewMode;
  isProcessing: boolean;
  onUploadNewClick: () => void;
}

export function CompareCanvas({
  upload,
  result,
  mode,
  isProcessing,
  onUploadNewClick,
}: CompareCanvasProps) {
  const [splitPercent, setSplitPercent] = useState(50);
  const [origImgError, setOrigImgError] = useState(false);
  const [resImgError, setResImgError] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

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

  const deltaPct = result && !result.deleted ? calcSavingsPercent(upload.sizeBytes, result.sizeBytes) : null;
  const isUpscaled = Boolean(
    result && !result.deleted && (result.width > upload.width || result.height > upload.height)
  );

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {/* Original Upload Pane */}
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

      {/* Processed Result Pane */}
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
