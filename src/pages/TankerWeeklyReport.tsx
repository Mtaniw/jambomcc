import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  FileDown,
  Printer,
  Share2,
  Calendar,
  AlertCircle,
  FileSpreadsheet,
  Truck,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  X,
  ArrowLeft,
  Clock,
  BarChart3,
  Scale,
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfMonth, parseISO } from 'date-fns';
import { getTanzaniaDate, safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { getResazurinGrade } from '../lib/qualityConstants';
import { ResazurinBadge } from '../components/ResazurinBadge';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export default function TankerWeeklyReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('truck_qa'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [mccFilter, setMccFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [dateRange, setDateRange] = useState({
    start: format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'),
    end: format(getTanzaniaDate(), 'yyyy-MM-dd'),
  });

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const allowedRoles = ['Cashier', 'Manager', 'Supervisor', 'Director', 'Admin', 'Super User'];
  const roleAllowed = Boolean(
    profile && (allowedRoles.includes(profile.role) || allowedRoles.includes(effectiveRole as string))
  );
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);
  const hasAccess = Boolean(
    profile && (pageAccess.hasCustomOverride ? pageAccess.canRead : roleAllowed && pageAccess.canRead)
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [records, mccFilter]);

  useEffect(() => {
    if (!profile || !hasAccess) return;

    const unsubscribeMccs = onSnapshot(
      collection(db, 'mccs'),
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('mccs', list);
        setMccs(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'mccs')
    );

    const qStart = !dateRange.end || dateRange.start <= dateRange.end ? dateRange.start : dateRange.end;
    const qEnd = !dateRange.start || dateRange.end >= dateRange.start ? dateRange.end : dateRange.start;
    const q = query(
      collection(db, 'truck_qa'),
      where('date', '>=', qStart),
      where('date', '<=', qEnd),
      orderBy('date', 'desc')
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('truck_qa', list);
        setRecords(list);
        setLoading(false);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa')
    );

    return () => {
      unsubscribeMccs();
      unsubscribe();
    };
  }, [profile, hasAccess, dateRange.start, dateRange.end]);

  const reportData = useMemo(() => {
    const displayRecords = [...records]
      .filter((rec) => {
        const matchesMcc =
          mccFilter === 'all' || rec.mccId === mccFilter || mccs.find((m) => m.id === mccFilter)?.name === rec.mccId;
        return matchesMcc;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const totals = displayRecords.reduce(
      (acc, rec) => {
        const sent = Number(rec.litresLoaded) || 0;
        const received = Number(rec.qtyReceived) || 0;
        return {
          sent: acc.sent + sent,
          received: acc.received + received,
          diff: acc.diff + (sent - received),
        };
      },
      { sent: 0, received: 0, diff: 0 }
    );

    const chartData = [...displayRecords]
      .slice(0, 12)
      .reverse()
      .map((rec) => ({
        label: `${safeFormat(rec.date, 'dd/MM')} · ${rec.truckReg || 'Truck'}`,
        sent: Number(rec.litresLoaded) || 0,
        received: Number(rec.qtyReceived) || 0,
      }));

    return {
      rows: displayRecords,
      totals,
      chartData,
    };
  }, [records, mccFilter, mccs]);

  const totalPages = Math.ceil(reportData.rows.length / pageSize);
  const paginatedRows = reportData.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const exportToExcel = () => {
    const data = reportData.rows.map((r) => ({
      Day: format(parseISO(r.date), 'EEEE'),
      MCC: mccs.find((m) => m.id === r.mccId)?.name || 'Unknown',
      'Date Sent': safeFormat(r.date, 'dd/MM/yyyy'),
      'Date Received': r.receivedAt ? safeFormat(r.receivedAt, 'dd/MM/yyyy') : 'Pending',
      'Liters Sent': r.litresLoaded,
      'Liters Received': r.qtyReceived || 0,
      Difference: r.litresLoaded - (r.qtyReceived || 0),
      'Driver Name': r.driverName,
      'Truck Reg': r.truckReg,
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Tanker Report');
    XLSX.writeFile(wb, `Tanker_Report_${safeFormat(dateRange.start, 'dd-MM-yyyy')}_${safeFormat(dateRange.end, 'dd-MM-yyyy')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF('l');
    doc.setFontSize(18);
    doc.text('Jambo Food Products Ltd', 14, 15);
    doc.setFontSize(14);
    doc.text('Tanker Loading & Delivery Report', 14, 22);
    doc.setFontSize(10);
    doc.text(`Period: ${safeFormat(dateRange.start)} to ${safeFormat(dateRange.end)}`, 14, 28);
    doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy p')}`, 14, 34);

    const tableData = reportData.rows.map((r) => [
      format(parseISO(r.date), 'EEE'),
      mccs.find((m) => m.id === r.mccId)?.name || 'Unknown',
      safeFormat(r.date),
      r.receivedAt ? safeFormat(r.receivedAt) : 'Pending',
      formatNumber(r.litresLoaded, 2),
      formatNumber(r.qtyReceived || 0, 2),
      formatNumber(r.litresLoaded - (r.qtyReceived || 0), 2),
      r.driverName,
      r.truckReg,
    ]);

    autoTable(doc, {
      startY: 40,
      head: [['Day', 'MCC', 'Sent', 'Recv', 'L Sent', 'L Recv', 'Diff', 'Driver', 'Truck']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    doc.save(`Tanker_Report_${dateRange.start}_${dateRange.end}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF('l');
        doc.text('Jambo Food Products Ltd', 14, 15);
        doc.text(`Tanker Report: ${safeFormat(dateRange.start)} - ${safeFormat(dateRange.end)}`, 14, 22);
        const tableData = reportData.rows.map((r) => [
          safeFormat(r.date),
          mccs.find((m) => m.id === r.mccId)?.name || 'Unknown',
          formatNumber(r.litresLoaded, 2),
          formatNumber(r.qtyReceived || 0, 2),
          r.truckReg,
        ]);
        autoTable(doc, {
          startY: 30,
          head: [['Date', 'MCC', 'Sent', 'Recv', 'Truck']],
          body: tableData,
          headStyles: { fillColor: [192, 23, 26] },
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Tanker_Report_${dateRange.start}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Tanker Loading & Delivery Report',
          text: `Tanker movement summary for ${safeFormat(dateRange.start)} - ${safeFormat(dateRange.end)}`,
          files: [file],
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      setActionError('Sharing is not supported on this browser. Please use the download buttons.');
      setErrorTick((n) => n + 1);
    }
  };

  if (!hasAccess) {
    return (
      <div className="flex flex-col items-center justify-center p-20 bg-white rounded-2xl border border-neutral-200 shadow-xs">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Denied</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view this report.</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-6 pb-10', loading && 'opacity-60')}>
      {loading && records.length === 0 && (
        <div className="flex justify-center p-16">
          <LiquidPillLoader size="lg" label="Loading tanker report..." />
        </div>
      )}

      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Tanker Loading &amp; Delivery Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>
              Period: {safeFormat(dateRange.start, 'dd/MM/yyyy')} - {safeFormat(dateRange.end, 'dd/MM/yyyy')}
            </p>
            <p>MCC: {mccFilter === 'all' ? 'All MCCs' : mccs.find((m) => m.id === mccFilter)?.name}</p>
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
              <span className="text-primary font-bold">Dispatch &amp; QA</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <Truck className="text-primary shrink-0" size={22} />
              <span>Tanker Loading &amp; Delivery Report</span>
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
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-secondary text-white rounded-lg text-xs font-bold hover:bg-secondary-dim transition-colors cursor-pointer whitespace-nowrap"
          >
            <Share2 size={16} />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div
          key={errorTick}
          className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2 print:hidden animate-error-shake"
        >
          <AlertCircle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200 shadow-xs flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <DateInput
            value={dateRange.start}
            onChange={(val) =>
              setDateRange((prev) => ({
                start: val,
                end: val && prev.end && val > prev.end ? val : prev.end,
              }))
            }
            max={dateRange.end || undefined}
            label="From"
          />
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <DateInput
            value={dateRange.end}
            onChange={(val) =>
              setDateRange((prev) => ({
                start: val && prev.start && val < prev.start ? val : prev.start,
                end: val,
              }))
            }
            min={dateRange.start || undefined}
            label="To"
          />
        </div>

        <div className="w-full sm:w-52">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">MCC Filter</label>
          <select
            value={mccFilter}
            onChange={(e) => setMccFilter(e.target.value)}
            className="w-full bg-white border border-neutral-200 rounded-lg text-sm font-semibold h-10 px-3 transition-colors"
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

      {/* Unified KPI Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Dispatches Logged</p>
              <Truck size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">{formatNumber(reportData.rows.length, 0, false, true)}</p>
            <p className="text-xs text-on-surface-variant mt-1.5">
              {reportData.rows.filter((r) => Boolean(r.receivedAt)).length} verified at factory
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Sent (MCC)</p>
              <Truck size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-primary tabular-nums mt-2">
              {formatNumber(reportData.totals.sent, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Loaded tank dispatch volume</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Received (Factory)</p>
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-emerald-700 tabular-nums mt-2">
              {formatNumber(reportData.totals.received, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Factory intake verification</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Transit Variance</p>
              <Scale size={16} className="text-error shrink-0" />
            </div>
            <p
              className={cn(
                'text-2xl font-black tabular-nums mt-2',
                reportData.totals.diff > 0 ? 'text-error' : 'text-emerald-700'
              )}
            >
              {formatNumber(reportData.totals.diff, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Sent minus factory received</p>
          </div>
        </div>
      </div>

      {/* Sent vs Received Reconciliation Chart */}
      {reportData.chartData.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
              <BarChart3 size={18} className="text-primary" />
              <span>Dispatch vs. Factory Intake Volume Comparison</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Recent tanker dispatches comparing MCC loaded volume against factory receipt
            </p>
          </div>

          <div className="h-[240px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
              <BarChart data={reportData.chartData} margin={{ top: 10, right: 16, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  minTickGap={16}
                  tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={54}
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
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '8px' }} />
                <Bar dataKey="sent" name="Sent (MCC)" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={32} />
                <Bar dataKey="received" name="Received (Factory)" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Dispatch List */}
      <div className="grid grid-cols-1 gap-3.5">
        {paginatedRows.map((row) => {
          const isExpanded = expandedId === row.id;
          const mcc = mccs.find((m) => m.id === row.mccId);

          return (
            <div
              key={row.id}
              className={cn(
                'bg-white rounded-2xl border transition-all duration-200 overflow-hidden',
                isExpanded ? 'border-primary shadow-sm' : 'border-neutral-200 shadow-xs hover:border-neutral-300'
              )}
            >
              <div
                className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 cursor-pointer"
                onClick={() => setExpandedId(isExpanded ? null : row.id)}
              >
                <div className="flex items-center gap-3.5">
                  <div
                    className={cn(
                      'p-2.5 rounded-xl border transition-colors',
                      isExpanded ? 'bg-primary border-primary text-white' : 'bg-neutral-50 border-neutral-200 text-primary'
                    )}
                  >
                    <Truck size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-base sm:text-lg text-on-surface">{row.truckReg}</h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant tabular-nums">
                      <span className="font-medium">{format(parseISO(row.date), 'EEEE')}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Calendar size={12} /> Sent: {safeFormat(row.date, 'dd/MM/yyyy')}
                      </span>
                      <span>·</span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 font-semibold',
                          row.receivedAt ? 'text-emerald-700' : 'text-amber-700'
                        )}
                      >
                        <CheckCircle2 size={12} /> Received: {row.receivedAt ? safeFormat(row.receivedAt, 'dd/MM/yyyy') : 'Pending'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="w-full lg:w-auto grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-3 sm:gap-8">
                  <div className="text-left sm:text-center">
                    <p className="text-[11px] font-semibold text-on-surface-variant">MCC</p>
                    <p className="font-bold text-sm truncate">{mcc?.name || 'Unknown'}</p>
                  </div>
                  <div className="text-left sm:text-center">
                    <p className="text-[11px] font-semibold text-on-surface-variant">Sent</p>
                    <p className="font-bold text-sm tabular-nums">{formatNumber(row.litresLoaded, 2)} L</p>
                  </div>
                  <div className="text-left sm:text-center">
                    <p className="text-[11px] font-semibold text-on-surface-variant">Received</p>
                    <p className="font-bold text-emerald-700 text-sm tabular-nums">{formatNumber(row.qtyReceived, 2)} L</p>
                  </div>
                  <div className="text-left sm:text-right sm:min-w-[110px] flex items-center justify-between sm:block col-span-2 sm:col-span-1">
                    <div>
                      <p className="text-[11px] font-semibold text-on-surface-variant">Status</p>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-xs font-bold mt-0.5',
                          row.receivedAt ? 'text-emerald-700' : 'text-amber-700'
                        )}
                      >
                        {row.receivedAt ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                        {row.factoryStatus || (row.receivedAt ? 'Received' : 'In Transit')}
                      </span>
                    </div>
                    <div className="text-on-surface-variant sm:hidden">
                      {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                    </div>
                  </div>
                  <div className="hidden sm:block text-on-surface-variant ml-2">
                    {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                  </div>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-neutral-200 p-5 sm:p-6 bg-neutral-50/60 space-y-6">
                  {/* Dispatch Details (From MCC) */}
                  <section>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-primary pb-2 mb-3 border-b border-neutral-200">
                      Dispatch Details (From MCC)
                    </h4>

                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Loading Temp</p>
                        <p className={cn('font-bold tabular-nums', row.tempAtLoading > 6 ? 'text-error' : 'text-on-surface')}>
                          {formatNumber(row.tempAtLoading, 2)}°C
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">pH Level</p>
                        <p className={cn('font-bold tabular-nums', row.ph < 6.6 || row.ph > 6.8 ? 'text-error' : 'text-on-surface')}>
                          {formatNumber(row.ph, 2)}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Alcohol Test</p>
                        <p className={cn('font-bold', row.alcoholTest === 'Fail' ? 'text-error' : 'text-on-surface')}>
                          {row.alcoholTest}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Density</p>
                        <p className="font-bold tabular-nums">{formatNumber(row.density, 3)}</p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Antibiotic</p>
                        <p className={cn('font-bold', row.antibiotic === 'Positive' ? 'text-error' : 'text-on-surface')}>
                          {row.antibiotic}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Organoleptic</p>
                        <p className="font-bold">{row.organoleptic}</p>
                      </div>

                      <div className="p-3 bg-white rounded-xl border border-neutral-200 md:col-span-2">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Resazurin Grade</p>
                        <div className="flex items-center gap-2">
                          <div
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: getResazurinGrade(row.resazurin).dotColor }}
                          />
                          <p className="font-bold text-sm">
                            {row.resazurin
                              ? `${getResazurinGrade(row.resazurin).label} - ${getResazurinGrade(row.resazurin).description}`
                              : 'N/A'}
                          </p>
                        </div>
                      </div>

                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Loaded Weight</p>
                        <p className="font-bold tabular-nums">{formatNumber(row.weightKg, 2, false, true)} KG</p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Seal Number</p>
                        <p className="font-bold tabular-nums">{row.sealNo || '---'}</p>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-neutral-200 md:col-span-2">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Driver Information</p>
                        <p className="font-bold text-sm">
                          {row.driverName} {row.driverPhone ? `(${row.driverPhone})` : ''}
                        </p>
                      </div>
                    </div>
                  </section>

                  {/* Factory Intake Details (At Factory) */}
                  <section>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700 pb-2 mb-3 border-b border-neutral-200">
                      Intake Details (Factory Received)
                    </h4>

                    {row.receivedAt ? (
                      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Received Qty</p>
                          <p className="font-bold text-emerald-700 tabular-nums">{formatNumber(row.qtyReceived, 2)} L</p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Difference</p>
                          <p
                            className={cn(
                              'font-bold tabular-nums',
                              row.litresLoaded - (row.qtyReceived || 0) !== 0 ? 'text-error' : 'text-emerald-700'
                            )}
                          >
                            {formatNumber(row.litresLoaded - (row.qtyReceived || 0), 2)} L
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Temp</p>
                          <p className={cn('font-bold tabular-nums', row.factoryTemp > 6 ? 'text-error' : 'text-on-surface')}>
                            {row.factoryTemp ? `${formatNumber(row.factoryTemp, 2)}°C` : 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory pH</p>
                          <p
                            className={cn(
                              'font-bold tabular-nums',
                              row.factoryPh < 6.6 || row.factoryPh > 6.8 ? 'text-error' : 'text-on-surface'
                            )}
                          >
                            {row.factoryPh ? formatNumber(row.factoryPh, 2) : 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Alcohol</p>
                          <p className={cn('font-bold', row.factoryAlcoholTest === 'Fail' ? 'text-error' : 'text-on-surface')}>
                            {row.factoryAlcoholTest || 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Rejected Qty</p>
                          <p className={cn('font-bold tabular-nums', row.qtyRejected > 0 ? 'text-error' : 'text-on-surface')}>
                            {formatNumber(row.qtyRejected, 2)} L
                          </p>
                        </div>

                        <div className="p-3 bg-white rounded-xl border border-neutral-200 md:col-span-2">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-2">Factory Resazurin</p>
                          <ResazurinBadge value={row.factoryResazurin} className="w-full justify-center" />
                        </div>

                        <div className="p-3 bg-white rounded-xl border border-neutral-200">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Received Date</p>
                          <p className="font-bold tabular-nums">{safeFormat(row.receivedAt, 'dd/MM/yyyy')}</p>
                        </div>
                        <div className="p-3 bg-white rounded-xl border border-neutral-200 md:col-span-3">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Remarks</p>
                          <p className="text-sm text-on-surface-variant">
                            {row.factoryRemarks ? row.factoryRemarks : 'No remarks provided'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-8 bg-white rounded-xl border border-neutral-200 text-center text-sm text-on-surface-variant">
                        The factory has not yet recorded the intake for this tanker.
                      </div>
                    )}
                  </section>

                  <div className="flex justify-between items-center text-xs text-on-surface-variant font-medium pt-4 border-t border-neutral-200">
                    <div>
                      Recorded by: <span className="font-bold text-on-surface">{row.qualityController || 'N/A'}</span> (MCC)
                    </div>
                    {row.receivedBy && (
                      <div>
                        Accepted by: <span className="font-bold text-on-surface">{row.receivedBy}</span> (Factory)
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {reportData.rows.length === 0 && (
          <div className="bg-white p-12 rounded-2xl border border-neutral-200 text-center text-sm text-on-surface-variant">
            No tanker records found.
          </div>
        )}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="bg-white px-4 sm:px-6 py-4 rounded-2xl border border-neutral-200 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
          <div className="text-xs text-on-surface-variant text-center sm:text-left tabular-nums">
            Showing <span className="font-bold">{(currentPage - 1) * pageSize + 1}</span> to{' '}
            <span className="font-bold">{Math.min(currentPage * pageSize, reportData.rows.length)}</span> of{' '}
            <span className="font-bold">{reportData.rows.length}</span> dispatches
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              className="px-3 sm:px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Previous
            </button>
            <div className="flex flex-wrap items-center justify-center gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) pageNum = i + 1;
                else if (currentPage <= 3) pageNum = i + 1;
                else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                else pageNum = currentPage - 2 + i;

                return (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={cn(
                      'w-8 h-8 sm:w-9 sm:h-9 rounded-lg text-xs font-bold tabular-nums transition-all',
                      currentPage === pageNum
                        ? 'bg-primary text-white shadow-xs'
                        : 'bg-white border border-neutral-200 hover:bg-neutral-50'
                    )}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
              disabled={currentPage === totalPages}
              className="px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
