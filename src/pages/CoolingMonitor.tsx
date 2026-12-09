import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  doc,
  deleteDoc,
  limit,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import {
  Plus,
  Edit2,
  Trash2,
  ThermometerSnowflake,
  Clock,
  Zap,
  Droplets,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Save,
  Calendar,
  Search,
} from 'lucide-react';
import { cn, formatNumber, parseDecimal } from '../lib/utils';
import { getTanzaniaTodayStr, safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { Modal } from '../components/Modal';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
} from 'recharts';
import jsPDF from 'jspdf';
import 'jspdf-autotable';
import * as XLSX from 'xlsx';

interface CoolingLog {
  id: string;
  mccId: string;
  date: string;
  tank: 'Tank 1' | 'Tank 2';
  time: string; // HH:mm 24h format
  temperature: number;
  ampere: number;
  quantity: number;
  systemBreakdown: boolean;
  breakdownNotes?: string;
  remarks?: string;
  recordedBy?: string;
  recordedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function parseLogTimestampMs(dateStr: string, timeStr: string): number {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTanzaniaTodayStr();
  const match = /^(\d{1,2}):(\d{2})$/.exec((timeStr || '').trim());
  const hh = match ? String(Math.min(23, Math.max(0, Number(match[1])))).padStart(2, '0') : '00';
  const mm = match ? String(Math.min(59, Math.max(0, Number(match[2])))).padStart(2, '0') : '00';
  return new Date(`${safeDate}T${hh}:${mm}:00`).getTime();
}

function formatDurationMinutes(totalMins: number): string {
  if (!Number.isFinite(totalMins) || totalMins <= 0) return '0 hrs 00 mins';
  const hrs = Math.floor(totalMins / 60);
  const mins = Math.round(totalMins % 60);
  const hrLabel = hrs === 1 ? 'hr' : 'hrs';
  const minLabel = mins === 1 ? 'min' : 'mins';
  return `${hrs} ${hrLabel} ${String(mins).padStart(2, '0')} ${minLabel}`;
}

function addOneHour24(timeStr: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((timeStr || '').trim());
  if (!match) return '07:00';
  const nextHour = (Number(match[1]) + 1) % 24;
  return `${String(nextHour).padStart(2, '0')}:${match[2]}`;
}

interface TankSummary {
  tank: 'Tank 1' | 'Tank 2' | 'All Filtered';
  count: number;
  firstLog: CoolingLog | null;
  lastLog: CoolingLog | null;
  durationMins: number;
  durationLabel: string;
  tempDrop: number | null;
  avgAmpere: number;
  latestQuantity: number;
  breakdownLogs: CoolingLog[];
  hasBreakdown: boolean;
}

function computeSummary(label: 'Tank 1' | 'Tank 2' | 'All Filtered', logs: CoolingLog[]): TankSummary {
  if (logs.length === 0) {
    return {
      tank: label,
      count: 0,
      firstLog: null,
      lastLog: null,
      durationMins: 0,
      durationLabel: 'No readings',
      tempDrop: null,
      avgAmpere: 0,
      latestQuantity: 0,
      breakdownLogs: [],
      hasBreakdown: false,
    };
  }

  const sorted = [...logs].sort(
    (a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time)
  );
  const firstLog = sorted[0];
  const lastLog = sorted[sorted.length - 1];
  const diffMs = Math.max(
    0,
    parseLogTimestampMs(lastLog.date, lastLog.time) - parseLogTimestampMs(firstLog.date, firstLog.time)
  );
  const durationMins = Math.round(diffMs / 60000);
  const breakdownLogs = sorted.filter((l) => Boolean(l.systemBreakdown));
  const avgAmpere = sorted.reduce((acc, item) => acc + (Number(item.ampere) || 0), 0) / sorted.length;

  return {
    tank: label,
    count: sorted.length,
    firstLog,
    lastLog,
    durationMins,
    durationLabel: sorted.length >= 2 ? formatDurationMinutes(durationMins) : 'Awaiting next 1h input',
    tempDrop:
      sorted.length >= 2
        ? Number((Number(firstLog.temperature) - Number(lastLog.temperature)).toFixed(1))
        : null,
    avgAmpere: Number(avgAmpere.toFixed(1)),
    latestQuantity: Number(lastLog.quantity) || 0,
    breakdownLogs,
    hasBreakdown: breakdownLogs.length > 0,
  };
}

export default function CoolingMonitor() {
  const { profile, effectiveRole } = useAuth();
  const [logs, setLogs] = useState<CoolingLog[]>([]);
  const [mccs, setMccs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<CoolingLog | null>(null);
  const [logToDelete, setLogToDelete] = useState<CoolingLog | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Filters
  const [startDate, setStartDate] = useState(() => getTanzaniaTodayStr());
  const [endDate, setEndDate] = useState(() => getTanzaniaTodayStr());
  const [mccFilter, setMccFilter] = useState('all');
  const [tankFilter, setTankFilter] = useState<'all' | 'Tank 1' | 'Tank 2'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const isActualAdmin = profile && ['Admin', 'Super User'].includes(profile.role);
  const isGlobalViewer =
    isActualAdmin ||
    (profile &&
      [
        'Milk Receiving Unit (MRU)',
        'Field Extension Officer',
        'Supervisor',
        'Manager',
        'Director',
        'Quality Controller',
        'Viewer',
      ].includes(effectiveRole as string));
  const canWrite =
    isActualAdmin ||
    (profile &&
      [
        'Quality Controller',
        'Cashier',
        'Supervisor',
        'Milk Receiving Unit (MRU)',
        'Field Extension Officer',
      ].includes(effectiveRole as string));
  const canDelete =
    isActualAdmin ||
    (profile && ['Quality Controller', 'Supervisor', 'Cashier'].includes(effectiveRole as string));

  const [formData, setFormData] = useState({
    mccId: '',
    date: getTanzaniaTodayStr(),
    tank: 'Tank 1' as 'Tank 1' | 'Tank 2',
    hour: '06',
    minute: '00',
    temperature: '',
    ampere: '',
    quantity: '',
    systemBreakdown: false,
    breakdownNotes: '',
    remarks: '',
  });

  useEffect(() => {
    if (!profile) return;

    const unsubMccs = onSnapshot(
      collection(db, 'mccs'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setMccs(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'mccs')
    );

    if (!isGlobalViewer && (!profile.mccIds || profile.mccIds.length === 0)) {
      setLogs([]);
      setLoading(false);
      return () => unsubMccs();
    }

    const q = query(
      collection(db, 'cooling_logs'),
      where('date', '>=', startDate),
      where('date', '<=', endDate),
      limit(500)
    );

    const assignedSet = new Set(profile.mccIds || []);

    const unsubLogs = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as CoolingLog))
          .filter((item) => isGlobalViewer || assignedSet.has(item.mccId));
        setLogs(items);
        setLoading(false);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'cooling_logs');
        setLoading(false);
      }
    );

