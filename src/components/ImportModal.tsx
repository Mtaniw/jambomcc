import React, { useState, useRef } from 'react';
import { X, Upload, FileText, Check, AlertCircle, Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { cn } from '../lib/utils';
import { LiquidPillLoader } from './LiquidPillLoader';
import { DownloadProgressButton, LiquidProgressBar } from './MicroMotions';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (data: any[]) => Promise<void>;
  title: string;
  templateData: any[];
  templateFileName: string;
  expectedColumns: string[];
}

export function ImportModal({ 
  isOpen, 
  onClose, 
  onImport, 
  title, 
  templateData, 
  templateFileName,
  expectedColumns 
}: ImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<any[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      setError(null);
      
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const bstr = evt.target?.result;
          const wb = XLSX.read(bstr, { type: 'binary' });
          const wsname = wb.SheetNames[0];
          const ws = wb.Sheets[wsname];
          const jsonData = XLSX.utils.sheet_to_json(ws);
          
          if (jsonData.length === 0) {
            setError("The file is empty.");
            return;
          }

          // Validate columns
          const firstRow = jsonData[0] as any;
          const columns = Object.keys(firstRow);
          const missingColumns = expectedColumns.filter(col => !columns.includes(col));
          
          if (missingColumns.length > 0) {
            setError(`Missing required columns: ${missingColumns.join(', ')}`);
            return;
          }

          setData(jsonData);
        } catch (err) {
          setError("Failed to parse file. Please ensure it's a valid Excel or CSV file.");
        }
      };
      reader.readAsBinaryString(selectedFile);
    }
  };

  const handleImport = async () => {
    if (data.length === 0) return;
    setIsProcessing(true);
    setImportProgress(28);
    setError(null);
    const ticker = window.setInterval(() => {
      setImportProgress((p) => (p < 88 ? p + 14 : p));
    }, 180);
    try {
      await onImport(data);
      window.clearInterval(ticker);
      setImportProgress(100);
      setSuccess(true);
      setTimeout(() => {
        onClose();
        setSuccess(false);
        setImportProgress(0);
        setFile(null);
        setData([]);
      }, 1800);
    } catch (err: any) {
      window.clearInterval(ticker);
      setImportProgress(0);
      setError(err.message || "Import failed. Please check your data and try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.writeFile(wb, templateFileName);
  };

  return (
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[3px] flex items-end sm:items-center justify-center p-1.5 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-4 z-[100] overscroll-contain">
      <div className="glass-surface rounded-xl sm:rounded-2xl border border-primary/20 w-full max-w-xl min-w-0 max-h-[92dvh] sm:max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-primary-container flex justify-between items-center gap-2 bg-gradient-to-r from-[#C0171A] to-[#98000b] text-white shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="p-2 bg-white/15 text-white border border-white/20 rounded-lg shrink-0">
              <Upload size={18} />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white break-words">{title}</h2>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/15 rounded-lg text-white/85 hover:text-white transition-colors shrink-0" aria-label="Close modal">
            <X size={20} />
          </button>
        </div>

        <div className="p-3.5 sm:p-8 space-y-4 sm:space-y-6 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-h-0">
          {!success ? (
            <>
              <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="text-primary shrink-0" size={24} />
                  <div className="min-w-0">
                    <p className="text-sm font-bold">Need a template?</p>
                    <p className="text-xs text-on-surface-variant">Download our pre-formatted Excel template.</p>
                  </div>
                </div>
                <DownloadProgressButton
                  onDownload={downloadTemplate}
                  label="Download"
                  className="px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-bold text-primary bg-white hover:bg-neutral-50 shrink-0"
                />
              </div>

              <div 
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "border-2 border-dashed rounded-2xl p-6 sm:p-10 flex flex-col items-center justify-center gap-4 cursor-pointer transition-all bg-white",
                  file ? "border-primary bg-neutral-50" : "border-neutral-300 hover:border-primary hover:bg-neutral-50"
                )}
              >
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleFileChange} 
                  className="hidden" 
                  accept=".xlsx, .xls, .csv"
                />
                <div className={cn(
                  "p-4 rounded-full transition-colors",
                  file ? "bg-primary text-white" : "bg-primary/10 text-primary"
                )}>
                  <Upload size={32} />
                </div>
                <div className="text-center">
                  <p className="font-bold break-all">{file ? file.name : "Click to upload or drag and drop"}</p>
                  <p className="text-xs text-on-surface-variant mt-1">Excel or CSV files only (Max 10MB)</p>
                </div>
              </div>

              {error && (
                <div className="bg-error/10 border border-error/20 text-error p-4 rounded-xl flex items-center gap-3 animate-error-shake">
                  <AlertCircle size={20} className="shrink-0" />
                  <p className="text-sm font-medium">{error}</p>
                </div>
              )}

              {data.length > 0 && !error && (
                <div className="bg-green-50 border border-green-100 text-green-700 p-4 rounded-xl space-y-2 animate-micro-pop">
                  <div className="flex items-center gap-3">
                    <Check size={20} className="shrink-0 animate-check-draw" />
                    <p className="text-sm font-medium">Ready to import {data.length} records</p>
                  </div>
                  {isProcessing && <LiquidProgressBar progress={importProgress} />}
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4">
                <button 
                  onClick={onClose}
                  className="flex-1 py-3 font-bold text-on-surface-variant bg-white border border-neutral-200 hover:bg-neutral-50 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={handleImport}
                  disabled={data.length === 0 || isProcessing || !!error}
                  className="flex-1 py-3 bg-primary text-white rounded-xl font-bold shadow-lg hover:shadow-primary/20 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isProcessing ? <LiquidPillLoader inline tone="white" size="xs" /> : <Check size={20} />}
                  {isProcessing ? 'Importing...' : 'Start Import'}
                </button>
              </div>
            </>
          ) : (
            <div className="py-10 flex flex-col items-center justify-center gap-4 animate-in fade-in zoom-in duration-500">
              <div className="w-20 h-20 bg-green-100 text-green-600 rounded-full flex items-center justify-center shadow-inner">
                <Check size={40} />
              </div>
              <div className="text-center">
                <h3 className="text-2xl font-bold text-on-surface">Import Successful!</h3>
                <p className="text-on-surface-variant">Your records have been added to the system.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
