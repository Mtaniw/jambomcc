import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  Milk,
  Search,
  FileSpreadsheet,
  FileDown,
  Printer,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  Clock,
  BarChart3,
  PackageCheck,
} from 'lucide-react';
import { getSystemStartDate, safeFormat, getTanzaniaDate } from '../lib/dateUtils';
import { format } from 'date-fns';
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
  Legend,
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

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

  const isGlobalViewer =
    profile &&
    ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes(
      effectiveRole as string
    );
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);

  useEffect(() => {
    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      cacheLocalCollection('mccs', list);
      setMccs(list);
    });
    return () => unsubscribeMccs();
  }, []);

  const systemStartDate = getSystemStartDate();

  const handleStartDateChange = (val: string) => {
    const clamped = val && val < systemStartDate ? systemStartDate : val;
    setStartDate(clamped);
    if (clamped && endDate && clamped > endDate) {
      setEndDate(clamped);
    }
  };

  const handleEndDateChange = (val: string) => {
    const clamped = val && val < systemStartDate ? systemStartDate : val;
    setEndDate(clamped);
    if (clamped && startDate && clamped < startDate) {
      setStartDate(clamped);
    }
  };

  useEffect(() => {
    if (!profile || mccs.length === 0) return;

    const qStart = startDate && endDate && startDate > endDate ? endDate : startDate;
    const qEnd = startDate && endDate && startDate > endDate ? startDate : endDate;

    const constraints: any[] = [];
    if (qStart) constraints.push(where('dateIssued', '>=', qStart));
    if (qEnd) constraints.push(where('dateIssued', '<=', qEnd));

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

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        cacheLocalCollection('milk_cans', list);
        setRecords(list);
        setLoading(false);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'milk_cans')
    );

    return () => unsubscribe();
  }, [profile, mccs, isGlobalViewer, startDate, endDate]);

  const filteredRecords = useMemo(() => {
    return records
      .filter((rec) => {
        const matchesSearch =
          (rec.sellerName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
          (rec.driverName || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesMcc = mccFilter === 'all' || rec.mccId === mccFilter;
        const qStart = startDate && endDate && startDate > endDate ? endDate : startDate;
        const qEnd = startDate && endDate && startDate > endDate ? startDate : endDate;
        const matchesDate = (!qStart || rec.dateIssued >= qStart) && (!qEnd || rec.dateIssued <= qEnd);
        return matchesSearch && matchesMcc && matchesDate;
      })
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
      });
  }, [records, searchTerm, mccFilter, startDate, endDate]);

  const stats = useMemo(() => {
    const totalIssued = filteredRecords
      .filter((r) => r.status === 'Taken')
      .reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const totalReturned = filteredRecords
      .filter((r) => r.status === 'Returned')
      .reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
    const pending = Math.max(0, totalIssued - totalReturned);
    const recoveryRate = totalIssued > 0 ? Math.min(100, Math.round((totalReturned / totalIssued) * 100)) : 0;

    const mccMap = new Map<string, { name: string; issued: number; returned: number }>();
    filteredRecords.forEach((rec) => {
      const name = mccs.find((m) => m.id === rec.mccId)?.name || 'Unknown';
      const item = mccMap.get(name) || { name, issued: 0, returned: 0 };
      if (rec.status === 'Taken') item.issued += Number(rec.quantity) || 0;
      else if (rec.status === 'Returned') item.returned += Number(rec.quantity) || 0;
      mccMap.set(name, item);
    });

    const chartData = Array.from(mccMap.values()).sort((a, b) => a.name.localeCompare(b.name));

    return { totalIssued, totalReturned, pending, recoveryRate, chartData };
  }, [filteredRecords, mccs]);

  const exportToExcel = () => {
    const data = filteredRecords.map((rec) => ({
      Date: safeFormat(rec.dateIssued, 'dd/MM/yyyy'),
      MCC: mccs.find((m) => m.id === rec.mccId)?.name || 'Unknown',
      'Seller/Driver': rec.sellerName || rec.driverName || 'N/A',
      Quantity: rec.quantity,
      Status: rec.status,
      'Issued By': rec.issuedBy || 'N/A',
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Milk Cans Issued');
    const dateRange = startDate && endDate ? `${startDate}_to_${endDate}` : 'All_Time';
    XLSX.writeFile(wb, `Milk_Cans_Issued_${dateRange}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Jambo Food Products Ltd', 14, 15);
    doc.setFontSize(14);
    doc.text('Milk Cans Issued & Returns Report', 14, 22);
    doc.setFontSize(10);
    doc.text(`Period: ${startDate || 'All Time'} to ${endDate || 'Present'}`, 14, 28);

    const tableData = filteredRecords.map((rec) => [
      safeFormat(rec.dateIssued, 'dd/MM/yyyy'),
      mccs.find((m) => m.id === rec.mccId)?.name || 'Unknown',
      rec.sellerName || rec.driverName || 'N/A',
      rec.quantity,
      rec.status,
      rec.issuedBy || 'N/A',
    ]);

    autoTable(doc, {
      head: [['Date', 'MCC', 'Seller/Driver', 'Qty', 'Status', 'Issued By']],
      body: tableData,
      startY: 36,
      theme: 'grid',
      headStyles: { fillColor: [192, 23, 26] },
    });

    const dateRange = startDate && endDate ? `${startDate}_to_${endDate}` : 'All_Time';
    doc.save(`Milk_Cans_Issued_${dateRange}.pdf`);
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

  if (loading && records.length === 0) {
    return (
      <div className="flex justify-center p-16">
        <LiquidPillLoader size="lg" label="Loading milk cans report..." />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Milk Cans Issued &amp; Returns Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Period: {startDate || 'All Time'} to {endDate || 'Present'}</p>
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
              <span className="text-primary font-bold">Asset Tracking</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <Milk className="text-primary shrink-0" size={22} />
              <span>Milk Cans Issued Report</span>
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
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200 shadow-xs flex flex-wrap gap-3 sm:gap-4 items-end print:hidden">
        <div className="w-full sm:flex-1 sm:min-w-[200px] space-y-1">
          <label className="text-xs font-semibold text-on-surface-variant block">Search Seller or Driver</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={18} />
            <input
              placeholder="Search seller or driver..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 h-10 bg-white border border-neutral-200 rounded-lg text-sm transition-colors"
            />
          </div>
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput
            value={startDate}
            onChange={handleStartDateChange}
            min={systemStartDate}
            max={endDate || undefined}
            label="From"
          />
        </div>

        <div className="w-[calc(50%-0.375rem)] sm:w-44 space-y-1">
          <DateInput
            value={endDate}
            onChange={handleEndDateChange}
            min={startDate || systemStartDate}
            label="To"
          />
        </div>

        {(startDate || endDate) && (
          <button
            type="button"
            onClick={() => {
              setStartDate('');
              setEndDate('');
            }}
            className="h-10 px-3 text-xs font-bold text-neutral-600 bg-white border border-neutral-200 rounded-lg hover:bg-neutral-50 transition-colors cursor-pointer"
          >
            Clear Dates
          </button>
        )}

        {isGlobalViewer && (
          <div className="w-full sm:w-44 space-y-1">
            <label className="text-xs font-semibold text-on-surface-variant block">MCC Filter</label>
            <select
              value={mccFilter}
              onChange={(e) => setMccFilter(e.target.value)}
              className="w-full bg-white border border-neutral-200 rounded-lg text-sm font-semibold h-10 px-3"
            >
              <option value="all">All MCCs</option>
              {mccs.map((mcc) => (
                <option key={mcc.id} value={mcc.id}>
                  {mcc.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Unified KPI Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Cans Issued</p>
              <Milk size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">{stats.totalIssued.toLocaleString()}</p>
            <p className="text-xs text-on-surface-variant mt-1.5">Dispatched to suppliers/drivers</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Cans Returned</p>
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-emerald-700 tabular-nums mt-2">{stats.totalReturned.toLocaleString()}</p>
            <p className="text-xs text-on-surface-variant mt-1.5">Checked back into inventory</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Outstanding Balance</p>
              <Clock size={16} className={stats.pending > 0 ? 'text-error shrink-0' : 'text-emerald-600 shrink-0'} />
            </div>
            <p className={`text-2xl font-black tabular-nums mt-2 ${stats.pending > 0 ? 'text-error' : 'text-emerald-700'}`}>
              {stats.pending.toLocaleString()}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Pending return to MCCs</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Return Recovery Rate</p>
              <PackageCheck size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-primary tabular-nums mt-2">{stats.recoveryRate}%</p>
            <div className="mt-2 h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${stats.recoveryRate}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* MCC Can Circulation Chart */}
      {stats.chartData.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
              <BarChart3 size={18} className="text-primary" />
              <span>Can Issuance vs. Returns by MCC Station</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">Comparing total cans taken against returned inventory per station</p>
          </div>

          <div className="h-[230px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={210}>
              <BarChart data={stats.chartData} margin={{ top: 10, right: 16, left: 4, bottom: 8 }}>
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
                  width={44}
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
                <Bar dataKey="issued" name="Issued (Taken)" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="returned" name="Returned" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-on-surface">Can Circulation Log</h2>
            <p className="text-xs text-on-surface-variant">Latest issuance and return events</p>
          </div>
          <span className="text-xs font-bold text-on-surface-variant tabular-nums">{filteredRecords.length} Records</span>
        </div>

        <div className="overflow-x-auto custom-scrollbar-light">
          <table className="w-full text-left min-w-[640px]">
            <thead className="bg-neutral-50/80 text-[11px] uppercase tracking-wider text-neutral-600 font-bold border-b border-neutral-200">
              <tr>
                <th className="px-6 py-3.5">Date</th>
                <th className="px-6 py-3.5">MCC</th>
                <th className="px-6 py-3.5">Seller/Driver</th>
                <th className="px-6 py-3.5 text-right">Quantity</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5">Issued By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredRecords.map((rec) => (
                <tr key={rec.id} className="hover:bg-neutral-50/80 transition-colors">
                  <td className="px-6 py-3.5 text-sm tabular-nums">{safeFormat(rec.dateIssued, 'dd/MM/yyyy')}</td>
                  <td className="px-6 py-3.5 text-sm text-on-surface-variant">
                    {mccs.find((m) => m.id === rec.mccId)?.name || 'Unknown'}
                  </td>
                  <td className="px-6 py-3.5 text-sm font-bold text-on-surface">
                    {rec.sellerName || rec.driverName || 'N/A'}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-right font-bold tabular-nums">{rec.quantity}</td>
                  <td className="px-6 py-3.5">
                    {rec.status === 'Taken' ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                        <Clock size={14} /> Taken
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                        <CheckCircle2 size={14} /> Returned
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-3.5 text-sm text-on-surface-variant">{rec.issuedBy}</td>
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

      <div className="hidden print:block mt-10 text-center text-xs text-on-surface-variant tabular-nums">
        Report generated on {format(getTanzaniaDate(), 'dd/MM/yyyy HH:mm')} · Jambo MCC Management System
      </div>
    </div>
  );
}
