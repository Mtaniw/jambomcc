import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, setDoc, updateDoc, doc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { Plus, Trash2, Edit2, X, Wallet, Check, Printer, FileDown, FileSpreadsheet, Share2, FileText, Upload, Download, Image as ImageIcon, AlertCircle, WifiOff, CloudUpload, Eye, PenTool, Search } from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfMonth } from 'date-fns';
import { getTanzaniaTodayStr, safeFormat, getTanzaniaDate, getSystemStartDate } from '../lib/dateUtils';
import { DateInput, DateRangeInput } from '../components/DateInput';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { ImportModal } from '../components/ImportModal';
import { Modal } from '../components/Modal';
import { ReceiptUploadField } from '../components/ReceiptUploadField';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, UndoToastBanner } from '../components/MicroMotions';
import {
  PreparedReceipt,
  uploadReceiptToFirestore,
  downloadReceiptFromFirestore,
  deleteReceiptFromFirestore,
} from '../lib/receiptStorage';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

export default function Expenses() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const [expenses, setExpenses] = useState<any[]>(() => readCachedCollection('expenses'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(getSystemStartDate());
  const [endDate, setEndDate] = useState(getTanzaniaTodayStr());

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    if (val && endDate && val > endDate) {
      setEndDate(val);
    }
  };

  const handleEndDateChange = (val: string) => {
    setEndDate(val);
    if (val && startDate && val < startDate) {
      setStartDate(val);
    }
  };
  const [pendingReceipt, setPendingReceipt] = useState<PreparedReceipt | null>(null);
  const [removeExistingReceipt, setRemoveExistingReceipt] = useState(false);
  const [existingReceiptMeta, setExistingReceiptMeta] = useState<any | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);

  const raiseError = (msg: string) => {
    setActionError(msg);
    setErrorTick(n => n + 1);
  };

  const isActualAdmin = Boolean(profile && ['Admin', 'Super User'].includes(profile.role));
  const isGlobalViewer = Boolean(isActualAdmin || (profile && ['Milk Receiving Unit (MRU)', 'Supervisor', 'Manager', 'Director'].includes(effectiveRole as string)));
  const roleDefaultCanWrite = Boolean(isActualAdmin || (profile && !['Supervisor', 'Manager', 'Director', 'Viewer'].includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Expenses', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = pageAccess.canDelete;

  const [formData, setFormData] = useState({
    mccId: '',
    date: getTanzaniaTodayStr(),
    description: '',
    receiptNo: '',
    quantity: '1',
    amountPerUnit: '',
    approvedBy: ''
  });

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
      if (list.length > 0 && !formData.mccId) setFormData(prev => ({ ...prev, mccId: list[0].id, approvedBy: profile.fullName }));
    });

    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;
    let q = query(collection(db, 'expenses'), where('date', '>=', qStart), where('date', '<=', qEnd));
    let canQuery = true;
    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        q = query(collection(db, 'expenses'), where('mccId', 'in', profile.mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      } else {
        canQuery = false;
        setExpenses([]);
        setLoading(false);
      }
    }

    let unsubscribeExpenses = () => {};
    if (canQuery) {
      unsubscribeExpenses = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
        const list = snapshot.docs.map(d => ({
          id: d.id,
          ...d.data(),
          _pendingSync: d.metadata.hasPendingWrites
        }));
        cacheLocalCollection('expenses', list);
        setExpenses(list);
        setLoading(false);
      });
    }

    return () => {
      unsubscribeMccs();
      unsubscribeExpenses();
    };
  }, [profile, startDate, endDate]);

  const resetModalState = () => {
    setIsAdding(false);
    setEditingId(null);
    setPendingReceipt(null);
    setRemoveExistingReceipt(false);
    setExistingReceiptMeta(null);
    setActionError(null);
    setFormData({
      mccId: mccs[0]?.id || '',
      date: getTanzaniaTodayStr(),
      description: '',
      receiptNo: '',
      quantity: '1',
      amountPerUnit: '',
      approvedBy: profile?.fullName || ''
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSaving) return;
    setIsSaving(true);
    setActionError(null);

    try {
      const total = Number(formData.quantity) * Number(formData.amountPerUnit);
      let receiptFields: Record<string, any> = {};
      const oldReceiptFileId = existingReceiptMeta?.receiptFileId;

      if (pendingReceipt) {
        const uploadedMeta = await uploadReceiptToFirestore(
          pendingReceipt,
          'expenses',
          profile?.fullName || profile?.email || 'System'
        );
        receiptFields = uploadedMeta;
      } else if (removeExistingReceipt) {
        receiptFields = {
          receiptFileId: null,
          receiptFileName: null,
          receiptFileType: null,
          receiptFileSize: null,
        };
      } else if (oldReceiptFileId) {
        receiptFields = {
          receiptFileId: existingReceiptMeta.receiptFileId,
          receiptFileName: existingReceiptMeta.receiptFileName || '',
          receiptFileType: existingReceiptMeta.receiptFileType || '',
          receiptFileSize: existingReceiptMeta.receiptFileSize || 0,
        };
      }

      const data = {
        mccId: formData.mccId,
        date: formData.date,
        description: formData.description,
        receiptNo: formData.receiptNo || '',
        quantity: Number(formData.quantity),
        amountPerUnit: Number(formData.amountPerUnit),
        total,
        approvedBy: formData.approvedBy || '',
        ...receiptFields,
        updatedAt: new Date().toISOString()
      };

      if (editingId) {
        const targetId = editingId;
        try {
          const res = await offlineSafeWrite(
            updateDoc(doc(db, 'expenses', targetId), data),
            'expenses_update'
          );
          setLastUpdatedId(targetId);
          window.setTimeout(() => setLastUpdatedId(prev => (prev === targetId ? null : prev)), 1800);
          setSuccessMsg(res.queuedOffline ? 'Expense updated offline — queued for sync.' : 'Expense record updated.');
          window.setTimeout(() => setSuccessMsg(null), 3500);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `expenses/${targetId}`);
        }
        if (oldReceiptFileId && (pendingReceipt || removeExistingReceipt)) {
          await deleteReceiptFromFirestore(oldReceiptFileId).catch(() => {});
        }
      } else {
        const ref = doc(collection(db, 'expenses'));
        try {
          const res = await offlineSafeWrite(
            setDoc(ref, { ...data, createdAt: new Date().toISOString() }),
            'expenses_create'
          );
          setLastUpdatedId(ref.id);
          window.setTimeout(() => setLastUpdatedId(prev => (prev === ref.id ? null : prev)), 1800);
          setSuccessMsg(res.queuedOffline ? 'Expense saved offline — queued for sync.' : 'Expense recorded.');
          window.setTimeout(() => setSuccessMsg(null), 3500);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'expenses');
        }
      }

      resetModalState();
    } catch (err: any) {
      raiseError(err?.message || 'Failed to save expense record.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadReceipt = async (exp: any) => {
    if (!exp.receiptFileId) return;
    setDownloadingId(exp.id);
    setActionError(null);
    try {
      await downloadReceiptFromFirestore(exp.receiptFileId, exp.receiptFileName);
    } catch (err: any) {
      raiseError(err?.message || 'Failed to download receipt file.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleImport = async (data: any[]) => {
    const now = new Date().toISOString();
    for (const row of data) {
      const mcc = mccs.find(m => m.name.toLowerCase() === String(row.MCC).toLowerCase() || m.id === String(row.MCC));
      if (!mcc) throw new Error(`MCC "${row.MCC}" not found.`);

      const qty = Number(row.Quantity || 1);
      const amountPerUnit = Number(row.AmountPerUnit);
      const total = qty * amountPerUnit;
      const ref = doc(collection(db, 'expenses'));

      await offlineSafeWrite(
        setDoc(ref, {
          mccId: mcc.id,
          date: row.Date,
          description: row.Description,
          receiptNo: row.ReceiptNo || '',
          quantity: qty,
          amountPerUnit: amountPerUnit,
          total: total,
          approvedBy: row.ApprovedBy || profile?.fullName || '',
          createdAt: now,
          updatedAt: now,
          recordedBy: profile?.fullName || profile?.email || 'System'
        }),
        'expenses_import'
      );
    }
  };

  const handleDeleteExpense = async (exp: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, ...restorePayload } = exp;
    try {
      if (exp.receiptFileId) {
        await deleteReceiptFromFirestore(exp.receiptFileId).catch(() => {});
      }
      await offlineSafeWrite(deleteDoc(doc(db, 'expenses', id)), 'expenses_delete');
      setUndoDeleted({ id, payload: restorePayload, label: exp.description || 'Expense' });
    } catch (err: any) {
      raiseError(err?.message || 'Could not delete expense.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'expenses', item.id), item.payload), 'expenses_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted expense restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      raiseError('Failed to restore expense: ' + err.message);
    }
  };

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedMccId, setSelectedMccId] = useState('all');

  const filteredExpenses = useMemo(() => {
    return expenses
      .filter(exp => {
        const matchesSearch = exp.description.toLowerCase().includes(searchTerm.toLowerCase()) || 
                             (exp.receiptNo || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesMcc = selectedMccId === 'all' || exp.mccId === selectedMccId;
        return matchesSearch && matchesMcc;
      })
      .sort((a, b) => {
        const dateA = new Date(a.date).getTime();
        const dateB = new Date(b.date).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
  }, [expenses, searchTerm, selectedMccId]);

  const totalExpenses = useMemo(() => {
    return filteredExpenses.reduce((acc, exp) => acc + (Number(exp.total) || 0), 0);
  }, [filteredExpenses]);

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text("Jambo Food Products Ltd", 14, 15);
    doc.setFontSize(14);
    doc.text("Station Expenses Report", 14, 22);
    doc.setFontSize(10);
    doc.text(`Period: ${safeFormat(startDate, 'dd/MM/yyyy')} to ${safeFormat(endDate, 'dd/MM/yyyy')}`, 14, 28);
    doc.text(`Total Expenses: TSh ${formatNumber(totalExpenses, 2, true, true)}`, 14, 34);
    
    const tableData = filteredExpenses.map((exp, index) => [
      index + 1,
      safeFormat(exp.date, 'dd/MM/yyyy'),
      mccs.find(m => m.id === exp.mccId)?.name || 'Unknown',
      exp.description,
      exp.receiptNo || 'N/A',
      `TSh ${formatNumber(exp.total, 2, true, true)}`
    ]);

    autoTable(doc, {
      startY: 40,
      head: [['#', 'Date', 'MCC', 'Description', 'Receipt No.', 'Total']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138] },
      styles: { fontSize: 8 }
    });

    doc.save(`Station_Expenses_${startDate}_to_${endDate}.pdf`);
  };

  const exportToExcel = () => {
    const data = filteredExpenses.map((exp, index) => ({
      '#': index + 1,
      'Date': safeFormat(exp.date, 'dd/MM/yyyy'),
      'MCC': mccs.find(m => m.id === exp.mccId)?.name || 'Unknown',
      'Description': exp.description,
      'Receipt No.': exp.receiptNo || 'N/A',
      'Quantity': exp.quantity || 1,
      'Amount Per Unit (TSh)': exp.amountPerUnit || 0,
      'Total (TSh)': exp.total || 0,
      'Approved By': exp.approvedBy || '',
      'Date Recorded': exp.createdAt ? safeFormat(exp.createdAt, 'dd/MM/yyyy HH:mm') : ''
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Station Expenses');
    XLSX.writeFile(wb, `Station_Expenses_${startDate}_to_${endDate}.xlsx`);
  };

  const exportToDoc = () => {
    const htmlContent = `
      <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head>
        <title>Station Expenses Report</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          h1 { color: #1e3a8a; margin-bottom: 5px; }
          h2 { color: #374151; margin-top: 0; }
          table { border-collapse: collapse; width: 100%; margin-top: 20px; }
          th, td { border: 1px solid #ddd; padding: 10px; text-align: left; font-size: 11px; }
          th { background-color: #1e3a8a; color: white; font-weight: bold; }
          .total { font-weight: bold; background-color: #f3f4f6; }
        </style>
      </head>
      <body>
        <h2>Jambo Food Products Ltd</h2>
        <h3>Station Expenses Report</h3>
        <p><b>Period:</b> ${safeFormat(startDate, 'dd/MM/yyyy')} to ${safeFormat(endDate, 'dd/MM/yyyy')}</p>
        <p><b>Total Expenses:</b> TSh ${formatNumber(totalExpenses, 2, true, true)}</p>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Date</th>
              <th>MCC</th>
              <th>Description</th>
              <th>Receipt</th>
              <th>Total (TSh)</th>
            </tr>
          </thead>
          <tbody>
            ${filteredExpenses.map((exp, index) => `
              <tr>
                <td>${index + 1}</td>
                <td>${safeFormat(exp.date, 'dd/MM/yyyy')}</td>
                <td>${mccs.find(m => m.id === exp.mccId)?.name || 'Unknown'}</td>
                <td>${exp.description}</td>
                <td>${exp.receiptNo || 'N/A'}</td>
                <td>TSh ${formatNumber(exp.total, 2, true, true)}</td>
              </tr>
            `).join('')}
            <tr class="total">
              <td colspan="5" style="text-align: right;"><b>Grand Total:</b></td>
              <td><b>TSh ${formatNumber(totalExpenses, 2, true, true)}</b></td>
            </tr>
          </tbody>
        </table>
      </body>
      </html>
    `;
    const blob = new Blob(['\ufeff' + htmlContent], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Station_Expenses_${startDate}_to_${endDate}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF();
        doc.setFontSize(18);
        doc.text("Jambo Food Products Ltd", 14, 15);
        doc.setFontSize(14);
        doc.text("Station Expenses Report", 14, 22);
        doc.setFontSize(10);
        doc.text(`Period: ${safeFormat(startDate, 'dd/MM/yyyy')} to ${safeFormat(endDate, 'dd/MM/yyyy')}`, 14, 28);
        doc.text(`Total Expenses: TSh ${formatNumber(totalExpenses, 2, true, true)}`, 14, 34);

        const tableData = filteredExpenses.map((exp, index) => [
          index + 1,
          safeFormat(exp.date, 'dd/MM/yyyy'),
          mccs.find(m => m.id === exp.mccId)?.name || 'Unknown',
          exp.description,
          exp.receiptNo || 'N/A',
          `TSh ${formatNumber(exp.total, 2, true, true)}`
        ]);

        autoTable(doc, {
          startY: 40,
          head: [['#', 'Date', 'MCC', 'Description', 'Receipt No.', 'Total']],
          body: tableData,
          theme: 'grid',
          headStyles: { fillColor: [30, 58, 138] },
          styles: { fontSize: 8 }
        });

        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Station_Expenses_${startDate}_to_${endDate}.pdf`, { type: 'application/pdf' });

        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'Station Expenses Report',
            text: `Station Expenses Report for ${startDate} to ${endDate}`,
            files: [file]
          });
        } else {
          await navigator.share({
            title: 'Station Expenses Report',
            text: `Station Expenses Report: Total TSh ${formatNumber(totalExpenses, 2, true, true)} for period ${startDate} to ${endDate}`
          });
        }
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      raiseError('Sharing is not supported on this browser/environment. You can download the PDF or Excel formats instead.');
    }
  };

  if (loading && expenses.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading station expenses..." /></div>;

  return (
    <div className="space-y-6">
      <div className="neu-surface rounded-xl border border-neutral-200 p-3 sm:p-3.5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 print:hidden">
        {canRead ? (
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:flex-1 min-w-0">
            <div className="relative w-full sm:w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={15} />
              <input 
                placeholder="Description or receipt..." 
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-8.5 pr-3 bg-white border border-neutral-200 rounded-lg text-xs h-10 sm:h-9 focus:border-primary focus:outline-none"
              />
            </div>

            {isGlobalViewer && (
              <select 
                value={selectedMccId} 
                onChange={e => setSelectedMccId(e.target.value)}
                className="bg-white border border-neutral-200 rounded-lg text-xs font-semibold h-10 sm:h-9 px-2.5"
              >
                <option value="all">All MCCs</option>
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            )}

            <DateRangeInput
              startDate={startDate}
              endDate={endDate}
              onStartChange={handleStartDateChange}
              onEndChange={handleEndDateChange}
            />
          </div>
        ) : (
          <div className="hidden lg:block lg:flex-1 min-w-0" />
        )}

        <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 w-full lg:w-auto lg:ml-auto min-w-0">
          {canRead && (
            <>
              <button onClick={() => window.print()} className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center glass-card bg-white/95 border border-primary/15 rounded-lg hover:bg-primary/5 transition-colors cursor-pointer text-on-surface shrink-0" title="Print">
                <Printer size={16} />
              </button>
              <DownloadProgressButton
                onDownload={exportToPDF}
                label="PDF"
                icon={<FileDown size={15} />}
                className="px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 bg-primary text-white border border-primary/20 hover:bg-primary-dim rounded-lg font-bold text-xs"
                title="Export to PDF"
              />
              <DownloadProgressButton
                onDownload={exportToExcel}
                label="Excel"
                icon={<FileSpreadsheet size={15} />}
                className="px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 bg-green-600 text-white border border-green-700 hover:bg-green-700 rounded-lg font-bold text-xs"
                title="Export to Excel"
              />
              <button onClick={exportToDoc} className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center glass-card bg-white/95 border border-primary/20 text-primary rounded-lg hover:bg-primary/5 transition-colors cursor-pointer shrink-0" title="Export to Word (Doc)">
                <FileText size={16} />
              </button>
              <button onClick={handleShare} className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center glass-card bg-white/95 border border-primary/20 text-on-surface rounded-lg hover:bg-primary/5 transition-colors cursor-pointer shrink-0" title="Share PDF">
                <Share2 size={16} />
              </button>
            </>
          )}

          {canWrite && (
            <>
              <button onClick={() => setShowImportModal(true)} className="glass-card bg-white/95 text-on-surface px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 border border-primary/15 shadow-sm hover:bg-primary/5 transition-all cursor-pointer text-xs whitespace-nowrap shrink-0 leading-normal">
                <Upload size={15} className="shrink-0" /> Import
              </button>
              <button onClick={() => { if (isAdding) { resetModalState(); } else { setEditingId(null); setPendingReceipt(null); setRemoveExistingReceipt(false); setExistingReceiptMeta(null); setActionError(null); setFormData({ mccId: mccs[0]?.id || '', date: getTanzaniaTodayStr(), description: '', receiptNo: '', quantity: '1', amountPerUnit: '', approvedBy: profile?.fullName || '' }); setIsAdding(true); } }} className="w-full sm:w-auto bg-primary text-white px-4 sm:px-3.5 min-h-[42px] sm:min-h-9 py-2.5 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary-dim transition-all cursor-pointer text-xs whitespace-nowrap shrink-0 leading-normal">
                {isAdding ? <X size={15} className="shrink-0" /> : <Plus size={15} className="shrink-0" />} {isAdding ? 'Cancel' : 'Add Expense'}
              </button>
            </>
          )}
        </div>
      </div>

      {(!offlineSync.isOnline || offlineSync.hasPendingWrites) && (
        <div className={cn(
          'p-3 rounded-xl border text-xs font-bold flex items-center gap-2 animate-micro-pop glass-surface print:hidden',
          !offlineSync.isOnline ? 'bg-amber-50/90 border-amber-300 text-amber-900' : 'bg-primary/[0.06] border-primary/25 text-primary'
        )}>
          {!offlineSync.isOnline ? <WifiOff size={15} /> : <CloudUpload size={15} />}
          <span>
            {!offlineSync.isOnline
              ? 'Offline mode active — expense entries are saved locally and sync automatically when reconnected.'
              : `Syncing ${offlineSync.pendingCount} pending offline change(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface flex items-center gap-2 glass-surface print:hidden">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view and export expenses. Adding, editing, or deleting records is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: You can record or import station expenses. Financial totals, history, and exports are hidden.</span>
            </>
          )}
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl flex items-center gap-2 text-xs font-bold animate-micro-pop print:hidden">
          <Check size={16} className="animate-check-draw shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {actionError && (
        <div key={errorTick} className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2 print:hidden animate-error-shake">
          <AlertCircle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button onClick={() => setActionError(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      {canRead && (
      <>
      {/* Summary Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/20 border-t-4 border-t-primary shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant mb-1">Total Station Expenses</p>
          <p className="text-2xl font-black text-primary tabular-nums">TSh {formatNumber(totalExpenses, 2, true, true)}</p>
          <p className="text-[11px] text-on-surface-variant mt-1.5">Based on current filters</p>
        </div>
      </div>

      </>
      )}

      <Modal
        isOpen={isAdding}
        onClose={resetModalState}
        title={editingId ? "Update Station Expense" : "Record New Station Expense"}
        icon={<Wallet size={20} />}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC Station</label>
              <select 
                value={formData.mccId} 
                onChange={e => setFormData({...formData, mccId: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all" 
                required
              >
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <DateInput 
                value={formData.date} 
                onChange={val => setFormData({...formData, date: val})}
                label="Transaction Date"
              />
            </div>
            <div className="space-y-1 md:col-span-2 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Expense Description</label>
              <input 
                placeholder="e.g. Electricity, Fuel, Maintenance" 
                value={formData.description} 
                onChange={e => setFormData({...formData, description: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold shadow-none" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Receipt / Reference No.</label>
              <input 
                placeholder="---" 
                value={formData.receiptNo} 
                onChange={e => setFormData({...formData, receiptNo: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold" 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Unit Quantity</label>
              <input 
                type="number" 
                placeholder="1" 
                value={formData.quantity} 
                onChange={e => setFormData({...formData, quantity: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-bold tabular-nums" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Unit Cost (TSh)</label>
              <input 
                type="number" 
                placeholder="0" 
                value={formData.amountPerUnit} 
                onChange={e => setFormData({...formData, amountPerUnit: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-bold tabular-nums" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Approved By</label>
              <input 
                placeholder="Approver name" 
                value={formData.approvedBy} 
                onChange={e => setFormData({...formData, approvedBy: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold" 
              />
            </div>
            <div className="md:col-span-2 min-w-0">
              <ReceiptUploadField
                label="Expense Receipt (PDF or Image — Optional)"
                pendingReceipt={pendingReceipt}
                onSelectReceipt={setPendingReceipt}
                existingReceipt={existingReceiptMeta}
                removeExisting={removeExistingReceipt}
                onToggleRemoveExisting={setRemoveExistingReceipt}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3.5 sm:gap-4 bg-white p-4 sm:p-5 rounded-xl border border-primary/15 mt-3 sm:mt-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-on-surface-variant mb-0.5">Calculated Total</p>
              <p className="text-xl sm:text-2xl font-black text-primary tracking-tight break-words tabular-nums">TSh {formatNumber(Number(formData.quantity || 0) * Number(formData.amountPerUnit || 0), 2, true, true)}</p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:gap-3 w-full sm:w-auto">
              <button 
                type="button" 
                onClick={resetModalState}
                disabled={isSaving}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/10 transition-all disabled:opacity-50 text-center"
              >
                Cancel
              </button>
              <button 
                type="submit" 
                disabled={isSaving}
                className="w-full sm:w-auto justify-center bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
              >
                {isSaving ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Check size={16} />{editingId ? 'Update Record' : 'Save Expense'}</>}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {canRead && (
      <div className="glass-surface bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-700 font-bold">
              <tr>
                <th className="px-6 py-3 w-10">#</th>
                <th className="px-6 py-3">Date</th>
                <th className="px-6 py-3">MCC</th>
                <th className="px-6 py-3">Description</th>
                <th className="px-6 py-3">Receipt</th>
                <th className="px-6 py-3">Total</th>
                {canWrite && <th className="px-6 py-3 text-right print:hidden">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredExpenses.map((exp, index) => (
                <tr key={exp.id} className={cn("hover:bg-neutral-50 transition-colors", lastUpdatedId === exp.id && "animate-row-updated")}>
                  <td className="px-6 py-3.5 text-xs font-semibold text-on-surface-variant tabular-nums">{index + 1}</td>
                  <td className="px-6 py-3.5 text-sm tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <span>{safeFormat(exp.date, 'dd/MM/yyyy')}</span>
                      {exp._pendingSync && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Queued</span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-3.5 text-sm">{mccs.find(m => m.id === exp.mccId)?.name || 'Unknown'}</td>
                  <td className="px-6 py-3.5 text-sm font-medium">{exp.description}</td>
                  <td className="px-6 py-3.5 text-sm">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>{exp.receiptNo || 'N/A'}</span>
                      {exp.receiptFileId && (
                        <button
                          type="button"
                          onClick={() => handleDownloadReceipt(exp)}
                          disabled={downloadingId === exp.id}
                          title={`Download ${exp.receiptFileName || 'receipt'}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 text-[11px] font-bold uppercase transition-colors cursor-pointer disabled:opacity-50 print:hidden"
                        >
                          {downloadingId === exp.id ? (
                            <LiquidPillLoader inline tone="crimson" size="xs" />
                          ) : exp.receiptFileType === 'application/pdf' || (exp.receiptFileName || '').toLowerCase().endsWith('.pdf') ? (
                            <FileText size={12} />
                          ) : (
                            <ImageIcon size={12} />
                          )}
                          <span>{exp.receiptFileType === 'application/pdf' || (exp.receiptFileName || '').toLowerCase().endsWith('.pdf') ? 'PDF' : 'IMG'}</span>
                          <Download size={11} />
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-3.5 text-sm font-bold tabular-nums">TSh {formatNumber(exp.total, 2, true, true)}</td>
                  {canWrite && (
                    <td className="px-6 py-3.5 text-right print:hidden">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => {
                            setEditingId(exp.id);
                            setFormData({
                              mccId: exp.mccId || mccs[0]?.id || '',
                              date: exp.date || getTanzaniaTodayStr(),
                              description: exp.description || '',
                              receiptNo: exp.receiptNo || '',
                              quantity: String(exp.quantity ?? '1'),
                              amountPerUnit: String(exp.amountPerUnit ?? ''),
                              approvedBy: exp.approvedBy || ''
                            });
                            setExistingReceiptMeta(exp.receiptFileId ? {
                              receiptFileId: exp.receiptFileId,
                              receiptFileName: exp.receiptFileName,
                              receiptFileType: exp.receiptFileType,
                              receiptFileSize: exp.receiptFileSize,
                            } : null);
                            setPendingReceipt(null);
                            setRemoveExistingReceipt(false);
                            setActionError(null);
                            setIsAdding(true);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="p-1 hover:text-primary"
                        >
                          <Edit2 size={16} />
                        </button>
                        {canDelete && (
                          <button
                            onClick={() => handleDeleteExpense(exp)}
                            className="p-1 hover:text-error"
                            title="Delete expense"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {filteredExpenses.length === 0 && (
                <tr>
                  <td colSpan={canWrite ? 7 : 6} className="px-6 py-10 text-center text-on-surface-variant text-sm">No expenses found</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImport={handleImport}
        title="Import Station Expenses"
        templateFileName="Station_Expenses_Template.xlsx"
        templateData={[
          { Date: getSystemStartDate(), MCC: 'MCC Name or ID', Description: 'Electricity Bill', ReceiptNo: 'REC123', Quantity: 1, AmountPerUnit: 50000, ApprovedBy: 'Manager Name' }
        ]}
        expectedColumns={['Date', 'MCC', 'Description', 'AmountPerUnit']}
      />

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted ? `Deleted ${undoDeleted.label}` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
