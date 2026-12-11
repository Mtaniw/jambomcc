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
  AlertCircle,
  ArrowLeft,
  FileText,
  Droplets,
  Wallet,
  AlertTriangle,
  Users,
  BarChart3,
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { useNavigate } from 'react-router-dom';
import { format, startOfWeek, eachDayOfInterval, parseISO, startOfDay } from 'date-fns';
import { getTanzaniaDate } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export default function WeeklyReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<any[]>(() => readCachedCollection('daily_register'));
  const [rejects, setRejects] = useState<any[]>(() => readCachedCollection('rejects'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [startDate, setStartDate] = useState(format(startOfWeek(getTanzaniaDate(), { weekStartsOn: 0 }), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(getTanzaniaDate(), 'yyyy-MM-dd'));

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

  const isGlobalViewer =
    profile &&
    [
      'Super User',
      'Admin',
      'Milk Receiving Unit (MRU)',
      'Field Extension Officer',
      'Supervisor',
      'Manager',
      'Director',
      'Viewer',
    ].includes((effectiveRole || profile.role) as string);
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

    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;

    let qRejects = query(collection(db, 'rejects'), where('date', '>=', qStart), where('date', '<=', qEnd));
    if (!isGlobalViewer && profile.mccIds.length > 0) {
      qRejects = query(
        collection(db, 'rejects'),
        where('mccId', 'in', profile.mccIds),
        where('date', '>=', qStart),
        where('date', '<=', qEnd)
      );
    }
    const unsubscribeRejects = onSnapshot(
      qRejects,
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('rejects', list);
        setRejects(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rejects')
    );

    let q = query(collection(db, 'daily_register'), where('date', '>=', qStart), where('date', '<=', qEnd));
    let canQuery = true;
    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        q = query(
          collection(db, 'daily_register'),
          where('mccId', 'in', profile.mccIds),
          where('date', '>=', qStart),
          where('date', '<=', qEnd)
        );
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
      unsubscribeRejects();
      unsubscribeEntries();
    };
  }, [profile, isGlobalViewer, startDate, endDate]);

  const reportData = useMemo(() => {
    const qStartStr = !endDate || startDate <= endDate ? startDate : endDate;
    const qEndStr = !startDate || endDate >= startDate ? endDate : startDate;
    const start = parseISO(qStartStr);
    const end = parseISO(qEndStr);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return {
        rows: [],
        totals: { sellers: 0, totalLiters: 0, rejectedLiters: 0, paidLiters: 0, paidAmount: 0, unpaidAmount: 0, totalAmount: 0 },
        weekRange: 'Invalid Date',
      };
    }

    const days = eachDayOfInterval({ start: startOfDay(start), end: startOfDay(end) });

    const mccFilteredEntries = entries.filter((e) => {
      const matchesMcc = selectedMccId === 'all' || e.mccId === selectedMccId;
      const matchesDate = e.date >= qStartStr && e.date <= qEndStr;
      return matchesMcc && matchesDate;
    });

    const mccFilteredRejects = rejects.filter((r) => {
      const matchesMcc = selectedMccId === 'all' || r.mccId === selectedMccId;
      const matchesDate = r.date >= qStartStr && r.date <= qEndStr;
      return matchesMcc && matchesDate;
    });

    const rows = days.map((day, index) => {
      const dayStr = format(day, 'yyyy-MM-dd');
      const dayEntries = mccFilteredEntries.filter((e) => e.date === dayStr);
      const dayRejects = mccFilteredRejects.filter((r) => r.date === dayStr);

      const sellers = new Set(dayEntries.map((e) => e.sellerId || e.manualSellerName)).size;
      const totalLiters = dayEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const rejectedLiters = dayRejects.reduce((sum, r) => sum + (Number(r.litersRejected) || 0), 0);
      const paidEntries = dayEntries.filter((e) => e.status === 'PAID');
      const paidLiters = paidEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const paidAmount = paidEntries.reduce(
        (sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0),
        0
      );
      const unpaidEntries = dayEntries.filter((e) => e.status === 'PENDING' || e.status === 'UNPAID');
      const unpaidAmount = unpaidEntries.reduce(
        (sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0),
        0
      );
      const totalAmount = paidAmount + unpaidAmount;

      return {
        no: index + 1,
        date: dayStr,
        shortDay: format(day, 'dd MMM'),
        displayDate: format(day, 'dd/MM/yyyy'),
        sellers,
        totalLiters,
        rejectedLiters,
        paidLiters,
        paidAmount,
        unpaidAmount,
        totalAmount,
      };
    });

    const totals = {
      sellers: new Set(mccFilteredEntries.map((e) => e.sellerId || e.manualSellerName)).size,
      totalLiters: mccFilteredEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      rejectedLiters: mccFilteredRejects.reduce((sum, r) => sum + (Number(r.litersRejected) || 0), 0),
      paidLiters: mccFilteredEntries
        .filter((e) => e.status === 'PAID')
        .reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      paidAmount: mccFilteredEntries
        .filter((e) => e.status === 'PAID')
        .reduce((sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0), 0),
      unpaidAmount: mccFilteredEntries
        .filter((e) => e.status === 'PENDING' || e.status === 'UNPAID')
        .reduce((sum, e) => sum + (Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0), 0),
      totalAmount: 0,
    };
    totals.totalAmount = totals.paidAmount + totals.unpaidAmount;

    return { rows, totals, weekRange: `${format(start, 'dd/MM/yyyy')} - ${format(end, 'dd/MM/yyyy')}` };
  }, [entries, rejects, startDate, endDate, selectedMccId]);

  const paidPct =
    reportData.totals.totalLiters > 0
      ? Math.round((reportData.totals.paidLiters / reportData.totals.totalLiters) * 100)
      : 0;

  const exportToExcel = () => {
    const mccName = selectedMccId === 'all' ? 'All MCCs' : mccs.find((m) => m.id === selectedMccId)?.name || '';
    const data: any[] = [
      {
        '#': 'MCC:',
        DATE: mccName,
        'NO OF SELLERS': '',
        'TOTAL LITERS': '',
        'PAID LITERS': '',
        'PAID AMOUNT (TSh)': '',
        'UNPAID AMOUNT (TSh)': '',
        'TOTAL AMOUNT (TSh)': '',
      },
      {
        '#': 'Period:',
        DATE: reportData.weekRange,
        'NO OF SELLERS': '',
        'TOTAL LITERS': '',
        'PAID LITERS': '',
        'PAID AMOUNT (TSh)': '',
        'UNPAID AMOUNT (TSh)': '',
        'TOTAL AMOUNT (TSh)': '',
      },
      {},
      ...reportData.rows.map((r) => ({
        '#': r.no,
        DATE: r.displayDate,
        'NO OF SELLERS': r.sellers,
        'TOTAL LITERS': r.totalLiters,
        'PAID LITERS': r.paidLiters,
        'PAID AMOUNT (TSh)': r.paidAmount,
        'UNPAID AMOUNT (TSh)': r.unpaidAmount,
        'TOTAL AMOUNT (TSh)': r.totalAmount,
      })),
    ];

    data.push({
      '#': '',
      DATE: 'TOTALS',
      'NO OF SELLERS': reportData.totals.sellers,
      'TOTAL LITERS': reportData.totals.totalLiters,
      'PAID LITERS': reportData.totals.paidLiters,
      'PAID AMOUNT (TSh)': reportData.totals.paidAmount,
      'UNPAID AMOUNT (TSh)': reportData.totals.unpaidAmount,
      'TOTAL AMOUNT (TSh)': reportData.totals.totalAmount,
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Weekly Report');
    XLSX.writeFile(wb, `Weekly_Milk_Report_${reportData.weekRange.replace(/ /g, '_')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    const mccName = selectedMccId === 'all' ? 'All MCCs' : mccs.find((m) => m.id === selectedMccId)?.name || '';

    doc.setFontSize(18);
    doc.text('JAMBO GROUP - WEEKLY MILK COLLECTION REPORT', 14, 22);
    doc.setFontSize(12);
    doc.text(`MCC: ${mccName}`, 14, 32);
    doc.text(`Week: ${reportData.weekRange}`, 14, 40);

    const tableData: any[][] = reportData.rows.map((r) => [
      r.no,
      r.displayDate,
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
      head: [['#', 'DATE', 'SELLERS', 'TOTAL L', 'PAID L', 'PAID (TSh)', 'UNPAID (TSh)', 'TOTAL (TSh)']],
      body: tableData,
      startY: 45,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    doc.save(`Weekly_Milk_Report_${reportData.weekRange.replace(/ /g, '_')}.pdf`);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Weekly Milk Collection Report',
          text: `Weekly Milk Collection Report for ${reportData.weekRange}`,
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
        <LiquidPillLoader size="lg" label="Loading weekly report..." />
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
            <h1 className="text-2xl font-black text-on-surface">Weekly Milk Collection Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Center: {centerName}</p>
            <p>Period: {reportData.weekRange}</p>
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
              <span className="text-primary font-bold">Collection Ledger</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <FileText className="text-primary shrink-0" size={22} />
              <span>Weekly Milk Collection Report</span>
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
        <DateInput
          value={startDate}
          onChange={handleStartDateChange}
          max={endDate || undefined}
          label="From Date"
          className="w-[calc(50%-0.375rem)] sm:flex-1 sm:min-w-[150px]"
        />
        <DateInput
          value={endDate}
          onChange={handleEndDateChange}
          min={startDate || undefined}
          label="To Date"
          className="w-[calc(50%-0.375rem)] sm:flex-1 sm:min-w-[150px]"
        />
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

      {/* Unified Executive KPI Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Milk Collected</p>
              <Droplets size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {formatNumber(reportData.totals.totalLiters, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">{centerName}</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Settlement Progress</p>
              <Users size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-emerald-700 tabular-nums mt-2">{paidPct}% Paid</p>
            <div className="mt-2 h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.min(100, paidPct)}%` }} />
            </div>
            <p className="text-[11px] text-on-surface-variant mt-1.5 tabular-nums">
              {formatNumber(reportData.totals.paidLiters, 2, false, true)} L settled · {formatNumber(reportData.totals.sellers, 0, false, true)} unique suppliers
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Rejected Volume</p>
              <AlertTriangle size={16} className="text-error shrink-0" />
            </div>
            <p className="text-2xl font-black text-error tabular-nums mt-2">
              {formatNumber(reportData.totals.rejectedLiters, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">Quality rejections during range</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Gross Value (TSh)</p>
              <Wallet size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-primary tabular-nums mt-2">
              {formatNumber(reportData.totals.totalAmount, 2, true, true)}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">
              Unpaid: {reportData.totals.unpaidAmount === 0 ? '0' : formatNumber(reportData.totals.unpaidAmount, 2, true, true)}
            </p>
          </div>
        </div>
      </div>

      {/* Daily Intake Trend Chart */}
      {reportData.rows.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
                <BarChart3 size={18} className="text-primary" />
                <span>Daily Collection &amp; Supplier Activity Trend</span>
              </h2>
              <p className="text-xs text-on-surface-variant mt-0.5">
                Total intake vs. settled liters and daily participating suppliers ({reportData.weekRange})
              </p>
            </div>
          </div>

          <div className="h-[270px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
              <ComposedChart data={reportData.rows} margin={{ top: 10, right: 16, left: 4, bottom: 10 }}>
                <CartesianGrid yAxisId="liters" strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis
                  dataKey="shortDay"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                  dy={8}
                />
                <YAxis
                  yAxisId="liters"
                  axisLine={false}
                  tickLine={false}
                  width={52}
                  tickCount={5}
                  domain={[0, 'auto']}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                  tickFormatter={(v) => `${Math.round(Number(v))}L`}
                />
                <YAxis
                  yAxisId="sellers"
                  orientation="right"
                  axisLine={false}
                  tickLine={false}
                  width={38}
                  tickCount={5}
                  domain={[0, 'auto']}
                  tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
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
                <Bar yAxisId="liters" dataKey="totalLiters" name="Total Liters" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar yAxisId="liters" dataKey="paidLiters" name="Paid Liters" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Line
                  yAxisId="sellers"
                  type="monotone"
                  dataKey="sellers"
                  name="Active Suppliers"
                  stroke="#D97706"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#D97706', strokeWidth: 0 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Report Table */}
      <div className="bg-white rounded-2xl shadow-xs border border-neutral-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-on-surface">Daily Collection Ledger</h2>
            <p className="text-xs text-on-surface-variant tabular-nums">
              {reportData.weekRange} · Click any row to inspect daily register entries
            </p>
          </div>
          <span className="text-xs font-bold text-on-surface-variant tabular-nums">{reportData.rows.length} Days</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-neutral-50/80 text-neutral-600 uppercase text-[11px] tracking-wider font-bold border-b border-neutral-200">
                <th className="px-6 py-3.5">#</th>
                <th className="px-6 py-3.5">Date</th>
                <th className="px-6 py-3.5 text-center">Sellers</th>
                <th className="px-6 py-3.5 text-right">Total Liters</th>
                <th className="px-6 py-3.5 text-right">Rejected (L)</th>
                <th className="px-6 py-3.5 text-right">Paid Liters</th>
                <th className="px-6 py-3.5 text-right">Paid (TSh)</th>
                <th className="px-6 py-3.5 text-right">Unpaid (TSh)</th>
                <th className="px-6 py-3.5 text-right">Total (TSh)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {reportData.rows.map((row) => (
                <tr
                  key={row.date}
                  onClick={() => navigate(`/daily-register?date=${row.date}&mccId=${selectedMccId}`)}
                  className="hover:bg-neutral-50/80 transition-colors cursor-pointer group"
                >
                  <td className="px-6 py-3.5 text-sm font-medium text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-3.5 text-sm font-bold text-on-surface group-hover:text-primary transition-colors tabular-nums">
                    {row.displayDate}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-center tabular-nums">{row.sellers}</td>
                  <td className="px-6 py-3.5 text-sm text-right font-semibold tabular-nums">
                    {formatNumber(row.totalLiters, 2, false, true)}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right text-error font-medium tabular-nums">
                    {formatNumber(row.rejectedLiters, 2, false, true)}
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
                  <td colSpan={9} className="px-6 py-12 text-center text-sm text-on-surface-variant">
                    No collection data found for this period.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-neutral-50/80 border-t border-neutral-200">
              <tr className="font-bold text-on-surface tabular-nums">
                <td colSpan={2} className="px-6 py-4 text-right uppercase tracking-wider text-xs text-on-surface-variant">
                  Grand Totals
                </td>
                <td className="px-6 py-4 text-center">{reportData.totals.sellers}</td>
                <td className="px-6 py-4 text-right">{formatNumber(reportData.totals.totalLiters, 2, false, true)}</td>
                <td className="px-6 py-4 text-right text-error">
                  {formatNumber(reportData.totals.rejectedLiters, 2, false, true)}
                </td>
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