    return () => {
      unsubMccs();
      unsubLogs();
    };
  }, [profile, startDate, endDate, isGlobalViewer]);

  const availableMccs = useMemo(() => {
    if (isGlobalViewer) return mccs;
    const assigned = new Set(profile?.mccIds || []);
    return mccs.filter((m) => assigned.has(m.id));
  }, [mccs, isGlobalViewer, profile?.mccIds]);

  const getMccName = (mccId: string) => mccs.find((m) => m.id === mccId)?.name || 'Station';

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs
      .filter((log) => {
        const matchesMcc = mccFilter === 'all' || log.mccId === mccFilter;
        const matchesTank = tankFilter === 'all' || log.tank === tankFilter;
        const matchesSearch =
          !q ||
          log.tank.toLowerCase().includes(q) ||
          log.time.toLowerCase().includes(q) ||
          getMccName(log.mccId).toLowerCase().includes(q) ||
          (log.breakdownNotes || '').toLowerCase().includes(q) ||
          (log.remarks || '').toLowerCase().includes(q);
        return matchesMcc && matchesTank && matchesSearch;
      })
      .sort((a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time));
  }, [logs, mccFilter, tankFilter, searchTerm, mccs]);

  const tank1Summary = useMemo(
    () =>
      computeSummary(
        'Tank 1',
        filteredLogs.filter((l) => l.tank === 'Tank 1')
      ),
    [filteredLogs]
  );

  const tank2Summary = useMemo(
    () =>
      computeSummary(
        'Tank 2',
        filteredLogs.filter((l) => l.tank === 'Tank 2')
      ),
    [filteredLogs]
  );

  const overallSummary = useMemo(
    () => computeSummary(tankFilter === 'all' ? 'All Filtered' : tankFilter, filteredLogs),
    [filteredLogs, tankFilter]
  );

  // Per-tank chronological interval calculation
  const intervalMap = useMemo(() => {
    const map = new Map<string, number | null>();
    (['Tank 1', 'Tank 2'] as const).forEach((tName) => {
      const tankRows = filteredLogs
        .filter((l) => l.tank === tName)
        .sort((a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time));
      tankRows.forEach((row, idx) => {
        if (idx === 0) {
          map.set(row.id, null);
        } else {
          const prev = tankRows[idx - 1];
          const mins = Math.round(
            (parseLogTimestampMs(row.date, row.time) - parseLogTimestampMs(prev.date, prev.time)) / 60000
          );
          map.set(row.id, mins);
        }
      });
    });
    return map;
  }, [filteredLogs]);

  // Chart data merged by 24h timestamp (date + time when multi-day)
  const chartData = useMemo(() => {
    const multiDay = startDate !== endDate;
    const bucket = new Map<
      string,
      {
        label: string;
        ts: number;
        tank1Temp?: number;
        tank2Temp?: number;
        tank1Amp?: number;
        tank2Amp?: number;
      }
    >();

    filteredLogs.forEach((log) => {
      const label = multiDay ? `${log.date.slice(5)} ${log.time}` : log.time;
      const existing = bucket.get(label) || {
        label,
        ts: parseLogTimestampMs(log.date, log.time),
      };
      if (log.tank === 'Tank 1') {
        existing.tank1Temp = Number(log.temperature);
        existing.tank1Amp = Number(log.ampere);
      } else {
        existing.tank2Temp = Number(log.temperature);
        existing.tank2Amp = Number(log.ampere);
      }
      bucket.set(label, existing);
    });

    return Array.from(bucket.values()).sort((a, b) => a.ts - b.ts);
  }, [filteredLogs, startDate, endDate]);

  const suggestNextReadingDefaults = (targetTank: 'Tank 1' | 'Tank 2', targetDate: string, targetMccId: string) => {
    const matching = logs
      .filter((l) => l.tank === targetTank && l.date === targetDate && (!targetMccId || l.mccId === targetMccId))
      .sort((a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time));
    if (matching.length > 0) {
      const last = matching[matching.length - 1];
      const nextTime = addOneHour24(last.time);
      const [h, m] = nextTime.split(':');
      return {
        hour: h || '07',
        minute: m || '00',
        quantity: String(last.quantity ?? ''),
      };
    }
    return {
      hour: '06',
      minute: '00',
      quantity: '',
    };
  };

  const openAddModal = (preselectedTank?: 'Tank 1' | 'Tank 2') => {
    const defaultMcc =
      mccFilter !== 'all'
        ? mccFilter
        : availableMccs[0]?.id || profile?.mccIds?.[0] || mccs[0]?.id || '';
    const defaultTank = preselectedTank || (tankFilter !== 'all' ? tankFilter : 'Tank 1');
    const targetDate = endDate || getTanzaniaTodayStr();
    const suggestion = suggestNextReadingDefaults(defaultTank, targetDate, defaultMcc);

    setEditingLog(null);
    setErrorMessage('');
    setFormData({
      mccId: defaultMcc,
      date: targetDate,
      tank: defaultTank,
      hour: suggestion.hour,
      minute: suggestion.minute,
      temperature: '',
      ampere: '',
      quantity: suggestion.quantity,
      systemBreakdown: false,
      breakdownNotes: '',
      remarks: '',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (log: CoolingLog) => {
    const [h = '06', m = '00'] = (log.time || '06:00').split(':');
    setEditingLog(log);
    setErrorMessage('');
    setFormData({
      mccId: log.mccId,
      date: log.date,
      tank: log.tank,
      hour: h.padStart(2, '0'),
      minute: m.padStart(2, '0'),
      temperature: String(log.temperature ?? ''),
      ampere: String(log.ampere ?? ''),
      quantity: String(log.quantity ?? ''),
      systemBreakdown: Boolean(log.systemBreakdown),
      breakdownNotes: log.breakdownNotes || '',
      remarks: log.remarks || '',
    });
    setIsModalOpen(true);
  };

  const handleTankChangeInForm = (nextTank: 'Tank 1' | 'Tank 2') => {
    if (editingLog) {
      setFormData((prev) => ({ ...prev, tank: nextTank }));
      return;
    }
    const suggestion = suggestNextReadingDefaults(nextTank, formData.date, formData.mccId);
    setFormData((prev) => ({
      ...prev,
      tank: nextTank,
      hour: suggestion.hour,
      minute: suggestion.minute,
      quantity: suggestion.quantity || prev.quantity,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSubmitting) return;
    setErrorMessage('');

    if (!formData.mccId) {
      setErrorMessage('Please select a Milk Collection Center.');
      return;
    }
    const tempVal = parseDecimal(formData.temperature);
    const ampVal = parseDecimal(formData.ampere);
    const qtyVal = parseDecimal(formData.quantity);

    if (formData.temperature.trim() === '' || Number.isNaN(tempVal)) {
      setErrorMessage('Please enter a valid Milk Temperature (°C).');
      return;
    }
    if (formData.ampere.trim() === '' || Number.isNaN(ampVal) || ampVal < 0) {
      setErrorMessage('Please enter a valid Ampere (Amp) reading.');
      return;
    }
    if (formData.quantity.trim() === '' || Number.isNaN(qtyVal) || qtyVal < 0) {
      setErrorMessage('Please enter a valid Milk Quantity (Lts).');
      return;
    }
    if (formData.systemBreakdown && !formData.breakdownNotes.trim()) {
      setErrorMessage('Please describe the system breakdown or issue.');
      return;
    }

    const formattedTime = `${formData.hour.padStart(2, '0')}:${formData.minute.padStart(2, '0')}`;
    const payload = {
      mccId: formData.mccId,
      date: formData.date,
      tank: formData.tank,
      time: formattedTime,
      temperature: tempVal,
      ampere: ampVal,
      quantity: qtyVal,
      systemBreakdown: formData.systemBreakdown,
      breakdownNotes: formData.systemBreakdown ? formData.breakdownNotes.trim().slice(0, 500) : '',
      remarks: formData.remarks.trim().slice(0, 500),
      recordedBy: String(profile?.fullName || profile?.username || 'Staff').slice(0, 150),
      recordedByUid: String(profile?.uid || '').slice(0, 128),
      updatedAt: new Date().toISOString(),
    };

    setIsSubmitting(true);
    try {
      if (editingLog) {
        await updateDoc(doc(db, 'cooling_logs', editingLog.id), payload);
        setSuccessMessage(`${formData.tank} reading at ${formattedTime} updated.`);
      } else {
        await addDoc(collection(db, 'cooling_logs'), {
          ...payload,
          createdAt: new Date().toISOString(),
        });
        setSuccessMessage(`${formData.tank} reading at ${formattedTime} recorded.`);
      }
      setIsModalOpen(false);
      setEditingLog(null);
      setTimeout(() => setSuccessMessage(''), 4000);
    } catch (err) {
      handleFirestoreError(
        err,
        editingLog ? OperationType.UPDATE : OperationType.CREATE,
        'cooling_logs'
      );
      setErrorMessage('Failed to save cooling reading. Please verify permissions and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!logToDelete || !canDelete) return;
    try {
      await deleteDoc(doc(db, 'cooling_logs', logToDelete.id));
      setSuccessMessage('Cooling reading removed.');
      setLogToDelete(null);
      setTimeout(() => setSuccessMessage(''), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `cooling_logs/${logToDelete.id}`);
      setErrorMessage('Could not delete reading.');
    }
  };

  const exportToExcel = () => {
    const rows = filteredLogs.map((log) => ({
      Date: log.date,
      MCC: getMccName(log.mccId),
      Tank: log.tank,
      'Time (24h)': log.time,
      'Milk Temp (°C)': log.temperature,
      'Ampere (Amp)': log.ampere,
      'Quantity (Lts)': log.quantity,
      'System Breakdown': log.systemBreakdown ? 'YES - BREAKDOWN' : 'Normal',
      'Breakdown Details': log.breakdownNotes || '',
      Remarks: log.remarks || '',
      'Recorded By': log.recordedBy || '',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cooling Process Log');
    XLSX.writeFile(wb, `Cooling_Monitor_${startDate}_to_${endDate}.xlsx`);
  };

  const exportToPDF = () => {
    const docPdf = new jsPDF('landscape');
    docPdf.setFontSize(16);
    docPdf.text('Jamukaya MCC — Milk Cooling Process Monitoring Report', 14, 16);
    docPdf.setFontSize(10);
    docPdf.text(
      `Period: ${startDate} to ${endDate} | Total Cooling Duration: ${overallSummary.durationLabel} | Breakdown: ${
        overallSummary.hasBreakdown
          ? `YES (${overallSummary.breakdownLogs.length} incident${overallSummary.breakdownLogs.length > 1 ? 's' : ''})`
          : 'No System Breakdown'
      }`,
      14,
      23
    );

    const tableRows = filteredLogs.map((log) => [
      log.date,
      getMccName(log.mccId),
      log.tank,
      log.time,
      `${Number(log.temperature).toFixed(1)} °C`,
      `${Number(log.ampere).toFixed(1)} A`,
      `${formatNumber(log.quantity, 3)} L`,
      log.systemBreakdown ? `BREAKDOWN: ${log.breakdownNotes || 'Reported'}` : 'Normal',
      log.remarks || '-',
    ]);

    (docPdf as any).autoTable({
      head: [['Date', 'MCC', 'Tank', 'Time (24h)', 'Temp (°C)', 'Ampere', 'Quantity (Lts)', 'Breakdown Status', 'Remarks']],
      body: tableRows,
      startY: 29,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [192, 23, 26] },
    });

    docPdf.save(`Cooling_Monitor_${startDate}_to_${endDate}.pdf`);
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-4xl font-black text-on-surface tracking-tighter flex items-center gap-2.5">
            <ThermometerSnowflake className="text-primary shrink-0" size={28} />
            <span>Cooling Process Monitor</span>
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            1-hour interval bulk tank chilling log (Tank 1 &amp; Tank 2), cooling duration, and breakdown status
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {filteredLogs.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportToExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 bg-white border border-outline-variant/30 text-on-surface rounded-xl text-xs font-bold hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <FileSpreadsheet size={15} className="text-green-700" />
                Excel
              </button>
              <button
                type="button"
                onClick={exportToPDF}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 bg-white border border-outline-variant/30 text-on-surface rounded-xl text-xs font-bold hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <Download size={15} className="text-primary" />
                PDF
              </button>
            </>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl text-xs sm:text-sm font-black shadow-lg shadow-primary/20 hover:bg-primary-container transition-all cursor-pointer"
            >
              <Plus size={18} />
              Log Hourly Reading
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {successMessage && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Primary Cooling Output Cards: Cooling Duration & System Breakdown Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Overall Cooling Duration Output */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-outline-variant/20 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-on-surface-variant">
                Total Cooling Duration (First → Last Input)
              </p>
              <p className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums mt-1">
                {overallSummary.durationLabel}
              </p>
            </div>
            <div className="p-2.5 bg-primary/10 text-primary rounded-xl shrink-0">
              <Clock size={22} />
            </div>
          </div>

          {overallSummary.firstLog && overallSummary.lastLog ? (
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-outline-variant/15 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase text-on-surface-variant">First Input</p>
                <p className="font-black text-on-surface tabular-nums mt-0.5">
                  {overallSummary.firstLog.time} · {Number(overallSummary.firstLog.temperature).toFixed(1)} °C
                </p>
                <p className="text-[11px] text-on-surface-variant">{overallSummary.firstLog.tank} ({overallSummary.firstLog.date})</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-on-surface-variant">Last Input</p>
                <p className="font-black text-on-surface tabular-nums mt-0.5">
                  {overallSummary.lastLog.time} · {Number(overallSummary.lastLog.temperature).toFixed(1)} °C
                </p>
                <p className="text-[11px] text-on-surface-variant">{overallSummary.lastLog.tank} ({overallSummary.lastLog.date})</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-on-surface-variant pt-3 border-t border-outline-variant/15">
              Log Tank 1 or Tank 2 readings at 1-hour intervals to compute cooling duration.
            </p>
          )}
        </div>

        {/* System Breakdown Output */}
        <div
          className={cn(
            'lg:col-span-4 rounded-2xl border p-5 shadow-sm flex flex-col justify-between gap-3',
            overallSummary.count === 0
              ? 'bg-white border-outline-variant/20'
              : overallSummary.hasBreakdown
              ? 'bg-red-50 border-red-300'
              : 'bg-emerald-50 border-emerald-200'
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-on-surface-variant">
                System Breakdown Status
              </p>
              <p
                className={cn(
                  'text-xl sm:text-2xl font-black tracking-tight mt-1',
                  overallSummary.count === 0
                    ? 'text-on-surface-variant'
                    : overallSummary.hasBreakdown
                    ? 'text-red-700'
                    : 'text-emerald-800'
                )}
              >
                {overallSummary.count === 0
                  ? 'No Data in Range'
                  : overallSummary.hasBreakdown
                  ? `Breakdown Detected (${overallSummary.breakdownLogs.length})`
                  : 'No System Breakdown'}
              </p>
            </div>
            <div
              className={cn(
                'p-2.5 rounded-xl shrink-0',
                overallSummary.count === 0
                  ? 'bg-surface-container-low text-on-surface-variant'
                  : overallSummary.hasBreakdown
                  ? 'bg-red-100 text-red-700'
                  : 'bg-emerald-100 text-emerald-700'
              )}
            >
              {overallSummary.hasBreakdown ? <AlertTriangle size={22} /> : <CheckCircle2 size={22} />}
            </div>
          </div>

          {overallSummary.hasBreakdown ? (
            <div className="space-y-1.5 pt-2 border-t border-red-200 text-xs text-red-900 max-h-24 overflow-y-auto">
              {overallSummary.breakdownLogs.map((b) => (
                <p key={b.id} className="leading-snug tabular-nums">
                  <span className="font-black">
                    {b.tank} @ {b.time}:
                  </span>{' '}
                  {b.breakdownNotes || 'System interruption reported'}
                </p>
              ))}
            </div>
          ) : (
            <p className="text-xs text-on-surface-variant pt-2 border-t border-black/5">
              {overallSummary.count > 0
                ? `All ${overallSummary.count} logged interval${overallSummary.count > 1 ? 's' : ''} ran without breakdown.`
                : 'Awaiting hourly tank readings.'}
            </p>
          )}
        </div>

        {/* Cooling Metrics Snapshot */}
        <div className="lg:col-span-3 bg-white rounded-2xl border border-outline-variant/20 p-5 shadow-sm grid grid-cols-2 lg:grid-cols-1 gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-on-surface-variant">
              <Zap size={16} className="text-amber-600 shrink-0" />
              <span>Avg Ampere</span>
            </div>
            <span className="text-base font-black text-on-surface tabular-nums">
              {overallSummary.count > 0 ? `${overallSummary.avgAmpere} Amp` : '—'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-on-surface-variant">
              <Droplets size={16} className="text-sky-600 shrink-0" />
              <span>Latest Volume</span>
            </div>
            <span className="text-base font-black text-on-surface tabular-nums">
              {overallSummary.count > 0 ? `${formatNumber(overallSummary.latestQuantity, 3)} Lts` : '—'}
            </span>
          </div>

          <div className="col-span-2 lg:col-span-1 flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/15">
            <span className="text-xs font-bold text-on-surface-variant">Net Temp Drop</span>
            <span
              className={cn(
                'text-base font-black tabular-nums',
                overallSummary.tempDrop !== null && overallSummary.tempDrop > 0 ? 'text-emerald-700' : 'text-on-surface'
              )}
            >
              {overallSummary.tempDrop !== null ? `${overallSummary.tempDrop > 0 ? '-' : '+'}${Math.abs(overallSummary.tempDrop)} °C` : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Tank 1 vs Tank 2 Individual Cooling Duration Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[tank1Summary, tank2Summary].map((tSum) => (
          <div
            key={tSum.tank}
            className="bg-white rounded-2xl border border-outline-variant/20 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-black text-on-surface">{tSum.tank}</span>
                <span
                  className={cn(
                    'text-[10px] font-black uppercase px-2 py-0.5 rounded-md',
                    tSum.count === 0
                      ? 'bg-surface-container-low text-on-surface-variant'
                      : tSum.hasBreakdown
                      ? 'bg-red-100 text-red-700'
                      : 'bg-emerald-100 text-emerald-700'
                  )}
                >
                  {tSum.count === 0 ? 'Idle' : tSum.hasBreakdown ? 'Breakdown' : 'Normal'}
                </span>
              </div>
              <p className="text-lg font-black text-primary tabular-nums">{tSum.durationLabel}</p>
              {tSum.firstLog && tSum.lastLog && (
                <p className="text-xs text-on-surface-variant tabular-nums">
                  {tSum.firstLog.time} ({Number(tSum.firstLog.temperature).toFixed(1)} °C) → {tSum.lastLog.time} ({Number(tSum.lastLog.temperature).toFixed(1)} °C) · {formatNumber(tSum.latestQuantity, 3)} Lts
                </p>
              )}
            </div>

            {canWrite && (
              <button
                type="button"
                onClick={() => openAddModal(tSum.tank as 'Tank 1' | 'Tank 2')}
                className="px-3.5 py-2 bg-surface-container-low hover:bg-primary hover:text-white text-primary font-bold text-xs rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
              >
                + Log {tSum.tank}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-outline-variant/20 p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="space-y-1 min-w-0">
          <label className="text-[10px] font-black uppercase text-on-surface-variant flex items-center gap-1">
            <Calendar size={12} /> Start Date
          </label>
          <DateInput value={startDate} onChange={setStartDate} />
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-[10px] font-black uppercase text-on-surface-variant flex items-center gap-1">
            <Calendar size={12} /> End Date
          </label>
          <DateInput value={endDate} onChange={setEndDate} />
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-[10px] font-black uppercase text-on-surface-variant">MCC Station</label>
          <select
            value={mccFilter}
            onChange={(e) => setMccFilter(e.target.value)}
            className="w-full h-10 px-3 bg-surface-container-low rounded-xl text-xs font-bold border-none"
          >
            <option value="all">All Stations</option>
            {availableMccs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-[10px] font-black uppercase text-on-surface-variant">Tank</label>
          <select
            value={tankFilter}
            onChange={(e) => setTankFilter(e.target.value as any)}
            className="w-full h-10 px-3 bg-surface-container-low rounded-xl text-xs font-bold border-none"
          >
            <option value="all">All Tanks (Tank 1 &amp; 2)</option>
            <option value="Tank 1">Tank 1</option>
            <option value="Tank 2">Tank 2</option>
          </select>
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-[10px] font-black uppercase text-on-surface-variant">Search</label>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Time, breakdown, remarks..."
              className="w-full h-10 pl-8 pr-3 bg-surface-container-low rounded-xl text-xs font-bold border-none"
            />
          </div>
        </div>
      </div>

      {/* Cooling Temperature & Ampere Trend Chart */}
      {chartData.length > 0 && (
        <div className="bg-white rounded-2xl border border-outline-variant/20 p-4 sm:p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base sm:text-lg font-black text-on-surface tracking-tight">
                Hourly Cooling Curve (Temp °C &amp; Ampere)
              </h2>
              <p className="text-xs text-on-surface-variant">
                Target raw milk storage threshold: ≤ 4.0 °C
              </p>
            </div>
          </div>
          <div className="h-64 sm:h-72 min-h-[256px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fontWeight: 700 }} />
                <YAxis
                  yAxisId="temp"
                  tick={{ fontSize: 11, fontWeight: 700 }}
                  unit="°C"
                />
                <YAxis
                  yAxisId="amp"
                  orientation="right"
                  tick={{ fontSize: 11, fontWeight: 700 }}
                  unit="A"
                />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 700 }} />
                <ReferenceLine
                  yAxisId="temp"
                  y={4}
                  stroke="#1E7E34"
                  strokeDasharray="4 4"
                  label={{ value: '4°C Target', position: 'insideTopRight', fill: '#1E7E34', fontSize: 11 }}
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="tank1Temp"
                  name="Tank 1 Temp (°C)"
                  stroke="#C0171A"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                  connectNulls
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="tank2Temp"
                  name="Tank 2 Temp (°C)"
                  stroke="#0284c7"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                  connectNulls
                />
                <Line
                  yAxisId="amp"
                  type="monotone"
                  dataKey="tank1Amp"
                  name="Tank 1 Amp"
                  stroke="#F59E0B"
                  strokeDasharray="4 2"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
                <Line
                  yAxisId="amp"
                  type="monotone"
                  dataKey="tank2Amp"
                  name="Tank 2 Amp"
                  stroke="#7C3AED"
                  strokeDasharray="4 2"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Readings Table (Desktop) & Cards (Mobile) */}
      <div className="bg-white rounded-2xl border border-outline-variant/20 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-outline-variant/15 flex items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight">
            Hourly Cooling Readings ({filteredLogs.length})
          </h2>
          <span className="text-xs font-bold text-on-surface-variant tabular-nums">
            24-Hour Time Format
          </span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm font-bold text-on-surface-variant">
            Loading cooling logs...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <ThermometerSnowflake size={36} className="mx-auto text-primary/30" />
            <p className="text-sm font-bold text-on-surface-variant">
              No cooling readings recorded for the selected date range and filters.
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={() => openAddModal()}
                className="px-4 py-2 bg-primary text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Record First Hourly Reading
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-outline-variant/15">
              {filteredLogs.map((log) => {
                const gapMins = intervalMap.get(log.id);
                return (
                  <div key={log.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-primary tabular-nums">{log.time}</span>
                          <span className="text-xs font-black text-on-surface bg-surface-container-low px-2 py-0.5 rounded">
                            {log.tank}
                          </span>
                          {gapMins !== null && gapMins !== undefined && (
                            <span className="text-[11px] font-bold text-on-surface-variant tabular-nums">
                              (+{formatDurationMinutes(gapMins)})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-on-surface-variant mt-0.5">
                          {safeFormat(log.date, 'dd MMM yyyy')} · {getMccName(log.mccId)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEditModal(log)}
                            className="p-2 text-on-surface-variant hover:text-primary hover:bg-surface-container-low rounded-lg"
                            aria-label="Edit reading"
                          >
                            <Edit2 size={16} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setLogToDelete(log)}
                            className="p-2 text-on-surface-variant hover:text-error hover:bg-red-50 rounded-lg"
                            aria-label="Delete reading"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs bg-surface-container-low/60 rounded-xl p-2.5">
                      <div>
                        <span className="text-[10px] font-bold text-on-surface-variant block">Milk Temp</span>
                        <span
                          className={cn(
                            'font-black tabular-nums',
                            Number(log.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'
                          )}
                        >
                          {Number(log.temperature).toFixed(1)} °C
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-on-surface-variant block">Ampere</span>
                        <span className="font-black text-on-surface tabular-nums">
                          {Number(log.ampere).toFixed(1)} Amp
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-on-surface-variant block">Quantity</span>
                        <span className="font-black text-on-surface tabular-nums">
                          {formatNumber(log.quantity, 3)} Lts
                        </span>
                      </div>
                    </div>

                    {log.systemBreakdown ? (
                      <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 font-bold flex items-start gap-2">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        <span>Breakdown: {log.breakdownNotes || 'System breakdown recorded'}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 size={13} /> Normal cooling operation
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto custom-scrollbar-light">
              <table className="w-full text-left min-w-[780px]">
                <thead className="bg-surface-container-low text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                  <tr>
                    <th className="px-5 py-3">Date &amp; MCC</th>
                    <th className="px-5 py-3">Tank</th>
                    <th className="px-5 py-3">Time (24h)</th>
                    <th className="px-5 py-3">Interval</th>
                    <th className="px-5 py-3 text-right">Temp (°C)</th>
                    <th className="px-5 py-3 text-right">Ampere (Amp)</th>
                    <th className="px-5 py-3 text-right">Quantity (Lts)</th>
                    <th className="px-5 py-3">System Breakdown</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/15 text-xs">
                  {filteredLogs.map((log) => {
                    const gapMins = intervalMap.get(log.id);
                    return (
                      <tr
                        key={log.id}
                        className={cn(
                          'hover:bg-surface-container-lowest transition-colors',
                          log.systemBreakdown && 'bg-red-50/50'
                        )}
                      >
                        <td className="px-5 py-3.5">
                          <p className="font-bold text-on-surface tabular-nums">{log.date}</p>
                          <p className="text-[11px] text-on-surface-variant">{getMccName(log.mccId)}</p>
                        </td>
                        <td className="px-5 py-3.5 font-black text-on-surface">{log.tank}</td>
                        <td className="px-5 py-3.5 font-black text-primary tabular-nums text-sm">
                          {log.time}
                        </td>
                        <td className="px-5 py-3.5 text-on-surface-variant font-semibold tabular-nums">
                          {gapMins === null || gapMins === undefined
                            ? 'Start'
                            : `+${formatDurationMinutes(gapMins)}`}
                        </td>
                        <td className="px-5 py-3.5 text-right font-black tabular-nums">
                          <span
                            className={cn(
                              Number(log.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'
                            )}
                          >
                            {Number(log.temperature).toFixed(1)} °C
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right font-bold tabular-nums">
                          {Number(log.ampere).toFixed(1)} Amp
                        </td>
                        <td className="px-5 py-3.5 text-right font-bold tabular-nums">
                          {formatNumber(log.quantity, 3)} Lts
                        </td>
                        <td className="px-5 py-3.5">
                          {log.systemBreakdown ? (
                            <div className="text-red-700 font-bold">
                              <span className="inline-flex items-center gap-1">
                                <AlertTriangle size={13} /> Breakdown
                              </span>
                              {log.breakdownNotes && (
                                <p className="text-[11px] font-medium text-red-800 max-w-xs truncate">
                                  {log.breakdownNotes}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                              <CheckCircle2 size={13} /> Normal
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => openEditModal(log)}
                                className="p-1.5 text-on-surface-variant hover:text-primary hover:bg-surface-container-low rounded-lg transition-colors cursor-pointer"
                                title="Edit reading"
                              >
                                <Edit2 size={15} />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setLogToDelete(log)}
                                className="p-1.5 text-on-surface-variant hover:text-error hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="Delete reading"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Hourly Cooling Log Modal (Smartphone-Compatible) */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingLog(null);
        }}
        title={editingLog ? 'Edit Cooling Process Reading' : 'Log Cooling Process Reading'}
        icon={<ThermometerSnowflake size={20} />}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errorMessage && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                MCC Station
              </label>
              <select
                required
                value={formData.mccId}
                onChange={(e) => setFormData({ ...formData, mccId: e.target.value })}
                className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-bold border-none"
              >
                <option value="">Select MCC...</option>
                {availableMccs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                Date
              </label>
              <DateInput
                value={formData.date}
                onChange={(val) => setFormData({ ...formData, date: val })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                Tank
              </label>
              <select
                required
                value={formData.tank}
                onChange={(e) => handleTankChangeInForm(e.target.value as 'Tank 1' | 'Tank 2')}
                className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-bold border-none"
              >
                <option value="Tank 1">Tank 1</option>
                <option value="Tank 2">Tank 2</option>
              </select>
            </div>

            {/* Strict 24-Hour Time Control */}
            <div className="space-y-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                  Time (24-Hour Format)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = addOneHour24(`${formData.hour}:${formData.minute}`);
                    const [h, m] = next.split(':');
                    setFormData((prev) => ({ ...prev, hour: h, minute: m }));
                  }}
                  className="text-[10px] font-black text-primary hover:underline cursor-pointer"
                >
                  +1 Hr Interval
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Hour (24h)"
                  value={formData.hour}
                  onChange={(e) => setFormData({ ...formData, hour: e.target.value })}
                  className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-black tabular-nums border-none"
                >
                  {HOURS_24.map((h) => (
                    <option key={h} value={h}>
                      {h} hr
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Minute"
                  value={formData.minute}
                  onChange={(e) => setFormData({ ...formData, minute: e.target.value })}
                  className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-black tabular-nums border-none"
                >
                  {MINUTES_60.map((m) => (
                    <option key={m} value={m}>
                      :{m} min
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                Temperature (Milk °C)
              </label>
              <input
                required
                type="number"
                step="0.1"
                min="-5"
                max="60"
                value={formData.temperature}
                onChange={(e) => setFormData({ ...formData, temperature: e.target.value })}
                placeholder="e.g. 4.0"
                className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-bold tabular-nums border-none"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                Ampere (Amp)
              </label>
              <input
                required
                type="number"
                step="0.1"
                min="0"
                max="500"
                value={formData.ampere}
                onChange={(e) => setFormData({ ...formData, ampere: e.target.value })}
                placeholder="e.g. 12.5"
                className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-bold tabular-nums border-none"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
                Quantity (Lts)
              </label>
              <input
                required
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={formData.quantity}
                onChange={(e) => setFormData({ ...formData, quantity: e.target.value })}
                placeholder="e.g. 0.5 or 2400"
                className="w-full min-w-0 h-11 px-3 bg-surface-container-low rounded-xl text-sm font-bold tabular-nums border-none"
              />
            </div>
          </div>

          {/* System Breakdown Selector */}
          <div className="p-3.5 rounded-xl bg-surface-container-low space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-xs font-black text-on-surface">
                System Breakdown During This Interval?
              </span>
              <div className="grid grid-cols-2 gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, systemBreakdown: false, breakdownNotes: '' })}
                  className={cn(
                    'px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer',
                    !formData.systemBreakdown
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white text-on-surface-variant border border-outline-variant/20'
                  )}
                >
                  No Breakdown
                </button>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, systemBreakdown: true })}
                  className={cn(
                    'px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer',
                    formData.systemBreakdown
                      ? 'bg-red-700 text-white'
                      : 'bg-white text-on-surface-variant border border-outline-variant/20'
                  )}
                >
                  Yes, Breakdown
                </button>
              </div>
            </div>

            {formData.systemBreakdown && (
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase tracking-wider text-red-700">
                  Breakdown Details / Issue
                </label>
                <input
                  required
                  type="text"
                  value={formData.breakdownNotes}
                  onChange={(e) => setFormData({ ...formData, breakdownNotes: e.target.value })}
                  placeholder="e.g. Power outage, compressor trip, agitator fault..."
                  className="w-full min-w-0 h-10 px-3 bg-white border border-red-200 rounded-lg text-sm font-semibold"
                />
              </div>
            )}
          </div>

          <div className="space-y-1 min-w-0">
            <label className="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">
              Remarks (Optional)
            </label>
            <input
              type="text"
              value={formData.remarks}
              onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
              placeholder="Optional cooling observations..."
              className="w-full min-w-0 h-10 px-3 bg-surface-container-low rounded-xl text-sm font-medium border-none"
            />
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsModalOpen(false);
                setEditingLog(null);
              }}
              className="w-full sm:flex-1 py-3 rounded-xl font-bold text-sm text-on-surface-variant bg-surface-container-low hover:bg-surface-container-high cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:flex-1 py-3 rounded-xl font-black text-sm text-white bg-primary hover:bg-primary-container shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Save size={16} />
              {isSubmitting ? 'Saving...' : editingLog ? 'Update Reading' : 'Save Reading'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(logToDelete)}
        onClose={() => setLogToDelete(null)}
        title="Delete Cooling Reading"
        icon={<Trash2 size={18} />}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-on-surface-variant">
            Remove <span className="font-bold text-on-surface">{logToDelete?.tank}</span> reading at{' '}
            <span className="font-bold text-on-surface tabular-nums">{logToDelete?.time}</span> on{' '}
            <span className="font-bold text-on-surface tabular-nums">{logToDelete?.date}</span>?
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => setLogToDelete(null)}
              className="w-full sm:flex-1 py-2.5 rounded-xl font-bold text-sm bg-surface-container-low text-on-surface-variant cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              className="w-full sm:flex-1 py-2.5 rounded-xl font-black text-sm bg-red-600 text-white hover:bg-red-700 cursor-pointer"
            >
              Delete Reading
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
