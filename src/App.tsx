import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Download,
  ImagePlus,
  Link2,
  Loader2,
  SlidersHorizontal,
  Trash2,
  Unlink2,
  Upload,
} from 'lucide-react';
import { CompareCanvas, type PreviewMode } from './components/CompareCanvas.tsx';
import { RetentionVault } from './components/RetentionVault.tsx';
import type {
  OutputFormat,
  ResizeFit,
  ResultItem,
  ResultRecord,
  UploadItem,
  UploadRecord,
} from './types.ts';
import { calcSavingsPercent, formatBytes, formatCountdown, formatTimeClock } from './utils/format.ts';
import {
  inspectImageFile,
  processImageBlob,
  supportsAvifEncoding,
} from './utils/imageProcessor.ts';
import {
  ABANDONED_TTL_MS,
  deleteResultRecordPermanently,
  deleteUploadRecordPermanently,
  enforceVaultExpirations,
  loadVaultState,
  RESULT_DELETE_AFTER_DOWNLOAD_MS,
  saveResultRecord,
  saveUploadRecord,
  UPLOAD_DELETE_AFTER_DOWNLOAD_MS,
} from './utils/vaultDb.ts';

const FORMAT_OPTIONS: { value: OutputFormat; label: string }[] = [
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'avif', label: 'AVIF' },
];

