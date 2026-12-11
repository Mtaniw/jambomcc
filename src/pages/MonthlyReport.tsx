import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  Table as TableIcon,
  FileDown,
  Printer,
  Share2,
  Calendar,
  AlertCircle,
  ArrowLeft,
  Droplets,
  Wallet,
  CheckCircle2,
  Clock,
  BarChart3,
} from 'lucide-react';
import { format, startOfMonth, endOfMonth, eachWeekOfInterval, endOfWeek, parseISO, isWithinInterval } from 'date-fns';
import { getTanzaniaDate, getSystemStartMonth } from '../lib/dateUtils';
import { formatNumber } from '../lib/utils';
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

export default function MonthlyReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<any[]>(() => readCachedCollection('daily_register'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState(format(getTanzaniaDate(), 'yyyy-MM'));

  const isGlobalViewer =
    profile &&
    ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes(
      (effectiveRole || profile.role) as string
    );
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);

  useEffect(() => {
    if (!profile) return;

    const unsubscribeMccs = onSnapshot(
      collection(db, 'mccs'),
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('mccs', list);
        setMccs(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'mccs')
    );

    let q = query(collection(db, 'daily_register'));
    let canQuery = true;
    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        q = query(collection(db, 'daily_register'), where('mccId', 'in', profile.mccIds));
      } else {
        canQuery = false;
        setEntries([]);
        setLoading(false);
      }
    }

    let unsubscribeEntries = () => {};
    if (canQuery) {
      unsubscribeEntries = onSnapshot(
        q,
        (snapshot) => {
          const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          cacheLocalCollection('daily_register', list);
          setEntries(list);
          setLoading(false);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register')
      );
    }

    return () => {
      unsubscribeMccs();
      unsubscribeEntries();
    };
  }, [profile, isGlobalViewer]);

  const reportData = useMemo(() => {
    const baseDate = parseISO(`${selectedMonth}-01`);
    const monthStart = startOfMonth(baseDate);
    const monthEnd = endOfMonth(baseDate);

    const weeks = eachWeekOfInterval({ start: monthStart, end: monthEnd }, { weekStartsOn: 0 });

    const mccFilteredEntries = selectedMccId === 'all' ? entries : entries.filter((e) => e.mccId === selectedMccId);

    const rows = weeks.map((weekStart, index) => {
      const weekEnd = endOfWeek(weekStart, { weekStartsOn: 0 });
      const actualStart = weekStart < monthStart ? monthStart : weekStart;
      const actualEnd = weekEnd > monthEnd ? monthEnd : weekEnd;

      const weekEntries = mccFilteredEntries.filter((e) => {
        if (!e.date) return false;
        const entryDate = parseISO(e.date);
        return !isNaN(entryDate.getTime()) && isWithinInterval(entryDate, { start: actualStart, end: actualEnd });
      });

      const sellers = new Set(weekEntries.map((e) => e.sellerId || e.manualSellerName)).size;
      const totalLiters = weekEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const paidEntries = weekEntries.filter((e) => e.status === 'PAID');
      const paidLiters = paidEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const paidAmount = paidEntries.reduce(
        (sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0),
        0
      );
      const unpaidEntries = weekEntries.filter((e) => e.status === 'PENDING' || e.status === 'UNPAID');
      const unpaidAmount = unpaidEntries.reduce(
        (sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0),
        0
      );
      const totalAmount = paidAmount + unpaidAmount;

      return {
        no: index + 1,
        weekLabel: `Week ${index + 1}`,
        dateRange: `${format(actualStart, 'dd/MM/yyyy')} - ${format(actualEnd, 'dd/MM/yyyy')}`,
        sellers,
        totalLiters,
        paidLiters,
        paidAmount,
        unpaidAmount,
        totalAmount,
      };
    });

    const monthEntries = mccFilteredEntries.filter((e) => {
      if (!e.date) return false;
      const d = parseISO(e.date);
      return !isNaN(d.getTime()) && isWithinInterval(d, { start: monthStart, end: monthEnd });
    });

    const totals = {
      sellers: new Set(monthEntries.map((e) => e.sellerId || e.manualSellerName)).size,
      totalLiters: monthEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      paidLiters: monthEntries
        .filter((e) => e.status === 'PAID')
        .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      paidAmount: monthEntries
        .filter((e) => e.status === 'PAID')
        .reduce((sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0), 0),
      unpaidAmount: monthEntries
        .filter((e) => e.status === 'PENDING' || e.status === 'UNPAID')
        .reduce((sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0), 0),
      totalAmount: 0,
    };
    totals.totalAmount = totals.paidAmount + totals.unpaidAmount;

    return { rows, totals, monthLabel: format(baseDate, 'MMMM yyyy') };
  }, [entries, selectedMonth, selectedMccId]);

  const paidRatio =
    reportData.totals.totalLiters > 0
      ? Math.round((reportData.totals.paidLiters / reportData.totals.totalLiters) * 100)
      : 0;

  const exportToExcel = () => {
    const data: any[] = reportData.rows.map((r) => ({
      '#': r.no,
      WEEK: r.weekLabel,
      RANGE: r.dateRange,
      'NO OF SELLERS': r.sellers,
      'TOTAL LITERS': r.totalLiters,
      'PAID LITERS': r.paidLiters,
      'PAID AMOUNT (TSh)': r.paidAmount,
      'UNPAID AMOUNT (TSh)': r.unpaidAmount,
      'TOTAL AMOUNT (TSh)': r.totalAmount,
    }));

    data.push({
      '#': '',
      WEEK: 'TOTALS',
      RANGE: '',
      'NO OF SELLERS': reportData.totals.sellers,
      'TOTAL LITERS': reportData.totals.totalLiters,
      'PAID LITERS': reportData.totals.paidLiters,
      'PAID AMOUNT (TSh)': reportData.totals.paidAmount,
      'UNPAID AMOUNT (TSh)': reportData.totals.unpaidAmount,
      'TOTAL AMOUNT (TSh)': reportData.totals.totalAmount,
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Monthly Report');
    XLSX.writeFile(wb, `Monthly_Milk_Report_${reportData.monthLabel.replace(/ /g, '_')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    const mccName = selectedMccId === 'all' ? 'All MCCs' : mccs.find((m) => m.id === selectedMccId)?.name || '';

    doc.setFontSize(18);
    doc.text('JAMBO GROUP - MONTHLY MILK COLLECTION REPORT', 14, 22);
    doc.setFontSize(12);
    doc.text(`MCC: ${mccName}`, 14, 32);
    doc.text(`Month: ${reportData.monthLabel}`, 14, 40);

    const tableData: any[][] = reportData.rows.map((r) => [
      r.no,
      `${r.weekLabel} (${r.dateRange})`,
      r.sellers,
      formatNumber(r.totalLiters, 2, false, true),
      formatNumber(r.paidLiters, 2, false, true),
      formatNumber(r.paidAmount, 2, true, true),
      formatNumber(r.unpaidAmount, 2, true, true),
      formatNumber(r.totalAmount, 2, true, true),
    ]);

    tableData.push([
      '',
      'TOTALS',
      reportData.totals.sellers,
      formatNumber(reportData.totals.totalLiters, 2, false, true),
      formatNumber(reportData.totals.paidLiters, 2, false, true),
      formatNumber(reportData.totals.paidAmount, 2, true, true),
      formatNumber(reportData.totals.unpaidAmount, 2, true, true),
      formatNumber(reportData.totals.totalAmount, 2, true, true),
    ]);

    autoTable(doc, {
      head: [['#', 'WEEK', 'SELLERS', 'TOTAL L', 'PAID L', 'PAID (TSh)', 'UNPAID (TSh)', 'TOTAL (TSh)']],
      body: tableData,
      startY: 45,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    doc.save(`Monthly_Milk_Report_${reportData.monthLabel.replace(/ /g, '_')}.pdf`);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Monthly Milk Collection Report',
          text: `Monthly Milk Collection Report for ${reportData.monthLabel}`,
          url: window.location.href,
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    }
  };

  if (!pageAccess.canRead) {
    return (
      <div className="flex flex-col items-center justify-center p-20 bg-white rounded-2xl border border-neutral-200 shadow-xs">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Restricted</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view this report.</p>
      </div>
    );
  }

  if (loading && entries.length === 0) {
    return (
      <div className="flex justify-center p-16">
        <LiquidPillLoader size="lg" label="Loading monthly report..." />
      </div>
    );
  }

  const centerName = selectedMccId === 'all' ? 'All Centers' : mccs.find((m) => m.id === selectedMccId)?.name;

  return (
    <div className="space-y-6 pb-10 print:p-0">
      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Monthly Milk Collection Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Center: {centerName}</p>
            <p>Month: {reportData.monthLabel}</p>
          </div>
        </div>
      </div>

      {/* Screen Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 print:hidden">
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
              <span className="text-primary font-bold">Monthly Summary</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <Calendar className="text-primary shrink-0" size={22} />
              <span>Monthly Milk Collection Report</span>
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 bg-white border border-neutral-200 px-3 py-2 rounded-lg text-xs font-bold hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Share2 size={16} />
            <span>Share</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 bg-white border border-neutral-200 px-3 py-2 rounded-lg text-xs font-bold hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer size={16} />
            <span>Print</span>
          </button>
          <DownloadProgressButton
            onDownload={exportToExcel}
            label="Excel"
            icon={<TableIcon size={16} />}
            className="bg-green-600 text-white border border-green-700 px-3 py-2 rounded-lg text-xs font-bold hover:bg-green-700 whitespace-nowrap"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            label="PDF"
            icon={<FileDown size={16} />}
            className="bg-primary text-white border border-primary px-3 py-2 rounded-lg text-xs font-bold hover:bg-primary-dim whitespace-nowrap"
            title="Export to PDF"
          />
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-neutral-200 flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px]">
          <label className="block text-xs font-semibold text-on-surface-variant mb-1">Select Month</label>
          <div className="relative">
            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input
              type="month"
              min={getSystemStartMonth()}
              value={selectedMonth}
              onChange={(e) => {
                const minMonth = getSystemStartMonth();
                if (e.target.value && e.target.value < minMonth) {
                  setSelectedMonth(minMonth);
                } else {
                  setSelectedMonth(e.target.value);
                }
              }}
              className="w-full pl-10 pr-4 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-semibold tabular-nums focus:ring-2 focus:ring-primary/20 outline-none h-10"
            />
          </div>
        </div>
        <div className="w-full sm:flex-1 sm:min-w-[200px]">
          <label className="block text-xs font-semibold text-on-surface-variant mb-1">Filter by MCC</label>
          <select
            value={selectedMccId}
            onChange={(e) => setSelectedMccId(e.target.value)}
            className="w-full px-4 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-semibold focus:ring-2 focus:ring-primary/20 outline-none h-10"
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
              <p className="text-xs font-semibold text-on-surface-variant">Monthly Milk Intake</p>
              <Droplets size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {formatNumber(reportData.totals.totalLiters, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">
              {formatNumber(reportData.totals.sellers, 0, false, true)} unique suppliers · {centerName}
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Paid Liters Coverage</p>
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-emerald-700 tabular-nums mt-2">{paidRatio}%</p>
            <div className="mt-2 h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.min(100, paidRatio)}%` }} />
            </div>
            <p className="text-[11px] text-on-surface-variant mt-1.5 tabular-nums">
              {formatNumber(reportData.totals.paidLiters, 2, false, true)} L paid
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Unpaid Balance (TSh)</p>
              <Clock size={16} className="text-amber-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-red-700 tabular-nums mt-2">
              {reportData.totals.unpaidAmount === 0 ? '0' : formatNumber(reportData.totals.unpaidAmount, 2, true, true)}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Pending supplier payouts</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Monthly Payable (TSh)</p>
              <Wallet size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-primary tabular-nums mt-2">
              {formatNumber(reportData.totals.totalAmount, 2, true, true)}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">
              Paid: {formatNumber(reportData.totals.paidAmount, 2, true, true)}
            </p>
          </div>
        </div>
      </div>

      {/* Weekly Progression Chart */}
      {reportData.rows.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
              <BarChart3 size={18} className="text-primary" />
              <span>Week-over-Week Volume Comparison ({reportData.monthLabel})</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">Total collected liters vs. settled liters per week</p>
          </div>

          <div className="h-[250px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={230}>
              <BarChart data={reportData.rows} margin={{ top: 10, right: 16, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis
                  dataKey="weekLabel"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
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
                <Bar dataKey="totalLiters" name="Total Liters" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="paidLiters" name="Paid Liters" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Report Table */}
      <div className="bg-white rounded-2xl shadow-xs border border-neutral-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-on-surface">Weekly Breakdown Ledger</h2>
            <p className="text-xs text-on-surface-variant">{reportData.monthLabel}</p>
          </div>
          <span className="text-xs font-bold text-on-surface-variant">{centerName}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-neutral-50/80 text-neutral-600 uppercase text-[11px] tracking-wider font-bold border-b border-neutral-200">
                <th className="px-6 py-3.5">#</th>
                <th className="px-6 py-3.5">Week Period</th>
                <th className="px-6 py-3.5 text-center">Sellers</th>
                <th className="px-6 py-3.5 text-right">Total Liters</th>
                <th className="px-6 py-3.5 text-right">Paid Liters</th>
                <th className="px-6 py-3.5 text-right">Paid (TSh)</th>
                <th className="px-6 py-3.5 text-right">Unpaid (TSh)</th>
                <th className="px-6 py-3.5 text-right">Total (TSh)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {reportData.rows.map((row) => (
                <tr key={row.no} className="hover:bg-neutral-50/80 transition-colors">
                  <td className="px-6 py-3.5 text-sm font-medium text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-3.5 text-sm font-bold text-on-surface">
                    {row.weekLabel}
                    <span className="block text-xs text-on-surface-variant font-normal tabular-nums">{row.dateRange}</span>
                  </td>
                  <td className="px-6 py-3.5 text-sm text-center tabular-nums">{row.sellers}</td>
                  <td className="px-6 py-3.5 text-sm text-right font-semibold tabular-nums">
                    {formatNumber(row.totalLiters, 2, false, true)}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right text-emerald-700 tabular-nums">
                    {formatNumber(row.paidLiters, 2, false, true)}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right font-bold tabular-nums">
                    {formatNumber(row.paidAmount, 2, true, true)}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right text-red-700 tabular-nums">
                    {formatNumber(row.unpaidAmount, 2, true, true)}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right font-bold text-primary tabular-nums">
                    {formatNumber(row.totalAmount, 2, true, true)}
                  </td>
                </tr>
              ))}
              {reportData.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-sm text-on-surface-variant">
                    No collection data found for this month.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-neutral-50/80 border-t border-neutral-200">
              <tr className="font-bold text-on-surface tabular-nums">
                <td colSpan={2} className="px-6 py-4 text-right uppercase tracking-wider text-xs text-on-surface-variant">
                  Monthly Totals
                </td>
                <td className="px-6 py-4 text-center">{reportData.totals.sellers}</td>
                <td className="px-6 py-4 text-right">{formatNumber(reportData.totals.totalLiters, 2, false, true)}</td>
                <td className="px-6 py-4 text-right text-emerald-700">
                  {formatNumber(reportData.totals.paidLiters, 2, false, true)}
                </td>
                <td className="px-6 py-4 text-right">{formatNumber(reportData.totals.paidAmount, 2, true, true)}</td>
                <td className="px-6 py-4 text-right text-red-700">
                  {formatNumber(reportData.totals.unpaidAmount, 2, true, true)}
                </td>
                <td className="px-6 py-4 text-right text-primary text-base font-extrabold">
                  {formatNumber(reportData.totals.totalAmount, 2, true, true)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="hidden print:block mt-10 text-center text-xs text-on-surface-variant tabular-nums">
        Report generated on {format(getTanzaniaDate(), 'dd/MM/yyyy HH:mm')} · Jambo MCC Management System
      </div>
    </div>
  );
}
