import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  Bookmark,
  Check,
  Clock,
  Copy,
  Download,
  FileSearch,
  FlipHorizontal2,
  FlipVertical2,
  ImagePlus,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  RotateCw,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Unlink2,
  Upload,
  X,
} from 'lucide-react';
import { AccountModal } from './components/AccountModal.tsx';
import { CompareCanvas, type PreviewMode } from './components/CompareCanvas.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { MetadataModal } from './components/MetadataModal.tsx';
import { RetentionVault } from './components/RetentionVault.tsx';
import type {
  BackgroundConfig,
  CompressionMode,
  CropRect,
  ExtractedMetadata,
  OutputFormat,
  PrivacyBrushStroke,
  ResizeFit,
  ResultItem,
  ResultRecord,
  RotationDegrees,
  ScaleMode,
  SizeUnit,
  StudioPreset,
  UploadItem,
  UploadRecord,
  WatermarkConfig,
  WatermarkPosition,
} from './types.ts';
import {
  getActiveSessionId,
  isLoginGateEnabled,
  isSessionIsolationEnabled,
  rotateActiveSessionId,
  setLoginGateEnabled,
  setSessionIsolationEnabled,
  type AuthSession,
} from './utils/auth.ts';
import { inspectBlobMetadata } from './utils/exifInspector.ts';
import { calcSavingsPercent, formatBytes, formatCountdown, formatTimeClock } from './utils/format.ts';
import {
  inspectImageFile,
  MAX_OUTPUT_DIMENSION,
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

type ControlTab = 'dimensions' | 'transform' | 'export';
type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'clearframe_theme';
const PRESETS_STORAGE_KEY = 'clearframe_studio_presets_v1';

const BUILT_IN_PRESETS: StudioPreset[] = [
  {
    id: 'builtin-blog',
    name: 'Blog 1200px · ≤150KB',
    builtIn: true,
    scaleMode: 'resize',
    width: 1200,
    height: null,
    fitMode: 'inside',
    withoutEnlargement: true,
    upscaleFactor: 2,
    sharpen: 15,
    outputFormat: 'webp',
    compressionMode: 'target-kb',
    quality: 82,
    targetSizeValue: '150',
    targetSizeUnit: 'KB',
    autoScaleToTarget: true,
    grayscale: false,
  },
  {
    id: 'builtin-passport',
    name: 'Passport 600×600 · ≤200KB',
    builtIn: true,
    scaleMode: 'resize',
    width: 600,
    height: 600,
    fitMode: 'cover',
    withoutEnlargement: false,
    upscaleFactor: 2,
    sharpen: 10,
    outputFormat: 'jpeg',
    compressionMode: 'target-kb',
    quality: 85,
    targetSizeValue: '200',
    targetSizeUnit: 'KB',
    autoScaleToTarget: false,
    grayscale: false,
  },
  {
    id: 'builtin-social',
    name: 'Social 4:5 · 1080px WebP',
    builtIn: true,
    scaleMode: 'resize',
    width: 1080,
    height: 1350,
    fitMode: 'cover',
    withoutEnlargement: true,
    upscaleFactor: 2,
    sharpen: 10,
    outputFormat: 'webp',
    compressionMode: 'quality',
    quality: 84,
    targetSizeValue: '250',
    targetSizeUnit: 'KB',
    autoScaleToTarget: true,
    grayscale: false,
  },
];

function loadSavedPresets(): StudioPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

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

const UPSCALE_MULTIPLIERS = [1.5, 2, 3, 4] as const;

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [loginGateEnabled, setLoginGateEnabledState] = useState<boolean>(() => isLoginGateEnabled());
  const [sessionIsolationEnabled, setSessionIsolationEnabledState] = useState<boolean>(() =>
    isSessionIsolationEnabled()
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(() => getActiveSessionId());
  const [authSession, setAuthSession] = useState<AuthSession | null>(() =>
    isLoginGateEnabled() ? null : { username: 'guest', role: 'user' }
  );
  const authenticatedUser = authSession?.username ?? null;
  const isAdmin = authSession?.role === 'admin';
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showManualLogin, setShowManualLogin] = useState(false);

  const vaultScope = useMemo(
    () => ({
      ownerUser: authSession?.username ?? 'guest',
      sessionId: activeSessionId,
      isolateBySession: sessionIsolationEnabled,
    }),
    [authSession, activeSessionId, sessionIsolationEnabled]
  );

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
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Studio tabs & view
  const [previewMode, setPreviewMode] = useState<PreviewMode>('side-by-side');
  const [controlTab, setControlTab] = useState<ControlTab>('dimensions');
  const [scaleMode, setScaleMode] = useState<ScaleMode>('resize');

  // Dimensions & Upscaling
  const [targetWidth, setTargetWidth] = useState<string>('');
  const [targetHeight, setTargetHeight] = useState<string>('');
  const [lockAspect, setLockAspect] = useState(true);
  const [fitMode, setFitMode] = useState<ResizeFit>('inside');
  const [withoutEnlargement, setWithoutEnlargement] = useState(true);
  const [upscaleFactor, setUpscaleFactor] = useState<number>(2);
  const [sharpen, setSharpen] = useState<number>(0);

  // Transform & Tone
  const [rotation, setRotation] = useState<RotationDegrees>(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [grayscale, setGrayscale] = useState(false);

  // Interactive Crop, Privacy Brush, Background & Watermark
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [privacyStrokes, setPrivacyStrokes] = useState<PrivacyBrushStroke[]>([]);
  const [backgroundConfig, setBackgroundConfig] = useState<BackgroundConfig>({
    removeEdgeBackground: false,
    tolerance: 24,
    fillMode: 'transparent',
    customColor: '#ffffff',
  });
  const [watermarkConfig, setWatermarkConfig] = useState<WatermarkConfig>({
    enabled: false,
    text: '© ClearFrame',
    position: 'bottom-right',
    opacity: 75,
    sizePercent: 4,
    color: 'white',
  });

  // Metadata Inspector & Saved Presets
  const [metadataModalData, setMetadataModalData] = useState<{
    filename: string;
    metadata: ExtractedMetadata;
  } | null>(null);
  const [customPresets, setCustomPresets] = useState<StudioPreset[]>(() => loadSavedPresets());
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  // Compression & Export
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('webp');
  const [compressionMode, setCompressionMode] = useState<CompressionMode>('quality');
  const [quality, setQuality] = useState(82);
  const [targetSizeValue, setTargetSizeValue] = useState<string>('250');
  const [targetSizeUnit, setTargetSizeUnit] = useState<SizeUnit>('KB');
  const [autoScaleToTarget, setAutoScaleToTarget] = useState(true);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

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
      const activeUploadIds = new Set(nextUploads.filter((u) => !u.deleted && u.blob).map((u) => u.id));
      const activeResultIds = new Set(nextResults.filter((r) => !r.deleted && r.blob).map((r) => r.id));

      for (const [key, url] of objectUrlsRef.current.entries()) {
        if (key.startsWith('upload:') && !activeUploadIds.has(key.slice(7))) {
          URL.revokeObjectURL(url);
          objectUrlsRef.current.delete(key);
        } else if (key.startsWith('result:') && !activeResultIds.has(key.slice(7))) {
          URL.revokeObjectURL(url);
          objectUrlsRef.current.delete(key);
        }
      }
      setUploadRecords(nextUploads);
      setResultRecords(nextResults);
    },
    []
  );

  const reloadScopedVault = useCallback(async () => {
    const vault = await loadVaultState(vaultScope);
    syncStateFromRecords(vault.uploads, vault.results);
    setSelectedUploadId((prev) =>
      prev && vault.uploads.some((u) => u.id === prev) ? prev : (vault.uploads[0]?.id ?? null)
    );
  }, [vaultScope, syncStateFromRecords]);

  // Load persisted ephemeral vault scoped to the active user/session
  useEffect(() => {
    let active = true;
    void (async () => {
      const [vault, canAvif] = await Promise.all([
        loadVaultState(vaultScope),
        supportsAvifEncoding(),
      ]);
      if (!active) return;
      setAvifSupported(canAvif);
      syncStateFromRecords(vault.uploads, vault.results);
      if (vault.uploads.length > 0) {
        const first = vault.uploads[0];
        setSelectedUploadId((prev) =>
          prev && vault.uploads.some((u) => u.id === prev) ? prev : first.id
        );
        setTargetWidth(String(first.width));
        setTargetHeight(String(first.height));
      } else {
        setSelectedUploadId(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [vaultScope, syncStateFromRecords]);

  useEffect(() => {
    return () => {
      for (const url of objectUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      objectUrlsRef.current.clear();
    };
  }, []);

  // Smooth live countdown clock
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, []);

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

  const orientedDimensions = useMemo(() => {
    if (!selectedUpload) return { w: 0, h: 0 };
    const swapped = rotation === 90 || rotation === 270;
    return {
      w: swapped ? selectedUpload.height : selectedUpload.width,
      h: swapped ? selectedUpload.width : selectedUpload.height,
    };
  }, [selectedUpload, rotation]);

  const resetStudioTransforms = useCallback((w: number, h: number) => {
    setTargetWidth(String(w));
    setTargetHeight(String(h));
    setScaleMode('resize');
    setWithoutEnlargement(true);
    setSharpen(0);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setBrightness(100);
    setContrast(100);
    setSaturation(100);
    setGrayscale(false);
    setCropRect(null);
    setPrivacyStrokes([]);
  }, []);

  const handleSelectScaleMode = (nextMode: ScaleMode) => {
    setScaleMode(nextMode);
    if (!selectedUpload) return;
    if (nextMode === 'upscale') {
      setWithoutEnlargement(false);
      const nextW = Math.min(MAX_OUTPUT_DIMENSION, Math.round(orientedDimensions.w * upscaleFactor));
      const nextH = Math.min(MAX_OUTPUT_DIMENSION, Math.round(orientedDimensions.h * upscaleFactor));
      setTargetWidth(String(nextW));
      setTargetHeight(String(nextH));
      if (sharpen === 0) setSharpen(35);
    } else {
      setWithoutEnlargement(true);
      setTargetWidth(String(orientedDimensions.w));
      setTargetHeight(String(orientedDimensions.h));
      setSharpen(0);
    }
  };

  const applyUpscaleMultiplier = (factor: number) => {
    setUpscaleFactor(factor);
    setScaleMode('upscale');
    setWithoutEnlargement(false);
    if (sharpen === 0) setSharpen(35);
    if (!selectedUpload) return;
    const nextW = Math.min(MAX_OUTPUT_DIMENSION, Math.round(orientedDimensions.w * factor));
    const nextH = Math.min(MAX_OUTPUT_DIMENSION, Math.round(orientedDimensions.h * factor));
    setTargetWidth(String(nextW));
    setTargetHeight(String(nextH));
  };

  const runProcess = useCallback(
    async (
      uploadRec: UploadRecord,
      currentUploads: UploadRecord[],
      currentResults: ResultRecord[],
      overrideOpts?: {
        width: string;
        height: string;
        withoutEnlargement: boolean;
        sharpen: number;
        rotation: RotationDegrees;
        flipH: boolean;
        flipV: boolean;
        brightness: number;
        contrast: number;
        saturation: number;
        grayscale: boolean;
        cropRect?: CropRect | null;
        privacyStrokes?: PrivacyBrushStroke[];
        background?: BackgroundConfig;
        watermark?: WatermarkConfig;
        fitMode?: ResizeFit;
        outputFormat?: OutputFormat;
        compressionMode?: CompressionMode;
        quality?: number;
        targetSizeValue?: string;
        targetSizeUnit?: SizeUnit;
        autoScaleToTarget?: boolean;
        skipTargetBytes?: boolean;
      }
    ): Promise<ResultRecord[]> => {
      if (uploadRec.deleted || !uploadRec.blob) {
        setErrorMessage('The uploaded picture has been automatically deleted. Please upload it again.');
        return currentResults;
      }

      setIsProcessing(true);
      setErrorMessage(null);
      try {
        const wStr = overrideOpts ? overrideOpts.width : targetWidth;
        const hStr = overrideOpts ? overrideOpts.height : targetHeight;
        const parsedW = wStr.trim() === '' ? null : Number(wStr);
        const parsedH = hStr.trim() === '' ? null : Number(hStr);

        const effCompMode = overrideOpts?.compressionMode ?? compressionMode;
        const effTargetVal = overrideOpts?.targetSizeValue ?? targetSizeValue;
        const effTargetUnit = overrideOpts?.targetSizeUnit ?? targetSizeUnit;

        const parsedTargetBytes = (() => {
          if (overrideOpts?.skipTargetBytes || effCompMode !== 'target-kb') return null;
          const numeric = Number(effTargetVal);
          if (!Number.isFinite(numeric) || numeric <= 0) return null;
          const multiplier = effTargetUnit === 'MB' ? 1024 * 1024 : 1024;
          return Math.max(1024, Math.round(numeric * multiplier));
        })();

        const effectiveNoEnlarge = overrideOpts
          ? overrideOpts.withoutEnlargement
          : scaleMode === 'upscale'
            ? false
            : withoutEnlargement;

        const effFit = overrideOpts?.fitMode ?? fitMode;
        const effFormat = overrideOpts?.outputFormat ?? outputFormat;
        const effQuality = overrideOpts?.quality ?? quality;
        const effAutoScale = overrideOpts?.autoScaleToTarget ?? autoScaleToTarget;
        const effSharpen = overrideOpts ? overrideOpts.sharpen : sharpen;
        const effRotation = overrideOpts ? overrideOpts.rotation : rotation;

        const processed = await processImageBlob(uploadRec.blob, uploadRec.originalName, {
          width:
            parsedW !== null && Number.isFinite(parsedW)
              ? Math.min(MAX_OUTPUT_DIMENSION, Math.max(16, parsedW))
              : null,
          height:
            parsedH !== null && Number.isFinite(parsedH)
              ? Math.min(MAX_OUTPUT_DIMENSION, Math.max(16, parsedH))
              : null,
          format: effFormat,
          quality: effQuality,
          targetMaxBytes: parsedTargetBytes,
          autoScaleToTarget: effAutoScale,
          fit: effFit,
          withoutEnlargement: effectiveNoEnlarge,
          sharpen: effSharpen,
          rotation: effRotation,
          flipH: overrideOpts ? overrideOpts.flipH : flipH,
          flipV: overrideOpts ? overrideOpts.flipV : flipV,
          brightness: overrideOpts ? overrideOpts.brightness : brightness,
          contrast: overrideOpts ? overrideOpts.contrast : contrast,
          saturation: overrideOpts ? overrideOpts.saturation : saturation,
          grayscale: overrideOpts ? overrideOpts.grayscale : grayscale,
          cropRect: overrideOpts && 'cropRect' in overrideOpts ? overrideOpts.cropRect : cropRect,
          privacyStrokes:
            overrideOpts && 'privacyStrokes' in overrideOpts ? overrideOpts.privacyStrokes : privacyStrokes,
          background: overrideOpts?.background ?? backgroundConfig,
          watermark: overrideOpts?.watermark ?? watermarkConfig,
        });

        if (!overrideOpts?.skipTargetBytes && parsedTargetBytes !== null && !processed.hitTargetSize) {
          setNoticeMessage(
            `Smallest possible size at current dimensions is ${formatBytes(processed.sizeBytes)}. Enable auto-resize dimensions to shrink further.`
          );
        }

        const now = Date.now();
        const newResult: ResultRecord = {
          id: crypto.randomUUID(),
          uploadId: uploadRec.id,
          ownerUser: uploadRec.ownerUser ?? vaultScope.ownerUser,
          sessionId: uploadRec.sessionId ?? vaultScope.sessionId,
          downloadFilename: processed.downloadFilename,
          format: processed.format,
          mimeType: processed.mimeType,
          sizeBytes: processed.sizeBytes,
          width: processed.width,
          height: processed.height,
          quality: processed.effectiveQuality,
          fit: effFit,
          sharpen: effSharpen,
          rotation: effRotation,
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

        const updatedResults: ResultRecord[] = [newResult];
        for (const existing of currentResults) {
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
        syncStateFromRecords(currentUploads, updatedResults);
        return updatedResults;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to process image.');
        return currentResults;
      } finally {
        setIsProcessing(false);
      }
    },
    [
      targetWidth,
      targetHeight,
      compressionMode,
      outputFormat,
      targetSizeValue,
      targetSizeUnit,
      autoScaleToTarget,
      scaleMode,
      withoutEnlargement,
      quality,
      fitMode,
      sharpen,
      rotation,
      flipH,
      flipV,
      brightness,
      contrast,
      saturation,
      grayscale,
      cropRect,
      privacyStrokes,
      backgroundConfig,
      watermarkConfig,
      vaultScope.ownerUser,
      vaultScope.sessionId,
      syncStateFromRecords,
    ]
  );

  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      if (fileArray.length === 0) return;

      setErrorMessage(null);
      setNoticeMessage(null);
      setIsUploading(true);

      let workingUploads = [...uploadRecords];
      let workingResults = [...resultRecords];
      let lastAddedUpload: UploadRecord | null = null;

      try {
        for (const file of fileArray) {
          const meta = await inspectImageFile(file);
          const now = Date.now();
          const newUpload: UploadRecord = {
            id: crypto.randomUUID(),
            ownerUser: vaultScope.ownerUser,
            sessionId: vaultScope.sessionId,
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
          workingUploads = [newUpload, ...workingUploads];
          lastAddedUpload = newUpload;

          workingResults = await runProcess(newUpload, workingUploads, workingResults, {
            width: String(newUpload.width),
            height: String(newUpload.height),
            withoutEnlargement: true,
            sharpen: 0,
            rotation: 0,
            flipH: false,
            flipV: false,
            brightness: 100,
            contrast: 100,
            saturation: 100,
            grayscale: false,
            cropRect: null,
            privacyStrokes: [],
            skipTargetBytes: true,
          });
        }

        if (lastAddedUpload) {
          setSelectedUploadId(lastAddedUpload.id);
          resetStudioTransforms(lastAddedUpload.width, lastAddedUpload.height);
        }
        if (fileArray.length > 1) {
          setNoticeMessage(`Uploaded and compressed ${fileArray.length} pictures into your session vault.`);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not load image.');
      } finally {
        setIsUploading(false);
        setIsProcessing(false);
      }
    },
    [uploadRecords, resultRecords, runProcess, resetStudioTransforms, vaultScope.ownerUser, vaultScope.sessionId]
  );

  // Global Ctrl+V / Cmd+V clipboard image paste support
  useEffect(() => {
    if (!authenticatedUser || (loginGateEnabled && !authSession) || showManualLogin) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      let idx = 1;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const ext = item.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
            const fileName =
              blob.name && blob.name !== 'image.png'
                ? blob.name
                : `clipboard-${Date.now()}-${idx}.${ext}`;
            imageFiles.push(new File([blob], fileName, { type: blob.type || 'image/png' }));
            idx++;
          }
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleUploadFiles(imageFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [authenticatedUser, loginGateEnabled, authSession, showManualLogin, handleUploadFiles]);

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void handleUploadFiles(files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const handleWidthChange = (val: string) => {
    setTargetWidth(val);
    if (!lockAspect || !selectedUpload) return;
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0 && orientedDimensions.w > 0) {
      const scaledHeight = Math.max(1, Math.round((parsed / orientedDimensions.w) * orientedDimensions.h));
      setTargetHeight(String(scaledHeight));
    } else if (val.trim() === '') {
      setTargetHeight('');
    }
  };

  const handleHeightChange = (val: string) => {
    setTargetHeight(val);
    if (!lockAspect || !selectedUpload) return;
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0 && orientedDimensions.h > 0) {
      const scaledWidth = Math.max(1, Math.round((parsed / orientedDimensions.h) * orientedDimensions.w));
      setTargetWidth(String(scaledWidth));
    } else if (val.trim() === '') {
      setTargetWidth('');
    }
  };

  const applyPresetWidth = (presetW: number | '50%' | 'original') => {
    if (!selectedUpload) return;
    setScaleMode('resize');
    setWithoutEnlargement(true);
    if (presetW === 'original') {
      setTargetWidth(String(orientedDimensions.w));
      setTargetHeight(String(orientedDimensions.h));
      return;
    }
    const nextW =
      presetW === '50%'
        ? Math.max(16, Math.round(orientedDimensions.w * 0.5))
        : Math.min(presetW, orientedDimensions.w);

    setTargetWidth(String(nextW));
    if (lockAspect && orientedDimensions.w > 0) {
      setTargetHeight(
        String(Math.max(16, Math.round((nextW / orientedDimensions.w) * orientedDimensions.h)))
      );
    }
  };

  const handleRotate = (delta: 90 | -90) => {
    const nextRot = (((rotation + delta) % 360) + 360) % 360 as RotationDegrees;
    setRotation(nextRot);
    const prevW = targetWidth;
    const prevH = targetHeight;
    setTargetWidth(prevH);
    setTargetHeight(prevW);
  };

  const handleApplyProcess = () => {
    if (!selectedUpload || selectedUpload.deleted) return;
    const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
    if (!uploadRec) return;
    void runProcess(uploadRec, uploadRecords, resultRecords);
  };

  const handleApplyCrop = () => {
    if (!selectedUpload || selectedUpload.deleted) return;
    const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
    if (!uploadRec) return;
    const cropToUse = cropRect ?? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
    setCropRect(cropToUse);
    void runProcess(uploadRec, uploadRecords, resultRecords, {
      width: targetWidth,
      height: targetHeight,
      withoutEnlargement,
      sharpen,
      rotation,
      flipH,
      flipV,
      brightness,
      contrast,
      saturation,
      grayscale,
      cropRect: cropToUse,
      privacyStrokes,
    }).then(() => {
      setPreviewMode('side-by-side');
    });
  };

  const handleApplyPrivacy = () => {
    if (!selectedUpload || selectedUpload.deleted) return;
    const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
    if (!uploadRec) return;
    void runProcess(uploadRec, uploadRecords, resultRecords, {
      width: targetWidth,
      height: targetHeight,
      withoutEnlargement,
      sharpen,
      rotation,
      flipH,
      flipV,
      brightness,
      contrast,
      saturation,
      grayscale,
      cropRect,
      privacyStrokes,
    }).then(() => {
      setPreviewMode('side-by-side');
    });
  };

  const handleInspectMetadata = async () => {
    if (!selectedUpload || selectedUpload.deleted) return;
    const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
    if (!uploadRec || !uploadRec.blob) return;
    const metadata = await inspectBlobMetadata(uploadRec.blob, {
      originalName: uploadRec.originalName,
      format: uploadRec.format,
      width: uploadRec.width,
      height: uploadRec.height,
      sizeBytes: uploadRec.sizeBytes,
    });
    setMetadataModalData({ filename: uploadRec.originalName, metadata });
  };

  const handleApplyPreset = (preset: StudioPreset) => {
    setScaleMode(preset.scaleMode);
    setFitMode(preset.fitMode);
    setWithoutEnlargement(preset.withoutEnlargement);
    setUpscaleFactor(preset.upscaleFactor);
    setSharpen(preset.sharpen);
    setOutputFormat(preset.outputFormat);
    setCompressionMode(preset.compressionMode);
    setQuality(preset.quality);
    setTargetSizeValue(preset.targetSizeValue);
    setTargetSizeUnit(preset.targetSizeUnit);
    setAutoScaleToTarget(preset.autoScaleToTarget);
    setGrayscale(preset.grayscale);

    let nextW = preset.width ? String(preset.width) : '';
    let nextH = preset.height ? String(preset.height) : '';
    if (selectedUpload && preset.width && !preset.height && orientedDimensions.w > 0) {
      const scaledW = preset.withoutEnlargement
        ? Math.min(preset.width, orientedDimensions.w)
        : preset.width;
      nextW = String(scaledW);
      nextH = String(Math.max(16, Math.round((scaledW / orientedDimensions.w) * orientedDimensions.h)));
    } else if (selectedUpload && !preset.width && !preset.height) {
      nextW = String(orientedDimensions.w);
      nextH = String(orientedDimensions.h);
    }
    setTargetWidth(nextW);
    setTargetHeight(nextH);

    if (selectedUpload && !selectedUpload.deleted) {
      const uploadRec = uploadRecords.find((u) => u.id === selectedUpload.id);
      if (uploadRec) {
        void runProcess(uploadRec, uploadRecords, resultRecords, {
          width: nextW,
          height: nextH,
          withoutEnlargement: preset.withoutEnlargement,
          sharpen: preset.sharpen,
          rotation,
          flipH,
          flipV,
          brightness,
          contrast,
          saturation,
          grayscale: preset.grayscale,
          fitMode: preset.fitMode,
          outputFormat: preset.outputFormat,
          compressionMode: preset.compressionMode,
          quality: preset.quality,
          targetSizeValue: preset.targetSizeValue,
          targetSizeUnit: preset.targetSizeUnit,
          autoScaleToTarget: preset.autoScaleToTarget,
        });
      }
    }
    setNoticeMessage(`Applied preset "${preset.name}".`);
  };

  const handleSaveCurrentPreset = () => {
    const cleanName = newPresetName.trim();
    if (!cleanName) return;
    const preset: StudioPreset = {
      id: `custom-${crypto.randomUUID()}`,
      name: cleanName.slice(0, 36),
      scaleMode,
      width: targetWidth.trim() ? Number(targetWidth) : null,
      height: targetHeight.trim() ? Number(targetHeight) : null,
      fitMode,
      withoutEnlargement,
      upscaleFactor,
      sharpen,
      outputFormat,
      compressionMode,
      quality,
      targetSizeValue,
      targetSizeUnit,
      autoScaleToTarget,
      grayscale,
    };
    const next = [...customPresets, preset];
    setCustomPresets(next);
    try {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setNewPresetName('');
    setIsSavingPreset(false);
    setNoticeMessage(`Saved preset "${preset.name}".`);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const next = customPresets.filter((p) => p.id !== presetId);
    setCustomPresets(next);
    try {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleApplySettingsToAll = async () => {
    const activeUploads = uploadRecords.filter((u) => !u.deleted && u.blob);
    if (activeUploads.length === 0) return;

    setIsBatchProcessing(true);
    setErrorMessage(null);
    let workingResults = [...resultRecords];
    try {
      for (const up of activeUploads) {
        const isCurrent = up.id === selectedUpload?.id;
        workingResults = await runProcess(up, uploadRecords, workingResults, {
          width: isCurrent ? targetWidth : scaleMode === 'upscale' ? String(Math.min(MAX_OUTPUT_DIMENSION, Math.round(up.width * upscaleFactor))) : targetWidth,
          height: isCurrent ? targetHeight : scaleMode === 'upscale' ? String(Math.min(MAX_OUTPUT_DIMENSION, Math.round(up.height * upscaleFactor))) : targetHeight,
          withoutEnlargement: scaleMode === 'upscale' ? false : withoutEnlargement,
          sharpen,
          rotation,
          flipH,
          flipV,
          brightness,
          contrast,
          saturation,
          grayscale,
          cropRect: isCurrent ? cropRect : null,
          privacyStrokes: isCurrent ? privacyStrokes : [],
        });
      }
      setNoticeMessage(`Applied current studio settings to ${activeUploads.length} uploaded pictures.`);
    } finally {
      setIsBatchProcessing(false);
    }
  };

  const triggerBrowserDownload = (blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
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
      triggerBrowserDownload(resultRec.blob, resultRec.downloadFilename);
      const now = Date.now();

      const updatedResult: ResultRecord = {
        ...resultRec,
        downloadCount: resultRec.downloadCount + 1,
        downloadedAt: resultRec.downloadedAt ?? now,
        deleteAt: resultRec.deleteAt ?? now + RESULT_DELETE_AFTER_DOWNLOAD_MS,
      };
      await saveResultRecord(updatedResult);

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
        `Downloaded ${resultRec.downloadFilename}. Uploaded original deletes in 3:00 and result deletes in 5:00.`
      );
    } catch {
      setErrorMessage('Download failed. Please try again.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDownloadAllReady = async () => {
    const readyResults = resultRecords.filter((r) => !r.deleted && r.blob);
    if (readyResults.length === 0) return;

    setIsDownloading(true);
    setErrorMessage(null);
    try {
      const now = Date.now();
      const resultUpdates = new Map<string, ResultRecord>();
      const uploadUpdates = new Map<string, UploadRecord>();

      for (const r of readyResults) {
        if (!r.blob) continue;
        triggerBrowserDownload(r.blob, r.downloadFilename);

        const updatedRes: ResultRecord = {
          ...r,
          downloadCount: r.downloadCount + 1,
          downloadedAt: r.downloadedAt ?? now,
          deleteAt: r.deleteAt ?? now + RESULT_DELETE_AFTER_DOWNLOAD_MS,
        };
        await saveResultRecord(updatedRes);
        resultUpdates.set(updatedRes.id, updatedRes);

        const linkedUpload = uploadRecords.find((u) => u.id === r.uploadId);
        if (linkedUpload && !linkedUpload.deleted && linkedUpload.deleteAt === null) {
          const updatedUp: UploadRecord = {
            ...linkedUpload,
            downloadTriggeredAt: now,
            deleteAt: now + UPLOAD_DELETE_AFTER_DOWNLOAD_MS,
          };
          await saveUploadRecord(updatedUp);
          uploadUpdates.set(updatedUp.id, updatedUp);
        }
      }

      const nextUploads = uploadRecords.map((u) => uploadUpdates.get(u.id) ?? u);
      const nextResults = resultRecords.map((r) => resultUpdates.get(r.id) ?? r);
      syncStateFromRecords(nextUploads, nextResults);

      setNoticeMessage(
        `Downloaded ${readyResults.length} results. 3:00 source & 5:00 result deletion timers started.`
      );
    } catch {
      setErrorMessage('Batch download failed.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDownloadZip = async () => {
    const readyResults = resultRecords.filter((r) => !r.deleted && r.blob);
    if (readyResults.length === 0) return;

    setIsDownloading(true);
    setErrorMessage(null);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();

      for (const r of readyResults) {
        if (!r.blob) continue;
        let name = r.downloadFilename;
        if (usedNames.has(name)) {
          const dotIdx = name.lastIndexOf('.');
          const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
          const ext = dotIdx > 0 ? name.slice(dotIdx) : '';
          let counter = 2;
          while (usedNames.has(`${stem}-${counter}${ext}`)) counter++;
          name = `${stem}-${counter}${ext}`;
        }
        usedNames.add(name);
        zip.file(name, r.blob);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerBrowserDownload(zipBlob, `clearframe-batch-${readyResults.length}.zip`);

      const now = Date.now();
      const resultUpdates = new Map<string, ResultRecord>();
      const uploadUpdates = new Map<string, UploadRecord>();

      for (const r of readyResults) {
        const updatedRes: ResultRecord = {
          ...r,
          downloadCount: r.downloadCount + 1,
          downloadedAt: r.downloadedAt ?? now,
          deleteAt: r.deleteAt ?? now + RESULT_DELETE_AFTER_DOWNLOAD_MS,
        };
        await saveResultRecord(updatedRes);
        resultUpdates.set(updatedRes.id, updatedRes);

        const linkedUpload = uploadRecords.find((u) => u.id === r.uploadId);
        if (linkedUpload && !linkedUpload.deleted && linkedUpload.deleteAt === null) {
          const updatedUp: UploadRecord = {
            ...linkedUpload,
            downloadTriggeredAt: now,
            deleteAt: now + UPLOAD_DELETE_AFTER_DOWNLOAD_MS,
          };
          await saveUploadRecord(updatedUp);
          uploadUpdates.set(updatedUp.id, updatedUp);
        }
      }

      const nextUploads = uploadRecords.map((u) => uploadUpdates.get(u.id) ?? u);
      const nextResults = resultRecords.map((r) => resultUpdates.get(r.id) ?? r);
      syncStateFromRecords(nextUploads, nextResults);

      setNoticeMessage(
        `Exported ${readyResults.length} pictures in ZIP archive. 3:00 source & 5:00 result deletion timers started.`
      );
    } catch {
      setErrorMessage('Could not build ZIP archive.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCopyResult = async () => {
    if (!activeResult) return;
    const rec = resultRecords.find((r) => r.id === activeResult.id);
    if (!rec || rec.deleted || !rec.blob) return;

    try {
      let pngBlob = rec.blob;
      if (rec.blob.type !== 'image/png') {
        const bitmap = await createImageBitmap(rec.blob);
        const c = document.createElement('canvas');
        c.width = bitmap.width;
        c.height = bitmap.height;
        const ctx = c.getContext('2d');
        ctx?.drawImage(bitmap, 0, 0);
        bitmap.close();
        const converted = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
        if (converted) pngBlob = converted;
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 1800);
    } catch {
      setErrorMessage('Clipboard image copy is blocked in this browser context. Use Download instead.');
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
      resetStudioTransforms(found.width, found.height);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleToggleLoginGate = (enabled: boolean) => {
    setLoginGateEnabled(enabled);
    setLoginGateEnabledState(enabled);
    if (!enabled && !authSession) {
      setAuthSession({ username: 'guest', role: 'user' });
    }
  };

  const handleToggleSessionIsolation = (enabled: boolean) => {
    setSessionIsolationEnabled(enabled);
    setSessionIsolationEnabledState(enabled);
  };

  const handleStartNewPrivateSession = () => {
    const nextSid = rotateActiveSessionId();
    setActiveSessionId(nextSid);
    syncStateFromRecords([], []);
    setSelectedUploadId(null);
    setCropRect(null);
    setPrivacyStrokes([]);
    setNoticeMessage('Started a clean private session. Previous photos are hidden from this workspace.');
  };

  const handleSignOut = () => {
    const nextSid = rotateActiveSessionId();
    setActiveSessionId(nextSid);
    syncStateFromRecords([], []);
    setSelectedUploadId(null);
    setShowAccountModal(false);
    setShowManualLogin(false);
    setAuthSession(loginGateEnabled ? null : { username: 'guest', role: 'user' });
  };

  if ((loginGateEnabled && !authSession) || showManualLogin) {
    return (
      <LoginPage
        theme={theme}
        onToggleTheme={setTheme}
        onLoginSuccess={(session) => {
          const nextSid = rotateActiveSessionId();
          setActiveSessionId(nextSid);
          syncStateFromRecords([], []);
          setSelectedUploadId(null);
          setAuthSession(session);
          setShowManualLogin(false);
        }}
        onBackToStudio={!loginGateEnabled && showManualLogin ? () => setShowManualLogin(false) : undefined}
      />
    );
  }

  const savingsPercent =
    selectedUpload && activeResult && !activeResult.deleted
      ? calcSavingsPercent(selectedUpload.sizeBytes, activeResult.sizeBytes)
      : null;

  return (
    <div className="flex min-h-screen flex-col bg-zinc-100 text-zinc-950 dark:bg-black dark:text-zinc-50 transition-colors duration-200">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {showAccountModal && isAdmin && (
        <AccountModal
          loginGateEnabled={loginGateEnabled}
          onToggleLoginGate={handleToggleLoginGate}
          sessionIsolationEnabled={sessionIsolationEnabled}
          onToggleSessionIsolation={handleToggleSessionIsolation}
          onClose={() => setShowAccountModal(false)}
          onCredentialsUpdated={(newUser) =>
            setAuthSession((prev) => (prev ? { ...prev, username: newUser } : prev))
          }
          onAdminVaultMutated={() => void reloadScopedVault()}
        />
      )}

      {metadataModalData && (
        <MetadataModal
          filename={metadataModalData.filename}
          metadata={metadataModalData.metadata}
          onClose={() => setMetadataModalData(null)}
        />
      )}

      {/* Top Navigation Bar — 3-Zone Contract */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#workspace"
            className="font-doto text-xl font-bold tracking-tight text-zinc-950 dark:text-white whitespace-nowrap shrink-0"
          >
            CLEARFRAME
          </a>

          <nav className="hidden items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400 md:flex">
            <a
              href="#workspace"
              className="transition-colors hover:text-zinc-950 hover:underline hover:underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Studio
            </a>
            <a
              href="#vault"
              className="transition-colors hover:text-zinc-950 hover:underline hover:underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Retention Vault
            </a>
            <a
              href="#policy"
              className="transition-colors hover:text-zinc-950 hover:underline hover:underline-offset-4 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Purge Rules
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={openFilePicker}
              disabled={isUploading}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#D71921] disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#D71921] dark:hover:text-white whitespace-nowrap shrink-0"
            >
              {isUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>{isUploading ? 'Loading...' : 'Upload Pictures'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Control Strip: Session Status, Theme Switch (Black / White), New Session, Admin Dashboard, Sign In / Sign Out */}
      <div className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-900 dark:bg-zinc-950/60">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-zinc-600 dark:text-zinc-400">
            <span>{authSession && authSession.username !== 'guest' ? 'Signed in as' : 'Direct access'}</span>
            <span className="font-mono-tabular font-semibold text-zinc-950 dark:text-white">
              {authenticatedUser ?? 'guest'}
            </span>
            {isAdmin && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#D71921]">Admin</span>
              </>
            )}
            {authSession?.role === 'user' && authSession.username !== 'guest' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-zinc-700 dark:text-zinc-300">Private editor</span>
              </>
            )}
            {sessionIsolationEnabled && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 dark:text-emerald-400">Private user session</span>
              </>
            )}
            {!loginGateEnabled && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-zinc-500 dark:text-zinc-400">Login screen off</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Black / White Theme Switcher */}
            <div
              role="group"
              aria-label="Theme mode"
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  theme === 'light'
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                <span>White</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  theme === 'dark'
                    ? 'bg-white text-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                <span>Black</span>
              </button>
            </div>

            {sessionIsolationEnabled && uploads.length > 0 && (
              <button
                type="button"
                onClick={handleStartNewPrivateSession}
                title="Start a fresh isolated session and hide current photos"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>New Session</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <Shield className="h-3.5 w-3.5" />
                <span>Admin Dashboard</span>
              </button>
            )}

            {authSession?.username === 'guest' ? (
              <button
                type="button"
                onClick={() => setShowManualLogin(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign In</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-[#D71921] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <main id="workspace" className="mx-auto w-full max-w-[1280px] flex-1 px-6 py-8">
        {/* Feedback banners */}
        {errorMessage && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#D71921]" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-semibold text-red-800 hover:text-red-950 dark:text-red-300 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {noticeMessage && (
          <div className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-zinc-300 bg-white px-4 py-3 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
            <div className="flex items-center gap-2.5">
              <Check className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span>{noticeMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setNoticeMessage(null)}
              className="text-xs font-semibold text-zinc-700 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Empty / Dropzone Hero */}
        {!selectedUpload ? (
          <section className="py-6">
            <div className="max-w-3xl">
              <h1 className="font-doto text-3xl font-bold tracking-tight text-zinc-950 dark:text-white sm:text-5xl [text-wrap:balance]">
                Compress, resize &amp; upscale images with automatic deletion
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-600 dark:text-zinc-400">
                Drop one or multiple pictures to compress, resize, upscale with edge sharpening, or hit an exact KB target.
                When you download a result, the uploaded original automatically deletes after 3 minutes and the result deletes after 5 minutes.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`bg-dot-surface mt-8 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-16 text-center transition-colors ${
                isDragging
                  ? 'border-[#D71921] bg-red-50/30 dark:bg-red-950/20'
                  : 'border-zinc-300 hover:border-zinc-500 dark:border-zinc-800 dark:hover:border-zinc-600'
              }`}
            >
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-900 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-white">
                {isUploading ? (
                  <Loader2 className="h-6 w-6 animate-spin text-[#D71921]" />
                ) : (
                  <ImagePlus className="h-6 w-6" />
                )}
              </div>

              <h2 className="font-doto text-lg font-bold text-zinc-950 dark:text-white">
                {isUploading ? 'Inspecting and optimizing...' : 'Drop pictures here to start'}
              </h2>
              <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
                JPEG · PNG · WebP · AVIF · GIF · BMP · Drag &amp; drop or paste with Ctrl+V · Up to 50 MB each
              </p>

              <button
                type="button"
                onClick={openFilePicker}
                disabled={isUploading}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#D71921] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#b8141b] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>Select Pictures</span>
              </button>
            </div>
          </section>
        ) : (
          /* Active Studio Workspace */
          <section className="space-y-4">
            {/* Saved Studio Presets Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap shrink-0">
                  <Bookmark className="h-3.5 w-3.5 text-[#D71921]" />
                  <span>Presets:</span>
                </span>
                {[...BUILT_IN_PRESETS, ...customPresets].map((preset) => (
                  <div key={preset.id} className="inline-flex items-center">
                    <button
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => handleApplyPreset(preset)}
                      className={`border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-800 transition-colors hover:border-zinc-400 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 ${
                        preset.builtIn ? 'rounded-md' : 'rounded-l-md border-r-0'
                      }`}
                    >
                      {preset.name}
                    </button>
                    {!preset.builtIn && (
                      <button
                        type="button"
                        aria-label={`Delete preset ${preset.name}`}
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                        className="rounded-r-md border border-zinc-200 bg-zinc-50 px-1.5 py-1 text-zinc-500 hover:bg-red-50 hover:text-[#D71921] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {isSavingPreset ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveCurrentPreset();
                        if (e.key === 'Escape') setIsSavingPreset(false);
                      }}
                      placeholder="Preset name..."
                      aria-label="New preset name"
                      autoFocus
                      className="w-36 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCurrentPreset}
                      className="rounded-md bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#D71921] dark:bg-white dark:text-zinc-950 dark:hover:bg-[#D71921] dark:hover:text-white whitespace-nowrap shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsSavingPreset(false)}
                      className="rounded-md px-1.5 py-1 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsSavingPreset(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Save Current</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Stage: Preview & Live Countdown Strip */}
            <div className="space-y-4 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="min-w-0">
                  <h1 className="truncate text-base font-semibold text-zinc-950 dark:text-white">
                    {selectedUpload.originalName}
                  </h1>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono-tabular text-xs text-zinc-600 dark:text-zinc-400">
                    <span>{selectedUpload.format.toUpperCase()}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedUpload.width} × {selectedUpload.height} px
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(selectedUpload.sizeBytes)}</span>
                    {!selectedUpload.deleted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => void handleInspectMetadata()}
                          className="inline-flex items-center gap-1 font-sans text-xs font-medium text-zinc-700 underline decoration-zinc-400 underline-offset-2 hover:text-[#D71921] dark:text-zinc-300 dark:hover:text-[#ff4d55] whitespace-nowrap shrink-0"
                        >
                          <FileSearch className="h-3 w-3" />
                          <span>Inspect EXIF</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                  {(
                    [
                      { id: 'side-by-side', label: 'Side by Side' },
                      { id: 'split', label: 'Split Slider' },
                      { id: 'result', label: 'Result Only' },
                      { id: 'crop', label: 'Crop' },
                      { id: 'redact', label: 'Privacy Brush' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewMode(tab.id)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        previewMode === tab.id
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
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
                cropRect={cropRect}
                onCropChange={setCropRect}
                onApplyCrop={handleApplyCrop}
                privacyStrokes={privacyStrokes}
                onPrivacyStrokesChange={setPrivacyStrokes}
                onApplyPrivacy={handleApplyPrivacy}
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
                  accent="red"
                  hasResult={Boolean(activeResult)}
                  onDeleteNow={
                    activeResult ? () => void handleDeleteResultNow(activeResult.id) : undefined
                  }
                />
              </div>
            </div>

            {/* Right Control Rail */}
            <aside className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 lg:col-span-4">
              <div className="flex items-center justify-between border-b border-zinc-200 pb-3.5 dark:border-zinc-800">
                <h2 className="font-doto text-base font-bold text-zinc-950 dark:text-white">
                  Studio Controls
                </h2>
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="text-xs font-semibold text-[#D71921] hover:underline whitespace-nowrap shrink-0"
                >
                  + Add Pictures
                </button>
              </div>

              {/* Control Section Tabs */}
              <div className="mt-3.5 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                {(
                  [
                    { id: 'dimensions', label: 'Scale / Size' },
                    { id: 'transform', label: 'Edit / Tone' },
                    { id: 'export', label: 'Compress' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setControlTab(t.id)}
                    className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      controlTab === t.id
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: Resize & Upscale */}
              {controlTab === 'dimensions' && (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900">
                    <button
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => handleSelectScaleMode('resize')}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        scaleMode === 'resize'
                          ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      Resize
                    </button>
                    <button
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => handleSelectScaleMode('upscale')}
                      className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        scaleMode === 'upscale'
                          ? 'bg-[#D71921] text-white'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Upscale</span>
                    </button>
                  </div>

                  {scaleMode === 'upscale' ? (
                    <div className="space-y-3.5">
                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                            Upscale Multiplier
                          </span>
                          <span className="font-mono-tabular text-zinc-600 dark:text-zinc-400">
                            {targetWidth} × {targetHeight} px
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-4 gap-1.5">
                          {UPSCALE_MULTIPLIERS.map((mult) => (
                            <button
                              key={mult}
                              type="button"
                              disabled={selectedUpload.deleted}
                              onClick={() => applyUpscaleMultiplier(mult)}
                              className={`rounded-lg border py-2 font-mono-tabular text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                upscaleFactor === mult
                                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                              }`}
                            >
                              {mult}×
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="sharpen-slider"
                            className="text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                          >
                            Detail Sharpening
                          </label>
                          <span className="font-mono-tabular text-xs font-semibold text-[#D71921]">
                            {sharpen}%
                          </span>
                        </div>
                        <input
                          id="sharpen-slider"
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={sharpen}
                          disabled={selectedUpload.deleted}
                          onChange={(e) => setSharpen(Number(e.target.value))}
                          className="studio-slider mt-2 w-full"
                        />
                        <div className="mt-2 grid grid-cols-4 gap-1">
                          {[
                            { label: 'Off', val: 0 },
                            { label: 'Natural', val: 35 },
                            { label: 'Crisp', val: 65 },
                            { label: 'Max', val: 95 },
                          ].map((s) => (
                            <button
                              key={s.label}
                              type="button"
                              disabled={selectedUpload.deleted}
                              onClick={() => setSharpen(s.val)}
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                sharpen === s.val
                                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                                  : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                              }`}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                          Dimensions (px)
                        </label>
                        <button
                          type="button"
                          onClick={() => setLockAspect((prev) => !prev)}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            lockAspect
                              ? 'bg-zinc-100 text-zinc-950 dark:bg-zinc-800 dark:text-white'
                              : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {lockAspect ? <Link2 className="h-3.5 w-3.5" /> : <Unlink2 className="h-3.5 w-3.5" />}
                          <span>{lockAspect ? 'Locked' : 'Unlocked'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="width-input"
                            className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                          >
                            Width
                          </label>
                          <input
                            id="width-input"
                            type="number"
                            min={16}
                            max={MAX_OUTPUT_DIMENSION}
                            value={targetWidth}
                            disabled={selectedUpload.deleted}
                            onChange={(e) => handleWidthChange(e.target.value)}
                            className="font-mono-tabular mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white dark:disabled:bg-zinc-950"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="height-input"
                            className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
                          >
                            Height
                          </label>
                          <input
                            id="height-input"
                            type="number"
                            min={16}
                            max={MAX_OUTPUT_DIMENSION}
                            value={targetHeight}
                            disabled={selectedUpload.deleted}
                            onChange={(e) => handleHeightChange(e.target.value)}
                            className="font-mono-tabular mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white dark:disabled:bg-zinc-950"
                          />
                        </div>
                      </div>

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
                            className="rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white whitespace-nowrap shrink-0"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div>
                        <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Resize Behavior
                        </span>
                        <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                          {FIT_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={selectedUpload.deleted}
                              onClick={() => setFitMode(opt.value)}
                              className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                fitMode === opt.value
                                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-zinc-700 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={withoutEnlargement}
                          disabled={selectedUpload.deleted}
                          onChange={(e) => setWithoutEnlargement(e.target.checked)}
                          className="h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950 dark:border-zinc-700 dark:bg-zinc-900"
                        />
                        <span>Prevent upscaling beyond original size</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Transform & Tone */}
              {controlTab === 'transform' && (
                <div className="mt-4 space-y-4">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        Orientation &amp; Flip
                      </span>
                      <span className="font-mono-tabular text-[11px] text-zinc-500 dark:text-zinc-400">
                        {rotation}°
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        disabled={selectedUpload.deleted}
                        onClick={() => handleRotate(-90)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                        title="Rotate 90° Left"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>-90°</span>
                      </button>
                      <button
                        type="button"
                        disabled={selectedUpload.deleted}
                        onClick={() => handleRotate(90)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                        title="Rotate 90° Right"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        <span>+90°</span>
                      </button>
                      <button
                        type="button"
                        disabled={selectedUpload.deleted}
                        onClick={() => setFlipH((prev) => !prev)}
                        className={`inline-flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                          flipH
                            ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
                        }`}
                        title="Flip Horizontally"
                      >
                        <FlipHorizontal2 className="h-3.5 w-3.5" />
                        <span>Flip H</span>
                      </button>
                      <button
                        type="button"
                        disabled={selectedUpload.deleted}
                        onClick={() => setFlipV((prev) => !prev)}
                        className={`inline-flex items-center justify-center gap-1 rounded-lg border py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                          flipV
                            ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
                        }`}
                        title="Flip Vertically"
                      >
                        <FlipVertical2 className="h-3.5 w-3.5" />
                        <span>Flip V</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        Tone Adjustments
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setBrightness(100);
                          setContrast(100);
                          setSaturation(100);
                          setGrayscale(false);
                        }}
                        className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                      >
                        Reset Tone
                      </button>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-700 dark:text-zinc-300">Brightness</span>
                        <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">{brightness}%</span>
                      </div>
                      <input
                        type="range"
                        min={60}
                        max={140}
                        value={brightness}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                        className="studio-slider mt-1.5 w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-700 dark:text-zinc-300">Contrast</span>
                        <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">{contrast}%</span>
                      </div>
                      <input
                        type="range"
                        min={60}
                        max={140}
                        value={contrast}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setContrast(Number(e.target.value))}
                        className="studio-slider mt-1.5 w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-700 dark:text-zinc-300">Saturation</span>
                        <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">{saturation}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={180}
                        value={saturation}
                        disabled={selectedUpload.deleted || grayscale}
                        onChange={(e) => setSaturation(Number(e.target.value))}
                        className="studio-slider mt-1.5 w-full disabled:opacity-40"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={grayscale}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setGrayscale(e.target.checked)}
                        className="h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950 dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <span>Monochrome (Black &amp; White)</span>
                    </label>
                  </div>

                  {/* Background Removal & Solid Fill */}
                  <div className="space-y-3 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
                    <span className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Background Cutout &amp; Fill
                    </span>

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={backgroundConfig.removeEdgeBackground}
                        disabled={selectedUpload.deleted}
                        onChange={(e) =>
                          setBackgroundConfig((prev) => ({
                            ...prev,
                            removeEdgeBackground: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950 dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <span>Remove solid edge background</span>
                    </label>

                    {backgroundConfig.removeEdgeBackground && (
                      <div>
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-700 dark:text-zinc-300">Edge Tolerance</span>
                          <span className="font-mono-tabular text-zinc-900 dark:text-zinc-100">
                            {backgroundConfig.tolerance}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={80}
                          value={backgroundConfig.tolerance}
                          disabled={selectedUpload.deleted}
                          onChange={(e) =>
                            setBackgroundConfig((prev) => ({
                              ...prev,
                              tolerance: Number(e.target.value),
                            }))
                          }
                          className="studio-slider mt-1.5 w-full"
                        />
                      </div>
                    )}

                    <div>
                      <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Backdrop Fill
                      </span>
                      <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                        {(
                          [
                            { id: 'transparent', label: 'Alpha' },
                            { id: 'white', label: 'White' },
                            { id: 'black', label: 'Black' },
                            { id: 'custom', label: 'Color' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={selectedUpload.deleted}
                            onClick={() =>
                              setBackgroundConfig((prev) => ({ ...prev, fillMode: opt.id }))
                            }
                            className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                              backgroundConfig.fillMode === opt.id
                                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {backgroundConfig.fillMode === 'custom' && (
                        <div className="mt-2 flex items-center gap-2">
                          <input
                            type="color"
                            value={backgroundConfig.customColor}
                            onChange={(e) =>
                              setBackgroundConfig((prev) => ({
                                ...prev,
                                customColor: e.target.value,
                              }))
                            }
                            aria-label="Custom background fill color"
                            className="h-7 w-10 cursor-pointer rounded border border-zinc-300 bg-transparent p-0.5 dark:border-zinc-700"
                          />
                          <span className="font-mono-tabular text-xs text-zinc-600 dark:text-zinc-400">
                            {backgroundConfig.customColor.toUpperCase()}
                          </span>
                        </div>
                      )}
                      {backgroundConfig.removeEdgeBackground &&
                        backgroundConfig.fillMode === 'transparent' &&
                        outputFormat === 'jpeg' && (
                          <button
                            type="button"
                            onClick={() => setOutputFormat('png')}
                            className="mt-1.5 text-[11px] font-medium text-[#D71921] hover:underline"
                          >
                            JPEG omits transparency — click to switch to PNG
                          </button>
                        )}
                    </div>
                  </div>

                  {/* Text Watermark */}
                  <div className="space-y-3 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      <input
                        type="checkbox"
                        checked={watermarkConfig.enabled}
                        disabled={selectedUpload.deleted}
                        onChange={(e) =>
                          setWatermarkConfig((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950 dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <span>Text Watermark</span>
                    </label>

                    {watermarkConfig.enabled && (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={watermarkConfig.text}
                          disabled={selectedUpload.deleted}
                          onChange={(e) =>
                            setWatermarkConfig((prev) => ({ ...prev, text: e.target.value }))
                          }
                          placeholder="Watermark text..."
                          aria-label="Watermark text"
                          className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-950 focus:border-zinc-950 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
                        />

                        <div className="grid grid-cols-5 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                          {(
                            [
                              { id: 'top-left', label: 'TL' },
                              { id: 'top-right', label: 'TR' },
                              { id: 'center', label: 'Center' },
                              { id: 'bottom-left', label: 'BL' },
                              { id: 'bottom-right', label: 'BR' },
                            ] as Array<{ id: WatermarkPosition; label: string }>
                          ).map((pos) => (
                            <button
                              key={pos.id}
                              type="button"
                              onClick={() =>
                                setWatermarkConfig((prev) => ({ ...prev, position: pos.id }))
                              }
                              className={`rounded-md py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                watermarkConfig.position === pos.id
                                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                              }`}
                            >
                              {pos.label}
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
                          {(['white', 'black', 'red'] as const).map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() =>
                                setWatermarkConfig((prev) => ({ ...prev, color: c }))
                              }
                              className={`rounded-md py-1 text-[11px] font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                                watermarkConfig.color === c
                                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                              }`}
                            >
                              {c}
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="flex justify-between text-[11px] text-zinc-600 dark:text-zinc-400">
                              <span>Opacity</span>
                              <span className="font-mono-tabular">{watermarkConfig.opacity}%</span>
                            </div>
                            <input
                              type="range"
                              min={15}
                              max={100}
                              value={watermarkConfig.opacity}
                              onChange={(e) =>
                                setWatermarkConfig((prev) => ({
                                  ...prev,
                                  opacity: Number(e.target.value),
                                }))
                              }
                              className="studio-slider mt-1 w-full"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[11px] text-zinc-600 dark:text-zinc-400">
                              <span>Size</span>
                              <span className="font-mono-tabular">{watermarkConfig.sizePercent}%</span>
                            </div>
                            <input
                              type="range"
                              min={2}
                              max={12}
                              value={watermarkConfig.sizePercent}
                              onChange={(e) =>
                                setWatermarkConfig((prev) => ({
                                  ...prev,
                                  sizePercent: Number(e.target.value),
                                }))
                              }
                              className="studio-slider mt-1 w-full"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: Compress & Export */}
              {controlTab === 'export' && (
                <div className="mt-4 space-y-4">
                  <div>
                    <span className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Output Format
                    </span>
                    <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900">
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
                                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                            } disabled:opacity-40`}
                          >
                            {fmt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {compressionMode === 'quality' && outputFormat !== 'png' && (
                    <div>
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="quality-slider"
                          className="text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                        >
                          Compression Quality
                        </label>
                        <span className="font-mono-tabular text-xs font-semibold text-[#D71921]">
                          {quality}%
                        </span>
                      </div>
                      <input
                        id="quality-slider"
                        type="range"
                        min={10}
                        max={100}
                        step={1}
                        value={quality}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setQuality(Number(e.target.value))}
                        className="studio-slider mt-2 w-full"
                      />
                      <div className="mt-1 flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span>Smaller file</span>
                        <span>Higher fidelity</span>
                      </div>
                    </div>
                  )}

                  {outputFormat === 'png' && compressionMode === 'quality' && (
                    <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                      PNG uses lossless compression. Enable Exact Photo Size below or switch to WebP/JPEG for quality control.
                    </p>
                  )}

                  <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    Camera EXIF and GPS metadata are automatically stripped during export.
                  </p>
                </div>
              )}

              {/* Always-Visible Desired Photo File Size Control */}
              <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="target-size-toggle"
                    className="text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                  >
                    Desired Photo Size
                  </label>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900">
                    <button
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => setCompressionMode('quality')}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        compressionMode === 'quality'
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      Auto
                    </button>
                    <button
                      id="target-size-toggle"
                      type="button"
                      disabled={selectedUpload.deleted}
                      onClick={() => setCompressionMode('target-kb')}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        compressionMode === 'target-kb'
                          ? 'bg-[#D71921] text-white'
                          : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      Exact Size
                    </button>
                  </div>
                </div>

                {compressionMode === 'target-kb' ? (
                  <div className="mt-3 space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        id="target-size-input"
                        type="number"
                        min={targetSizeUnit === 'MB' ? 0.05 : 10}
                        max={targetSizeUnit === 'MB' ? 50 : 50000}
                        step={targetSizeUnit === 'MB' ? 0.1 : 10}
                        value={targetSizeValue}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setTargetSizeValue(e.target.value)}
                        placeholder={targetSizeUnit === 'MB' ? '1.5' : '250'}
                        aria-label="Target photo size"
                        className="font-mono-tabular min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-950 focus:border-zinc-950 focus:outline-none disabled:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-white dark:focus:border-white"
                      />
                      <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-900 shrink-0">
                        {(['KB', 'MB'] as const).map((unit) => (
                          <button
                            key={unit}
                            type="button"
                            disabled={selectedUpload.deleted}
                            onClick={() => {
                              if (unit === targetSizeUnit) return;
                              const num = Number(targetSizeValue);
                              if (Number.isFinite(num) && num > 0) {
                                if (unit === 'MB') {
                                  setTargetSizeValue(String(Math.max(0.1, Number((num / 1024).toFixed(2)))));
                                } else {
                                  setTargetSizeValue(String(Math.max(10, Math.round(num * 1024))));
                                }
                              }
                              setTargetSizeUnit(unit);
                            }}
                            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                              targetSizeUnit === unit
                                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
                            }`}
                          >
                            {unit}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { label: '50 KB', val: '50', unit: 'KB' },
                          { label: '100 KB', val: '100', unit: 'KB' },
                          { label: '250 KB', val: '250', unit: 'KB' },
                          { label: '500 KB', val: '500', unit: 'KB' },
                          { label: '1 MB', val: '1', unit: 'MB' },
                          { label: '2 MB', val: '2', unit: 'MB' },
                        ] as const
                      ).map((preset) => {
                        const isActive =
                          targetSizeValue === preset.val && targetSizeUnit === preset.unit;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            disabled={selectedUpload.deleted}
                            onClick={() => {
                              setTargetSizeValue(preset.val);
                              setTargetSizeUnit(preset.unit);
                            }}
                            className={`rounded-md border px-2 py-1 font-mono-tabular text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                              isActive
                                ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                                : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                      <input
                        type="checkbox"
                        checked={autoScaleToTarget}
                        disabled={selectedUpload.deleted}
                        onChange={(e) => setAutoScaleToTarget(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-950 dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <span>Auto-shrink dimensions if needed to fit size</span>
                    </label>
                  </div>
                ) : (
                  <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Switch to <span className="font-medium text-zinc-700 dark:text-zinc-300">Exact Size</span> to enter a target KB or MB file size.
                  </p>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-6 space-y-2.5 border-t border-zinc-200 pt-5 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={handleApplyProcess}
                  disabled={isProcessing || selectedUpload.deleted}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                >
                  {isProcessing && <Loader2 className="h-4 w-4 animate-spin text-[#D71921]" />}
                  <span>
                    {selectedUpload.deleted
                      ? 'Original Deleted (Upload Again)'
                      : isProcessing
                        ? 'Processing...'
                        : 'Apply Studio Changes'}
                  </span>
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyResult()}
                    disabled={!activeResult || activeResult.deleted || isProcessing}
                    title="Copy processed image to clipboard"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
                  >
                    {copiedFeedback ? (
                      <Check className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    <span>{copiedFeedback ? 'Copied' : 'Copy'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => activeResult && void handleDownloadResult(activeResult)}
                    disabled={!activeResult || activeResult.deleted || isDownloading || isProcessing}
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#D71921] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#b8141b] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isDownloading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {activeResult?.deleted
                        ? 'Deleted After 5:00'
                        : isDownloading
                          ? 'Preparing...'
                          : 'Download Result'}
                    </span>
                  </button>
                </div>

                {activeResult && !activeResult.deleted && (
                  <div className="pt-1 text-center text-xs text-zinc-600 dark:text-zinc-400">
                    <span className="font-mono-tabular font-medium text-zinc-900 dark:text-zinc-100">
                      {formatBytes(selectedUpload.sizeBytes)} → {formatBytes(activeResult.sizeBytes)}
                    </span>
                    {savingsPercent !== null && savingsPercent > 0 ? (
                      <span className="ml-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                        ({savingsPercent}% saved)
                      </span>
                    ) : null}
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Download triggers 3:00 source &amp; 5:00 result deletion.
                    </p>
                  </div>
                )}
              </div>
            </aside>
            </div>
          </section>
        )}

        {/* Session Vault Table */}
        <RetentionVault
          uploads={uploads}
          results={results}
          nowMs={nowMs}
          selectedUploadId={selectedUpload?.id ?? null}
          isBatchProcessing={isBatchProcessing}
          onSelectUpload={handleSelectUpload}
          onDownloadResult={(res) => void handleDownloadResult(res)}
          onDownloadAllReady={() => void handleDownloadAllReady()}
          onDownloadZip={() => void handleDownloadZip()}
          onApplySettingsToAll={() => void handleApplySettingsToAll()}
          onDeleteUploadNow={(id) => void handleDeleteUploadNow(id)}
          onDeleteResultNow={(id) => void handleDeleteResultNow(id)}
          onClearDeleted={() => void handleClearDeleted()}
        />

        {/* Retention Policy Explanation Strip */}
        <section id="policy" className="mt-12 border-t border-zinc-200 pt-8 dark:border-zinc-800">
          <h2 className="font-doto text-xl font-bold tracking-tight text-zinc-950 dark:text-white">
            Timed Automatic Deletion Policy
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="font-mono-tabular text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                01. STUDIO ENGINE
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">
                Upscale, Resize &amp; Compress
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Process images directly in your browser with progressive 2×–4× upscaling, edge sharpening, tone edits, and target-KB compression.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="font-mono-tabular text-xs font-semibold text-amber-700 dark:text-amber-400">
                02. 3:00 SOURCE PURGE
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">
                Uploaded Picture Deletes at 03:00
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                The moment you download a processed result, a 3-minute timer starts and permanently purges the uploaded original file.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="font-mono-tabular text-xs font-semibold text-[#D71921] dark:text-[#ff4d55]">
                03. 5:00 RESULT PURGE
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">
                Result Picture Deletes at 05:00
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Your exported picture stays available for 5 minutes after download, then automatically purges from temporary browser storage.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Clean Studio Footer */}
      <footer className="mt-12 border-t border-zinc-200 bg-white dark:border-zinc-900 dark:bg-zinc-950">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center justify-between gap-3 px-6 py-6 text-xs text-zinc-600 dark:text-zinc-400 sm:flex-row">
          <div className="flex items-center gap-3">
            <span className="font-doto text-sm font-bold text-zinc-950 dark:text-white">
              CLEARFRAME
            </span>
            <span aria-hidden="true">·</span>
            <span>Ephemeral Image Studio</span>
          </div>
          <p className="font-doto text-xs font-semibold tracking-wide text-zinc-900 dark:text-zinc-100">
            Developed by NAAVE SOLUTIONS 2026
          </p>
        </div>
      </footer>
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
  accent: 'amber' | 'red';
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
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{policyLabel}</p>
        </div>

        {!deleted && hasResult && onDeleteNow && (
          <button
            type="button"
            onClick={onDeleteNow}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-[#D71921] dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3 w-3" />
            <span>Delete Now</span>
          </button>
        )}
      </div>

      <div className="mt-3">
        {deleted ? (
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              {deletionReason === 'manual' ? 'Deleted manually' : 'Automatically deleted'}
            </span>
            {deletedAt ? (
              <span className="font-mono-tabular text-zinc-500 dark:text-zinc-400">
                {formatTimeClock(deletedAt)}
              </span>
            ) : null}
          </div>
        ) : !hasResult ? (
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            Process image to generate output file.
          </div>
        ) : remainingMs !== null ? (
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                <Clock className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>Time remaining</span>
              </span>
              <span
                className={`font-doto text-base font-bold ${
                  accent === 'amber'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-[#D71921] dark:text-[#ff4d55]'
                }`}
              >
                {formatCountdown(remainingMs)}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
              <div
                className={`h-full transition-[width] duration-200 ${
                  accent === 'amber' ? 'bg-amber-500' : 'bg-[#D71921]'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Waiting for download to start countdown
          </div>
        )}
      </div>
    </div>
  );
}