const FIT_OPTIONS: { value: ResizeFit; label: string }[] = [
  { value: 'inside', label: 'Fit Inside' },
  { value: 'cover', label: 'Crop to Fill' },
  { value: 'fill', label: 'Stretch Exact' },
];

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<Map<string, string>>(new Map());

  const [uploadRecords, setUploadRecords] = useState<UploadRecord[]>([]);
  const [resultRecords, setResultRecords] = useState<ResultRecord[]>([]);
  const [selectedUploadId, setSelectedUploadId] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [avifSupported, setAvifSupported] = useState(true);

  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Studio controls
  const [previewMode, setPreviewMode] = useState<PreviewMode>('side-by-side');
  const [targetWidth, setTargetWidth] = useState<string>('');
  const [targetHeight, setTargetHeight] = useState<string>('');
  const [lockAspect, setLockAspect] = useState(true);
  const [fitMode, setFitMode] = useState<ResizeFit>('inside');
  const [withoutEnlargement, setWithoutEnlargement] = useState(true);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('webp');
  const [quality, setQuality] = useState(82);

  const getOrCreateObjectUrl = useCallback((key: string, blob: Blob | null, deleted: boolean): string | null => {
    const existing = objectUrlsRef.current.get(key);
    if (deleted || !blob) {
      if (existing) {
        URL.revokeObjectURL(existing);
        objectUrlsRef.current.delete(key);
      }
      return null;
    }
    if (existing) return existing;
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.set(key, url);
    return url;
  }, []);

  const syncStateFromRecords = useCallback(
    (nextUploads: UploadRecord[], nextResults: ResultRecord[]) => {
      // Revoke ObjectURLs for any deleted or removed entries immediately
      for (const u of nextUploads) {
        if (u.deleted || !u.blob) {
          const url = objectUrlsRef.current.get(`upload:${u.id}`);
          if (url) {
            URL.revokeObjectURL(url);
            objectUrlsRef.current.delete(`upload:${u.id}`);
          }
        }
      }
      for (const r of nextResults) {
        if (r.deleted || !r.blob) {
          const url = objectUrlsRef.current.get(`result:${r.id}`);
          if (url) {
            URL.revokeObjectURL(url);
            objectUrlsRef.current.delete(`result:${r.id}`);
          }
        }
      }
      setUploadRecords(nextUploads);
      setResultRecords(nextResults);
    },
    []
  );

  // Initial load from IndexedDB vault (immediately wipes anything expired while tab was closed)
  useEffect(() => {
    let active = true;
    void (async () => {
      const [vault, canAvif] = await Promise.all([loadVaultState(), supportsAvifEncoding()]);
      if (!active) return;
      setAvifSupported(canAvif);
      syncStateFromRecords(vault.uploads, vault.results);
      if (vault.uploads.length > 0) {
        const first = vault.uploads[0];
        setSelectedUploadId(first.id);
        setTargetWidth(String(first.width));
        setTargetHeight(String(first.height));
      }
    })();

    return () => {
      active = false;
      for (const url of objectUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current.clear();
    };
  }, [syncStateFromRecords]);

  // Smooth live countdown clock
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, []);

  // Re-check expirations when timer hits 0 or when tab regains visibility
  const hasExpiredPending = useMemo(() => {
    const uExpired = uploadRecords.some(
      (u) => !u.deleted && ((u.deleteAt !== null && nowMs >= u.deleteAt) || nowMs >= u.abandonedAt)
    );
    const rExpired = resultRecords.some(
      (r) => !r.deleted && ((r.deleteAt !== null && nowMs >= r.deleteAt) || nowMs >= r.abandonedAt)
    );
    return uExpired || rExpired;
  }, [uploadRecords, resultRecords, nowMs]);

  useEffect(() => {
    if (!hasExpiredPending) return;
    void (async () => {
      const cleaned = await enforceVaultExpirations(uploadRecords, resultRecords);
      syncStateFromRecords(cleaned.uploads, cleaned.results);
    })();
  }, [hasExpiredPending, uploadRecords, resultRecords, syncStateFromRecords]);

  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  const uploads: UploadItem[] = useMemo(
    () =>
      uploadRecords.map(({ blob, ...rest }) => ({
        ...rest,
        previewUrl: getOrCreateObjectUrl(`upload:${rest.id}`, blob, rest.deleted),
      })),
    [uploadRecords, getOrCreateObjectUrl]
  );

  const results: ResultItem[] = useMemo(
    () =>
      resultRecords.map(({ blob, ...rest }) => ({
        ...rest,
        hasBlob: Boolean(blob && !rest.deleted),
        previewUrl: getOrCreateObjectUrl(`result:${rest.id}`, blob, rest.deleted),
      })),
    [resultRecords, getOrCreateObjectUrl]
  );

  const selectedUpload = useMemo(
    () => uploads.find((u) => u.id === selectedUploadId) ?? uploads[0] ?? null,
    [uploads, selectedUploadId]
  );

  const activeResult = useMemo(() => {
    if (!selectedUpload) return null;
    return (
      results.find((r) => r.uploadId === selectedUpload.id && !r.deleted) ??
      results.find((r) => r.uploadId === selectedUpload.id) ??
      null
    );
  }, [results, selectedUpload]);

  const syncControlsToUpload = useCallback((upload: UploadItem | UploadRecord) => {
    setTargetWidth(String(upload.width));
    setTargetHeight(String(upload.height));
  }, []);

  const runProcess = useCallback(
    async (
      uploadRec: UploadRecord,
      opts: {
        width: string;
        height: string;
        format: OutputFormat;
        quality: number;
        fit: ResizeFit;
        withoutEnlargement: boolean;
      }
    ) => {
      if (uploadRec.deleted || !uploadRec.blob) {
        setErrorMessage('The uploaded picture has been automatically deleted. Please upload it again to process.');
        return;
      }

      setIsProcessing(true);
      setErrorMessage(null);
      try {
        const parsedW = opts.width.trim() === '' ? null : Number(opts.width);
        const parsedH = opts.height.trim() === '' ? null : Number(opts.height);

        const processed = await processImageBlob(uploadRec.blob, uploadRec.originalName, {
          width: parsedW !== null && Number.isFinite(parsedW) ? Math.min(8000, Math.max(16, parsedW)) : null,
          height: parsedH !== null && Number.isFinite(parsedH) ? Math.min(8000, Math.max(16, parsedH)) : null,
          format: opts.format,
          quality: opts.quality,
          fit: opts.fit,
          withoutEnlargement: opts.withoutEnlargement,
        });

        const now = Date.now();
        const newResult: ResultRecord = {
          id: crypto.randomUUID(),
          uploadId: uploadRec.id,
          downloadFilename: processed.downloadFilename,
          format: processed.format,
          mimeType: processed.mimeType,
          sizeBytes: processed.sizeBytes,
          width: processed.width,
          height: processed.height,
          quality: opts.quality,
          fit: opts.fit,
          createdAt: now,
          abandonedAt: now + ABANDONED_TTL_MS,
          downloadedAt: null,
          downloadCount: 0,
          deleteAt: null,
          deleted: false,
          deletedAt: null,
          deletionReason: null,
          blob: processed.blob,
        };

        // Remove any previous un-downloaded draft results for this upload
        const updatedResults: ResultRecord[] = [newResult];
        for (const existing of resultRecords) {
          if (existing.uploadId === uploadRec.id && !existing.deleted && existing.downloadedAt === null) {
            const url = objectUrlsRef.current.get(`result:${existing.id}`);
            if (url) {
              URL.revokeObjectURL(url);
              objectUrlsRef.current.delete(`result:${existing.id}`);
            }
            await deleteResultRecordPermanently(existing.id);
          } else {
            updatedResults.push(existing);
          }
        }

        await saveResultRecord(newResult);
        syncStateFromRecords(uploadRecords, updatedResults);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to compress or resize image.');
      } finally {
        setIsProcessing(false);
      }
    },
    [resultRecords, uploadRecords, syncStateFromRecords]
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      setErrorMessage(null);
      setNoticeMessage(null);
      setIsUploading(true);

      try {
        const meta = await inspectImageFile(file);
        const now = Date.now();
        const newUpload: UploadRecord = {
          id: crypto.randomUUID(),
          originalName: meta.originalName,
          format: meta.format,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          width: meta.width,
          height: meta.height,
          uploadedAt: now,
          abandonedAt: now + ABANDONED_TTL_MS,
          downloadTriggeredAt: null,
          deleteAt: null,
          deleted: false,
          deletedAt: null,
          deletionReason: null,
          blob: file,
        };

        await saveUploadRecord(newUpload);
        const nextUploads = [newUpload, ...uploadRecords];
        setSelectedUploadId(newUpload.id);
        syncControlsToUpload(newUpload);
        syncStateFromRecords(nextUploads, resultRecords);

        // Immediately generate initial compressed preview
        setIsProcessing(true);
        const processed = await processImageBlob(file, newUpload.originalName, {
          width: newUpload.width,
          height: newUpload.height,
          format: outputFormat,
          quality,
          fit: fitMode,
          withoutEnlargement,
        });

        const processedAt = Date.now();
        const newResult: ResultRecord = {
          id: crypto.randomUUID(),
          uploadId: newUpload.id,
          downloadFilename: processed.downloadFilename,
          format: processed.format,
          mimeType: processed.mimeType,
          sizeBytes: processed.sizeBytes,
          width: processed.width,
          height: processed.height,
          quality,
          fit: fitMode,
          createdAt: processedAt,
          abandonedAt: processedAt + ABANDONED_TTL_MS,
          downloadedAt: null,
          downloadCount: 0,
          deleteAt: null,
          deleted: false,
          deletedAt: null,
          deletionReason: null,
          blob: processed.blob,
        };

        await saveResultRecord(newResult);
        syncStateFromRecords(nextUploads, [newResult, ...resultRecords]);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not load image.');
      } finally {
        setIsUploading(false);
        setIsProcessing(false);
      }
    },
    [
      uploadRecords,
      resultRecords,
      syncControlsToUpload,
      syncStateFromRecords,
      outputFormat,
      quality,
      fitMode,
      withoutEnlargement,
    ]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleUploadFile(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleUploadFile(file);
    }
  };

  const handleWidthChange = (val: string) => {
    setTargetWidth(val);
    if (!lockAspect || !selectedUpload) return;
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0 && selectedUpload.width > 0) {
      const scaledHeight = Math.max(1, Math.round((parsed / selectedUpload.width) * selectedUpload.height));
      setTargetHeight(String(scaledHeight));
    } else if (val.trim() === '') {
      setTargetHeight('');
    }
  };

  const handleHeightChange = (val: string) => {
    setTargetHeight(val);
    if (!lockAspect || !selectedUpload) return;
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0 && selectedUpload.height > 0) {
      const scaledWidth = Math.max(1, Math.round((parsed / selectedUpload.height) * selectedUpload.width));
      setTargetWidth(String(scaledWidth));
    } else if (val.trim() === '') {
      setTargetWidth('');
    }
  };

  const applyPresetWidth = (presetW: number | '50%' | 'original') => {
    if (!selectedUpload) return;
    if (presetW === 'original') {
      setTargetWidth(String(selectedUpload.width));
      setTargetHeight(String(selectedUpload.height));
      return;
    }
    const nextW =
      presetW === '50%'
        ? Math.max(16, Math.round(selectedUpload.width * 0.5))
        : Math.min(presetW, withoutEnlargement ? selectedUpload.width : presetW);

    setTargetWidth(String(nextW));
    if (lockAspect && selectedUpload.width > 0) {
      setTargetHeight(String(Math.max(16, Math.round((nextW / selectedUpload.width) * selectedUpload.height))));
    }
  };

  const handleApplyProcess = () => {
    if (!selectedUpload || selectedUpload.deleted) return;
    const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
    if (!uploadRec) return;
    void runProcess(uploadRec, {
      width: targetWidth,
      height: targetHeight,
      format: outputFormat,
      quality,
      fit: fitMode,
      withoutEnlargement,
    });
  };

  const handleDownloadResult = async (resultItem: ResultItem) => {
    const resultRec = resultRecords.find((r) => r.id === resultItem.id);
    if (!resultRec || resultRec.deleted || !resultRec.blob) {
      setErrorMessage('This result has expired and was automatically deleted.');
      return;
    }

    setIsDownloading(true);
    setErrorMessage(null);
    try {
      const blobUrl = URL.createObjectURL(resultRec.blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = resultRec.downloadFilename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);

      const now = Date.now();

      // Arm 5-minute deletion timer for the downloaded result
      const updatedResult: ResultRecord = {
        ...resultRec,
        downloadCount: resultRec.downloadCount + 1,
        downloadedAt: resultRec.downloadedAt ?? now,
        deleteAt: resultRec.deleteAt ?? now + RESULT_DELETE_AFTER_DOWNLOAD_MS,
      };
      await saveResultRecord(updatedResult);

      // Arm 3-minute deletion timer for the source uploaded picture
      const linkedUpload = uploadRecords.find((u) => u.id === resultRec.uploadId);
      let nextUploads = uploadRecords;
      if (linkedUpload && !linkedUpload.deleted && linkedUpload.deleteAt === null) {
        const updatedUpload: UploadRecord = {
          ...linkedUpload,
          downloadTriggeredAt: now,
          deleteAt: now + UPLOAD_DELETE_AFTER_DOWNLOAD_MS,
        };
        await saveUploadRecord(updatedUpload);
        nextUploads = uploadRecords.map((u) => (u.id === updatedUpload.id ? updatedUpload : u));
      }

      const nextResults = resultRecords.map((r) => (r.id === updatedResult.id ? updatedResult : r));
      syncStateFromRecords(nextUploads, nextResults);

      setNoticeMessage(
        `Downloaded ${resultRec.downloadFilename}. Uploaded original will delete in 3 minutes and this result will delete in 5 minutes.`
      );
    } catch {
      setErrorMessage('Download failed. Please try again.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDeleteUploadNow = async (uploadId: string) => {
    const existing = uploadRecords.find((u) => u.id === uploadId);
    if (!existing || existing.deleted) return;
    const purged: UploadRecord = {
      ...existing,
      blob: null,
      deleted: true,
      deletedAt: Date.now(),
      deletionReason: 'manual',
    };
    await saveUploadRecord(purged);
    syncStateFromRecords(
      uploadRecords.map((u) => (u.id === uploadId ? purged : u)),
      resultRecords
    );
  };

  const handleDeleteResultNow = async (resultId: string) => {
    const existing = resultRecords.find((r) => r.id === resultId);
    if (!existing || existing.deleted) return;
    const purged: ResultRecord = {
      ...existing,
      blob: null,
      deleted: true,
      deletedAt: Date.now(),
      deletionReason: 'manual',
    };
    await saveResultRecord(purged);
    syncStateFromRecords(
      uploadRecords,
      resultRecords.map((r) => (r.id === resultId ? purged : r))
    );
  };

  const handleClearDeleted = async () => {
    const deletedResultIds = resultRecords.filter((r) => r.deleted).map((r) => r.id);
    const activeResults = resultRecords.filter((r) => !r.deleted);

    const activeUploadIdsWithResults = new Set(activeResults.map((r) => r.uploadId));
    const deletedUploadIds = uploadRecords
      .filter((u) => u.deleted && !activeUploadIdsWithResults.has(u.id))
      .map((u) => u.id);

    await Promise.all([
      ...deletedResultIds.map((id) => deleteResultRecordPermanently(id)),
      ...deletedUploadIds.map((id) => deleteUploadRecordPermanently(id)),
    ]);

    const nextUploads = uploadRecords.filter((u) => !deletedUploadIds.includes(u.id));
    syncStateFromRecords(nextUploads, activeResults);
    if (selectedUploadId && deletedUploadIds.includes(selectedUploadId)) {
      setSelectedUploadId(nextUploads[0]?.id ?? null);
    }
  };

  const handleSelectUpload = (uploadId: string) => {
    const found = uploads.find((u) => u.id === uploadId);
    setSelectedUploadId(uploadId);
    if (found) {
      syncControlsToUpload(found);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const savingsPercent =
    selectedUpload && activeResult && !activeResult.deleted
      ? calcSavingsPercent(selectedUpload.sizeBytes, activeResult.sizeBytes)
      : null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Top Navigation Bar — 3-Zone Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#workspace"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            ClearFrame
          </a>

          <nav className="hidden items-center gap-7 text-sm font-medium text-slate-600 md:flex">
            <a
              href="#workspace"
              className="transition-colors hover:text-slate-900 hover:underline hover:underline-offset-4 whitespace-nowrap shrink-0"
            >
              Workspace
            </a>
            <a
              href="#vault"
              className="transition-colors hover:text-slate-900 hover:underline hover:underline-offset-4 whitespace-nowrap shrink-0"
            >
              Retention Vault
            </a>
            <a
              href="#policy"
              className="transition-colors hover:text-slate-900 hover:underline hover:underline-offset-4 whitespace-nowrap shrink-0"
            >
              Deletion Policy
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={openFilePicker}
              disabled={isUploading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{isUploading ? 'Uploading...' : 'Upload Picture'}</span>
            </button>
          </div>
        </div>
      </header>

      <main id="workspace" className="mx-auto max-w-[1280px] px-6 py-8">
        {/* Feedback banners */}
        {errorMessage && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-semibold text-red-700 hover:text-red-900 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {noticeMessage && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <div className="flex items-center gap-2.5">
              <Check className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>{noticeMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setNoticeMessage(null)}
              className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Empty / Initial Upload Dropzone View */}
        {!selectedUpload ? (
          <section className="py-6">
            <div className="max-w-2xl">
              <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
                Compress and resize pictures with timed automatic deletion
              </h1>
              <p className="mt-3 text-base leading-relaxed text-slate-600">
                Upload an image, dial in exact pixel dimensions and compression quality, and download the result.
                Once downloaded, your uploaded picture automatically deletes after 3 minutes and the result deletes after 5 minutes.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`mt-8 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-16 text-center transition-colors ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/60'
                  : 'border-slate-300 bg-white hover:border-slate-400'
              }`}
            >
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
                {isUploading ? (
                  <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                ) : (
                  <ImagePlus className="h-6 w-6" />
                )}
              </div>

              <h2 className="text-base font-semibold text-slate-900">
                {isUploading ? 'Inspecting and compressing image...' : 'Drop your picture here to begin'}
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                JPEG · PNG · WebP · AVIF · GIF · BMP · Maximum 50 MB
              </p>

              <button
                type="button"
                onClick={openFilePicker}
                disabled={isUploading}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>Choose Picture</span>
              </button>
            </div>
          </section>
        ) : (
          /* Active Studio Workspace */
          <section className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Stage: Preview & Live Countdown Strip */}
            <div className="space-y-4 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="min-w-0">
                  <h1 className="truncate text-base font-semibold text-slate-900">
                    {selectedUpload.originalName}
                  </h1>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono-tabular">
                    <span>{selectedUpload.format.toUpperCase()}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedUpload.width} × {selectedUpload.height} px
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(selectedUpload.sizeBytes)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(
                    [
                      { id: 'side-by-side', label: 'Side by Side' },
                      { id: 'split', label: 'Split Slider' },
                      { id: 'result', label: 'Result Only' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewMode(tab.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        previewMode === tab.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <CompareCanvas
                upload={selectedUpload}
                result={activeResult}
                mode={previewMode}
                isProcessing={isProcessing}
                onUploadNewClick={openFilePicker}
              />

              {/* Live 3-Minute & 5-Minute Retention Countdown Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <RetentionTimerCard
                  title="Uploaded Picture Retention"
                  policyLabel="Auto-deletes 3:00 after download"
                  totalMs={UPLOAD_DELETE_AFTER_DOWNLOAD_MS}
                  deleteAt={selectedUpload.deleteAt}
                  deleted={selectedUpload.deleted}
                  deletedAt={selectedUpload.deletedAt}
                  deletionReason={selectedUpload.deletionReason}
                  nowMs={nowMs}
                  accent="amber"
                  onDeleteNow={() => void handleDeleteUploadNow(selectedUpload.id)}
                />

                <RetentionTimerCard
                  title="Processed Result Retention"
                  policyLabel="Auto-deletes 5:00 after download"
                  totalMs={RESULT_DELETE_AFTER_DOWNLOAD_MS}
                  deleteAt={activeResult?.deleteAt ?? null}
                  deleted={activeResult?.deleted ?? false}
                  deletedAt={activeResult?.deletedAt ?? null}
                  deletionReason={activeResult?.deletionReason ?? null}
                  nowMs={nowMs}
                  accent="blue"
                  hasResult={Boolean(activeResult)}
                  onDeleteNow={
                    activeResult ? () => void handleDeleteResultNow(activeResult.id) : undefined
                  }
                />
              </div>
            </div>

            {/* Right Control Rail: Resize & Compression Controls */}
            <aside className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-slate-700" />
                  <h2 className="text-sm font-semibold text-slate-900">Resize &amp; Compression</h2>
                </div>
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
                >
                  Change Picture
                </button>
              </div>

              {/* Resize Dimensions */}
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800">Dimensions (px)</label>
                  <button
                    type="button"
                    onClick={() => setLockAspect((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      lockAspect
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    {lockAspect ? <Link2 className="h-3.5 w-3.5" /> : <Unlink2 className="h-3.5 w-3.5" />}
                    <span>{lockAspect ? 'Aspect Locked' : 'Unlocked'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="width-input" className="block text-[11px] font-medium text-slate-500">
                      Width
                    </label>
                    <input
                      id="width-input"
                      type="number"
                      min={16}
                      max={8000}
                      value={targetWidth}
                      disabled={selectedUpload.deleted}
                      onChange={(e) => handleWidthChange(e.target.value)}
                      className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="height-input" className="block text-[11px] font-medium text-slate-500">
                      Height
                    </label>
                    <input
                      id="height-input"
                      type="number"
                      min={16}
                      max={8000}
                      value={targetHeight}
                      disabled={selectedUpload.deleted}
                      onChange={(e) => handleHeightChange(e.target.value)}
                      className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { label: 'Original', val: 'original' },
                      { label: '1920px', val: 1920 },
                      { label: '1280px', val: 1280 },
                      { label: '800px', val: 800 },
                      { label: '50%', val: '50%' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => applyPresetWidth(preset.val)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Resize Fit Mode */}
                <div className="pt-1">
                  <span className="block text-xs font-medium text-slate-700">Resize Behavior</span>
                  <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
                    {FIT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={selectedUpload.deleted}
                        onClick={() => setFitMode(opt.value)}
                        className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          fitMode === opt.value
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={withoutEnlargement}
                    disabled={selectedUpload.deleted}
                    onChange={(e) => setWithoutEnlargement(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Prevent upscaling beyond original dimensions</span>
                </label>
              </div>

              <div className="my-5 border-t border-slate-200" />

              {/* Format & Compression Quality */}
              <div className="space-y-4">
                <div>
                  <span className="block text-xs font-semibold text-slate-800">Output Format</span>
                  <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
                    {FORMAT_OPTIONS.map((fmt) => {
                      const disabledFmt = fmt.value === 'avif' && !avifSupported;
                      return (
                        <button
                          key={fmt.value}
                          type="button"
                          disabled={selectedUpload.deleted || disabledFmt}
                          title={disabledFmt ? 'AVIF encoding is not supported in this browser' : undefined}
                          onClick={() => setOutputFormat(fmt.value)}
                          className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            outputFormat === fmt.value
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          } disabled:opacity-40`}
                        >
                          {fmt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="quality-slider" className="text-xs font-semibold text-slate-800">
                      Compression Quality
                    </label>
                    <span className="font-mono-tabular text-xs font-semibold text-blue-700">
                      {outputFormat === 'png' ? 'Lossless' : `${quality}%`}
                    </span>
                  </div>
                  <input
                    id="quality-slider"
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    value={quality}
                    disabled={selectedUpload.deleted || outputFormat === 'png'}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="studio-slider mt-2 w-full disabled:opacity-40"
                  />
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                    <span>{outputFormat === 'png' ? 'PNG uses lossless encoding' : 'Smaller file'}</span>
                    {outputFormat !== 'png' && <span>Higher fidelity</span>}
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-slate-500">
                  Camera EXIF and GPS metadata are automatically stripped during export.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="mt-6 space-y-2.5 border-t border-slate-200 pt-5">
                <button
                  type="button"
                  onClick={handleApplyProcess}
                  disabled={isProcessing || selectedUpload.deleted}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isProcessing && <Loader2 className="h-4 w-4 animate-spin text-blue-600" />}
                  <span>
                    {selectedUpload.deleted
                      ? 'Original Deleted (Upload Again)'
                      : isProcessing
                        ? 'Compressing...'
                        : 'Apply Compress & Resize'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => activeResult && void handleDownloadResult(activeResult)}
                  disabled={!activeResult || activeResult.deleted || isDownloading || isProcessing}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isDownloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {activeResult?.deleted
                      ? 'Result Deleted After 5:00'
                      : isDownloading
                        ? 'Preparing Download...'
                        : 'Download Result'}
                  </span>
                </button>

                {activeResult && !activeResult.deleted && (
                  <div className="pt-1 text-center text-xs text-slate-600">
                    <span className="font-mono-tabular font-medium text-slate-800">
                      {formatBytes(selectedUpload.sizeBytes)} → {formatBytes(activeResult.sizeBytes)}
                    </span>
                    {savingsPercent !== null && savingsPercent > 0 ? (
                      <span className="ml-1.5 font-semibold text-emerald-700">
                        ({savingsPercent}% saved)
                      </span>
                    ) : null}
                    <p className="mt-1 text-[11px] text-slate-500">
                      Downloading triggers 3:00 source deletion &amp; 5:00 result deletion.
                    </p>
                  </div>
                )}
              </div>
            </aside>
          </section>
        )}

        {/* Session Vault Table */}
        <RetentionVault
          uploads={uploads}
          results={results}
          nowMs={nowMs}
          selectedUploadId={selectedUpload?.id ?? null}
          onSelectUpload={handleSelectUpload}
          onDownloadResult={(res) => void handleDownloadResult(res)}
          onDeleteUploadNow={(id) => void handleDeleteUploadNow(id)}
          onDeleteResultNow={(id) => void handleDeleteResultNow(id)}
          onClearDeleted={() => void handleClearDeleted()}
        />

        {/* Retention Policy Explanation Strip */}
        <section id="policy" className="mt-12 border-t border-slate-200 pt-8 pb-6">
          <h2 className="text-lg font-semibold tracking-tight text-slate-900">
            How Timed Automatic Deletion Works
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold text-slate-500">01. Local Browser Processing</div>
              <h3 className="mt-1 text-sm font-semibold text-slate-900">
                Zero Third-Party Uploads
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Images are resized and compressed directly in your browser and held only in an isolated temporary vault while you work.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold text-amber-700">02. 3-Minute Source Purge</div>
              <h3 className="mt-1 text-sm font-semibold text-slate-900">
                Uploaded Picture Deletes at 03:00
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                The moment you download a compressed result, a 3-minute countdown starts and permanently purges the uploaded original image.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold text-blue-700">03. 5-Minute Result Purge</div>
              <h3 className="mt-1 text-sm font-semibold text-slate-900">
                Result Picture Deletes at 05:00
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Your compressed output stays available for re-download for 5 minutes after download, then automatically deletes from temporary storage.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

interface RetentionTimerCardProps {
  title: string;
  policyLabel: string;
  totalMs: number;
  deleteAt: number | null;
  deleted: boolean;
  deletedAt: number | null;
  deletionReason: string | null;
  nowMs: number;
  accent: 'amber' | 'blue';
  hasResult?: boolean;
  onDeleteNow?: () => void;
}

function RetentionTimerCard({
  title,
  policyLabel,
  totalMs,
  deleteAt,
  deleted,
  deletedAt,
  deletionReason,
  nowMs,
  accent,
  hasResult = true,
  onDeleteNow,
}: RetentionTimerCardProps) {
  const remainingMs = deleteAt !== null ? Math.max(0, deleteAt - nowMs) : null;
  const progressPct =
    remainingMs !== null ? Math.min(100, Math.max(0, (remainingMs / totalMs) * 100)) : 100;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">{policyLabel}</p>
        </div>

        {!deleted && hasResult && onDeleteNow && (
          <button
            type="button"
            onClick={onDeleteNow}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete Now</span>
          </button>
        )}
      </div>

      <div className="mt-3">
        {deleted ? (
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              {deletionReason === 'manual' ? 'Deleted manually' : 'Automatically deleted'}
            </span>
            {deletedAt ? (
              <span className="font-mono-tabular text-slate-500">
                {formatTimeClock(deletedAt)}
              </span>
            ) : null}
          </div>
        ) : !hasResult ? (
          <div className="text-xs text-slate-500">Process image to generate output file.</div>
        ) : remainingMs !== null ? (
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                <span>Time remaining</span>
              </span>
              <span
                className={`font-mono-tabular text-sm font-semibold ${
                  accent === 'amber' ? 'text-amber-700' : 'text-blue-700'
                }`}
              >
                {formatCountdown(remainingMs)}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full transition-[width] duration-200 ${
                  accent === 'amber' ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="text-xs font-medium text-slate-700">
            Waiting for download to start countdown
          </div>
        )}
      </div>
    </div>
  );
}
