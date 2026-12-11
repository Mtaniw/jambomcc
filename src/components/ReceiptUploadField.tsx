import React, { useRef, useState } from 'react';
import { Upload, FileText, Image as ImageIcon, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  PreparedReceipt,
  validateAndPrepareReceipt,
  downloadReceiptFromFirestore,
  formatBytes,
} from '../lib/receiptStorage';
import { LiquidPillLoader } from './LiquidPillLoader';
import { DownloadProgressButton, LiquidProgressBar } from './MicroMotions';

interface ReceiptUploadFieldProps {
  label?: string;
  pendingReceipt: PreparedReceipt | null;
  onSelectReceipt: (prepared: PreparedReceipt | null) => void;
  existingReceipt?: {
    receiptFileId?: string;
    receiptFileName?: string;
    receiptFileType?: string;
    receiptFileSize?: number;
  } | null;
  removeExisting: boolean;
  onToggleRemoveExisting: (remove: boolean) => void;
}

export function ReceiptUploadField({
  label = 'Upload Receipt (PDF / Image - Optional)',
  pendingReceipt,
  onSelectReceipt,
  existingReceipt,
  removeExisting,
  onToggleRemoveExisting,
}: ReceiptUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const hasSavedReceipt = !!(existingReceipt?.receiptFileId && !removeExisting && !pendingReceipt);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPreparing(true);
    setUploadProgress(24);
    const ticker = window.setInterval(() => {
      setUploadProgress((p) => (p < 88 ? p + 18 : p));
    }, 120);
    try {
      const prepared = await validateAndPrepareReceipt(file);
      window.clearInterval(ticker);
      setUploadProgress(100);
      onSelectReceipt(prepared);
      onToggleRemoveExisting(false);
    } catch (err: any) {
      window.clearInterval(ticker);
      setUploadProgress(0);
      setError(err?.message || 'Could not process selected file.');
    } finally {
      setPreparing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDownloadExisting = async () => {
    if (!existingReceipt?.receiptFileId) return;
    setError(null);
    try {
      await downloadReceiptFromFirestore(
        existingReceipt.receiptFileId,
        existingReceipt.receiptFileName
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to download receipt.');
    }
  };

  const isPdf = (mime?: string, name?: string) =>
    mime === 'application/pdf' || (name || '').toLowerCase().endsWith('.pdf');

  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold text-on-surface-variant block">
        {label}
      </label>

      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/*,.pdf,.png,.jpg,.jpeg,.webp"
        onChange={handleFileChange}
        className="hidden"
      />

      {pendingReceipt ? (
        <div className="space-y-2 bg-neutral-50 border border-neutral-200 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 animate-micro-pop">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="p-2 rounded-lg bg-white border border-neutral-200 text-primary shrink-0">
                {isPdf(pendingReceipt.mimeType, pendingReceipt.fileName) ? (
                  <FileText size={18} />
                ) : (
                  <ImageIcon size={18} />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-on-surface truncate">{pendingReceipt.fileName}</p>
                <p className="text-[11px] text-emerald-700 font-semibold tabular-nums inline-flex items-center gap-1">
                  <CheckCircle2 size={12} className="animate-check-draw" />
                  Ready · {formatBytes(pendingReceipt.size)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors"
              >
                Change
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectReceipt(null);
                  setUploadProgress(0);
                }}
                className="p-1.5 text-error hover:bg-red-50 rounded-lg transition-colors"
                title="Remove selected file"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
          <LiquidProgressBar progress={100} status="done" compact />
        </div>
      ) : hasSavedReceipt ? (
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 bg-green-50 border border-green-200 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-green-100 text-green-700 shrink-0">
              {isPdf(existingReceipt?.receiptFileType, existingReceipt?.receiptFileName) ? (
                <FileText size={18} />
              ) : (
                <ImageIcon size={18} />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-on-surface truncate">
                {existingReceipt?.receiptFileName || 'Attached Receipt'}
              </p>
              <p className="text-[11px] text-green-700 font-semibold tabular-nums">
                Saved Receipt {existingReceipt?.receiptFileSize ? `· ${formatBytes(existingReceipt.receiptFileSize)}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto flex-wrap">
            <DownloadProgressButton
              onDownload={handleDownloadExisting}
              label="Download"
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-green-300 text-green-700 rounded-lg hover:bg-green-100 transition-colors"
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => onToggleRemoveExisting(true)}
              className="p-1.5 text-error hover:bg-red-50 rounded-lg transition-colors"
              title="Remove attached receipt"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={preparing}
          className="w-full flex flex-col items-center justify-center gap-2 bg-white hover:bg-neutral-50 border border-dashed border-neutral-300 rounded-xl px-4 py-3 text-xs font-semibold text-on-surface-variant transition-colors cursor-pointer disabled:opacity-70"
        >
          {preparing ? (
            <div className="w-full space-y-2">
              <LiquidPillLoader inline size="sm" label="Preparing receipt..." />
              <LiquidProgressBar progress={uploadProgress} compact />
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2.5">
              <Upload size={16} className="text-primary" />
              <span>
                {removeExisting
                  ? 'Receipt marked for removal — Click to upload replacement (PDF or Image)'
                  : 'Click to attach receipt file (PDF, JPG, PNG — Optional)'}
              </span>
            </div>
          )}
        </button>
      )}

      {error && (
        <div className="flex items-center gap-1.5 text-xs text-error font-medium px-1 animate-error-shake">
          <AlertCircle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
