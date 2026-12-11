import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  Search,
  FileDown,
  Printer,
  Share2,
  AlertCircle,
  FileSpreadsheet,
  X,
  ArrowLeft,
  TrendingUp,
  Users,
  Droplets,
  Wallet,
  AlertTriangle,
  BarChart3,
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachWeekOfInterval,
  endOfWeek,
  startOfWeek,
  parseISO,
  isWithinInterval,
} from 'date-fns';
import { getTanzaniaDate, getSystemStartMonth, getSystemStartDate } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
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
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export default function SupplierMonthlyPerformance() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<any[]>(() => readCachedCollection('daily_register'));
  const [sellers, setSellers] = useState<any[]>(() => readCachedCollection('sellers'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [rejects, setRejects] = useState<any[]>(() => readCachedCollection('rejects'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);

  const systemStartDate = getSystemStartDate();

  const [viewType, setViewType] = useState<'monthly' | 'custom'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState(format(getTanzaniaDate(), 'yyyy-MM'));
  const [startDate, setStartDate] = useState(format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(getTanzaniaDate(), 'yyyy-MM-dd'));

  const handleStartDateChange = (val: string) => {
    const clamped = val && val < systemStartDate ? systemStartDate : val || systemStartDate;
    setStartDate(clamped);
    if (endDate && clamped > endDate) {
      setEndDate(clamped);
    }
  };

  const handleEndDateChange = (val: string) => {
    const clamped = val && val < systemStartDate ? systemStartDate : val || systemStartDate;
    setEndDate(clamped);
    if (startDate && clamped < startDate) {
      setStartDate(clamped);
    }
  };

  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<'high' | 'low' | 'none'>('high');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const allowedRoles = ['Manager', 'Supervisor', 'Director', 'Admin', 'Super User', 'Cashier', 'Quality Controller'];
  const roleAllowed = Boolean(profile && allowedRoles.includes(effectiveRole as string));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);
  const hasAccess = Boolean(
    profile && (pageAccess.hasCustomOverride ? pageAccess.canRead : roleAllowed && pageAccess.canRead)
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedMonth, startDate, endDate, viewType, selectedMccId, searchTerm]);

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

    const unsubscribeSellers = onSnapshot(
      collection(db, 'sellers'),
      (snapshot) => {
        const sellersData = snapshot.docs.map((doc) => {
          const data = doc.data();
          const smccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
          return { id: doc.id, ...data, mccIds: smccIds };
        });
        cacheLocalCollection('sellers', sellersData);
        const filteredSellers = sellersData.filter((s: any) => {
          const matchesMcc =
            effectiveRole === 'Super User' ||
            effectiveRole === 'Admin' ||
            (profile.mccIds && s.mccIds && s.mccIds.some((id: string) => profile.mccIds.includes(id)));
          return matchesMcc && s.active !== false;
        });
        setSellers(filteredSellers);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'sellers')
    );

    const unsubscribeRejects = onSnapshot(
      collection(db, 'rejects'),
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('rejects', list);
        setRejects(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'rejects')
    );

    let q = query(collection(db, 'daily_register'));

    if (effectiveRole !== 'Super User' && effectiveRole !== 'Admin') {
      if (profile.mccIds && profile.mccIds.length > 0) {
        q = query(q, where('mccId', 'in', profile.mccIds));
      } else {
        setLoading(false);
        return;
      }
    }

    const unsubscribeEntries = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('daily_register', list);
        setEntries(list);
        setLoading(false);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register')
    );

    return () => {
      unsubscribeMccs();
      unsubscribeSellers();
      unsubscribeEntries();
      unsubscribeRejects();
    };
  }, [profile, hasAccess]);

  const dateRange = useMemo(() => {
    if (viewType === 'monthly') {
      const baseDate = parseISO(`${selectedMonth}-01`);
      return {
        start: startOfMonth(baseDate),
        end: endOfMonth(baseDate),
        label: format(baseDate, 'MMMM yyyy'),
        fileName: selectedMonth,
      };
    } else {
      let start = parseISO(startDate);
      let end = parseISO(endDate);
      const systemMin = parseISO(getSystemStartDate());
      if (isNaN(start.getTime()) || start < systemMin) {
        start = systemMin;
      }
      if (isNaN(end.getTime())) {
        end = getTanzaniaDate();
      }
      if (start > end) {
        const temp = start;
        start = end;
        end = temp;
      }
      return {
        start,
        end,
        label: `${format(start, 'dd MMM yyyy')} - ${format(end, 'dd MMM yyyy')}`,
        fileName: `${format(start, 'yyyy-MM-dd')}_to_${format(end, 'yyyy-MM-dd')}`,
      };
    }
  }, [viewType, selectedMonth, startDate, endDate]);

  const reportData = useMemo(() => {
    const { start: intervalStart, end: intervalEnd, label: rangeLabel } = dateRange;

    const weeks = eachWeekOfInterval(
      {
        start: startOfWeek(intervalStart, { weekStartsOn: 0 }),
        end: intervalEnd,
      },
      { weekStartsOn: 0 }
    );

    const mccFilteredEntries =
      selectedMccId === 'all' ? entries : entries.filter((e) => e.mccId === selectedMccId);

    const monthEntries = mccFilteredEntries.filter((e) => {
      if (!e.date) return false;
      const d = parseISO(e.date);
      return !isNaN(d.getTime()) && isWithinInterval(d, { start: intervalStart, end: intervalEnd });
    });

    const monthRejects = rejects.filter((r) => {
      if (!r.date) return false;
      const d = parseISO(r.date);
      const matchesMcc = selectedMccId === 'all' || r.mccId === selectedMccId;
      return !isNaN(d.getTime()) && matchesMcc && isWithinInterval(d, { start: intervalStart, end: intervalEnd });
    });

    const sellerGroups: { [key: string]: any } = {};

    sellers.forEach((s) => {
      const groupKey = s.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: s.name,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0,
        };
      }
    });

    monthEntries.forEach((e) => {
      const seller = sellers.find((s) => s.id === e.sellerId);
      if (!seller) return;

      const resolvedName = seller.name.trim();
      const groupKey = resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '');

      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: resolvedName,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0,
        };
      }

      const entryDate = parseISO(e.date);
      weeks.forEach((wStart, idx) => {
        const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
        if (isWithinInterval(entryDate, { start: wStart, end: wEnd })) {
          sellerGroups[groupKey].weeks[idx] += Number(e.quantity) || 0;
        }
      });

      sellerGroups[groupKey].total += Number(e.quantity) || 0;

      if (e.status === 'PAID') {
        sellerGroups[groupKey].netPaid += Number(e.amount) || Number(e.quantity) * Number(e.pricePerUnit) || 0;
      }
    });

    monthRejects.forEach((r) => {
      const seller = sellers.find((s) => s.id === r.sellerId || s.name === r.sellerName);
      if (!seller) return;

      const resolvedName = seller.name.trim();
      const groupKey = resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '');

      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: resolvedName,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0,
        };
      }

      sellerGroups[groupKey].rejected += Number(r.litersRejected) || 0;
    });

    const rows = Object.values(sellerGroups)
      .filter((s: any) => s.name.toLowerCase().includes(searchTerm.toLowerCase()))
      .sort((a: any, b: any) => {
        if (sortOrder === 'high') return b.total - a.total;
        if (sortOrder === 'low') return a.total - b.total;
        return 0;
      })
      .map((s: any, idx) => ({
        no: idx + 1,
        ...s,
      }));

    const totals = rows.reduce(
      (acc, row) => {
        const weekTotals = acc.weekTotals.map((val: number, i: number) => val + (row.weeks[i] || 0));
        return {
          weekTotals,
          total: acc.total + row.total,
          rejected: acc.rejected + row.rejected,
          netPaid: acc.netPaid + row.netPaid,
        };
      },
      {
        weekTotals: new Array(weeks.length).fill(0),
        total: 0,
        rejected: 0,
        netPaid: 0,
      }
    );

    const topSuppliersChart = [...rows]
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 8)
      .map((r) => ({
        name: r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name,
        fullName: r.name,
        total: Number(r.total.toFixed(2)),
        rejected: Number(r.rejected.toFixed(2)),
      }));

    const activeDeliveringCount = rows.filter((r) => r.total > 0).length;

    return { rows, totals, weeks, topSuppliersChart, activeDeliveringCount, monthLabel: rangeLabel };
  }, [entries, sellers, dateRange, selectedMccId, searchTerm, sortOrder, rejects]);

  const exportToExcel = () => {
    const data = reportData.rows.map((r) => {
      const row: any = {
        'No.': r.no,
        'Seller Name': r.name,
      };
      r.weeks.forEach((w: number, i: number) => {
        const wStart = reportData.weeks[i];
        const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
        const dateRangeStr = `${format(wStart, 'dd/MM')}-${format(wEnd, 'dd/MM')}`;
        row[`Week ${i + 1} (${dateRangeStr}) (L)`] = w;
      });
      row['Total (L)'] = r.total;
      row['Rejected (L)'] = r.rejected;
      row['Net Paid (TZS)'] = r.netPaid;
      return row;
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Performance');
    XLSX.writeFile(wb, `Supplier_Performance_${dateRange.fileName}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF('l');
    doc.setFontSize(18);
    doc.text('Jambo Food Products Ltd', 14, 15);
    doc.setFontSize(14);
    doc.text(`Supplier Performance Report - ${reportData.monthLabel}`, 14, 22);
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy p')}`, 14, 28);

    const tableData = reportData.rows.map((r) => [
      r.no,
      r.name,
      ...r.weeks.map((w: number) => formatNumber(w, 2, false, true)),
      formatNumber(r.total, 2, false, true),
      formatNumber(r.rejected, 2, false, true),
      formatNumber(r.netPaid, 2, true, true),
    ]);

    const weekHeaders = reportData.weeks.map((wStart, i) => {
      const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
      return `Wk ${i + 1} (${format(wStart, 'd/M')}-${format(wEnd, 'd/M')})`;
    });

    autoTable(doc, {
      startY: 35,
      head: [['No.', 'Seller Name', ...weekHeaders, 'Total (L)', 'Rejected (L)', 'Net Paid (TZS)']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    doc.save(`Supplier_Performance_${dateRange.fileName}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF('l');
        doc.text('Jambo Food Products Ltd', 14, 15);
        doc.text(`Supplier Performance Report - ${reportData.monthLabel}`, 14, 22);
        const tableData = reportData.rows.map((r) => [
          r.no,
          r.name,
          formatNumber(r.total, 2),
          formatNumber(r.rejected, 2),
          `TSh ${formatNumber(r.netPaid, 0)}`,
        ]);
        autoTable(doc, {
          startY: 30,
          head: [['No.', 'Seller Name', 'Total (L)', 'Rejected (L)', 'Net Paid (TZS)']],
          body: tableData,
          headStyles: { fillColor: [192, 23, 26] },
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Supplier_Performance_${dateRange.fileName}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Supplier Performance Report',
          text: `Supplier Performance Report for ${reportData.monthLabel}`,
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
  if (loading && entries.length === 0) {
    return (
      <div className="flex justify-center p-16">
        <LiquidPillLoader size="lg" label="Loading supplier performance..." />
      </div>
    );
  }

  const totalPages = Math.ceil(reportData.rows.length / pageSize);
  const paginatedRows = reportData.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6 pb-10">
      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Supplier Performance Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Period: {reportData.monthLabel}</p>
            <p>MCC: {selectedMccId === 'all' ? 'All MCCs' : mccs.find((m) => m.id === selectedMccId)?.name}</p>
          </div>
        </div>
      </div>

      {/* Header */}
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
              <span className="text-primary font-bold">Supplier Ledger</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <TrendingUp className="text-primary shrink-0" size={22} />
              <span>Supplier Performance</span>
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 cursor-pointer whitespace-nowrap"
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
        <div className="w-full sm:flex-1 sm:min-w-[200px]">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Search Supplier</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input
              placeholder="Search name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-white border border-neutral-200 rounded-lg text-sm h-10"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 w-full sm:w-auto">
          <label className="text-xs font-semibold text-on-surface-variant block mb-1">View Type</label>
          <div className="flex bg-neutral-100 border border-neutral-200 p-1 rounded-lg gap-1 h-10">
            <button
              type="button"
              role="tab"
              onClick={() => setViewType('monthly')}
              className={cn(
                'flex-1 sm:flex-none px-3 text-xs font-bold rounded-md transition-all cursor-pointer',
                viewType === 'monthly' ? 'bg-white text-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'
              )}
            >
              Monthly
            </button>
            <button
              type="button"
              role="tab"
              onClick={() => setViewType('custom')}
              className={cn(
                'flex-1 sm:flex-none px-3 text-xs font-bold rounded-md transition-all cursor-pointer',
                viewType === 'custom' ? 'bg-white text-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'
              )}
            >
              Custom
            </button>
          </div>
        </div>

        {viewType === 'monthly' ? (
          <div className="w-full sm:w-48">
            <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Month</label>
            <input
              type="month"
              min={getSystemStartMonth()}
              value={selectedMonth}
              onChange={(e) => {
                const minM = getSystemStartMonth();
                if (e.target.value && e.target.value < minM) {
                  setSelectedMonth(minM);
                } else {
                  setSelectedMonth(e.target.value);
                }
              }}
              className="w-full p-2 h-10 bg-white rounded-lg text-sm font-semibold tabular-nums border border-neutral-200"
            />
          </div>
        ) : (
          <>
            <DateInput
              label="From"
              value={startDate}
              min={systemStartDate}
              max={endDate || undefined}
              onChange={handleStartDateChange}
              className="w-[calc(50%-0.375rem)] sm:w-44"
            />
            <DateInput
              label="To"
              value={endDate}
              min={startDate || systemStartDate}
              onChange={handleEndDateChange}
              className="w-[calc(50%-0.375rem)] sm:w-44"
            />
          </>
        )}

        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">MCC</label>
          <select
            value={selectedMccId}
            onChange={(e) => setSelectedMccId(e.target.value)}
            className="w-full p-2 h-10 bg-white rounded-lg text-sm border border-neutral-200 font-semibold"
          >
            <option value="all">All MCCs</option>
            {mccs.map((mcc) => (
              <option key={mcc.id} value={mcc.id}>
                {mcc.name}
              </option>
            ))}
          </select>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Sort By Total</label>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as any)}
            className="w-full p-2 h-10 bg-white rounded-lg text-sm border border-neutral-200 font-semibold"
          >
            <option value="high">High to Low</option>
            <option value="low">Low to High</option>
            <option value="none">Default</option>
          </select>
        </div>
      </div>

      {/* Unified KPI Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Active Delivering Suppliers</p>
              <Users size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {formatNumber(reportData.activeDeliveringCount, 0, false, true)} / {formatNumber(reportData.rows.length, 0, false, true)}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">{reportData.monthLabel}</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Milk Delivered</p>
              <Droplets size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {formatNumber(reportData.totals.total, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Across filtered suppliers</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Rejected</p>
              <AlertTriangle size={16} className="text-error shrink-0" />
            </div>
            <p className="text-2xl font-black text-error tabular-nums mt-2">
              {formatNumber(reportData.totals.rejected, 2, false, true)} L
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Quality deductions</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Net Paid (TZS)</p>
              <Wallet size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-primary tabular-nums mt-2">
              {formatNumber(reportData.totals.netPaid, 2, true, true)}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Settled supplier payouts</p>
          </div>
        </div>
      </div>

      {/* Top Contributors Chart */}
      {reportData.topSuppliersChart.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
              <BarChart3 size={18} className="text-primary" />
              <span>Top Contributing Suppliers ({reportData.monthLabel})</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Highest-volume suppliers compared against rejected liters
            </p>
          </div>

          <div className="h-[250px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={230}>
              <BarChart data={reportData.topSuppliersChart} margin={{ top: 10, right: 16, left: 4, bottom: 12 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis
                  dataKey="name"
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
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                />
                <Bar dataKey="total" name="Delivered (L)" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="rejected" name="Rejected (L)" fill="#EF4444" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-50/80 font-bold uppercase text-[11px] tracking-wider text-neutral-600 border-b border-neutral-200">
              <tr>
                <th className="px-6 py-3.5">No.</th>
                <th className="px-6 py-3.5">Seller Name</th>
                {reportData.weeks.map((wStart, i) => {
                  const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
                  return (
                    <th key={i} className="px-6 py-3.5 text-right">
                      <div className="font-bold">Wk {i + 1} (L)</div>
                      <div className="text-[11px] text-on-surface-variant normal-case font-normal block mt-0.5 tabular-nums">
                        {format(wStart, 'd/M')} - {format(wEnd, 'd/M')}
                      </div>
                    </th>
                  );
                })}
                <th className="px-6 py-3.5 text-right">Total (L)</th>
                <th className="px-6 py-3.5 text-right">Rejected (L)</th>
                <th className="px-6 py-3.5 text-right">Net Paid (TZS)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {paginatedRows.map((row) => (
                <tr key={row.no} className="hover:bg-neutral-50/80 transition-colors group">
                  <td className="px-6 py-3.5 text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-3.5 font-bold text-on-surface group-hover:text-primary transition-colors">
                    {row.name}
                  </td>
                  {row.weeks.map((w: number, i: number) => (
                    <td key={i} className="px-6 py-3.5 text-right tabular-nums">
                      {formatNumber(w, 2, false, true)}
                    </td>
                  ))}
                  <td className="px-6 py-3.5 text-right font-bold tabular-nums">{formatNumber(row.total, 2, false, true)}</td>
                  <td className="px-6 py-3.5 text-right text-error tabular-nums">
                    {formatNumber(row.rejected, 2, false, true)}
                  </td>
                  <td className="px-6 py-3.5 text-right font-bold text-primary tabular-nums">
                    {formatNumber(row.netPaid, 2, true, true)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-neutral-50/80 font-bold border-t border-neutral-200">
              <tr className="tabular-nums">
                <td colSpan={2} className="px-6 py-4 text-right text-xs uppercase tracking-wider text-on-surface-variant">
                  Grand Totals
                </td>
                {reportData.totals.weekTotals.map((w: number, i: number) => (
                  <td key={i} className="px-6 py-4 text-right">
                    {formatNumber(w, 2, false, true)}
                  </td>
                ))}
                <td className="px-6 py-4 text-right text-on-surface">
                  {formatNumber(reportData.totals.total, 2, false, true)}
                </td>
                <td className="px-6 py-4 text-right text-error">
                  {formatNumber(reportData.totals.rejected, 2, false, true)}
                </td>
                <td className="px-6 py-4 text-right text-primary text-base font-extrabold">
                  {formatNumber(reportData.totals.netPaid, 2, true, true)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="bg-white px-4 sm:px-6 py-4 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
          <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left tabular-nums">
            Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to{' '}
            <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, reportData.rows.length)}</span> of{' '}
            <span className="font-bold text-on-surface">{reportData.rows.length}</span> suppliers
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              className="px-3 sm:px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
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
              disabled={currentPage === totalPages || totalPages === 0}
              className="px-4 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
