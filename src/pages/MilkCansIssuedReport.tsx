import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { Milk, Search, Download, FileText, ArrowLeft, AlertCircle } from 'lucide-react';
import { cn } from '../lib/utils';
import { safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

export default function MilkCansIssuedReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [records, setRecords] = useState<any[]>(() => readCachedCollection('milk_cans'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection('mccs'));
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [mccFilter, setMccFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const isGlobalViewer = profile && ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes(effectiveRole as string);
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);

  useEffect(() => {
    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    });
    return () => unsubscribeMccs();
  }, []);

  useEffect(() => {
    if (!profile || mccs.length === 0) return;

    let constraints: any[] = [];
    if (startDate) constraints.push(where('dateIssued', '>=', startDate));
    if (endDate) constraints.push(where('dateIssued', '<=', endDate));

    if (!isGlobalViewer) {
      if (profile.mccIds.length > 0) {
        constraints.push(where('mccId', 'in', profile.mccIds));
      } else {
        setRecords([]);
        setLoading(false);
        return;
      }
    }

    const q = query(collection(db, 'milk_cans'), ...constraints);

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('milk_cans', list);
      setRecords(list);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'milk_cans'));

    return () => unsubscribe();
  }, [profile, mccs, isGlobalViewer, startDate, endDate]);

  const filteredRecords = records.filter(rec => {
    const matchesSearch = rec.sellerName?.toLowerCase().includes(searchTerm.toLowerCase()) || 
                          rec.driverName?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesMcc = mccFilter === 'all' || rec.mccId === mccFilter;
    const matchesDate = (!startDate || rec.dateIssued >= startDate) && (!endDate || rec.dateIssued <= endDate);
    return matchesSearch && matchesMcc && matchesDate;
  });

  const stats = {
    totalIssued: filteredRecords.filter(r => r.status === 'Taken').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0),
    totalReturned: filteredRecords.filter(r => r.status === 'Returned').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0),
    pending: filteredRecords.filter(r => r.status === 'Taken').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0) - 
             filteredRecords.filter(r => r.status === 'Returned').reduce((sum, r) => sum + (Number(r.quantity) || 0), 0)
  };

  const exportToExcel = () => {
    const data = filteredRecords.map(rec => ({
      Date: safeFormat(rec.dateIssued, 'dd/MM/yyyy'),
      MCC: mccs.find(m => m.id === rec.mccId)?.name || 'Unknown',
      'Seller/Driver': rec.sellerName || rec.driverName || 'N/A',
      Quantity: rec.quantity,
      Status: rec.status,
      'Issued By': rec.issuedBy || 'N/A'
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Milk Cans Issued");
    const dateRange = startDate && endDate ? `${startDate}_to_${endDate}` : 'All_Time';
    XLSX.writeFile(wb, `Milk_Cans_Issued_${dateRange}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Milk Cans Issued Report', 14, 22);
    doc.setFontSize(11);
    doc.text(`Period: ${startDate || 'All Time'} to ${endDate || 'Present'}`, 14, 30);
    
    const tableData = filteredRecords.map(rec => [
      safeFormat(rec.dateIssued, 'dd/MM/yyyy'),
      mccs.find(m => m.id === rec.mccId)?.name || 'Unknown',
      rec.sellerName || rec.driverName || 'N/A',
      rec.quantity,
      rec.status,
      rec.issuedBy || 'N/A'
    ]);

    (doc as any).autoTable({
      head: [['Date', 'MCC', 'Seller/Driver', 'Qty', 'Status', 'Issued By']],
      body: tableData,
      startY: 40,
    });

    const dateRange = startDate && endDate ? `${startDate}_to_${endDate}` : 'All_Time';
    doc.save(`Milk_Cans_Issued_${dateRange}.pdf`);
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

  if (loading && records.length === 0) return <div className="flex justify-center p-16"><LiquidPillLoader size="lg" label="Loading milk cans report..." /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/reports')} className="p-2 glass-card bg-white/95 border border-primary/15 hover:bg-primary/5 rounded-lg transition-colors cursor-pointer">
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-on-surface">Milk Cans Issued Report</h1>
          <p className="text-on-surface-variant text-sm">Track issuance and return of milk cans</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/20 border-t-4 border-t-primary shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant mb-1">Total Issued</p>
          <p className="text-2xl font-extrabold text-primary tabular-nums">{stats.totalIssued}</p>
        </div>
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant mb-1">Total Returned</p>
          <p className="text-2xl font-extrabold text-green-700 tabular-nums">{stats.totalReturned}</p>
        </div>
        <div className="glass-card bg-white/95 p-5 rounded-xl border border-primary/15 shadow-sm">
          <p className="text-xs font-semibold text-on-surface-variant mb-1">Pending Returns</p>
          <p className="text-2xl font-extrabold text-error tabular-nums">{stats.pending}</p>
        </div>
      </div>

      <div className="glass-surface bg-white/95 p-4 rounded-xl border border-primary/15 shadow-sm flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px] space-y-1">
          <label className="text-xs font-semibold text-on-surface-variant block">Search Seller or Driver</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input 
              placeholder="Search seller or driver..." 
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-10 h-10 bg-white border border-primary/15 rounded-lg text-sm transition-colors"
            />
          </div>
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput 
            value={startDate} 
            onChange={setStartDate} 
            label="From"
          />
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput 
            value={endDate} 
            onChange={setEndDate} 
            label="To"
          />
        </div>
        {isGlobalViewer && (
          <select value={mccFilter} onChange={e => setMccFilter(e.target.value)} className="w-full sm:w-44 bg-white border border-primary/15 rounded-lg text-sm font-semibold h-10 px-3">
            <option value="all">All MCCs</option>
            {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
          </select>
        )}
        <div className="flex gap-2 w-full sm:w-auto justify-end">
          <DownloadProgressButton
            onDownload={exportToExcel}
            icon={<Download size={20} />}
            className="p-2 bg-green-600 text-white border border-green-700 rounded-lg hover:bg-green-700"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            icon={<FileText size={20} />}
            className="p-2 bg-error text-white border border-error rounded-lg hover:bg-red-700"
            title="Export to PDF"
          />
        </div>
      </div>

      <div className="glass-surface bg-white/95 rounded-xl border border-primary/15 shadow-sm overflow-hidden">
        <div className="overflow-x-auto custom-scrollbar-light">
        <table className="w-full text-left min-w-[640px]">
          <thead className="bg-primary/[0.06] text-[11px] uppercase tracking-wider text-[#98000b] font-bold border-b border-primary/20">
            <tr>
              <th className="px-6 py-3.5">Date</th>
              <th className="px-6 py-3.5">MCC</th>
              <th className="px-6 py-3.5">Seller/Driver</th>
              <th className="px-6 py-3.5">Quantity</th>
              <th className="px-6 py-3.5">Status</th>
              <th className="px-6 py-3.5">Issued By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-primary/10">
            {filteredRecords
              .sort((a, b) => {
                const dateCompare = (b.dateIssued || '').localeCompare(a.dateIssued || '');
                if (dateCompare !== 0) return dateCompare;
                
                const getTime = (val: any) => {
                  if (!val) return 0;
                  if (val.seconds) return val.seconds * 1000;
                  if (val.toDate) return val.toDate().getTime();
                  return new Date(val).getTime() || 0;
                };
                
                return getTime(b.createdAt) - getTime(a.createdAt);
              })
              .map(rec => (
              <tr key={rec.id} className="hover:bg-primary/[0.04] transition-colors">
                <td className="px-6 py-4 text-sm tabular-nums">{safeFormat(rec.dateIssued, 'dd/MM/yyyy')}</td>
                <td className="px-6 py-4 text-sm">{mccs.find(m => m.id === rec.mccId)?.name || 'Unknown'}</td>
                <td className="px-6 py-4 text-sm font-bold">{rec.sellerName || rec.driverName || 'N/A'}</td>
                <td className="px-6 py-4 text-sm font-bold tabular-nums">{rec.quantity}</td>
                <td className="px-6 py-4">
                  <span className={cn(
                    "px-2.5 py-0.5 rounded-md text-[11px] font-bold",
                    rec.status === 'Taken' ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-700"
                  )}>
                    {rec.status}
                  </span>
                </td>
                <td className="px-6 py-4 text-sm text-on-surface-variant">{rec.issuedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {filteredRecords.length === 0 && (
          <div className="text-center py-16">
            <Milk className="mx-auto text-neutral-400 mb-3" size={40} />
            <p className="text-sm text-on-surface-variant">No records found for the selected period.</p>
          </div>
        )}
      </div>
    </div>
  );
}
