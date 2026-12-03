import { ShieldCheck, X } from 'lucide-react';
import type { ExtractedMetadata } from '../types.ts';

interface MetadataModalProps {
  filename: string;
  metadata: ExtractedMetadata;
  onClose: () => void;
}

export function MetadataModal({ filename, metadata, onClose }: MetadataModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-3.5 dark:border-zinc-800">
          <div className="min-w-0">
            <h2 className="font-doto text-base font-bold text-zinc-950 dark:text-white">
              Metadata Inspector
            </h2>
            <p className="mt-0.5 truncate font-mono-tabular text-xs text-zinc-500 dark:text-zinc-400">
              {filename}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close metadata inspector"
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            {metadata.hasSensitiveTags
              ? 'Camera, capture, or GPS location tags were detected in this original upload. All EXIF and location metadata are automatically stripped in your exported result.'
              : 'No GPS or camera EXIF tags were detected in this file. Exported outputs are re-encoded cleanly without hidden metadata.'}
          </span>
        </div>

        <div className="mt-4 max-h-72 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="w-full border-collapse text-left text-xs">
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {metadata.tags.map((tag, idx) => (
                <tr key={`${tag.label}-${idx}`} className="bg-white dark:bg-zinc-950">
                  <td className="px-3.5 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                    {tag.label}
                  </td>
                  <td
                    className={`px-3.5 py-2.5 text-right font-mono-tabular ${
                      tag.category === 'location'
                        ? 'font-semibold text-[#D71921] dark:text-[#ff4d55]'
                        : 'text-zinc-950 dark:text-zinc-100'
                    }`}
                  >
                    {tag.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-zinc-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#D71921] dark:bg-white dark:text-zinc-950 dark:hover:bg-[#D71921] dark:hover:text-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
