export type OutputFormat = 'webp' | 'jpeg' | 'png' | 'avif';
export type ResizeFit = 'inside' | 'cover' | 'fill';
export type RotationDegrees = 0 | 90 | 180 | 270;

export interface UploadRecord {
  id: string;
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
