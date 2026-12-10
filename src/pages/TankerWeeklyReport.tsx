import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, orderBy, doc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { FileDown, Printer, Share2, Calendar, AlertCircle, FileSpreadsheet, Truck, ChevronDown, ChevronUp, CheckCircle2, X } from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { 
  format, 
  startOfMonth, 
  parseISO,
} from 'date-fns';
import { getTanzaniaDate, safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { getResazurinGrade } from '../lib/qualityConstants';
import { ResazurinBadge } from '../components/ResazurinBadge';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

export default function TankerWeeklyReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('truck_qa'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<any>(null);
  const [mccFilter, setMccFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [dateRange, setDateRange] = useState({
    start: format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'),
    end: format(getTanzaniaDate(), 'yyyy-MM-dd')
  });

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const allowedRoles = ['Cashier', 'Manager', 'Supervisor', 'Director', 'Admin', 'Super User'];
  const roleAllowed = Boolean(profile && (allowedRoles.includes(profile.role) || allowedRoles.includes(effectiveRole as string)));
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);
  const hasAccess = Boolean(profile && (pageAccess.hasCustomOverride ? pageAccess.canRead : (roleAllowed && pageAccess.canRead)));

  useEffect(() => {
    setCurrentPage(1);
  }, [records, mccFilter]);

  useEffect(() => {
    if (!profile || !hasAccess) return;

    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    const q = query(
      collection(db, 'truck_qa'), 
      where('date', '>=', dateRange.start), 
      where('date', '<=', dateRange.end),
      orderBy('date', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('truck_qa', list);
      setRecords(list);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));

    const unsubscribeSettings = onSnapshot(doc(db, 'settings', 'global_config'), (snap) => {
      if (snap.exists()) setSettings(snap.data());
    });

    return () => {
      unsubscribeMccs();
      unsubscribe();
      unsubscribeSettings();
    };
  }, [profile, hasAccess, dateRange.start, dateRange.end]);

  const reportData = useMemo(() => {
    let displayRecords = [...records].filter(rec => {
      const matchesMcc = mccFilter === 'all' || 
                         rec.mccId === mccFilter || 
                         mccs.find(m => m.id === mccFilter)?.name === rec.mccId;
      
      return matchesMcc;
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const totals = displayRecords.reduce((acc, rec) => {
      const sent = Number(rec.litresLoaded) || 0;
      const received = Number(rec.qtyReceived) || 0;
      return {
        sent: acc.sent + sent,
        received: acc.received + received,
        diff: acc.diff + (sent - received)
      };
    }, { sent: 0, received: 0, diff: 0 });

    return { 
      rows: displayRecords, 
      totals, 
      weekRange: "Custom Range" 
    };
  }, [records, mccFilter, mccs]);

  const totalPages = Math.ceil(reportData.rows.length / pageSize);
  const paginatedRows = reportData.rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const exportToExcel = () => {
    const data = reportData.rows.map(r => ({
      Day: format(parseISO(r.date), 'EEEE'),
      MCC: mccs.find(m => m.id === r.mccId)?.name || 'Unknown',
      'Date Sent': safeFormat(r.date, 'dd/MM/yyyy'),
      'Date Received': r.receivedAt ? safeFormat(r.receivedAt, 'dd/MM/yyyy') : 'Pending',
      'Liters Sent': r.litresLoaded,
      'Liters Received': r.qtyReceived || 0,
      'Difference': (r.litresLoaded - (r.qtyReceived || 0)),
      'Driver Name': r.driverName,
      'Truck Reg': r.truckReg
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Tanker Report');
    XLSX.writeFile(wb, `Tanker_Report_${safeFormat(dateRange.start, 'dd-MM-yyyy')}_${safeFormat(dateRange.end, 'dd-MM-yyyy')}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF('l');
    doc.setFontSize(18);
    doc.text("Jambo Food Products Ltd", 14, 15);
    doc.setFontSize(14);
    doc.text(`Tanker Loading & Delivery Report`, 14, 22);
    doc.setFontSize(10);
    doc.text(`Period: ${safeFormat(dateRange.start)} to ${safeFormat(dateRange.end)}`, 14, 28);
    doc.text(`Generated: ${format(new Date(), 'dd/MM/yyyy p')}`, 14, 34);
    
    const tableData = reportData.rows.map(r => [
      format(parseISO(r.date), 'EEE'),
      mccs.find(m => m.id === r.mccId)?.name || 'Unknown',
      safeFormat(r.date),
      r.receivedAt ? safeFormat(r.receivedAt) : 'Pending',
      formatNumber(r.litresLoaded, 2),
      formatNumber(r.qtyReceived || 0, 2),
      formatNumber(r.litresLoaded - (r.qtyReceived || 0), 2),
      r.driverName,
      r.truckReg
    ]);

    (doc as any).autoTable({
      startY: 40,
      head: [['Day', 'MCC', 'Sent', 'Recv', 'L Sent', 'L Recv', 'Diff', 'Driver', 'Truck']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [0, 102, 204] }
    });

    doc.save(`Tanker_Report_${dateRange.start}_${dateRange.end}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = new jsPDF('l');
        doc.text("Jambo Food Products Ltd", 14, 15);
        doc.text(`Tanker Report: ${safeFormat(dateRange.start)} - ${safeFormat(dateRange.end)}`, 14, 22);
        const tableData = reportData.rows.map(r => [
          safeFormat(r.date),
          mccs.find(m => m.id === r.mccId)?.name || 'Unknown',
          formatNumber(r.litresLoaded, 2),
          formatNumber(r.qtyReceived || 0, 2),
          r.truckReg
        ]);
        (doc as any).autoTable({
          startY: 30,
          head: [['Date', 'MCC', 'Sent', 'Recv', 'Truck']],
          body: tableData,
        });
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Tanker_Report_${dateRange.start}.pdf`, { type: 'application/pdf' });

        await navigator.share({
          title: 'Tanker Loading & Delivery Report',
          text: `Tanker movement summary for ${safeFormat(dateRange.start)} - ${safeFormat(dateRange.end)}`,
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

  return (
    <div className={cn("space-y-6", loading && "opacity-60")}>
      {loading && records.length === 0 && (
        <div className="flex justify-center p-16">
          <LiquidPillLoader size="lg" label="Loading tanker report..." />
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">Tanker Loading & Delivery Report</h1>
          <p className="text-on-surface-variant text-sm">Detailed analysis of milk transportation and arrival</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button onClick={() => window.print()} className="p-2 glass-card bg-white/95 border border-primary/15 rounded-lg hover:bg-primary/5 transition-colors cursor-pointer"><Printer size={18} /></button>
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
          <button onClick={handleShare} className="p-2 bg-secondary text-white rounded-lg hover:bg-secondary-dim shadow-sm transition-colors cursor-pointer"><Share2 size={18} /></button>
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
        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <DateInput 
            value={dateRange.start}
            onChange={val => setDateRange(prev => ({ ...prev, start: val }))}
            label="From"
          />
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-48">
          <DateInput 
            value={dateRange.end}
            onChange={val => setDateRange(prev => ({ ...prev, end: val }))}
            label="To"
          />
        </div>

        <div className="w-full sm:w-48">
          <label className="text-xs font-semibold text-on-surface-variant mb-1 block">MCC Filter</label>
          <select 
            value={mccFilter} 
            onChange={e => setMccFilter(e.target.value)}
            className="w-full bg-white border border-primary/15 rounded-lg text-sm font-semibold h-10 px-3 transition-colors"
          >
            <option value="all">All MCCs</option>
            {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
          </select>
        </div>

        <div className="w-full lg:w-auto lg:ml-auto grid grid-cols-3 sm:flex items-center gap-3 sm:gap-6 pt-2 lg:pt-0 border-t lg:border-t-0 border-primary/15">
          <div className="text-left sm:text-right">
            <p className="text-[11px] font-semibold text-on-surface-variant">Total Sent</p>
            <p className="font-bold text-primary text-xs sm:text-sm tabular-nums">{formatNumber(reportData.totals.sent, 2)} L</p>
          </div>
          <div className="text-center sm:text-right">
            <p className="text-[11px] font-semibold text-on-surface-variant">Total Received</p>
            <p className="font-bold text-green-700 text-xs sm:text-sm tabular-nums">{formatNumber(reportData.totals.received, 2)} L</p>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold text-on-surface-variant">Total Diff</p>
            <p className="font-bold text-error text-xs sm:text-sm tabular-nums">{formatNumber(reportData.totals.diff, 2)} L</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {paginatedRows.map((row) => {
          const isExpanded = expandedId === row.id;
          const mcc = mccs.find(m => m.id === row.mccId);

          return (
            <div 
              key={row.id} 
              className={cn(
                "glass-card bg-white/95 rounded-xl border transition-all duration-200 overflow-hidden",
                isExpanded ? "border-primary shadow-md" : "border-primary/15 shadow-sm hover:shadow-md"
              )}
            >
              <div 
                className="p-4 flex flex-wrap items-center justify-between gap-4 cursor-pointer"
                onClick={() => setExpandedId(isExpanded ? null : row.id)}
              >
                <div className="flex items-center gap-4">
                  <div className={cn(
                    "p-3 rounded-lg border transition-colors",
                    isExpanded ? "bg-primary border-primary text-white" : "bg-primary/10 border-primary/20 text-primary"
                  )}>
                    <Truck size={22} />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg">{row.truckReg}</h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant tabular-nums">
                      <span className="font-medium">{format(parseISO(row.date), 'EEEE')}</span>
                      <span>•</span>
                      <span className="flex items-center gap-1 font-semibold"><Calendar size={12} /> Sent: {safeFormat(row.date, 'dd/MM/yyyy')}</span>
                      <span>•</span>
                      <span className={cn(
                        "flex items-center gap-1 font-semibold",
                        row.receivedAt ? "text-green-700" : "text-amber-700"
                      )}>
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
                    <p className="font-bold text-green-700 text-sm tabular-nums">{formatNumber(row.qtyReceived, 2)} L</p>
                  </div>
                  <div className="text-left sm:text-right sm:min-w-[100px] flex items-center justify-between sm:block col-span-2 sm:col-span-1">
                    <div>
                      <p className="text-[11px] font-semibold text-on-surface-variant">Status</p>
                      <div className={cn(
                        "px-2.5 py-0.5 rounded-md text-[11px] font-bold inline-block mt-0.5",
                        row.receivedAt ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"
                      )}>
                        {row.factoryStatus || (row.receivedAt ? 'Received' : 'In Transit')}
                      </div>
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
                <div className="border-t border-primary/15 p-5 sm:p-6 bg-primary/[0.03] space-y-6">
                  {/* Dispatch Details (From MCC) */}
                  <section>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-1 h-4 bg-primary rounded-sm"></div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-primary">Dispatch Details (From MCC)</h4>
                    </div>
                    
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Loading Temp</p>
                        <p className={cn("font-bold tabular-nums", row.tempAtLoading > 6 ? "text-error" : "text-on-surface")}>
                          {formatNumber(row.tempAtLoading, 2)}°C
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">pH Level</p>
                        <p className={cn("font-bold tabular-nums", (row.ph < 6.6 || row.ph > 6.8) ? "text-error" : "text-on-surface")}>
                          {formatNumber(row.ph, 2)}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Alcohol Test</p>
                        <p className={cn("font-bold", row.alcoholTest === 'Fail' ? "text-error" : "text-on-surface")}>
                          {row.alcoholTest}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Density</p>
                        <p className="font-bold tabular-nums">{formatNumber(row.density, 3)}</p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Antibiotic</p>
                        <p className={cn("font-bold", row.antibiotic === 'Positive' ? "text-error" : "text-on-surface")}>
                          {row.antibiotic}
                        </p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Organoleptic</p>
                        <p className="font-bold">{row.organoleptic}</p>
                      </div>
                      
                      <div className="p-3 bg-white rounded-lg border border-primary/15 md:col-span-2">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Resazurin Grade</p>
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: getResazurinGrade(row.resazurin).dotColor }}
                          ></div>
                          <p className="font-bold text-sm">
                            {row.resazurin ? `${getResazurinGrade(row.resazurin).label} - ${getResazurinGrade(row.resazurin).description}` : 'N/A'}
                          </p>
                        </div>
                      </div>

                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Loaded Weight</p>
                        <p className="font-bold tabular-nums">{formatNumber(row.weightKg, 2, false, true)} KG</p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Seal Number</p>
                        <p className="font-bold tabular-nums">{row.sealNo || '---'}</p>
                      </div>
                      <div className="p-3 bg-white rounded-lg border border-primary/15 md:col-span-2">
                        <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Driver Information</p>
                        <p className="font-bold text-sm">{row.driverName} {row.driverPhone ? `(${row.driverPhone})` : ''}</p>
                      </div>
                    </div>
                  </section>

                  {/* Factory Intake Details (At Factory) */}
                  <section>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-1 h-4 bg-green-700 rounded-sm"></div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-green-700">Intake Details (Factory Received)</h4>
                    </div>
                    
                    {row.receivedAt ? (
                      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Received Qty</p>
                          <p className="font-bold text-green-700 tabular-nums">{formatNumber(row.qtyReceived, 2)} L</p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Difference</p>
                          <p className={cn("font-bold tabular-nums", (row.litresLoaded - (row.qtyReceived || 0)) !== 0 ? "text-error" : "text-green-700")}>
                            {formatNumber(row.litresLoaded - (row.qtyReceived || 0), 2)} L
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Temp</p>
                          <p className={cn("font-bold tabular-nums", row.factoryTemp > 6 ? "text-error" : "text-on-surface")}>
                            {row.factoryTemp ? `${formatNumber(row.factoryTemp, 2)}°C` : 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory pH</p>
                          <p className={cn("font-bold tabular-nums", (row.factoryPh < 6.6 || row.factoryPh > 6.8) ? "text-error" : "text-on-surface")}>
                            {row.factoryPh ? formatNumber(row.factoryPh, 2) : 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Alcohol</p>
                          <p className={cn("font-bold", row.factoryAlcoholTest === 'Fail' ? "text-error" : "text-on-surface")}>
                            {row.factoryAlcoholTest || 'N/A'}
                          </p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Rejected Qty</p>
                          <p className={cn("font-bold tabular-nums", row.qtyRejected > 0 ? "text-error" : "text-on-surface")}>
                            {formatNumber(row.qtyRejected, 2)} L
                          </p>
                        </div>

                        <div className="p-3 bg-white rounded-lg border border-primary/15 md:col-span-2">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-2">Factory Resazurin</p>
                          <ResazurinBadge value={row.factoryResazurin} className="w-full justify-center" />
                        </div>

                        <div className="p-3 bg-white rounded-lg border border-primary/15">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Received Date</p>
                          <p className="font-bold tabular-nums">{safeFormat(row.receivedAt, 'dd/MM/yyyy')}</p>
                        </div>
                        <div className="p-3 bg-white rounded-lg border border-primary/15 md:col-span-3">
                          <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Factory Remarks</p>
                          <p className="text-sm text-on-surface-variant">
                            {row.factoryRemarks ? row.factoryRemarks : 'No remarks provided'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-8 bg-white rounded-xl border border-primary/15 text-center text-sm text-on-surface-variant">
                        The factory has not yet recorded the intake for this tanker.
                      </div>
                    )}
                  </section>
                  
                  <div className="flex justify-between items-center text-xs text-on-surface-variant font-medium pt-4 border-t border-primary/15">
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
          <div className="bg-white p-10 rounded-xl border border-primary/15 text-center text-sm text-on-surface-variant">
            No tanker records found.
          </div>
        )}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="bg-white px-4 sm:px-6 py-4 rounded-xl border border-primary/15 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-xs text-on-surface-variant text-center sm:text-left tabular-nums">
            Showing <span className="font-bold">{(currentPage - 1) * pageSize + 1}</span> to <span className="font-bold">{Math.min(currentPage * pageSize, reportData.rows.length)}</span> of <span className="font-bold">{reportData.rows.length}</span> dispatches
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button 
              onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              className="px-3 sm:px-4 py-2 bg-white border border-primary/15 rounded-lg text-xs font-bold hover:bg-primary/[0.04] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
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
              disabled={currentPage === totalPages}
              className="px-4 py-2 bg-white border border-primary/15 rounded-lg text-xs font-bold hover:bg-primary/[0.04] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
