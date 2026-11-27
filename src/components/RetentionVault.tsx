import { Download, Eye, Trash2 } from 'lucide-react';
import type { ResultItem, UploadItem } from '../types.ts';
import { calcSavingsPercent, formatBytes, formatCountdown, formatTimeClock } from '../utils/format.ts';

interface RetentionVaultProps {
  uploads: UploadItem[];
  results: ResultItem[];
  nowMs: number;
  selectedUploadId: string | null;
  onSelectUpload: (uploadId: string) => void;
  onDownloadResult: (result: ResultItem) => void;
  onDownloadAllReady: () => void;
  onDeleteUploadNow: (uploadId: string) => void;
  onDeleteResultNow: (resultId: string) => void;
  onClearDeleted: () => void;
}

export function RetentionVault({
  uploads,
  results,
  nowMs,
  selectedUploadId,
  onSelectUpload,
  onDownloadResult,
  onDownloadAllReady,
  onDeleteUploadNow,
  onDeleteResultNow,
  onClearDeleted,
}: RetentionVaultProps) {
  const hasDeleted = uploads.some((u) => u.deleted) || results.some((r) => r.deleted);
  const downloadableCount = results.filter((r) => !r.deleted && r.hasBlob).length;

  return (
    <section id="vault" className="mt-12 border-t border-zinc-200 pt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-doto text-xl font-bold tracking-tight text-zinc-950">
            Session Retention Vault
          </h2>
          <p className="mt-0.5 text-sm text-zinc-600">
            Live automatic deletion timers for every uploaded picture and processed result.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {downloadableCount > 1 && (
            <button
              type="button"
              onClick={onDownloadAllReady}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download All ({downloadableCount})</span>
            </button>
          )}

          {hasDeleted && (
            <button
              type="button"
              onClick={onClearDeleted}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Deleted History</span>
            </button>
          )}
        </div>
      </div>

      {uploads.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white px-6 py-10 text-center">
          <p className="text-sm font-semibold text-zinc-900">No pictures in the temporary vault</p>
          <p className="mt-1 text-xs text-zinc-500">
            Upload one or more pictures above to track their 3-minute source purge and 5-minute result purge timers.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50 text-xs font-semibold text-zinc-600">
                <th className="px-4 py-3">Picture</th>
                <th className="px-4 py-3">Dimensions &amp; Size</th>
                <th className="px-4 py-3">Uploaded Source (3:00 TTL)</th>
                <th className="px-4 py-3">Processed Result (5:00 TTL)</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {uploads.map((upload) => {
                const latestResult =
                  results.find((r) => r.uploadId === upload.id && !r.deleted) ??
                  results.find((r) => r.uploadId === upload.id) ??
                  null;

                const isSelected = upload.id === selectedUploadId;
                const savings = latestResult
                  ? calcSavingsPercent(upload.sizeBytes, latestResult.sizeBytes)
                  : null;

                return (
                  <tr
                    key={upload.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                    }`}
                  >
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col">
                        <span className="max-w-[210px] truncate font-medium text-zinc-950">
                          {upload.originalName}
                        </span>
                        <span className="mt-0.5 text-xs text-zinc-500">
                          {upload.format.toUpperCase()}
                          {latestResult ? ` → ${latestResult.format.toUpperCase()}` : ''}
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 font-mono-tabular text-xs text-zinc-700">
                      <div>
                        {upload.width}×{upload.height} · {formatBytes(upload.sizeBytes)}
                      </div>
                      {latestResult && (
                        <div className="mt-0.5 text-zinc-600">
                          → {latestResult.width}×{latestResult.height} ·{' '}
                          {formatBytes(latestResult.sizeBytes)}
                          {savings !== null && savings > 0 ? (
                            <span className="ml-1 font-semibold text-emerald-700">
                              (-{savings}%)
                            </span>
                          ) : null}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 text-xs">
                      <UploadTimerCell upload={upload} nowMs={nowMs} />
                    </td>

                    <td className="px-4 py-3.5 text-xs">
                      <ResultTimerCell result={latestResult} nowMs={nowMs} />
                    </td>

                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectUpload(upload.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-50 hover:text-zinc-950 whitespace-nowrap shrink-0"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Inspect</span>
                        </button>

                        {latestResult && !latestResult.deleted && (
                          <button
                            type="button"
                            onClick={() => onDownloadResult(latestResult)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#D71921] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#b8141b] whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>
                        )}

                        {(!upload.deleted || (latestResult && !latestResult.deleted)) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!upload.deleted) onDeleteUploadNow(upload.id);
                              if (latestResult && !latestResult.deleted) {
                                onDeleteResultNow(latestResult.id);
                              }
                            }}
                            title="Delete files now"
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Purge</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function UploadTimerCell({ upload, nowMs }: { upload: UploadItem; nowMs: number }) {
  if (upload.deleted) {
    return (
      <div className="text-zinc-500">
        <span className="font-medium text-zinc-700">Deleted</span>
        {upload.deletedAt ? (
          <span className="ml-1.5 font-mono-tabular text-zinc-500">
            at {formatTimeClock(upload.deletedAt)}
          </span>
        ) : null}
        <div className="mt-0.5 text-[11px] text-zinc-500">
          {upload.deletionReason === 'downloaded-3m'
            ? '3:00 post-download purge complete'
            : upload.deletionReason === 'manual'
              ? 'Removed manually'
              : 'Session expired'}
        </div>
      </div>
    );
  }

  if (upload.deleteAt !== null) {
    const remaining = Math.max(0, upload.deleteAt - nowMs);
    return (
      <div>
        <span className="font-doto text-sm font-bold text-amber-700">
          Deletes in {formatCountdown(remaining)}
        </span>
        <div className="mt-0.5 text-[11px] text-zinc-500">3:00 timer active</div>
      </div>
    );
  }

  return (
    <div>
      <span className="font-medium text-zinc-800">Stored until download</span>
      <div className="mt-0.5 text-[11px] text-zinc-500">Starts 3:00 purge on download</div>
    </div>
  );
}

function ResultTimerCell({ result, nowMs }: { result: ResultItem | null; nowMs: number }) {
  if (!result) {
    return <span className="text-zinc-500">Not processed yet</span>;
  }

  if (result.deleted) {
    return (
      <div className="text-zinc-500">
        <span className="font-medium text-zinc-700">Deleted</span>
        {result.deletedAt ? (
          <span className="ml-1.5 font-mono-tabular text-zinc-500">
            at {formatTimeClock(result.deletedAt)}
          </span>
        ) : null}
        <div className="mt-0.5 text-[11px] text-zinc-500">
          {result.deletionReason === 'downloaded-5m'
            ? '5:00 post-download purge complete'
            : result.deletionReason === 'manual'
              ? 'Removed manually'
              : 'Session expired'}
        </div>
      </div>
    );
  }

  if (result.deleteAt !== null) {
    const remaining = Math.max(0, result.deleteAt - nowMs);
    return (
      <div>
        <span className="font-doto text-sm font-bold text-[#D71921]">
          Deletes in {formatCountdown(remaining)}
        </span>
        <div className="mt-0.5 text-[11px] text-zinc-500">
          5:00 timer active · Downloaded {result.downloadCount}×
        </div>
      </div>
    );
  }

  return (
    <div>
      <span className="font-medium text-emerald-700">Ready to download</span>
      <div className="mt-0.5 text-[11px] text-zinc-500">Starts 5:00 purge on download</div>
    </div>
  );
}
