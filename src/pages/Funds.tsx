import React, { useState, useEffect, useMemo, useRef } from 'react';
import { collection, query, where, onSnapshot, setDoc, updateDoc, doc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { 
  Plus, 
  Trash2, 
  Edit2, 
  X, 
  ArrowDownCircle, 
  ArrowUpCircle, 
  Wallet, 
  Receipt, 
  Milk, 
  Calculator,
  Printer,
  Download,
  FileText,
  Share2,
  Calendar,
  Filter,
  Check,
  Image as ImageIcon,
  AlertCircle,
  WifiOff,
  CloudUpload,
  Eye,
  PenTool
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfMonth } from 'date-fns';
import { getTanzaniaTodayStr, safeFormat, getSystemStartDate } from '../lib/dateUtils';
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
import { Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { useSettings } from '../hooks/useSettings';

export default function Funds() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const { settings } = useSettings();
  const reportRef = useRef<HTMLDivElement>(null);
  const [funds, setFunds] = useState<any[]>(() => readCachedCollection('money_received'));
  const [expenses, setExpenses] = useState<any[]>([]);
  const [milkPurchases, setMilkPurchases] = useState<any[]>([]);
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [editingFund, setEditingFund] = useState<any | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [startDate, setStartDate] = useState<string>(getSystemStartDate());
  const [endDate, setEndDate] = useState<string>(getTanzaniaTodayStr());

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

  const isActualAdmin = Boolean(profile && (profile.role === 'Admin' || profile.role === 'Super User'));
  const isGlobalViewer = Boolean(isActualAdmin || (profile && ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Supervisor', 'Manager', 'Director'].includes(effectiveRole as string)));
  const roleDefaultCanWrite = Boolean(isActualAdmin || (profile && !['Supervisor', 'Manager', 'Director', 'Viewer'].includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Funds', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = pageAccess.canDelete && (isActualAdmin || pageAccess.hasCustomOverride);

  const [formData, setFormData] = useState({
    mccId: '',
    sender: '',
    purpose: '',
    use: 'Milk Purchase',
    refNo: '',
    date: getTanzaniaTodayStr(),
    mode: 'Bank Transfer',
    amountReceived: '',
    amountUsed: '0',
    notes: ''
  });

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
      if (list.length > 0 && !formData.mccId) setFormData(prev => ({ ...prev, mccId: list[0].id }));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    const mccIds = profile.mccIds;
    let canQuery = true;
    if (!isGlobalViewer && mccIds.length === 0) {
      canQuery = false;
      setFunds([]);
      setExpenses([]);
      setMilkPurchases([]);
      setLoading(false);
    }

    if (canQuery) {
      const qStart = !endDate || startDate <= endDate ? startDate : endDate;
      const qEnd = !startDate || endDate >= startDate ? endDate : startDate;

      // Money Received
      let fq = query(collection(db, 'money_received'), where('date', '>=', qStart), where('date', '<=', qEnd));
      if (!isGlobalViewer) fq = query(collection(db, 'money_received'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      const unsubscribeFunds = onSnapshot(fq, { includeMetadataChanges: true }, (snapshot) => {
        const list = snapshot.docs.map(d => ({
          id: d.id,
          ...d.data(),
          _pendingSync: d.metadata.hasPendingWrites
        }));
        cacheLocalCollection('money_received', list);
        setFunds(list);
        setLoading(false);
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'money_received'));

      // Expenses
      let eq = query(collection(db, 'expenses'), where('date', '>=', qStart), where('date', '<=', qEnd));
      if (!isGlobalViewer) eq = query(collection(db, 'expenses'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      const unsubscribeExpenses = onSnapshot(eq, (snapshot) => {
        setExpenses(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'expenses'));

      // Milk Purchases
      let mq = query(collection(db, 'daily_register'), where('date', '>=', qStart), where('date', '<=', qEnd));
      if (!isGlobalViewer) mq = query(collection(db, 'daily_register'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      const unsubscribeMilk = onSnapshot(mq, (snapshot) => {
        setMilkPurchases(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register'));

      return () => {
        unsubscribeMccs();
        unsubscribeFunds();
        unsubscribeExpenses();
        unsubscribeMilk();
      };
    }

    return () => unsubscribeMccs();
  }, [profile, startDate, endDate]);

  const reconciliation = useMemo(() => {
    let filteredFunds = selectedMccId === 'all' ? funds : funds.filter(f => f.mccId === selectedMccId);
    let filteredExpenses = selectedMccId === 'all' ? expenses : expenses.filter(e => e.mccId === selectedMccId);
    let filteredMilk = selectedMccId === 'all' ? milkPurchases : milkPurchases.filter(m => m.mccId === selectedMccId);

    const totalReceived = filteredFunds.reduce((sum, f) => sum + (f.amountReceived || 0), 0);
    const totalExpenses = filteredExpenses.reduce((sum, e) => sum + (e.total || 0), 0);
    const totalMilk = filteredMilk.reduce((sum, m) => sum + (m.amount || 0), 0);
    const totalExpenditure = totalExpenses + totalMilk;
    const netBalance = totalReceived - totalExpenditure;

    return { totalReceived, totalExpenses, totalMilk, totalExpenditure, netBalance };
  }, [funds, expenses, milkPurchases, selectedMccId]);

  const resetModalState = () => {
    setIsAdding(false);
    setEditingFund(null);
    setPendingReceipt(null);
    setRemoveExistingReceipt(false);
    setActionError(null);
    setFormData(prev => ({
      ...prev,
      sender: '',
      purpose: '',
      refNo: '',
      amountReceived: '',
      amountUsed: '0',
      notes: ''
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSaving) return;
    setIsSaving(true);
    setActionError(null);

    try {
      const balance = Number(formData.amountReceived) - Number(formData.amountUsed);
      let receiptFields: Record<string, any> = {};
      const oldReceiptFileId = editingFund?.receiptFileId;

      if (pendingReceipt) {
        const uploadedMeta = await uploadReceiptToFirestore(
          pendingReceipt,
          'money_received',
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
          receiptFileId: editingFund.receiptFileId,
          receiptFileName: editingFund.receiptFileName || '',
          receiptFileType: editingFund.receiptFileType || '',
          receiptFileSize: editingFund.receiptFileSize || 0,
        };
      }

      const data = {
        ...formData,
        amountReceived: Number(formData.amountReceived),
        amountUsed: Number(formData.amountUsed),
        balance,
        ...receiptFields,
        updatedAt: new Date().toISOString()
      };

      if (editingFund) {
        const targetId = editingFund.id;
        try {
          const res = await offlineSafeWrite(
            updateDoc(doc(db, 'money_received', targetId), data),
            'funds_update'
          );
          setLastUpdatedId(targetId);
          window.setTimeout(() => setLastUpdatedId(prev => (prev === targetId ? null : prev)), 1800);
          setSuccessMsg(res.queuedOffline ? 'Fund record updated offline — queued for sync.' : 'Fund record updated.');
          window.setTimeout(() => setSuccessMsg(null), 3500);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `money_received/${targetId}`);
        }
        if (oldReceiptFileId && (pendingReceipt || removeExistingReceipt)) {
          await deleteReceiptFromFirestore(oldReceiptFileId).catch(() => {});
        }
      } else {
        const ref = doc(collection(db, 'money_received'));
        try {
          const res = await offlineSafeWrite(
            setDoc(ref, {
              ...data,
              createdAt: new Date().toISOString(),
              recordedBy: profile?.fullName || profile?.email || 'System'
            }),
            'funds_create'
          );
          setLastUpdatedId(ref.id);
          window.setTimeout(() => setLastUpdatedId(prev => (prev === ref.id ? null : prev)), 1800);
          setSuccessMsg(res.queuedOffline ? 'Fund record saved offline — queued for sync.' : 'Fund record saved.');
          window.setTimeout(() => setSuccessMsg(null), 3500);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'money_received');
        }
      }

      resetModalState();
    } catch (err: any) {
      raiseError(err?.message || 'Failed to save fund record.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteFund = async (fund: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, ...restorePayload } = fund;
    try {
      if (fund.receiptFileId) {
        await deleteReceiptFromFirestore(fund.receiptFileId).catch(() => {});
      }
      await offlineSafeWrite(deleteDoc(doc(db, 'money_received', id)), 'funds_delete');
      setUndoDeleted({ id, payload: restorePayload, label: fund.sender || 'Fund Record' });
    } catch (err: any) {
      raiseError(err?.message || 'Failed to delete record.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'money_received', item.id), item.payload), 'funds_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted fund record restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      raiseError('Failed to restore record: ' + err.message);
    }
  };

  const handleDownloadReceipt = async (fund: any) => {
    if (!fund.receiptFileId) return;
    setDownloadingId(fund.id);
    setActionError(null);
    try {
      await downloadReceiptFromFirestore(fund.receiptFileId, fund.receiptFileName);
    } catch (err: any) {
      raiseError(err?.message || 'Failed to download fund receipt.');
    } finally {
      setDownloadingId(null);
    }
  };

  const exportToExcel = () => {
    const data = funds.map(f => ({
      Date: f.date,
      MCC: mccs.find(m => m.id === f.mccId)?.name || 'Unknown',
      Sender: f.sender,
      'Ref No': f.refNo || '-',
      Amount: f.amountReceived,
      'Recorded By': f.recordedBy
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Funds Received");
    XLSX.writeFile(wb, `Funds_Received_${startDate}_to_${endDate}.xlsx`);
  };

  const exportToPDF = async () => {
    if (!reportRef.current) return;
    setLoading(true);
    const canvas = await html2canvas(reportRef.current, {
      scale: 2,
      useCORS: true,
      logging: false
    });
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF('p', 'mm', 'a4');
    const imgProps = pdf.getImageProperties(imgData);
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = (imgProps.height * pdfWidth) / imgProps.width;
    pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
    pdf.save(`Funds_Received_${startDate}_to_${endDate}.pdf`);
    setLoading(false);
  };

  const shareReport = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Funds Received Report - ${settings.systemName || 'MCC System'}`,
          text: `Financial reconciliation from ${startDate} to ${endDate}. Net Balance: TSh ${formatNumber(reconciliation.netBalance, 2, true, true)}`,
          url: window.location.href
        });
      } else {
        raiseError('Sharing is not supported on this device/browser.');
      }
    } catch (error) {
      console.error('Error sharing:', error);
    }
  };

  const handleImport = async (data: any[]) => {
    const now = new Date().toISOString();
    for (const row of data) {
      const mcc = mccs.find(m => m.name.toLowerCase() === String(row.MCC).toLowerCase() || m.id === String(row.MCC));
      if (!mcc) throw new Error(`MCC "${row.MCC}" not found.`);

      const amount = Number(row.Amount);
      const ref = doc(collection(db, 'money_received'));
      await offlineSafeWrite(
        setDoc(ref, {
          mccId: mcc.id,
          sender: row.Sender || 'Imported',
          purpose: row.Purpose || 'Funds',
          use: row.Use || 'Milk Purchase',
          refNo: row.RefNo || '',
          date: row.Date,
          mode: row.Mode || 'Bank Transfer',
          amountReceived: amount,
          amountUsed: 0,
          balance: amount,
          notes: row.Notes || 'Imported',
          createdAt: now,
          recordedBy: profile?.fullName || profile?.email || 'System'
        }),
        'funds_import'
      );
    }
  };

  if (loading && funds.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading financial reconciliation..." /></div>;

  return (
    <div className="space-y-6 pb-20">
      <div className="neu-surface rounded-xl border border-neutral-200 p-3 sm:p-3.5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 print:hidden">
        {canRead ? (
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:flex-1 min-w-0">
            {isGlobalViewer && (
              <select 
                value={selectedMccId} 
                onChange={e => setSelectedMccId(e.target.value)}
                className="bg-white border border-neutral-200 rounded-lg px-2.5 h-10 sm:h-9 text-xs font-semibold"
              >
                <option value="all">All MCCs</option>
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
            )}

            <select 
              value={sortOrder} 
              onChange={e => setSortOrder(e.target.value as any)}
              className="px-2.5 h-10 sm:h-9 bg-white border border-neutral-200 rounded-lg text-xs font-semibold"
            >
              <option value="desc">Recent first</option>
              <option value="asc">Oldest first</option>
            </select>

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
              <button 
                onClick={() => window.print()}
                className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center glass-card bg-white/95 border border-primary/15 rounded-lg hover:bg-primary/5 transition-colors shadow-sm cursor-pointer shrink-0"
                title="Print Report"
              >
                <Printer size={16} />
              </button>
              <DownloadProgressButton
                onDownload={exportToExcel}
                label="Excel"
                icon={<Download size={15} className="text-green-700" />}
                className="px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 glass-card border border-primary/15 text-on-surface hover:bg-primary/5 text-xs rounded-lg font-bold"
                title="Export to Excel"
              />
              <DownloadProgressButton
                onDownload={exportToPDF}
                label="PDF"
                icon={<FileText size={15} className="text-primary" />}
                className="px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 glass-card border border-primary/15 text-on-surface hover:bg-primary/5 text-xs rounded-lg font-bold"
                title="Export to PDF"
              />
              <button 
                onClick={shareReport}
                className="p-2.5 sm:p-2 min-h-[42px] min-w-[42px] sm:min-h-9 sm:min-w-9 inline-flex items-center justify-center glass-card bg-white/95 border border-primary/15 rounded-lg hover:bg-primary/5 transition-colors shadow-sm cursor-pointer shrink-0"
                title="Share Report"
              >
                <Share2 size={16} />
              </button>
            </>
          )}

          {canWrite && (
            <button onClick={() => setShowImportModal(true)} className="glass-card bg-white/95 border border-primary/15 text-on-surface px-3 min-h-[42px] sm:min-h-9 py-2 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary/5 transition-all cursor-pointer text-xs whitespace-nowrap shrink-0 leading-normal">
              <Upload size={15} className="shrink-0" /> Import
            </button>
          )}
          {canWrite && (
            <button onClick={() => { if (isAdding) { resetModalState(); } else { setEditingFund(null); setPendingReceipt(null); setRemoveExistingReceipt(false); setActionError(null); setIsAdding(true); } }} className="w-full sm:w-auto bg-primary text-white px-4 sm:px-3.5 min-h-[42px] sm:min-h-9 py-2.5 sm:py-1.5 rounded-lg font-bold inline-flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary-dim transition-colors cursor-pointer text-xs whitespace-nowrap shrink-0 leading-normal">
              {isAdding ? <X size={15} className="shrink-0" /> : <Plus size={15} className="shrink-0" />} {isAdding ? 'Cancel' : 'Add Fund Record'}
            </button>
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
              ? 'Offline mode active — fund records are saved locally and sync automatically when reconnected.'
              : `Syncing ${offlineSync.pendingCount} pending offline change(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface flex items-center gap-2 glass-surface print:hidden">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view reconciliation totals and export reports. Adding or editing fund records is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: You can record or import fund disbursements. Reconciliation summaries and history are hidden.</span>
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
      <div ref={reportRef} className="space-y-6 print:p-0">
        <div className="hidden print:block mb-8 border-b pb-4">
          <h2 className="text-3xl font-black">{settings.companyName || 'Jambo Food Products Ltd'}</h2>
          <p className="text-lg font-bold text-primary">{settings.systemName || 'Financial Reconciliation'} - Summary</p>
          <p className="text-sm">Period: {startDate} to {endDate}</p>
          {selectedMccId !== 'all' && <p className="text-sm">MCC Station: {mccs.find(m => m.id === selectedMccId)?.name}</p>}
        </div>

        {/* Reconciliation Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-green-50 border border-green-200 rounded-lg text-green-700"><ArrowDownCircle size={18} /></div>
            <span className="text-xs font-semibold text-on-surface-variant flex-1">Funds Received</span>
          </div>
          <p className="text-xl font-black text-green-700 tabular-nums">TSh {formatNumber(reconciliation.totalReceived, 2, true, true)}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-primary/10 border border-primary/20 rounded-lg text-primary"><Receipt size={18} /></div>
            <span className="text-xs font-semibold text-on-surface-variant flex-1">Expenses</span>
          </div>
          <p className="text-xl font-black text-on-surface tabular-nums">TSh {formatNumber(reconciliation.totalExpenses, 2, true, true)}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-primary/10 border border-primary/20 rounded-lg text-primary"><Milk size={18} /></div>
            <span className="text-xs font-semibold text-on-surface-variant flex-1">Milk Purchases</span>
          </div>
          <p className="text-xl font-black text-on-surface tabular-nums">TSh {formatNumber(reconciliation.totalMilk, 2, true, true)}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-error"><ArrowUpCircle size={18} /></div>
            <span className="text-xs font-semibold text-on-surface-variant flex-1">Total Expenditure</span>
          </div>
          <p className="text-xl font-black text-error tabular-nums">TSh {formatNumber(reconciliation.totalExpenditure, 2, true, true)}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className={cn(
              "p-2 border rounded-lg",
              reconciliation.netBalance >= 0 ? "bg-green-50 border-green-200 text-green-700" : "bg-red-50 border-red-200 text-error"
            )}>
              <Calculator size={18} />
            </div>
            <span className="text-xs font-semibold text-on-surface-variant flex-1">Net Balance</span>
          </div>
          <p className={cn(
            "text-xl font-black tabular-nums",
            reconciliation.netBalance >= 0 ? "text-green-700" : "text-error"
          )}>TSh {formatNumber(reconciliation.netBalance, 2, true, true)}</p>
          <p className="text-[11px] text-on-surface-variant mt-1">Received minus Expenditure</p>
        </div>
      </div>

      </div>
      )}

      <Modal
        isOpen={isAdding || !!editingFund}
        onClose={resetModalState}
        title={editingFund ? "Edit Fund Record" : "Record Funds Received"}
        icon={<ArrowDownCircle size={20} />}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5 min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Recipient Station (MCC)</label>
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
                label="Date Received"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Source / Sender</label>
              <input 
                placeholder="e.g. Jambo Food Products HQ" 
                value={formData.sender} 
                onChange={e => setFormData({...formData, sender: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Fund Purpose</label>
              <input 
                placeholder="e.g. Weekly Operations" 
                value={formData.purpose} 
                onChange={e => setFormData({...formData, purpose: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold" 
                required 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Allocated For</label>
              <select 
                value={formData.use} 
                onChange={e => setFormData({...formData, use: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all" 
                required
              >
                <option value="Milk Purchase">Milk Purchase</option>
                <option value="Station Expenses">Station Expenses</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Transaction Ref No.</label>
              <input 
                placeholder="Bank Ref / Mobile Ref" 
                value={formData.refNo} 
                onChange={e => setFormData({...formData, refNo: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold" 
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Payment Mode</label>
              <select 
                value={formData.mode} 
                onChange={e => setFormData({...formData, mode: e.target.value})} 
                className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-4 font-semibold transition-all"
              >
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Mobile Money">Mobile Money</option>
                <option value="Cash">Cash</option>
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block mb-1">Amount Received (TSh)</label>
              <div className="relative">
                <input 
                  type="number" 
                  placeholder="0" 
                  value={formData.amountReceived} 
                  onChange={e => setFormData({...formData, amountReceived: e.target.value})} 
                  className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 pl-4 pr-12 font-bold tabular-nums" 
                  required 
                />
                <div className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant pointer-events-none">TSh</div>
              </div>
            </div>
          </div>
          
          <div className="space-y-1">
            <label className="text-xs font-semibold text-on-surface-variant block mb-1">Internal Notes</label>
            <textarea 
              value={formData.notes} 
              onChange={e => setFormData({...formData, notes: e.target.value})} 
              className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-16 sm:h-20 p-3.5 sm:p-4 font-medium" 
              placeholder="Any additional details..." 
            />
          </div>

          <ReceiptUploadField
            label="Fund Receipt (PDF or Image — Optional)"
            pendingReceipt={pendingReceipt}
            onSelectReceipt={setPendingReceipt}
            existingReceipt={editingFund}
            removeExisting={removeExistingReceipt}
            onToggleRemoveExisting={setRemoveExistingReceipt}
          />

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 sm:pt-5 border-t border-primary/15">
            <button 
              type="button" 
              onClick={resetModalState}
              disabled={isSaving}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/[0.06] transition-colors disabled:opacity-50 text-center"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              disabled={isSaving}
              className="w-full sm:w-auto justify-center bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
            >
              {isSaving ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Check size={16} />{editingFund ? 'Update Record' : 'Save Record'}</>}
            </button>
          </div>
        </form>
      </Modal>

      {canRead && (
      <div className="glass-surface bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-neutral-200 bg-white flex flex-wrap justify-between items-center gap-2">
          <h3 className="font-bold text-on-surface">Funds History</h3>
          <p className="text-xs font-bold text-on-surface-variant print:block hidden">Total Records: {funds.length}</p>
        </div>
        <div className="overflow-x-auto custom-scrollbar-light">
        <table className="w-full text-left min-w-[680px]">
          <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] uppercase tracking-wider text-neutral-700 font-bold">
            <tr>
              <th className="px-6 py-3 w-10">#</th>
              <th className="px-6 py-3">Date</th>
              <th className="px-6 py-3">MCC</th>
              <th className="px-6 py-3">Sender</th>
              <th className="px-6 py-3">Receipt / Ref</th>
              <th className="px-6 py-3">Amount</th>
              {canWrite && <th className="px-6 py-3 text-right print:hidden">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {funds
              .filter(f => selectedMccId === 'all' || f.mccId === selectedMccId)
              .sort((a, b) => {
                const dateA = new Date(a.date).getTime();
                const dateB = new Date(b.date).getTime();
                let comparison = dateA - dateB;
                if (comparison === 0) comparison = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
                return sortOrder === 'desc' ? -comparison : comparison;
              }).map((fund, index) => (
              <tr key={fund.id} className={cn("hover:bg-neutral-50 transition-colors", lastUpdatedId === fund.id && "animate-row-updated")}>
                <td className="px-6 py-3.5 text-xs font-semibold text-on-surface-variant tabular-nums">{index + 1}</td>
                <td className="px-6 py-3.5 text-sm font-semibold tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <span>{safeFormat(fund.date, 'dd/MM/yyyy')}</span>
                    {fund._pendingSync && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Queued</span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-3.5 text-sm">{mccs.find(m => m.id === fund.mccId)?.name || 'Unknown'}</td>
                <td className="px-6 py-3.5 text-sm font-medium">{fund.sender}</td>
                <td className="px-6 py-3.5 text-sm text-on-surface-variant tabular-nums">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span>{fund.refNo || '-'}</span>
                    {fund.receiptFileId && (
                      <button
                        type="button"
                        onClick={() => handleDownloadReceipt(fund)}
                        disabled={downloadingId === fund.id}
                        title={`Download ${fund.receiptFileName || 'receipt'}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 print:hidden"
                      >
                        {downloadingId === fund.id ? (
                          <LiquidPillLoader inline tone="crimson" size="xs" />
                        ) : fund.receiptFileType === 'application/pdf' || (fund.receiptFileName || '').toLowerCase().endsWith('.pdf') ? (
                          <FileText size={12} />
                        ) : (
                          <ImageIcon size={12} />
                        )}
                        <span>{fund.receiptFileType === 'application/pdf' || (fund.receiptFileName || '').toLowerCase().endsWith('.pdf') ? 'PDF' : 'IMG'}</span>
                        <Download size={11} />
                      </button>
                    )}
                  </div>
                </td>
                <td className="px-6 py-3.5 text-sm font-bold text-green-700 tabular-nums">TSh {formatNumber(fund.amountReceived, 2, true, true)}</td>
                {canWrite && (
                  <td className="px-6 py-4 text-right print:hidden">
                    <div className="flex justify-end gap-2">
                      <button 
                        onClick={() => {
                          setEditingFund(fund);
                          setPendingReceipt(null);
                          setRemoveExistingReceipt(false);
                          setActionError(null);
                          setFormData({
                            mccId: fund.mccId,
                            sender: fund.sender,
                            purpose: fund.purpose,
                            use: fund.use,
                            refNo: fund.refNo || '',
                            date: fund.date,
                            mode: fund.mode || 'Bank Transfer',
                            amountReceived: String(fund.amountReceived),
                            amountUsed: String(fund.amountUsed || 0),
                            notes: fund.notes || ''
                          });
                          setIsAdding(false);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }} 
                        className="text-primary p-1 hover:bg-primary/5 rounded transition-colors"
                      >
                        <Edit2 size={16} />
                      </button>
                      {canDelete && (
                        <button
                          onClick={() => handleDeleteFund(fund)}
                          className="text-error p-1 hover:bg-red-50 rounded transition-colors"
                          title="Delete fund record"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {funds.length === 0 && (
              <tr>
                <td colSpan={canWrite ? 7 : 6} className="px-6 py-10 text-center text-sm text-on-surface-variant">No financial records found for this period.</td>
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
        title="Import Financial Records"
        templateFileName="Financial_Reconciliation_Template.xlsx"
        templateData={[
          { Date: getSystemStartDate(), MCC: 'MCC Name or ID', Sender: 'Jambo HQ', Purpose: 'Milk Payment', Use: 'Milk Purchase', Amount: 5000000, Mode: 'Bank Transfer', RefNo: 'REF123', Notes: '' }
        ]}
        expectedColumns={['Date', 'MCC', 'Amount']}
      />

      {loading && (
        <div className="fixed inset-0 bg-white/80 backdrop-blur-sm z-50 flex items-center justify-center">
          <LiquidPillLoader size="lg" label="Generating financial report..." />
        </div>
      )}

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted ? `Deleted ${undoDeleted.label}` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
