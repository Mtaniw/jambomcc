import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, doc, deleteDoc, updateDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  Search,
  FileDown,
  Printer,
  Share2,
  AlertCircle,
  FileSpreadsheet,
  Edit2,
  Trash2,
  X,
  Save,
  Check,
  AlertTriangle,
  ArrowLeft,
  Droplets,
  Hash,
  BarChart3,
  Clock,
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfMonth } from 'date-fns';
import { getTanzaniaDate, safeFormat, getTanzaniaTodayStr } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, UndoToastBanner } from '../components/MicroMotions';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { TypeAhead } from '../components/TypeAhead';

const REJECTION_REASONS: { [key: string]: string } = {
  A: 'Adulteration — Water / Soda / Other',
  D: 'High Dirt Content / Sediment',
  S: 'Sour Milk / High Acidity',
  T: 'Abnormal Taste or Smell',
  C: 'High Temperature at Collection',
  M: 'Mixed / Cross-Contaminated Milk',
  R: 'Reserving Tank',
};

const TEST_CODES = [
  { code: 'AT', name: 'Alcohol Test (80% Ethanol)', standard: 'Negative (No Clotting)' },
  { code: 'LT', name: 'Lactometer / Density Test', standard: '1.028 – 1.033 g/mL' },
  { code: 'MT', name: 'Methylene Blue Reduction Test (MBRT)', standard: '> 30 minutes' },
  { code: 'pH', name: 'pH Strip Test', standard: '6.6 – 6.8' },
  { code: 'ST', name: 'Sensory Test (Smell / Color / Taste)', standard: 'Normal appearance' },
  { code: 'None', name: 'None', standard: 'N/A' },
];

