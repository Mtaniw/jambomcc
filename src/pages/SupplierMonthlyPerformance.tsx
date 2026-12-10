import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { Search, FileDown, Printer, Share2, AlertCircle, FileSpreadsheet, X } from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  eachWeekOfInterval, 
  endOfWeek,
  startOfWeek,
  parseISO,
  isWithinInterval
} from 'date-fns';
import { getTanzaniaDate, getSystemStartMonth, getSystemStartDate } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

export default function SupplierMonthlyPerformance() {
  const { profile, effectiveRole, permissions } = useAuth();
  const [entries, setEntries] = useState<any[]>(() => readCachedCollection('daily_register'));
  const [sellers, setSellers] = useState<any[]>(() => readCachedCollection('sellers'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [rejects, setRejects] = useState<any[]>(() => readCachedCollection('rejects'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  
  // Date selection states
  const [viewType, setViewType] = useState<'monthly' | 'custom'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState(format(getTanzaniaDate(), 'yyyy-MM'));
  const [startDate, setStartDate] = useState(format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(getTanzaniaDate(), 'yyyy-MM-dd'));

  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<'high' | 'low' | 'none'>('none');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const allowedRoles = ['Manager', 'Supervisor', 'Director', 'Admin', 'Super User', 'Cashier', 'Quality Controller'];
  const roleAllowed = Boolean(profile && allowedRoles.includes(effectiveRole as string));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);
  const hasAccess = Boolean(profile && (pageAccess.hasCustomOverride ? pageAccess.canRead : (roleAllowed && pageAccess.canRead)));

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedMonth, startDate, endDate, viewType, selectedMccId, searchTerm]);

  useEffect(() => {
    if (!profile || !hasAccess) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    const unsubscribeSellers = onSnapshot(collection(db, 'sellers'), (snapshot) => {
      const sellersData = snapshot.docs.map(doc => {
        const data = doc.data();
        const smccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
        return { id: doc.id, ...data, mccIds: smccIds };
      });
      cacheLocalCollection('sellers', sellersData);
      // Filter sellers by MCC access and active status
      const filteredSellers = sellersData.filter((s: any) => {
        const matchesMcc = effectiveRole === 'Super User' || effectiveRole === 'Admin' || (profile.mccIds && s.mccIds && s.mccIds.some((id: string) => profile.mccIds.includes(id)));
        return matchesMcc && s.active !== false;
      });
      setSellers(filteredSellers);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'sellers'));

    const unsubscribeRejects = onSnapshot(collection(db, 'rejects'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('rejects', list);
      setRejects(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'rejects'));

    let q = query(collection(db, 'daily_register'));
    
    // Filter by MCCs the user has access to
    if (effectiveRole !== 'Super User' && effectiveRole !== 'Admin') {
      if (profile.mccIds && profile.mccIds.length > 0) {
        q = query(q, where('mccId', 'in', profile.mccIds));
      } else {
        setLoading(false);
        return;
      }
    }

    const unsubscribeEntries = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('daily_register', list);
      setEntries(list);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register'));

    return () => {
      unsubscribeMccs();
      unsubscribeSellers();
      unsubscribeEntries();
      unsubscribeRejects();
    };
  }, [profile, hasAccess]);

  // Compute dynamic date range based on configuration
  const dateRange = useMemo(() => {
    if (viewType === 'monthly') {
      const baseDate = parseISO(`${selectedMonth}-01`);
      return {
        start: startOfMonth(baseDate),
        end: endOfMonth(baseDate),
        label: format(baseDate, 'MMMM yyyy'),
        fileName: selectedMonth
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
        fileName: `${format(start, 'yyyy-MM-dd')}_to_${format(end, 'yyyy-MM-dd')}`
      };
    }
  }, [viewType, selectedMonth, startDate, endDate]);

  const reportData = useMemo(() => {
    const { start: intervalStart, end: intervalEnd, label: rangeLabel } = dateRange;

    // Ensure we start from the beginning of the week containing the start date
    const weeks = eachWeekOfInterval({ 
      start: startOfWeek(intervalStart, { weekStartsOn: 0 }), 
      end: intervalEnd 
    }, { weekStartsOn: 0 });

    const mccFilteredEntries = selectedMccId === 'all' 
      ? entries 
      : entries.filter(e => e.mccId === selectedMccId);

    const monthEntries = mccFilteredEntries.filter(e => {
      const d = parseISO(e.date);
      return isWithinInterval(d, { start: intervalStart, end: intervalEnd });
    });

    const monthRejects = rejects.filter(r => {
      const d = parseISO(r.date);
      const matchesMcc = selectedMccId === 'all' || r.mccId === selectedMccId;
      return matchesMcc && isWithinInterval(d, { start: intervalStart, end: intervalEnd });
    });

    // Group by seller
    const sellerGroups: { [key: string]: any } = {};
    
    // Initialize groups with active sellers to ensure they show up even with 0 deliveries
    sellers.forEach(s => {
      const groupKey = s.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: s.name,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0
        };
      }
    });

    // Process Daily Register Entries
    monthEntries.forEach(e => {
      const seller = sellers.find(s => s.id === e.sellerId);
      if (!seller) return; // Skip if seller is not in the filtered/active list

      let resolvedName = seller.name.trim();

      // Aggressive normalization for the key to merge duplicates (remove all non-alphanumeric)
      const groupKey = resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '');
      
      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: resolvedName,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0
        };
      }

      const entryDate = parseISO(e.date);
      weeks.forEach((wStart, idx) => {
        const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
        if (isWithinInterval(entryDate, { start: wStart, end: wEnd })) {
          sellerGroups[groupKey].weeks[idx] += (Number(e.quantity) || 0);
        }
      });

      sellerGroups[groupKey].total += (Number(e.quantity) || 0);
      
      // Only add to netPaid if status is PAID
      if (e.status === 'PAID') {
        sellerGroups[groupKey].netPaid += (Number(e.amount) || (Number(e.quantity) * Number(e.pricePerUnit)) || 0);
      }
    });

    // Process Rejects
    monthRejects.forEach(r => {
      const seller = sellers.find(s => s.id === r.sellerId || s.name === r.sellerName);
      if (!seller) return;

      let resolvedName = seller.name.trim();
      const groupKey = resolvedName.toLowerCase().replace(/[^a-z0-9]/g, '');
      
      if (!sellerGroups[groupKey]) {
        sellerGroups[groupKey] = {
          name: resolvedName,
          weeks: new Array(weeks.length).fill(0),
          total: 0,
          rejected: 0,
          netPaid: 0
        };
      }

      sellerGroups[groupKey].rejected += (Number(r.litersRejected) || 0);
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
        ...s
      }));

    const totals = rows.reduce((acc, row) => {
      const weekTotals = acc.weekTotals.map((val: number, i: number) => val + (row.weeks[i] || 0));
      return {
        weekTotals,
        total: acc.total + row.total,
        rejected: acc.rejected + row.rejected,
        netPaid: acc.netPaid + row.netPaid
      };
    }, { 
      weekTotals: new Array(weeks.length).fill(0), 
      total: 0, 
      rejected: 0, 
      netPaid: 0 
    });

    return { rows, totals, weeks, monthLabel: rangeLabel };
  }, [entries, sellers, dateRange, selectedMccId, searchTerm, sortOrder, rejects]);

  const exportToExcel = () => {
    const data = reportData.rows.map(r => {
      const row: any = {
        'No.': r.no,
        'Seller Name': r.name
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
    doc.text("Jambo Food Products Ltd", 14, 15);
    doc.setFontSize(14);
    doc.text(`Supplier Performance Report - ${reportData.monthLabel}`, 14, 22);
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy p')}`, 14, 28);
    
    const tableData = reportData.rows.map(r => [
      r.no, 
      r.name, 
      ...r.weeks.map((w: number) => formatNumber(w, 2, false, true)),
      formatNumber(r.total, 2, false, true),
      formatNumber(r.rejected, 2, false, true),
      formatNumber(r.netPaid, 2, true, true)
    ]);

    const weekHeaders = reportData.weeks.map((wStart, i) => {
      const wEnd = endOfWeek(wStart, { weekStartsOn: 0 });
      return `Wk ${i + 1} (${format(wStart, 'd/M')}-${format(wEnd, 'd/M')})`;
    });

    (doc as any).autoTable({
      startY: 35,
      head: [['No.', 'Seller Name', ...weekHeaders, 'Total (L)', 'Rejected (L)', 'Net Paid (TZS)']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] }
    });

    doc.save(`Supplier_Performance_${dateRange.fileName}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF('l');
        doc.text("Jambo Food Products Ltd", 14, 15);
        doc.text(`Supplier Performance Report - ${reportData.monthLabel}`, 14, 22);
        const tableData = reportData.rows.map(r => [
          r.no,
          r.name,
          formatNumber(r.total, 2),
          formatNumber(r.rejected, 2),
          `TSh ${formatNumber(r.netPaid, 0)}`
        ]);
        (doc as any).autoTable({
          startY: 30,
          head: [['No.', 'Seller Name', 'Total (L)', 'Rejected (L)', 'Net Paid (TZS)']],
          body: tableData,
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Supplier_Performance_${dateRange.fileName}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Supplier Performance Report',
          text: `Supplier Performance Report for ${reportData.monthLabel}`,
          files: [file]
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    } else {
      setActionError('Sharing is not supported on this browser. Please use the download buttons.');
      setErrorTick(n => n + 1);
    }
  };

  if (!hasAccess) {
    return (
      <div className="flex flex-col items-center justify-center p-20 glass-surface bg-white/95 rounded-xl border border-primary/15 shadow-sm">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Denied</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view this report.</p>
      </div>
    );
  }
  if (loading && entries.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading supplier performance..." /></div>;

  const totalPages = Math.ceil(reportData.rows.length / pageSize);
  const paginatedRows = reportData.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">Supplier Performance</h1>
          <p className="text-on-surface-variant text-sm">Detailed supplier collection summary</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button onClick={() => window.print()} className="p-2 glass-card bg-white/95 border border-primary/15 rounded-lg hover:bg-primary/5 cursor-pointer"><Printer size={18} /></button>
          <DownloadProgressButton
            onDownload={exportToExcel}
            icon={<FileSpreadsheet size={18} />}
            className="p-2 bg-green-600 text-white border border-green-700 rounded-lg hover:bg-green-700"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            icon={<FileDown size={18} />}
            className="p-2 bg-primary text-white border border-primary rounded-lg hover:bg-primary-dim"
            title="Export to PDF"
          />
          <button onClick={handleShare} className="p-2 bg-secondary text-white rounded-lg hover:bg-secondary-dim cursor-pointer"><Share2 size={18} /></button>
        </div>
      </div>

      {actionError && (
        <div key={errorTick} className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-center gap-2 print:hidden animate-error-shake">
          <AlertCircle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto"><X size={16} /></button>
        </div>
      )}

      <div className="glass-surface bg-white/95 p-4 rounded-xl border border-primary/15 shadow-sm flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px]">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Search Supplier</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input 
              placeholder="Search name..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-white border border-primary/15 rounded-lg text-sm h-10"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 w-full sm:w-auto">
          <label className="text-xs font-semibold text-on-surface-variant block mb-1">View Type</label>
          <div className="flex bg-primary/[0.05] border border-primary/15 p-1 rounded-lg gap-1 h-10">
            <button
              onClick={() => setViewType('monthly')}
              className={cn(
                "flex-1 sm:flex-none px-3 text-xs font-bold rounded-md transition-all",
                viewType === 'monthly' ? "bg-white text-primary shadow-sm" : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              Monthly
            </button>
            <button
              onClick={() => setViewType('custom')}
              className={cn(
                "flex-1 sm:flex-none px-3 text-xs font-bold rounded-md transition-all",
                viewType === 'custom' ? "bg-white text-primary shadow-sm" : "text-on-surface-variant hover:text-on-surface"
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
              onChange={e => {
                const minM = getSystemStartMonth();
                if (e.target.value && e.target.value < minM) {
                  setSelectedMonth(minM);
                } else {
                  setSelectedMonth(e.target.value);
                }
              }} 
              className="w-full p-2 h-10 bg-white rounded-lg text-sm font-semibold tabular-nums border border-primary/15" 
            />
          </div>
        ) : (
          <>
            <DateInput
              label="Start Date"
              value={startDate}
              onChange={setStartDate}
              className="w-[calc(50%-0.375rem)] sm:w-40"
            />
            <DateInput
              label="End Date"
              value={endDate}
              onChange={setEndDate}
              className="w-[calc(50%-0.375rem)] sm:w-40"
            />
          </>
        )}

        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">MCC</label>
          <select value={selectedMccId} onChange={e => setSelectedMccId(e.target.value)} className="w-full p-2 h-10 bg-white rounded-lg text-sm border border-primary/15 font-semibold">
            <option value="all">All MCCs</option>
            {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
          </select>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">Sort By Total</label>
          <select value={sortOrder} onChange={e => setSortOrder(e.target.value as any)} className="w-full p-2 h-10 bg-white rounded-lg text-sm border border-primary/15 font-semibold">
            <option value="none">Default</option>
            <option value="high">High to Low</option>
            <option value="low">Low to High</option>
          </select>
        </div>
      </div>

      <div className="glass-surface bg-white/95 rounded-xl border border-primary/15 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-primary/[0.06] font-bold uppercase text-[11px] tracking-wider text-[#98000b] border-b border-primary/20">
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
            <tbody className="divide-y divide-primary/10">
              {paginatedRows.map(row => (
                <tr 
                  key={row.no} 
                  className="hover:bg-primary/[0.04] transition-colors cursor-pointer group"
                  onClick={() => {/* Potential drill down to seller history */}}
                >
                  <td className="px-6 py-4 text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-4 font-bold text-on-surface group-hover:text-primary transition-colors">{row.name}</td>
                  {row.weeks.map((w: number, i: number) => (
                    <td key={i} className="px-6 py-4 text-right tabular-nums">{formatNumber(w, 2, false, true)}</td>
                  ))}
                  <td className="px-6 py-4 text-right font-bold tabular-nums">{formatNumber(row.total, 2, false, true)}</td>
                  <td className="px-6 py-4 text-right text-error tabular-nums">{formatNumber(row.rejected, 2, false, true)}</td>
                  <td className="px-6 py-4 text-right font-bold text-primary tabular-nums">{formatNumber(row.netPaid, 2, true, true)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-white font-bold border-t border-primary/15">
              <tr className="tabular-nums">
                <td colSpan={2} className="px-6 py-4 text-right text-xs uppercase tracking-wider text-on-surface-variant">Grand Totals</td>
                {reportData.totals.weekTotals.map((w: number, i: number) => (
                  <td key={i} className="px-6 py-4 text-right">{formatNumber(w, 2, false, true)}</td>
                ))}
                <td className="px-6 py-4 text-right text-on-surface">{formatNumber(reportData.totals.total, 2, false, true)}</td>
                <td className="px-6 py-4 text-right text-error">{formatNumber(reportData.totals.rejected, 2, false, true)}</td>
                <td className="px-6 py-4 text-right text-primary text-base font-extrabold">{formatNumber(reportData.totals.netPaid, 2, true, true)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        
        {/* Pagination Controls */}
        <div className="bg-primary/[0.03] px-4 sm:px-6 py-4 border-t border-primary/15 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-xs text-on-surface-variant font-medium text-center sm:text-left tabular-nums">
            Showing <span className="font-bold text-on-surface">{(currentPage - 1) * pageSize + 1}</span> to <span className="font-bold text-on-surface">{Math.min(currentPage * pageSize, reportData.rows.length)}</span> of <span className="font-bold text-on-surface">{reportData.rows.length}</span> suppliers
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button 
              onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              className="px-3 sm:px-4 py-2 bg-white border border-primary/15 rounded-lg text-xs font-bold hover:bg-primary/[0.04] disabled:opacity-50 disabled:cursor-not-allowed transition-all"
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
                    onClick={() => setCurrentPage(pageNum)}
                    className={cn(
                      "w-8 h-8 sm:w-9 sm:h-9 rounded-lg text-xs font-bold tabular-nums transition-all",
                      currentPage === pageNum ? "bg-primary text-white shadow-sm" : "bg-white border border-primary/15 hover:bg-primary/[0.04]"
                    )}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            <button 
              onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
              disabled={currentPage === totalPages || totalPages === 0}
              className="px-4 py-2 bg-white border border-primary/15 rounded-lg text-xs font-bold hover:bg-primary/[0.04] disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
