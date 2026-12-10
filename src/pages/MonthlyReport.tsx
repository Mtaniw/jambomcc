import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { Table as TableIcon, FileDown, Printer, Share2, Calendar, AlertCircle } from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  eachWeekOfInterval, 
  endOfWeek,
  parseISO,
  isWithinInterval
} from 'date-fns';
import { getTanzaniaDate, getSystemStartMonth } from '../lib/dateUtils';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

export default function MonthlyReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const [entries, setEntries] = useState<any[]>(() => readCachedCollection('daily_register'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState(format(getTanzaniaDate(), 'yyyy-MM'));

  const isGlobalViewer = profile && ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes((effectiveRole || profile.role) as string);
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);

  useEffect(() => {
    if (!profile) return;

    // Fetch MCCs
    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    // Fetch Entries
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
      unsubscribeEntries = onSnapshot(q, (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('daily_register', list);
        setEntries(list);
        setLoading(false);
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register'));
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
    
    // Get weeks in the month
    const weeks = eachWeekOfInterval({ start: monthStart, end: monthEnd }, { weekStartsOn: 0 });

    const mccFilteredEntries = selectedMccId === 'all' 
      ? entries 
      : entries.filter(e => e.mccId === selectedMccId);

    const rows = weeks.map((weekStart, index) => {
      const weekEnd = endOfWeek(weekStart, { weekStartsOn: 0 });
      
      // Clamp week to month boundaries
      const actualStart = weekStart < monthStart ? monthStart : weekStart;
      const actualEnd = weekEnd > monthEnd ? monthEnd : weekEnd;

      const weekEntries = mccFilteredEntries.filter(e => {
        const entryDate = parseISO(e.date);
        return isWithinInterval(entryDate, { start: actualStart, end: actualEnd });
      });
      
      const sellers = new Set(weekEntries.map(e => e.sellerId || e.manualSellerName)).size;
      const totalLiters = weekEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const paidEntries = weekEntries.filter(e => e.status === 'PAID');
      const paidLiters = paidEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
      const paidAmount = paidEntries.reduce((sum, e) => sum + (Number(e.amount) || (Number(e.quantity) * Number(e.pricePerUnit)) || 0), 0);
      const unpaidEntries = weekEntries.filter(e => e.status === 'PENDING' || e.status === 'UNPAID');
      const unpaidAmount = unpaidEntries.reduce((sum, e) => sum + (Number(e.amount) || (Number(e.quantity) * Number(e.pricePerUnit)) || 0), 0);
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
        totalAmount
      };
    });

    const monthEntries = mccFilteredEntries.filter(e => {
      const d = parseISO(e.date);
      return isWithinInterval(d, { start: monthStart, end: monthEnd });
    });

    const totals = {
      sellers: new Set(monthEntries.map(e => e.sellerId || e.manualSellerName)).size,
      totalLiters: monthEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      paidLiters: monthEntries.filter(e => e.status === 'PAID').reduce((sum, e) => sum + (Number(e.quantity) || 0), 0),
      paidAmount: monthEntries.filter(e => e.status === 'PAID').reduce((sum, e) => sum + (Number(e.amount) || (Number(e.quantity) * Number(e.pricePerUnit)) || 0), 0),
      unpaidAmount: monthEntries.filter(e => e.status === 'PENDING' || e.status === 'UNPAID').reduce((sum, e) => sum + (Number(e.amount) || (Number(e.quantity) * Number(e.pricePerUnit)) || 0), 0),
      totalAmount: 0
    };
    totals.totalAmount = totals.paidAmount + totals.unpaidAmount;

    return { rows, totals, monthLabel: format(baseDate, 'MMMM yyyy') };
  }, [entries, selectedMonth, selectedMccId]);

  const exportToExcel = () => {
    const data: any[] = reportData.rows.map(r => ({
      '#': r.no,
      'WEEK': r.weekLabel,
      'RANGE': r.dateRange,
      'NO OF SELLERS': r.sellers,
      'TOTAL LITERS': r.totalLiters,
      'PAID LITERS': r.paidLiters,
      'PAID AMOUNT (TSh)': r.paidAmount,
      'UNPAID AMOUNT (TSh)': r.unpaidAmount,
      'TOTAL AMOUNT (TSh)': r.totalAmount
    }));

    data.push({
      '#': '',
      'WEEK': 'TOTALS',
      'RANGE': '',
      'NO OF SELLERS': reportData.totals.sellers,
      'TOTAL LITERS': reportData.totals.totalLiters,
      'PAID LITERS': reportData.totals.paidLiters,
      'PAID AMOUNT (TSh)': reportData.totals.paidAmount,
      'UNPAID AMOUNT (TSh)': reportData.totals.unpaidAmount,
      'TOTAL AMOUNT (TSh)': reportData.totals.totalAmount
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Monthly Report');
    XLSX.writeFile(wb, `Monthly_Milk_Report_${reportData.monthLabel.replace(/ /g, '_')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    const mccName = selectedMccId === 'all' ? 'All MCCs' : mccs.find(m => m.id === selectedMccId)?.name || '';
    
    doc.setFontSize(18);
    doc.text('JAMBO GROUP - MONTHLY MILK COLLECTION REPORT', 14, 22);
    doc.setFontSize(12);
    doc.text(`MCC: ${mccName}`, 14, 32);
    doc.text(`Month: ${reportData.monthLabel}`, 14, 40);

    const tableData: any[][] = reportData.rows.map(r => [
      r.no,
      `${r.weekLabel} (${r.dateRange})`,
      r.sellers,
      formatNumber(r.totalLiters, 2, false, true),
      formatNumber(r.paidLiters, 2, false, true),
      formatNumber(r.paidAmount, 2, true, true),
      formatNumber(r.unpaidAmount, 2, true, true),
      formatNumber(r.totalAmount, 2, true, true)
    ]);

    tableData.push([
      '',
      'TOTALS',
      reportData.totals.sellers,
      formatNumber(reportData.totals.totalLiters, 2, false, true),
      formatNumber(reportData.totals.paidLiters, 2, false, true),
      formatNumber(reportData.totals.paidAmount, 2, true, true),
      formatNumber(reportData.totals.unpaidAmount, 2, true, true),
      formatNumber(reportData.totals.totalAmount, 2, true, true)
    ]);

    (doc as any).autoTable({
      head: [['#', 'WEEK', 'SELLERS', 'TOTAL L', 'PAID L', 'PAID (TSh)', 'UNPAID (TSh)', 'TOTAL (TSh)']],
      body: tableData,
      startY: 45,
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] }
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
          url: window.location.href
        });
      } catch (err) {
        console.error('Error sharing:', err);
      }
    }
  };

  if (!pageAccess.canRead) {
    return (
      <div className="flex flex-col items-center justify-center p-20 glass-surface bg-white/95 rounded-xl border border-primary/15 shadow-sm">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Restricted</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view this report.</p>
      </div>
    );
  }

  if (loading && entries.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading monthly report..." /></div>;

  return (
    <div className="space-y-6 print:p-0">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-on-surface">Monthly Milk Collection Report</h1>
          <p className="text-on-surface-variant">Weekly aggregation for the month</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleShare} className="flex items-center gap-2 glass-card bg-white/95 border border-primary/15 px-4 py-2 rounded-lg hover:bg-primary/5 transition-colors cursor-pointer">
            <Share2 size={18} /> Share
          </button>
          <button onClick={handlePrint} className="flex items-center gap-2 glass-card bg-white/95 border border-primary/15 px-4 py-2 rounded-lg hover:bg-primary/5 transition-colors cursor-pointer">
            <Printer size={18} /> Print
          </button>
          <DownloadProgressButton
            onDownload={exportToExcel}
            label="Excel"
            icon={<TableIcon size={18} />}
            className="bg-green-600 text-white border border-green-700 px-4 py-2 rounded-lg hover:bg-green-700"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            label="PDF"
            icon={<FileDown size={18} />}
            className="bg-primary text-white border border-primary px-4 py-2 rounded-lg hover:bg-primary-dim"
            title="Export to PDF"
          />
        </div>
      </div>

      {/* Filters */}
      <div className="glass-surface bg-white/95 p-4 rounded-xl shadow-sm border border-primary/15 flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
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
              className="w-full pl-10 pr-4 py-2 bg-white border border-primary/15 rounded-lg text-sm font-semibold tabular-nums focus:ring-2 focus:ring-primary/20 outline-none h-10"
            />
          </div>
        </div>
        <div className="w-full sm:flex-1 sm:min-w-[200px]">
          <label className="block text-xs font-semibold text-on-surface-variant mb-1">Filter by MCC</label>
          <select
            value={selectedMccId}
            onChange={(e) => setSelectedMccId(e.target.value)}
            className="w-full px-4 py-2 bg-white border border-primary/15 rounded-lg text-sm font-semibold focus:ring-2 focus:ring-primary/20 outline-none h-10"
          >
            <option value="all">All MCCs</option>
            {mccs.map(mcc => (
              <option key={mcc.id} value={mcc.id}>{mcc.name}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Report Table */}
      <div className="glass-surface bg-white/95 rounded-xl shadow-sm border border-primary/15 overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-primary/15 bg-primary/[0.04]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-primary">Monthly Collection Summary</h2>
              <p className="text-sm text-on-surface-variant">{reportData.monthLabel}</p>
            </div>
            <div className="text-right hidden md:block">
              <p className="text-xs font-semibold text-on-surface-variant">MCC</p>
              <p className="font-bold text-on-surface">{selectedMccId === 'all' ? 'All Centers' : mccs.find(m => m.id === selectedMccId)?.name}</p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-primary/[0.06] text-[#98000b] uppercase text-[11px] tracking-wider font-bold border-b border-primary/20">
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
            <tbody className="divide-y divide-primary/10">
              {reportData.rows.map((row) => (
                <tr key={row.no} className="hover:bg-primary/[0.04] transition-colors">
                  <td className="px-6 py-4 text-sm font-medium text-on-surface-variant tabular-nums">{row.no}</td>
                  <td className="px-6 py-4 text-sm font-bold text-on-surface">
                    {row.weekLabel}
                    <span className="block text-xs text-on-surface-variant font-normal tabular-nums">{row.dateRange}</span>
                  </td>
                  <td className="px-6 py-4 text-sm text-center tabular-nums">{row.sellers}</td>
                  <td className="px-6 py-4 text-sm text-right font-medium tabular-nums">{formatNumber(row.totalLiters, 2, false, true)}</td>
                  <td className="px-6 py-4 text-sm text-right text-green-700 tabular-nums">{formatNumber(row.paidLiters, 2, false, true)}</td>
                  <td className="px-6 py-4 text-sm text-right font-bold tabular-nums">{formatNumber(row.paidAmount, 2, true, true)}</td>
                  <td className="px-6 py-4 text-sm text-right text-red-700 tabular-nums">{formatNumber(row.unpaidAmount, 2, true, true)}</td>
                  <td className="px-6 py-4 text-sm text-right font-bold text-primary tabular-nums">{formatNumber(row.totalAmount, 2, true, true)}</td>
                </tr>
              ))}
              {reportData.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-sm text-on-surface-variant">
                    No collection data found for this month.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-white border-t border-primary/15">
              <tr className="font-bold text-on-surface tabular-nums">
                <td colSpan={2} className="px-6 py-4 text-right uppercase tracking-wider text-xs">Monthly Totals</td>
                <td className="px-6 py-4 text-center">{reportData.totals.sellers}</td>
                <td className="px-6 py-4 text-right">{formatNumber(reportData.totals.totalLiters, 2, false, true)}</td>
                <td className="px-6 py-4 text-right text-green-700">{formatNumber(reportData.totals.paidLiters, 2, false, true)}</td>
                <td className="px-6 py-4 text-right">{formatNumber(reportData.totals.paidAmount, 2, true, true)}</td>
                <td className="px-6 py-4 text-right text-red-700">{formatNumber(reportData.totals.unpaidAmount, 2, true, true)}</td>
                <td className="px-6 py-4 text-right text-primary text-base font-extrabold">{formatNumber(reportData.totals.totalAmount, 2, true, true)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="hidden print:block mt-10 text-center text-xs text-on-surface-variant tabular-nums">
        Report generated on {format(getTanzaniaDate(), 'dd/MM/yyyy HH:mm')} | Jambo MCC Management System
      </div>
    </div>
  );
}