export default function RejectReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [rejects, setRejects] = useState<any[]>(() => readCachedCollection('rejects'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [sellers, setSellers] = useState<any[]>(() => readCachedCollection('sellers'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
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

  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);

  const raiseError = (msg: string) => {
    setActionError(msg);
    setErrorTick((n) => n + 1);
  };

  const [formData, setFormData] = useState({
    mccId: '',
    sellerName: '',
    time: '',
    litersRejected: '',
    temp: '',
    phAcidity: '',
    rejectionReason: 'A',
    testCode: 'AT',
    actionTaken: 'Returned to Seller',
    remarks: '',
    date: '',
  });

  const isActualAdmin = Boolean(profile && (profile.role === 'Admin' || profile.role === 'Super User'));
  const isGlobalViewer = Boolean(
    isActualAdmin ||
      (profile &&
        [
          'Super User',
          'Admin',
          'Milk Receiving Unit (MRU)',
          'Field Extension Officer',
          'Supervisor',
          'Manager',
          'Director',
          'Quality Controller',
        ].includes(effectiveRole as string))
  );
  const reportsAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);
  const roleDefaultCanWrite = Boolean(
    isActualAdmin || (profile && ['Super User', 'Admin', 'Quality Controller', 'Cashier'].includes(effectiveRole as string))
  );
  const rejectsAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Rejects', roleDefaultCanWrite);
  const canWrite = rejectsAccess.canWrite;
  const canDelete = isActualAdmin ? true : rejectsAccess.hasCustomOverride ? rejectsAccess.canDelete : false;

  useEffect(() => {
    const unsubscribeMccs = onSnapshot(
      collection(db, 'mccs'),
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('mccs', list);
        setMccs(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'mccs')
    );

    const unsubscribeSellers = onSnapshot(
      collection(db, 'sellers'),
      (snapshot) => {
        const list = snapshot.docs.map((doc) => {
          const data = doc.data();
          const smccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
          return { id: doc.id, ...data, mccIds: smccIds };
        });
        cacheLocalCollection('sellers', list);
        setSellers(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'sellers')
    );

    return () => {
      unsubscribeMccs();
      unsubscribeSellers();
    };
  }, []);

  useEffect(() => {
    if (!profile) return;

    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;
    const q = query(collection(db, 'rejects'), where('date', '>=', qStart), where('date', '<=', qEnd));

    const unsubscribeRejects = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
          _pendingSync: d.metadata.hasPendingWrites,
        }));
        cacheLocalCollection('rejects', list);
        setRejects(list);
        setLoading(false);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rejects')
    );

    return () => {
      unsubscribeRejects();
    };
  }, [profile, startDate, endDate]);

  const reportData = useMemo(() => {
    const filtered = rejects.filter((r) => {
      let matchesAccess = true;
      if (!isGlobalViewer) {
        if (profile?.mccIds && profile.mccIds.length > 0) {
          const mccNames = profile.mccIds.map((id) => mccs.find((m) => m.id === id)?.name).filter(Boolean);
          const allowedIds = [...profile.mccIds, ...mccNames];
          matchesAccess = allowedIds.includes(r.mccId) || allowedIds.some((n) => r.mccId?.includes(n));
        } else {
          matchesAccess = false;
        }
      }

      const matchesMcc =
        selectedMccId === 'all' || r.mccId === selectedMccId || mccs.find((m) => m.id === selectedMccId)?.name === r.mccId;

      const reasonText = REJECTION_REASONS[r.rejectionReason] || r.rejectionReason || '';
      const matchesSearch =
        (r.sellerName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        reasonText.toLowerCase().includes(searchTerm.toLowerCase());

      return matchesAccess && matchesMcc && matchesSearch;
    });

    const rows = filtered
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .map((r, idx) => ({
        no: idx + 1,
        ...r,
        mccName: mccs.find((m) => m.id === r.mccId)?.name || (mccs.some((m) => m.name === r.mccId) ? r.mccId : 'Unknown'),
        reasonDisplay: REJECTION_REASONS[r.rejectionReason] || r.rejectionReason || 'N/A',
      }));

    const totals = rows.reduce(
      (acc, row) => ({
        liters: acc.liters + (Number(row.litersRejected) || 0),
        count: acc.count + 1,
      }),
      { liters: 0, count: 0 }
    );

    const reasonMap = new Map<string, { code: string; reason: string; liters: number; count: number }>();
    rows.forEach((row) => {
      const code = row.rejectionReason || 'Other';
      const existing = reasonMap.get(code) || {
        code,
        reason: REJECTION_REASONS[code] || code,
        liters: 0,
        count: 0,
      };
      existing.liters += Number(row.litersRejected) || 0;
      existing.count += 1;
      reasonMap.set(code, existing);
    });

    const reasonBreakdown = Array.from(reasonMap.values())
      .map((r) => ({ ...r, liters: Number(r.liters.toFixed(2)) }))
      .sort((a, b) => b.liters - a.liters);

    const topReason = reasonBreakdown[0] || null;
    const avgPerCase = totals.count > 0 ? totals.liters / totals.count : 0;

    const label = `${safeFormat(startDate, 'dd/MM')} - ${safeFormat(endDate, 'dd/MM/yyyy')}`;

    return { rows, totals, reasonBreakdown, topReason, avgPerCase, label };
  }, [rejects, mccs, selectedMccId, searchTerm, startDate, endDate, isGlobalViewer, profile?.mccIds]);

  const handleEdit = (rec: any) => {
    setSelectedRecord(rec);
    setFormData({
      mccId: rec.mccId,
      sellerName: rec.sellerName,
      time: rec.time,
      litersRejected: rec.litersRejected.toString(),
      temp: rec.temp?.toString() || '',
      phAcidity: rec.phAcidity || '',
      rejectionReason: rec.rejectionReason,
      testCode: rec.testCode || 'AT',
      actionTaken: rec.actionTaken,
      remarks: rec.remarks || '',
      date: rec.date,
    });
    setIsEditing(true);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord || !canWrite || isSubmitting) return;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const targetId = selectedRecord.id;
      const res = await offlineSafeWrite(
        updateDoc(doc(db, 'rejects', targetId), {
          ...formData,
          litersRejected: Number(formData.litersRejected),
          temp: Number(formData.temp || 0),
          updatedAt: new Date().toISOString(),
        }),
        'rejects_update'
      );
      setIsEditing(false);
      setSelectedRecord(null);
      setLastUpdatedId(targetId);
      window.setTimeout(() => setLastUpdatedId((prev) => (prev === targetId ? null : prev)), 1800);
      setSuccessMsg(res.queuedOffline ? 'Reject updated offline — queued for sync.' : 'Reject record updated.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      handleFirestoreError(error, OperationType.UPDATE, 'rejects');
      raiseError(error?.message || 'Failed to update reject record.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (rec: any) => {
    if (!canDelete) return;
    const { id, _pendingSync, no, mccName, reasonDisplay, ...restorePayload } = rec;
    try {
      await offlineSafeWrite(deleteDoc(doc(db, 'rejects', id)), 'rejects_delete');
      setUndoDeleted({ id, payload: restorePayload, label: rec.sellerName || 'Reject record' });
    } catch (error: any) {
      handleFirestoreError(error, OperationType.DELETE, `rejects/${id}`);
      raiseError(error?.message || 'Could not delete reject record.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'rejects', item.id), item.payload), 'rejects_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId((prev) => (prev === item.id ? null : prev)), 1800);
      setSuccessMsg('Deleted reject record restored.');
      window.setTimeout(() => setSuccessMsg(null), 3500);
    } catch (error: any) {
      raiseError('Failed to restore reject record: ' + error.message);
    }
  };

  const exportToExcel = () => {
    const data = reportData.rows.map((r) => ({
      'No.': r.no,
      Date: safeFormat(r.date, 'dd/MM/yyyy'),
      MCC: r.mccName,
      Seller: r.sellerName,
      'Liters Rejected': r.litersRejected,
      Reason: r.reasonDisplay,
      Remarks: r.remarks || '',
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rejects');
    XLSX.writeFile(wb, `Reject_Report_${safeFormat(startDate, 'dd-MM-yyyy')}_to_${safeFormat(endDate, 'dd-MM-yyyy')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Jambo Food Products Ltd', 14, 15);
    doc.setFontSize(14);
    doc.text(`Reject Report - ${reportData.label}`, 14, 22);
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, 28);

    const tableData = reportData.rows.map((r) => [r.no, r.date, r.mccName, r.sellerName, r.litersRejected, r.reasonDisplay]);

    autoTable(doc, {
      startY: 35,
      head: [['No.', 'Date', 'MCC', 'Seller', 'Liters', 'Reason']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    doc.save(`Reject_Report_${startDate}_to_${endDate}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF();
        doc.text('Jambo Food Products Ltd', 14, 15);
        doc.text(`Reject Report - ${reportData.label}`, 14, 22);
        const tableData = reportData.rows.map((r) => [r.no, r.date, r.sellerName, r.litersRejected, r.reasonDisplay]);
        autoTable(doc, {
          startY: 30,
          head: [['No.', 'Date', 'Seller', 'Liters', 'Reason']],
          body: tableData,
          headStyles: { fillColor: [192, 23, 26] },
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Reject_Report_${startDate}_to_${endDate}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Reject Report',
          text: `Reject Report for ${reportData.label}`,
          files: [file],
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      raiseError('Sharing is not supported on this browser. Please use the download buttons.');
    }
  };

  const totalPages = Math.ceil(reportData.rows.length / pageSize);
  const paginatedRows = reportData.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (!reportsAccess.canRead) {
    return (
      <div className="flex flex-col items-center justify-center p-20 bg-white rounded-2xl border border-neutral-200 shadow-xs">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Restricted</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view reject reports.</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-6 pb-10', loading && 'opacity-60')}>
      {loading && rejects.length === 0 && (
        <div className="flex justify-center p-16">
          <LiquidPillLoader size="lg" label="Loading reject report..." />
        </div>
      )}

      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Milk Rejection Quality Audit</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Period: {reportData.label}</p>
            <p>MCC: {selectedMccId === 'all' ? 'All MCCs' : mccs.find((m) => m.id === selectedMccId)?.name}</p>
          </div>
        </div>
      </div>

      {/* Screen Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className="p-2 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer shrink-0"
            title="Back to Reports Center"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface-variant">
              <button
                type="button"
                onClick={() => navigate('/reports')}
                className="hover:text-primary transition-colors cursor-pointer"
              >
                Reports Center
              </button>
              <span>/</span>
              <span className="text-primary font-bold">Quality Control</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <AlertTriangle className="text-primary shrink-0" size={22} />
              <span>Reject Report</span>
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer size={16} />
            <span className="hidden sm:inline">Print</span>
          </button>
          <DownloadProgressButton
            onDownload={exportToExcel}
            label="Excel"
            icon={<FileSpreadsheet size={16} />}
            className="px-3 py-2 bg-green-600 text-white border border-green-700 rounded-lg text-xs font-bold hover:bg-green-700 whitespace-nowrap"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            label="PDF"
            icon={<FileDown size={16} />}
            className="px-3 py-2 bg-primary text-white border border-primary rounded-lg text-xs font-bold hover:bg-primary-dim whitespace-nowrap"
            title="Export to PDF"
          />
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-secondary text-white rounded-lg text-xs font-bold hover:bg-secondary-dim cursor-pointer whitespace-nowrap"
          >
            <Share2 size={16} />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl flex items-center gap-2 text-xs font-bold animate-micro-pop print:hidden">
          <Check size={16} className="animate-check-draw shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {actionError && (
        <div
          key={errorTick}
          className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2 print:hidden animate-error-shake"
        >
          <AlertTriangle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200 shadow-xs flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px] space-y-1">
          <label className="text-xs font-semibold text-on-surface-variant block">Search Seller or Reason</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input
              placeholder="Search seller or reason..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-white border border-neutral-200 rounded-lg text-sm h-10 transition-colors focus:border-primary focus:outline-none"
            />
          </div>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput value={startDate} onChange={handleStartDateChange} max={endDate || undefined} label="From" />
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput value={endDate} onChange={handleEndDateChange} min={startDate || undefined} label="To" />
        </div>
        <div className="w-full sm:w-48 space-y-1">
          <label className="text-xs font-semibold text-on-surface-variant block">MCC Filter</label>
          <select
            value={selectedMccId}
            onChange={(e) => setSelectedMccId(e.target.value)}
            className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-semibold h-10 transition-colors"
          >
            <option value="all">All MCCs</option>
            {mccs.map((mcc) => (
              <option key={mcc.id} value={mcc.id}>
                {mcc.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Unified KPI Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Liters Rejected</p>
              <Droplets size={16} className="text-error shrink-0" />
            </div>
            <p className="text-2xl font-black text-error tabular-nums mt-2">{formatNumber(reportData.totals.liters, 2, false, true)} L</p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">{reportData.label}</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Reject Incidents</p>
              <Hash size={16} className="text-on-surface-variant shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">{formatNumber(reportData.totals.count, 0, false, true)}</p>
            <p className="text-xs text-on-surface-variant mt-1.5">Flagged milk deliveries</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Avg Volume / Incident</p>
              <AlertTriangle size={16} className="text-amber-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {formatNumber(reportData.avgPerCase, 1, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Mean rejected batch size</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Leading Cause</p>
              <AlertCircle size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-lg font-extrabold text-on-surface truncate mt-2">
              {reportData.topReason ? `Code ${reportData.topReason.code}` : 'None'}
            </p>
            <p className="text-xs text-on-surface-variant truncate mt-1.5">
              {reportData.topReason
                ? `${formatNumber(reportData.topReason.liters, 1, false, true)} L (${reportData.topReason.count} cases)`
                : 'No rejects recorded'}
            </p>
          </div>
        </div>
      </div>

      {/* Rejection Reasons Breakdown Chart */}
      {reportData.reasonBreakdown.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
              <BarChart3 size={18} className="text-primary" />
              <span>Rejected Liters by Quality Reason Code</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Root-cause volume distribution to guide field extension &amp; quality interventions
            </p>
          </div>

          <div className="h-[230px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={210}>
              <BarChart data={reportData.reasonBreakdown} margin={{ top: 10, right: 16, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis
                  dataKey="code"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 700 }}
                  tickFormatter={(c) => `Code ${c}`}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={50}
                  tickCount={5}
                  domain={[0, 'auto']}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                  tickFormatter={(v) => `${Math.round(Number(v))}L`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #E5E5E5',
                    boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                    fontSize: '12px',
                    padding: '10px 12px',
                  }}
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.reason || ''}
                  formatter={(value: any) => [`${formatNumber(Number(value), 2)} L`, 'Rejected Volume']}
                />
                <Bar dataKey="liters" name="Rejected Liters" fill="#DC2626" radius={[4, 4, 0, 0]} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Rejects Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-50/80 font-bold uppercase text-[11px] tracking-wider text-neutral-600 border-b border-neutral-200">
              <tr>
                <th className="px-6 py-3.5">No.</th>
                <th className="px-6 py-3.5">Date</th>
                <th className="px-6 py-3.5">MCC</th>
                <th className="px-6 py-3.5">Seller</th>
                <th className="px-6 py-3.5 text-right">Liters</th>
                <th className="px-6 py-3.5">Reason</th>
                <th className="px-6 py-3.5 text-right print:hidden">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {paginatedRows.map((row) => (
                <tr
                  key={row.id}
                  className={cn('hover:bg-neutral-50/80 transition-colors', lastUpdatedId === row.id && 'animate-row-updated')}
                >
                  <td className="px-6 py-3.5 text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-3.5 tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{safeFormat(row.date, 'dd/MM/yyyy')}</span>
                      {row._pendingSync && (
                        <span className="inline-flex items-center gap-1 text-amber-700 text-[11px] font-bold">
                          <Clock size={12} /> Queued
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-3.5 text-on-surface-variant">{row.mccName}</td>
                  <td className="px-6 py-3.5 font-bold text-on-surface">{row.sellerName}</td>
                  <td className="px-6 py-3.5 text-right font-bold text-error tabular-nums">
                    {formatNumber(row.litersRejected, 2)} L
                  </td>
                  <td className="px-6 py-3.5">
                    <div className="text-xs">
                      <span className="font-bold text-error">Code {row.rejectionReason}</span>
                      <span className="text-on-surface-variant ml-1.5">· {row.reasonDisplay}</span>
                    </div>
                  </td>
                  <td className="px-6 py-3.5 text-right print:hidden">
                    {canWrite && (
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleEdit(row)}
                          className="p-1.5 text-primary hover:bg-primary/[0.06] rounded-lg cursor-pointer"
                          title="Edit record"
                        >
                          <Edit2 size={16} />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(row)}
                            className="p-1.5 text-error hover:bg-red-50 rounded-lg cursor-pointer"
                            title="Delete record"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {paginatedRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-sm text-on-surface-variant">
                    No rejects found for this period
                  </td>
                </tr>
              )}
            </tbody>
            {reportData.rows.length > 0 && (
              <tfoot className="bg-neutral-50/80 font-bold border-t border-neutral-200">
                <tr className="tabular-nums">
                  <td colSpan={4} className="px-6 py-4 text-right text-xs uppercase tracking-wider text-on-surface-variant">
                    Grand Totals
                  </td>
                  <td className="px-6 py-4 text-right text-error text-base font-extrabold">
                    {formatNumber(reportData.totals.liters, 2)} L
                  </td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="bg-white px-4 sm:px-6 py-4 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
            <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left tabular-nums">
              Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to{' '}
              <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, reportData.rows.length)}</span> of{' '}
              <span className="font-bold text-on-surface">{reportData.rows.length}</span> records
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 transition-all"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                className="px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 transition-all"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {isEditing && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-1.5 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-4 z-50 overscroll-contain">
          <div className="bg-white rounded-2xl border border-neutral-200 w-full max-w-2xl min-w-0 max-h-[92dvh] sm:max-h-[90dvh] flex flex-col p-4 sm:p-6 shadow-xl overflow-hidden">
            <div className="flex justify-between items-center gap-2 pb-3 mb-4 border-b border-neutral-200 shrink-0">
              <h2 className="text-base sm:text-xl font-bold break-words">Edit Reject Record</h2>
              <button type="button" onClick={() => setIsEditing(false)} className="p-1.5 hover:bg-neutral-100 rounded-lg shrink-0">
                <X size={20} />
              </button>
            </div>
            <form
              onSubmit={handleUpdate}
              className="space-y-3.5 sm:space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-h-0 pr-0.5 custom-scrollbar-light"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">MCC</label>
                  <select
                    value={formData.mccId}
                    onChange={(e) => setFormData({ ...formData, mccId: e.target.value })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-medium"
                    required
                  >
                    {mccs.map((mcc) => (
                      <option key={mcc.id} value={mcc.id}>
                        {mcc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Seller Name</label>
                  <TypeAhead
                    items={sellers.filter(
                      (s) =>
                        !formData.mccId ||
                        (s.mccIds && s.mccIds.includes(formData.mccId)) ||
                        mccs.find((m) => m.id === formData.mccId)?.name === s.mccId
                    )}
                    onSelect={(seller) => setFormData({ ...formData, sellerName: seller.name })}
                    onClear={() => setFormData({ ...formData, sellerName: '' })}
                    labelExtractor={(s) => s.name}
                    subLabelExtractor={(s) => {
                      if (!s.mccIds || s.mccIds.length === 0) return 'No MCC';
                      return s.mccIds
                        .map((id: string) => mccs.find((m) => m.id === id)?.name)
                        .filter(Boolean)
                        .join(', ');
                    }}
                    placeholder="Type to search seller..."
                    defaultValue={formData.sellerName}
                    required
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <DateInput value={formData.date} onChange={(val) => setFormData({ ...formData, date: val })} label="Date" />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Time</label>
                  <input
                    type="time"
                    value={formData.time}
                    onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm tabular-nums"
                    required
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Liters Rejected</label>
                  <input
                    type="number"
                    step="any"
                    value={formData.litersRejected}
                    onChange={(e) => setFormData({ ...formData, litersRejected: e.target.value })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-bold tabular-nums"
                    required
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Temp (°C)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formData.temp}
                    onChange={(e) => setFormData({ ...formData, temp: e.target.value.replace(',', '.') })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-bold tabular-nums"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">pH / Acidity</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formData.phAcidity}
                    onChange={(e) => setFormData({ ...formData, phAcidity: e.target.value.replace(',', '.') })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-bold tabular-nums"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Rejection Reason</label>
                  <select
                    value={formData.rejectionReason}
                    onChange={(e) => setFormData({ ...formData, rejectionReason: e.target.value })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-medium"
                  >
                    {Object.entries(REJECTION_REASONS).map(([code, reason]) => (
                      <option key={code} value={code}>
                        {code} - {reason}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="text-xs font-semibold text-on-surface-variant block">Test Code</label>
                  <select
                    value={formData.testCode}
                    onChange={(e) => setFormData({ ...formData, testCode: e.target.value })}
                    className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm font-medium"
                  >
                    {TEST_CODES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.code} - {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-on-surface-variant block">Remarks</label>
                <textarea
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  className="w-full min-w-0 bg-white border border-neutral-200 rounded-lg p-3 text-sm"
                  rows={2}
                />
              </div>
              <div className="pt-3 border-t border-neutral-200 flex flex-col-reverse sm:flex-row gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="w-full sm:flex-1 px-4 py-2.5 font-bold text-xs text-on-surface-variant bg-white border border-neutral-200 rounded-xl hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full sm:flex-1 px-4 py-2.5 bg-primary text-white rounded-xl font-bold text-xs shadow-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? <LiquidPillLoader inline tone="white" size="xs" /> : <><Save size={16} /> Save Changes</>}
                </button>
              </div>
            </form>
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
