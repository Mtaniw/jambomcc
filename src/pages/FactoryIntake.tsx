import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, updateDoc, doc, deleteDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { Truck, CheckCircle2, AlertCircle, Save, Search, QrCode, X, Beaker, Download, FileSpreadsheet, Printer, Share2, Trash2, WifiOff, CloudUpload, Check, Eye, PenTool } from 'lucide-react';
import { cn, formatNumber, parseDecimal } from '../lib/utils';
import { format, startOfMonth } from 'date-fns';
import { safeFormat, getTanzaniaTodayStr, getTanzaniaDate } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { RESAZURIN_SCALE } from '../lib/qualityConstants';
import { ResazurinBadge } from '../components/ResazurinBadge';
import { Modal } from '../components/Modal';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, UndoToastBanner } from '../components/MicroMotions';
import { Html5QrcodeScanner } from 'html5-qrcode';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

export default function FactoryIntake() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('truck_qa'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [mccFilter, setMccFilter] = useState('all');
  const [showScanner, setShowScanner] = useState(false);
  const [settings, setSettings] = useState<any>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;
  const [startDate, setStartDate] = useState(format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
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
  const [isSaving, setIsSaving] = useState(false);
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
  const isAdmin = isActualAdmin || ['Admin', 'Super User'].includes(effectiveRole as string);
  const roleDefaultCanWrite = Boolean(isActualAdmin || (profile && !['Supervisor', 'Manager', 'Director', 'Viewer'].includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Factory Intake', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete = isActualAdmin ? true : (pageAccess.hasCustomOverride ? pageAccess.canDelete : false);

  const [intakeData, setIntakeData] = useState({
    qtyReceived: '',
    qtyRejected: '0',
    resazurin: '6',
    temp: '',
    ph: '',
    alcoholTest: 'Pass',
    receivedAt: getTanzaniaTodayStr(),
    factoryRemarks: '',
    status: 'Received'
  });

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    // Milk Receiving Unit (MRU) sees all truck dispatches
    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;
    const q = query(collection(db, 'truck_qa'), where('date', '>=', qStart), where('date', '<=', qEnd));
    const unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
      const list = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data(),
        _pendingSync: d.metadata.hasPendingWrites
      }));
      cacheLocalCollection('truck_qa', list);
      setRecords(list);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));

    const unsubscribeSettings = onSnapshot(doc(db, 'settings', 'global_config'), (snap) => {
      if (snap.exists()) setSettings(snap.data());
    }, (error) => handleFirestoreError(error, OperationType.GET, 'settings/global_config'));

    return () => {
      unsubscribeMccs();
      unsubscribe();
      unsubscribeSettings();
    };
  }, [profile, startDate, endDate]);

  useEffect(() => {
    if (showScanner) {
      const scanner = new Html5QrcodeScanner("reader-intake", { fps: 10, qrbox: 250 }, false);
      scanner.render((decodedText) => {
        setSearchTerm(decodedText);
        setShowScanner(false);
        scanner.clear();
      }, (error) => {
        // console.warn(error);
      });
      return () => {
        scanner.clear().catch(err => console.error("Failed to clear scanner", err));
      };
    }
  }, [showScanner]);

  const handleSave = async (id: string, litresLoaded: number) => {
    if (!canWrite || isSaving) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const docRef = doc(db, 'truck_qa', id);
      const received = parseDecimal(intakeData.qtyReceived);
      const res = await offlineSafeWrite(
        updateDoc(docRef, {
          qtyReceived: received,
          qtyRejected: parseDecimal(intakeData.qtyRejected),
          qtyDifference: received - litresLoaded,
          factoryResazurin: intakeData.resazurin,
          factoryTemp: parseDecimal(intakeData.temp),
          factoryPh: parseDecimal(intakeData.ph),
          factoryAlcoholTest: intakeData.alcoholTest,
          factoryRemarks: intakeData.factoryRemarks,
          factoryStatus: intakeData.status,
          receivedAt: intakeData.receivedAt || new Date().toISOString(),
          receivedBy: profile?.fullName || profile?.email || 'System',
          updatedAt: new Date().toISOString(),
        }),
        'factory_intake_update'
      );
      setEditingId(null);
      setExpandedId(null);
      setLastUpdatedId(id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === id ? null : prev)), 1800);
      setSuccessMsg(res.queuedOffline ? 'Intake report saved offline — queued for sync.' : 'Factory intake report saved.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      handleFirestoreError(error, OperationType.UPDATE, `truck_qa/${id}`);
      raiseError(error?.message || 'Failed to save intake report.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (rec: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, ...restorePayload } = rec;
    try {
      await offlineSafeWrite(deleteDoc(doc(db, 'truck_qa', id)), 'factory_intake_delete');
      setUndoDeleted({ id, payload: restorePayload, label: rec.truckReg || 'Intake record' });
    } catch (error: any) {
      handleFirestoreError(error, OperationType.DELETE, `truck_qa/${id}`);
      raiseError(error?.message || 'Failed to delete record.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'truck_qa', item.id), item.payload), 'factory_intake_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId(prev => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted intake record restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      raiseError('Failed to restore record: ' + error.message);
    }
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Factory Milk Intake Report', 14, 22);
    doc.setFontSize(11);
    doc.text(`Generated on: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, 30);

    const tableData = filteredRecords.map((rec, index) => [
      index + 1,
      safeFormat(rec.date, 'dd/MM/yyyy'),
      rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
      mccs.find(m => m.id === rec.mccId)?.name || 'Unknown',
      rec.truckReg,
      rec.driverName,
      `${formatNumber(rec.litresLoaded, 2, true, true)} L`,
      `${formatNumber(rec.qtyReceived || 0, 2, true, true)} L`,
      `${(Number(rec.qtyReceived || 0) - Number(rec.litresLoaded)) > 0 ? '+' : ''}${formatNumber((Number(rec.qtyReceived || 0) - Number(rec.litresLoaded)), 2, true, true)} L`,
      rec.factoryStatus || 'Pending'
    ]);

    autoTable(doc, {
      startY: 40,
      head: [['#', 'Sent Date', 'Received Date', 'MCC', 'Truck', 'Driver', 'Sent', 'Received', 'Diff', 'Status']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] }
    });

    doc.save(`factory_intake_${format(new Date(), 'dd-MM-yyyy')}.pdf`);
  };

  const exportToExcel = () => {
    const data = filteredRecords.map((rec, index) => ({
      'Sno#': index + 1,
      'Sent Date': safeFormat(rec.date, 'dd/MM/yyyy'),
      'Received Date': rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
      MCC: mccs.find(m => m.id === rec.mccId)?.name || 'Unknown',
      Truck: rec.truckReg,
      Driver: rec.driverName,
      'Sent (L)': rec.litresLoaded,
      'Received (L)': rec.qtyReceived || 0,
      'Difference (L)': (rec.qtyReceived || 0) - rec.litresLoaded,
      'Rejected (L)': rec.qtyRejected || 0,
      'MCC Resazurin': rec.resazurin,
      'Factory Resazurin': rec.factoryResazurin,
      Status: rec.factoryStatus || 'Pending',
      Remarks: rec.factoryRemarks || ''
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Intake");
    XLSX.writeFile(wb, `factory_intake_${format(new Date(), 'dd/MM/yyyy')}.xlsx`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        // Generate PDF first to share it
        const doc = new jsPDF();
        doc.text('Factory Milk Intake Report', 14, 22);
        const tableData = filteredRecords.map((rec, index) => [
          index + 1,
          safeFormat(rec.date, 'dd/MM/yyyy'),
          rec.receivedAt ? safeFormat(rec.receivedAt, 'dd/MM/yyyy') : '---',
          mccs.find(m => m.id === rec.mccId)?.name || 'Unknown',
          rec.truckReg,
          rec.driverName,
          `${formatNumber(rec.litresLoaded, 2, true, true)} L`,
          `${formatNumber(rec.qtyReceived || 0, 2, true, true)} L`,
          `${(Number(rec.qtyReceived || 0) - Number(rec.litresLoaded)) > 0 ? '+' : ''}${formatNumber((Number(rec.qtyReceived || 0) - Number(rec.litresLoaded)), 2, true, true)} L`,
          rec.factoryStatus || 'Pending'
        ]);
        autoTable(doc, {
          startY: 30,
          head: [['#', 'Sent Date', 'Received Date', 'MCC', 'Truck', 'Driver', 'Sent', 'Received', 'Diff', 'Status']],
          body: tableData,
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `factory_intake_${format(new Date(), 'dd-MM-yyyy')}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Factory Milk Intake Report',
          text: `Milk Intake Report for ${format(new Date(), 'dd/MM/yyyy')}`,
          files: [file]
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      raiseError('Sharing is not supported on this browser. Please use the download buttons.');
    }
  };

  const filteredRecords = useMemo(() => {
    return records
      .filter(rec => {
        const matchesSearch = (rec.truckReg || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                             (rec.driverName || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesMcc = mccFilter === 'all' || rec.mccId === mccFilter;
        return matchesSearch && matchesMcc;
      })
      .sort((a, b) => {
        // LIFO: Most recent date first
        const dateA = a.date || '';
        const dateB = b.date || '';
        if (dateB !== dateA) return dateB.localeCompare(dateA);
        
        // Fallback to createdAt for entries on same day
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        if (timeB !== timeA) return timeB - timeA;

        // Final fallback to receivedAt if exists
        const recA = a.receivedAt ? new Date(a.receivedAt).getTime() : 0;
        const recB = b.receivedAt ? new Date(b.receivedAt).getTime() : 0;
        return recB - recA;
      });
  }, [records, searchTerm, mccFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, mccFilter]);

  const totalPages = Math.ceil(filteredRecords.length / pageSize);
  const paginatedRecords = filteredRecords.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const stats = useMemo(() => {
    return filteredRecords.reduce((acc, rec) => {
      const loaded = Number(rec.litresLoaded || 0);
      const received = Number(rec.qtyReceived || 0);
      const rejected = Number(rec.qtyRejected || 0);
      
      acc.totalLoaded += loaded;
      acc.totalReceived += received;
      acc.totalRejected += rejected;
      // Only count difference for received records
      if (rec.factoryStatus === 'Received') {
        acc.totalDiff += (received - loaded);
      }
      
      return acc;
    }, {
      totalLoaded: 0,
      totalReceived: 0,
      totalRejected: 0,
      totalDiff: 0
    });
  }, [filteredRecords]);

  if (loading && records.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading factory intake..." /></div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-black tracking-tight text-on-surface">Goods Received</h1>
          <p className="text-on-surface-variant font-medium text-xs">Record liters received from MCC tankers (Milk Receiving Unit)</p>
        </div>
        {canRead && (
          <div className="flex flex-wrap gap-1.5 print:hidden">
            <DownloadProgressButton
              onDownload={exportToPDF}
              label="PDF"
              icon={<Download size={16} />}
              className="glass-card bg-white/95 border border-primary/15 text-on-surface px-3 py-1.5 rounded-lg font-bold text-xs"
              title="Export to PDF"
            />
            <DownloadProgressButton
              onDownload={exportToExcel}
              label="Excel"
              icon={<FileSpreadsheet size={16} />}
              className="glass-card bg-white/95 border border-primary/15 text-on-surface px-3 py-1.5 rounded-lg font-bold text-xs"
              title="Export to Excel"
            />
            <button 
              onClick={() => window.print()}
              className="glass-card bg-white/95 border border-primary/15 text-on-surface px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 hover:bg-primary/5 transition-colors text-xs cursor-pointer"
            >
              <Printer size={16} /> Print
            </button>
            <button 
              onClick={handleShare}
              className="bg-primary text-white px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 shadow-lg hover:shadow-primary/20 transition-all text-xs cursor-pointer"
            >
              <Share2 size={16} /> Share
            </button>
          </div>
        )}
      </div>

      {(!offlineSync.isOnline || offlineSync.hasPendingWrites) && (
        <div className={cn(
          'p-3 rounded-xl border text-xs font-bold flex items-center gap-2 animate-micro-pop glass-surface print:hidden',
          !offlineSync.isOnline ? 'bg-amber-50/90 border-amber-300 text-amber-900' : 'bg-primary/[0.06] border-primary/25 text-primary'
        )}>
          {!offlineSync.isOnline ? <WifiOff size={15} /> : <CloudUpload size={15} />}
          <span>
            {!offlineSync.isOnline
              ? 'Offline mode active — factory intake updates are saved locally and sync automatically when reconnected.'
              : `Syncing ${offlineSync.pendingCount} pending offline change(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface flex items-center gap-2 glass-surface print:hidden">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view and export intake reports. Recording or modifying intake is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: Financial/summary totals are hidden for your account.</span>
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
          <button type="button" onClick={() => setActionError(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      {canRead && (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="glass-card bg-white/95 p-4 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-2 text-primary mb-1.5">
            <Truck size={16} />
            <span className="text-xs font-semibold text-on-surface-variant">Total Dispatched</span>
          </div>
          <h2 className="text-2xl font-black text-on-surface tracking-tight tabular-nums">{formatNumber(stats.totalLoaded, 2, true, true)} L</h2>
        </div>

        <div className="glass-card bg-white/95 p-4 rounded-xl border border-primary/15 shadow-sm">
          <div className="flex items-center gap-2 text-green-700 mb-1.5">
            <CheckCircle2 size={16} />
            <span className="text-xs font-semibold text-on-surface-variant">Actual Received</span>
          </div>
          <h2 className="text-2xl font-black text-on-surface tracking-tight tabular-nums">{formatNumber(stats.totalReceived, 2, true, true)} L</h2>
        </div>

        <div className="glass-card bg-white/95 p-4 rounded-xl border border-primary/15 shadow-sm">
          <div className={cn(
            "flex items-center gap-2 mb-1.5",
            stats.totalDiff >= 0 ? "text-green-700" : "text-error"
          )}>
            <AlertCircle size={16} />
            <span className="text-xs font-semibold text-on-surface-variant">Difference</span>
          </div>
          <h2 className={cn(
            "text-2xl font-black tracking-tight tabular-nums",
            stats.totalDiff >= 0 ? "text-green-700" : "text-error"
          )}>
            {stats.totalDiff > 0 ? '+' : ''}{formatNumber(stats.totalDiff, 2, true, true)} L
          </h2>
        </div>
      </div>
      )}

      <div className="space-y-4">
        <div className="glass-surface bg-white p-4 sm:p-5 rounded-xl border border-neutral-200 shadow-sm flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
          <div className="w-full sm:flex-1 sm:min-w-[200px] space-y-1">
            <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Search</label>
            <div className="flex items-center gap-2.5 bg-white border border-neutral-200 px-3 h-10 rounded-lg">
              <Search className="text-on-surface-variant shrink-0" size={16} />
              <input 
                placeholder="Truck Reg or Driver..." 
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="flex-1 min-w-0 bg-transparent border-none focus:ring-0 text-sm"
              />
            </div>
          </div>
          
          <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
            <DateInput 
              value={startDate}
              onChange={handleStartDateChange}
              max={endDate || undefined}
              label="From"
            />
          </div>

          <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
            <DateInput 
              value={endDate}
              onChange={handleEndDateChange}
              min={startDate || undefined}
              label="To"
            />
          </div>

          <div className="w-full sm:w-44 space-y-1">
            <label className="text-xs font-semibold text-on-surface-variant block mb-1">MCC Filter</label>
            <div className="flex items-center gap-2">
              <select 
                value={mccFilter} 
                onChange={e => setMccFilter(e.target.value)}
                className="flex-1 min-w-0 bg-white border border-neutral-200 rounded-lg text-sm font-semibold h-10 px-3"
              >
                <option value="all">All MCCs</option>
                {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
              </select>
              <button 
                onClick={() => setShowScanner(!showScanner)}
                className={cn(
                  "p-2 rounded-lg transition-colors h-10 shrink-0 border border-neutral-200",
                  showScanner ? "bg-primary text-white border-primary" : "bg-white text-primary hover:bg-neutral-50"
                )}
              >
                {showScanner ? <X size={18} /> : <QrCode size={18} />}
              </button>
            </div>
          </div>
        </div>

        {showScanner && (
          <div className="glass-surface bg-white p-4 rounded-xl border border-neutral-200 shadow-sm">
            <div id="reader-intake" className="max-w-sm mx-auto overflow-hidden rounded-lg"></div>
            <p className="text-center text-xs mt-2 text-on-surface-variant">Scan Truck QR Code to filter</p>
          </div>
        )}
      </div>

      <div className="glass-surface bg-white rounded-xl border border-neutral-200 shadow-sm overflow-x-auto custom-scrollbar-light">
        <table className="w-full text-left text-xs min-w-[700px]">
          <thead className="bg-neutral-50 border-b border-neutral-200 font-bold uppercase text-[11px] tracking-wider text-neutral-700">
            <tr>
              <th className="px-4 py-3 border-b border-neutral-200 w-10 text-center">No.</th>
              <th className="px-4 py-3 border-b border-neutral-200">Date</th>
              <th className="px-4 py-3 border-b border-neutral-200">Truck</th>
              <th className="px-4 py-3 border-b border-neutral-200">MCC</th>
              <th className="px-4 py-3 border-b border-neutral-200 text-right">Sent (L)</th>
              <th className="px-4 py-3 border-b border-neutral-200 text-right">Rec. (L)</th>
              <th className="px-4 py-3 border-b border-neutral-200 text-right">Diff (L)</th>
              <th className="px-4 py-3 border-b border-neutral-200 text-center">Status</th>
              <th className="px-4 py-3 border-b border-neutral-200 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {paginatedRecords.map((rec, index) => {
              const isExpanded = expandedId === rec.id;
              // ... rest unchanged ...
              const isTempFail = (rec.tempAtLoading || 0) > 6;
              const parsedPhValue = Number(String(rec.ph || '').replace(',', '.'));
              const isPhFail = isNaN(parsedPhValue) || parsedPhValue < 6.6 || parsedPhValue > 6.8;
              const isAlcoholFail = rec.alcoholTest === 'Fail';
              const isAntibioticFail = rec.antibiotic === 'Positive';
              const isOverallFail = isTempFail || isPhFail || isAlcoholFail || isAntibioticFail;

              return (
                <tr 
                  key={rec.id}
                  className={cn(
                    "hover:bg-neutral-50 transition-colors group whitespace-nowrap",
                    (canWrite || isAdmin) && "cursor-pointer",
                    expandedId === rec.id && "bg-neutral-50",
                    lastUpdatedId === rec.id && "animate-row-updated"
                  )}
                  onClick={() => {
                    if (!canWrite && !isAdmin) return;
                    const recToEdit = rec;
                    setEditingId(rec.id);
                    setExpandedId(rec.id);
                    setIntakeData({
                      qtyReceived: formatNumber(recToEdit.qtyReceived || recToEdit.litresLoaded, 2, true, true),
                      qtyRejected: recToEdit.qtyRejected !== undefined && recToEdit.qtyRejected !== null ? formatNumber(recToEdit.qtyRejected, 2, true, true) : '0.00',
                      resazurin: recToEdit.factoryResazurin || '6',
                      temp: recToEdit.factoryTemp || '',
                      ph: recToEdit.factoryPh || '',
                      alcoholTest: recToEdit.factoryAlcoholTest || 'Pass',
                      receivedAt: recToEdit.receivedAt ? recToEdit.receivedAt.split('T')[0] : getTanzaniaTodayStr(),
                      factoryRemarks: recToEdit.factoryRemarks || '',
                      status: recToEdit.factoryStatus || 'Received'
                    });
                  }}
                >
                  <td className="px-4 py-3 text-xs font-semibold text-on-surface-variant text-center tabular-nums">{(currentPage - 1) * pageSize + index + 1}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-semibold text-primary">Sent</span>
                          <span className="font-semibold">{safeFormat(rec.date, 'dd/MM/yyyy')}</span>
                          {rec._pendingSync && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">Queued</span>
                          )}
                        </div>
                        {rec.receivedAt && (
                          <div className="flex items-center gap-1.5 text-green-700">
                            <span className="text-[10px] font-semibold">Rec.</span>
                            <span className="font-semibold">{safeFormat(rec.receivedAt, 'dd/MM/yyyy')}</span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-bold group-hover:text-primary transition-colors">{rec.truckReg}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-on-surface-variant">
                      {mccs.find(m => m.id === rec.mccId)?.name || 'Unknown'}
                    </td>
                    <td className="px-4 py-3 text-xs font-bold text-green-700 text-right tabular-nums">{formatNumber(rec.litresLoaded, 2, true, true)} L</td>
                    <td className={cn(
                      "px-4 py-3 text-xs font-bold text-right tabular-nums",
                      !rec.qtyReceived ? "text-on-surface-variant" :
                      Number(rec.qtyReceived) >= Number(rec.litresLoaded) ? "text-green-700" : "text-error"
                    )}>
                      {rec.qtyReceived ? `${formatNumber(rec.qtyReceived, 2, true, true)} L` : '---'}
                    </td>
                    <td className={cn(
                      "px-4 py-3 text-xs font-bold text-right tabular-nums",
                      !rec.qtyReceived ? "text-on-surface-variant" :
                      (Number(rec.qtyReceived) - Number(rec.litresLoaded)) > 0 ? "text-green-700" : 
                      (Number(rec.qtyReceived) - Number(rec.litresLoaded)) < 0 ? "text-error" : "text-on-surface-variant"
                    )}>
                      {rec.qtyReceived ? `${(Number(rec.qtyReceived) - Number(rec.litresLoaded)) > 0 ? '+' : ''}${formatNumber(Number(rec.qtyReceived) - Number(rec.litresLoaded), 2, true, true)} L` : '---'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={cn(
                        "px-2 py-0.5 rounded-md text-[11px] font-bold uppercase w-fit inline-flex items-center",
                        rec.factoryStatus === 'Received' ? "bg-green-100 text-green-700" : 
                        rec.factoryStatus === 'Rejected' ? "bg-red-100 text-red-700" : 
                        "bg-primary text-white"
                      )}>
                        {rec.factoryStatus || 'In Transit'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all">
                        {canDelete && (
                          <button 
                            onClick={(e) => { e.stopPropagation(); handleDelete(rec); }}
                            className="bg-error/10 text-error p-1.5 rounded-lg hover:bg-error/20 transition-all cursor-pointer"
                            title="Delete Record"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                        {(canWrite || isAdmin) && (
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              const newEditingId = editingId === rec.id ? null : rec.id;
                              setEditingId(newEditingId);
                              if (newEditingId) {
                                setExpandedId(rec.id);
                                setIntakeData({
                                  qtyReceived: formatNumber(rec.qtyReceived || rec.litresLoaded, 2, true, true),
                                  qtyRejected: rec.qtyRejected !== undefined && rec.qtyRejected !== null ? formatNumber(rec.qtyRejected, 2, true, true) : '0.00',
                                  resazurin: rec.factoryResazurin || '6',
                                  temp: rec.factoryTemp || '',
                                  ph: rec.factoryPh || '',
                                  alcoholTest: rec.factoryAlcoholTest || 'Pass',
                                  receivedAt: rec.receivedAt ? rec.receivedAt.split('T')[0] : getTanzaniaTodayStr(),
                                  factoryRemarks: rec.factoryRemarks || '',
                                  status: rec.factoryStatus || 'Received'
                                });
                              }
                            }}
                            className={cn(
                              "px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shadow-sm flex items-center gap-1.5 relative z-20",
                              rec.factoryStatus === 'Received' 
                                ? "bg-green-600 text-white hover:bg-green-700" 
                                : "bg-primary text-white"
                            )}
                          >
                            {rec.factoryStatus === 'Received' ? <CheckCircle2 size={14} /> : <Truck size={14} />}
                            {rec.factoryStatus === 'Received' ? 'Update Hub' : 'Record Intake'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredRecords.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-5 py-12 text-center">
                    <div className="flex flex-col items-center gap-2 text-on-surface-variant">
                      <Truck size={28} />
                      <p className="text-xs font-semibold">No truck dispatches found.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

      <Modal
        isOpen={!!editingId && expandedId === editingId}
        onClose={() => { setEditingId(null); setExpandedId(null); }}
        title="Milk Receiving Unit & QA"
        icon={<Truck size={20} />}
        maxWidth="max-w-4xl"
      >
        {editingId && paginatedRecords.find(r => r.id === editingId) && (
          <div className="space-y-6">
            {(() => {
              const rec = paginatedRecords.find(r => r.id === editingId);
              const isTempFail = (rec.tempAtLoading || 0) > 6;
              const parsedPhValue = Number(String(rec.ph || '').replace(',', '.'));
              const isPhFail = isNaN(parsedPhValue) || parsedPhValue < 6.6 || parsedPhValue > 6.8;
              const isAlcoholFail = rec.alcoholTest === 'Fail';
              
              return (
                <div className="space-y-4 sm:space-y-5 min-w-0">
                  <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-primary/15">
                    <h3 className="text-xs font-semibold text-on-surface-variant mb-2.5 sm:mb-3">Sent From MCC Quality Results</h3>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 sm:gap-3">
                      <div className="bg-white p-2.5 rounded-lg border border-primary/15 shadow-sm min-w-0">
                        <p className="text-xs font-semibold text-on-surface-variant mb-0.5 flex items-center gap-1">
                          <Beaker size={12} className="text-primary shrink-0" /> Temp (MCC)
                        </p>
                        <p className={cn("font-bold text-sm sm:text-base tabular-nums", isTempFail ? "text-error" : "text-green-700")}>
                          {formatNumber(rec.tempAtLoading, 1)}°C
                        </p>
                      </div>
                      <div className="bg-white p-2.5 rounded-lg border border-primary/15 shadow-sm min-w-0">
                        <p className="text-xs font-semibold text-on-surface-variant mb-0.5 flex items-center gap-1">
                          <Beaker size={12} className="text-primary shrink-0" /> pH (MCC)
                        </p>
                        <p className={cn("font-bold text-sm sm:text-base tabular-nums", isPhFail ? "text-error" : "text-green-700")}>
                          {formatNumber(rec.ph, 1)}
                        </p>
                      </div>
                      <div className="bg-white p-2.5 rounded-lg border border-primary/15 shadow-sm min-w-0">
                        <p className="text-xs font-semibold text-on-surface-variant mb-0.5 flex items-center gap-1">
                          <Beaker size={12} className="text-primary shrink-0" /> Alcohol (MCC)
                        </p>
                        <p className={cn("font-bold text-sm sm:text-base", isAlcoholFail ? "text-error" : "text-green-700")}>
                          {rec.alcoholTest}
                        </p>
                      </div>
                      <div className="bg-white p-2.5 rounded-lg border border-primary/15 shadow-sm flex flex-col justify-center min-w-0">
                        <p className="text-xs font-semibold text-on-surface-variant mb-0.5 flex items-center gap-1">
                          <Beaker size={12} className="text-primary shrink-0" /> Resazurin
                        </p>
                        <ResazurinBadge value={rec.resazurin} className="w-full justify-center py-1" />
                      </div>
                      <div className="bg-white p-2.5 rounded-lg border border-primary/15 shadow-sm min-w-0 col-span-2 md:col-span-1">
                        <p className="text-xs font-semibold text-on-surface-variant mb-0.5 flex items-center gap-1">
                          <Beaker size={12} className="text-primary shrink-0" /> Density (MCC)
                        </p>
                        <p className="font-bold text-sm sm:text-base text-primary tabular-nums">{formatNumber(rec.density, 3)}</p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3.5 sm:space-y-4">
                    <h3 className="text-sm font-bold flex items-center gap-2 text-on-surface">
                      <Save size={16} className="text-primary shrink-0" /> Record MRU & QA Parameters
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                      <div className="space-y-1 min-w-0">
                        <DateInput 
                          value={intakeData.receivedAt} 
                          onChange={val => setIntakeData({...intakeData, receivedAt: val})}
                          label="Received Date"
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Quantity Received (L)</label>
                        <input 
                          type="text" 
                          inputMode="decimal" 
                          value={intakeData.qtyReceived} 
                          onChange={e => setIntakeData({...intakeData, qtyReceived: e.target.value})}
                          onBlur={e => setIntakeData({...intakeData, qtyReceived: e.target.value.trim() ? formatNumber(e.target.value, 2, true, true) : ''})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-bold tabular-nums transition-all"
                          placeholder={formatNumber(rec.litresLoaded, 2, true, true)}
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Collection Status</label>
                        <select 
                          value={intakeData.status} 
                          onChange={e => setIntakeData({...intakeData, status: e.target.value})}
                          className={cn(
                            "w-full min-w-0 border border-primary/15 rounded-xl text-sm font-bold h-11 px-3.5 sm:px-4 transition-all",
                            intakeData.status === 'Received' ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"
                          )}
                        >
                          <option value="Received">Received</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Resazurin (Factory)</label>
                        <select 
                          value={intakeData.resazurin} 
                          onChange={e => setIntakeData({...intakeData, resazurin: e.target.value})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold"
                        >
                          {RESAZURIN_SCALE.map(grade => (
                            <option key={grade.value} value={grade.value}>{grade.label} ({grade.description})</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Temp (°C) (Factory)</label>
                        <input 
                          type="text" inputMode="decimal"
                          value={intakeData.temp} 
                          onChange={e => setIntakeData({...intakeData, temp: e.target.value.replace(',', '.')})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums"
                          placeholder="---"
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">pH (Factory)</label>
                        <input 
                          type="text" inputMode="decimal"
                          value={intakeData.ph} 
                          onChange={e => setIntakeData({...intakeData, ph: e.target.value.replace(',', '.')})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold tabular-nums"
                          placeholder="---"
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Quantity Rejected (L)</label>
                        <input 
                          type="text" 
                          inputMode="decimal" 
                          value={intakeData.qtyRejected} 
                          onChange={e => setIntakeData({...intakeData, qtyRejected: e.target.value})}
                          onBlur={e => setIntakeData({...intakeData, qtyRejected: e.target.value.trim() ? formatNumber(e.target.value, 2, true, true) : '0.00'})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 text-error font-bold tabular-nums"
                          placeholder="0.00"
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                         <label className="text-xs font-semibold text-on-surface-variant block mb-1">Alcohol Test (Factory)</label>
                         <select 
                            value={intakeData.alcoholTest} 
                            onChange={e => setIntakeData({...intakeData, alcoholTest: e.target.value})}
                            className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-semibold"
                          >
                            <option value="Pass">Pass</option>
                            <option value="Fail">Fail</option>
                          </select>
                      </div>
                      <div className="space-y-1 min-w-0 sm:col-span-1 lg:col-span-1">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Difference (L)</label>
                        <div className={cn(
                          "w-full bg-white border border-primary/15 rounded-xl text-sm h-11 px-3.5 sm:px-4 font-bold tabular-nums flex items-center",
                          (Number(intakeData.qtyReceived) - Number(rec.litresLoaded)) > 0 ? "text-green-700" : 
                          (Number(intakeData.qtyReceived) - Number(rec.litresLoaded)) < 0 ? "text-error" : "text-on-surface-variant"
                        )}>
                          {(Number(intakeData.qtyReceived) - Number(rec.litresLoaded)) > 0 ? '+' : ''}
                          {formatNumber(Number(intakeData.qtyReceived) - Number(rec.litresLoaded), 2, true, true)} L
                        </div>
                      </div>
                      <div className="space-y-1 min-w-0 sm:col-span-2 lg:col-span-3">
                        <label className="text-xs font-semibold text-on-surface-variant block mb-1">Factory Remarks</label>
                        <textarea 
                          value={intakeData.factoryRemarks} 
                          onChange={e => setIntakeData({...intakeData, factoryRemarks: e.target.value})}
                          className="w-full min-w-0 bg-white border border-primary/15 rounded-xl text-sm h-16 sm:h-20 p-3 sm:p-4 font-medium"
                          placeholder="Add any additional notes from factory intake..."
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-primary/15">
                    <button 
                      onClick={() => { setEditingId(null); setExpandedId(null); }}
                      className="w-full sm:w-auto px-6 py-2.5 rounded-xl font-bold text-xs text-on-surface-variant hover:bg-primary/[0.06] transition-all text-center"
                    >
                      Cancel
                    </button>
                    <button 
                      onClick={() => handleSave(rec.id, rec.litresLoaded)}
                      disabled={isSaving}
                      className="w-full sm:w-auto justify-center bg-primary text-white px-6 sm:px-8 py-2.5 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      {isSaving ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Save size={16} /> Complete Intake Report</>}
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Pagination Controls */}
      {filteredRecords.length > pageSize && (
        <div className="glass-surface bg-white/95 rounded-xl border border-primary/15 shadow-sm px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 tabular-nums">
          <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left">
            Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, filteredRecords.length)}</span> of <span className="font-bold text-on-surface">{filteredRecords.length}</span> records
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <button 
              onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              className="px-3 sm:px-4 py-2 bg-white border border-primary/20 rounded-lg text-xs font-bold hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              Previous
            </button>
            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) pageNum = i + 1;
                else if (currentPage <= 3) pageNum = i + 1;
                else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                else pageNum = currentPage - 2 + i;

                return (
                  <button
                    key={pageNum}
                    onClick={() => setCurrentPage(pageNum)}
                    className={cn(
                      "w-8 h-8 sm:w-10 sm:h-10 rounded-lg text-xs font-bold transition-all",
                      currentPage === pageNum ? "bg-primary text-white shadow-md" : "bg-white border border-primary/20 hover:bg-primary/5"
                    )}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            <button 
              onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
              disabled={currentPage === totalPages}
              className="px-3 sm:px-4 py-2 bg-white border border-primary/20 rounded-lg text-xs font-bold hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              Next
            </button>
          </div>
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
