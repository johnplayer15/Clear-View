export type OutputFormat = 'webp' | 'jpeg' | 'png' | 'avif';
export type ResizeFit = 'inside' | 'cover' | 'fill';
export type RotationDegrees = 0 | 90 | 180 | 270;
export type SizeUnit = 'KB' | 'MB';
export type CompressionMode = 'quality' | 'target-kb';
export type ScaleMode = 'resize' | 'upscale';

export interface CropRect {
  /** Normalized [0..1] coordinates relative to the oriented source */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PrivacyBrushStroke {
  mode: 'pixelate' | 'blur';
  /** Brush diameter as a fraction of image min(width, height), e.g., 0.06 */
  radiusRatio: number;
  points: Array<{ x: number; y: number }>; // normalized [0..1]
}

export type WatermarkPosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'center';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  opacity: number; // 10 - 100
  sizePercent: number; // 2 - 12 (% of min dimension)
  color: 'white' | 'black' | 'red';
}

export interface BackgroundConfig {
  removeEdgeBackground: boolean;
  tolerance: number; // 5 - 80
  fillMode: 'transparent' | 'white' | 'black' | 'custom';
  customColor: string;
}

export interface ExtractedMetadata {
  hasSensitiveTags: boolean;
  tags: Array<{ label: string; value: string; category: 'camera' | 'capture' | 'location' | 'file' }>;
}

export interface StudioPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  scaleMode: ScaleMode;
  width: number | null;
  height: number | null;
  fitMode: ResizeFit;
  withoutEnlargement: boolean;
  upscaleFactor: number;
  sharpen: number;
  outputFormat: OutputFormat;
  compressionMode: CompressionMode;
  quality: number;
  targetSizeValue: string;
  targetSizeUnit: SizeUnit;
  autoScaleToTarget: boolean;
  grayscale: boolean;
}

export interface UploadRecord {
  id: string;
  ownerUser?: string;
  sessionId?: string;
  originalName: string;
  format: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  uploadedAt: number;
  abandonedAt: number;
  downloadTriggeredAt: number | null;
  deleteAt: number | null;
  deleted: boolean;
  deletedAt: number | null;
  deletionReason: 'downloaded-3m' | 'manual' | 'abandoned' | null;
  blob: Blob | null;
}

export interface ResultRecord {
  id: string;
  uploadId: string;
  ownerUser?: string;
  sessionId?: string;
  downloadFilename: string;
  format: OutputFormat;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  quality: number;
  fit: ResizeFit;
  sharpen: number;
  rotation: RotationDegrees;
  createdAt: number;
  abandonedAt: number;
  downloadedAt: number | null;
  downloadCount: number;
  deleteAt: number | null;
  deleted: boolean;
  deletedAt: number | null;
  deletionReason: 'downloaded-5m' | 'manual' | 'superseded' | 'abandoned' | null;
  blob: Blob | null;
}

export interface UploadItem extends Omit<UploadRecord, 'blob'> {
  previewUrl: string | null;
}

export interface ResultItem extends Omit<ResultRecord, 'blob'> {
  previewUrl: string | null;
  hasBlob: boolean;
}
