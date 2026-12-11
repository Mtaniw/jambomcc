import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, where, onSnapshot, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import {
  ThermometerSnowflake,
  Search,
  FileDown,
  Printer,
  Share2,
  AlertCircle,
  FileSpreadsheet,
  ArrowLeft,
  Clock,
  Zap,
  AlertTriangle,
  CheckCircle2,
  X,
  BarChart3,
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfWeek, startOfMonth } from 'date-fns';
import { getTanzaniaDate, safeFormat, getTanzaniaTodayStr } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton } from '../components/MicroMotions';
import { useNavigate } from 'react-router-dom';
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
  ReferenceLine,
} from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface CoolingLog {
  id: string;
  mccId: string;
  date: string;
  tank: 'Tank 1' | 'Tank 2';
  time: string;
  temperature: number;
  ampere: number;
  quantity: number;
  systemBreakdown: boolean;
  breakdownNotes?: string;
  remarks?: string;
  recordedBy?: string;
  _pendingSync?: boolean;
}

function normalize24Time(timeStr: string): string {
  const raw = (timeStr || '').trim();
  const amPmMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(raw);
  if (amPmMatch) {
    let h = Math.min(12, Math.max(1, Number(amPmMatch[1])));
    const m = Math.min(59, Math.max(0, Number(amPmMatch[2])));
    const period = amPmMatch[3].toUpperCase();
    if (period === 'AM' && h === 12) h = 0;
    else if (period === 'PM' && h < 12) h += 12;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!match) return '06:00';
  const hh = Math.min(23, Math.max(0, Number(match[1])));
  const mm = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function formatTimeAmPm(timeStr: string): string {
  const norm = normalize24Time(timeStr);
  const [hhStr, mmStr] = norm.split(':');
  const hh24 = Number(hhStr);
  const period = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;
  return `${hh12}:${mmStr} ${period}`;
}

function parseLogTimestampMs(dateStr: string, timeStr: string): number {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTanzaniaTodayStr();
  const norm = normalize24Time(timeStr);
  const [hh, mm] = norm.split(':');
  return new Date(`${safeDate}T${hh}:${mm}:00`).getTime();
}

function formatDurationMinutes(totalMins: number): string {
  if (!Number.isFinite(totalMins) || totalMins <= 0) return '0 hrs 00 mins';
  const hrs = Math.floor(totalMins / 60);
  const mins = Math.round(totalMins % 60);
  return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} ${String(mins).padStart(2, '0')} ${mins === 1 ? 'min' : 'mins'}`;
}

export default function CoolingReport() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();

  const [logs, setLogs] = useState<CoolingLog[]>(() => readCachedCollection<CoolingLog>('cooling_logs'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection<any>('mccs'));
  const [loading, setLoading] = useState(true);

  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'custom'>('month');
  const [startDate, setStartDate] = useState(() => format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(() => getTanzaniaTodayStr());
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [tankFilter, setTankFilter] = useState<'all' | 'Tank 1' | 'Tank 2'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'normal' | 'breakdown'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);

  const pageSize = 20;

  const isActualAdmin = Boolean(profile && (profile.role === 'Admin' || profile.role === 'Super User'));
  const isGlobalViewer = Boolean(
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
        ].includes(effectiveRole as string))
  );
  const reportsAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Reports', false);

  const handlePeriodSelect = (next: 'day' | 'week' | 'month' | 'custom') => {
    setPeriod(next);
    const today = getTanzaniaDate();
    if (next === 'day') {
      const t = getTanzaniaTodayStr();
      setStartDate(t);
      setEndDate(t);
    } else if (next === 'week') {
      setStartDate(format(startOfWeek(today, { weekStartsOn: 1 }), 'yyyy-MM-dd'));
      setEndDate(getTanzaniaTodayStr());
    } else if (next === 'month') {
      setStartDate(format(startOfMonth(today), 'yyyy-MM-dd'));
      setEndDate(getTanzaniaTodayStr());
    }
  };

  const handleStartDateChange = (val: string) => {
    setPeriod('custom');
    setStartDate(val);
    if (val && endDate && val > endDate) setEndDate(val);
  };

  const handleEndDateChange = (val: string) => {
    setPeriod('custom');
    setEndDate(val);
    if (val && startDate && val < startDate) setStartDate(val);
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedMccId, tankFilter, statusFilter, searchTerm, startDate, endDate]);

  useEffect(() => {
    if (!profile) return;

    const unsubMccs = onSnapshot(
      collection(db, 'mccs'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        cacheLocalCollection('mccs', list);
        setMccs(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'mccs')
    );

    if (!isGlobalViewer && (!profile.mccIds || profile.mccIds.length === 0)) {
      setLogs([]);
      setLoading(false);
      return () => unsubMccs();
    }

    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;
    const q = query(
      collection(db, 'cooling_logs'),
      where('date', '>=', qStart),
      where('date', '<=', qEnd),
      limit(1500)
    );

    const assignedSet = new Set(profile.mccIds || []);
    const unsubLogs = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        const items = snap.docs
          .map(
            (d) =>
              ({
                id: d.id,
                ...d.data(),
                _pendingSync: d.metadata.hasPendingWrites,
              }) as CoolingLog
          )
          .filter((item) => isGlobalViewer || assignedSet.has(item.mccId));
        cacheLocalCollection('cooling_logs', items);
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
  }, [profile, isGlobalViewer, startDate, endDate]);

  const availableMccs = useMemo(() => {
    if (isGlobalViewer) return mccs;
    const assigned = new Set(profile?.mccIds || []);
    return mccs.filter((m) => assigned.has(m.id));
  }, [mccs, isGlobalViewer, profile?.mccIds]);

  const getMccName = (mccId: string) => mccs.find((m) => m.id === mccId)?.name || 'Station';

  const reportData = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = logs.filter((log) => {
      const matchesMcc = selectedMccId === 'all' || log.mccId === selectedMccId;
      const matchesTank = tankFilter === 'all' || log.tank === tankFilter;
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'breakdown' && Boolean(log.systemBreakdown)) ||
        (statusFilter === 'normal' && !log.systemBreakdown);
      const mccName = getMccName(log.mccId).toLowerCase();
      const matchesSearch =
        !q ||
        mccName.includes(q) ||
        log.tank.toLowerCase().includes(q) ||
        formatTimeAmPm(log.time).toLowerCase().includes(q) ||
        (log.breakdownNotes || '').toLowerCase().includes(q) ||
        (log.remarks || '').toLowerCase().includes(q) ||
        (log.recordedBy || '').toLowerCase().includes(q);
      return matchesMcc && matchesTank && matchesStatus && matchesSearch;
    });

    const chrono = [...filtered].sort(
      (a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time)
    );

    const sessionsMap = new Map<string, CoolingLog[]>();
    chrono.forEach((l) => {
      const key = `${l.date}__${l.mccId}__${l.tank}`;
      const arr = sessionsMap.get(key);
      if (arr) arr.push(l);
      else sessionsMap.set(key, [l]);
    });

    let totalDurationMins = 0;
    let compliantSessions = 0;
    const sessionSummaries: Array<{
      key: string;
      date: string;
      mccId: string;
      mccName: string;
      tank: 'Tank 1' | 'Tank 2';
      startTime: string;
      endTime: string;
      readingsCount: number;
      durationMins: number;
      durationLabel: string;
      startTemp: number;
      endTemp: number;
      tempDrop: number;
      avgAmpere: number;
      latestQuantity: number;
      breakdownCount: number;
      compliant: boolean;
    }> = [];

    sessionsMap.forEach((items, key) => {
      const first = items[0];
      const last = items[items.length - 1];
      const mins = Math.max(
        0,
        Math.round((parseLogTimestampMs(last.date, last.time) - parseLogTimestampMs(first.date, first.time)) / 60000)
      );
      totalDurationMins += mins;
      const startTemp = Number(first.temperature) || 0;
      const endTemp = Number(last.temperature) || 0;
      const compliant = endTemp <= 4.0;
      if (compliant) compliantSessions += 1;
      const avgAmp = items.reduce((s, r) => s + (Number(r.ampere) || 0), 0) / items.length;
      const breakdownCount = items.filter((r) => Boolean(r.systemBreakdown)).length;

      sessionSummaries.push({
        key,
        date: first.date,
        mccId: first.mccId,
        mccName: getMccName(first.mccId),
        tank: first.tank,
        startTime: formatTimeAmPm(first.time),
        endTime: formatTimeAmPm(last.time),
        readingsCount: items.length,
        durationMins: mins,
        durationLabel: items.length >= 2 ? formatDurationMinutes(mins) : 'Single reading',
        startTemp,
        endTemp,
        tempDrop: Number((startTemp - endTemp).toFixed(1)),
        avgAmpere: Number(avgAmp.toFixed(1)),
        latestQuantity: Number(last.quantity) || 0,
        breakdownCount,
        compliant,
      });
    });

    sessionSummaries.sort(
      (a, b) => b.date.localeCompare(a.date) || a.mccName.localeCompare(b.mccName) || a.tank.localeCompare(b.tank)
    );

    // Station & Tank Chart Comparison (latest 10 or station-tank averages)
    const stationTankAgg = new Map<
      string,
      {
        label: string;
        mccName: string;
        tank: string;
        startTempSum: number;
        endTempSum: number;
        ampSum: number;
        sessions: number;
        compliantCount: number;
        totalDurationMins: number;
        breakdowns: number;
      }
    >();

    sessionSummaries.forEach((s) => {
      const key = `${s.mccId}__${s.tank}`;
      const existing = stationTankAgg.get(key) || {
        label: `${s.mccName} · ${s.tank === 'Tank 1' ? 'T1' : 'T2'}`,
        mccName: s.mccName,
        tank: s.tank,
        startTempSum: 0,
        endTempSum: 0,
        ampSum: 0,
        sessions: 0,
        compliantCount: 0,
        totalDurationMins: 0,
        breakdowns: 0,
      };
      existing.startTempSum += s.startTemp;
      existing.endTempSum += s.endTemp;
      existing.ampSum += s.avgAmpere;
      existing.sessions += 1;
      if (s.compliant) existing.compliantCount += 1;
      existing.totalDurationMins += s.durationMins;
      existing.breakdowns += s.breakdownCount;
      stationTankAgg.set(key, existing);
    });

    const chartComparison = Array.from(stationTankAgg.values())
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((item) => ({
        name: item.label,
        mccName: item.mccName,
        tank: item.tank,
        startTemp: Number((item.startTempSum / item.sessions).toFixed(1)),
        finalTemp: Number((item.endTempSum / item.sessions).toFixed(1)),
        avgAmpere: Number((item.ampSum / item.sessions).toFixed(1)),
        compliancePct: Math.round((item.compliantCount / item.sessions) * 100),
        sessions: item.sessions,
        avgDurationLabel: formatDurationMinutes(Math.round(item.totalDurationMins / item.sessions)),
        breakdowns: item.breakdowns,
      }));

    // Per-station executive rollup
    const stationRollupMap = new Map<
      string,
      {
        mccName: string;
        sessions: number;
        compliant: number;
        endTempSum: number;
        durationMins: number;
        breakdowns: number;
        volumeSum: number;
      }
    >();

    sessionSummaries.forEach((s) => {
      const row = stationRollupMap.get(s.mccId) || {
        mccName: s.mccName,
        sessions: 0,
        compliant: 0,
        endTempSum: 0,
        durationMins: 0,
        breakdowns: 0,
        volumeSum: 0,
      };
      row.sessions += 1;
      if (s.compliant) row.compliant += 1;
      row.endTempSum += s.endTemp;
      row.durationMins += s.durationMins;
      row.breakdowns += s.breakdownCount;
      row.volumeSum += s.latestQuantity;
      stationRollupMap.set(s.mccId, row);
    });

    const stationRollup = Array.from(stationRollupMap.values())
      .map((r) => ({
        mccName: r.mccName,
        sessions: r.sessions,
        compliancePct: Math.round((r.compliant / r.sessions) * 100),
        avgFinalTemp: Number((r.endTempSum / r.sessions).toFixed(1)),
        totalDurationLabel: formatDurationMinutes(r.durationMins),
        breakdowns: r.breakdowns,
        totalVolume: r.volumeSum,
      }))
      .sort((a, b) => a.mccName.localeCompare(b.mccName));

    const auditRows = [...filtered]
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time);
      })
      .map((l, idx) => ({
        no: idx + 1,
        ...l,
        mccName: getMccName(l.mccId),
        timeAmPm: formatTimeAmPm(l.time),
      }));

    const totalReadings = chrono.length;
    const avgTemp =
      totalReadings > 0
        ? Number((chrono.reduce((s, l) => s + (Number(l.temperature) || 0), 0) / totalReadings).toFixed(1))
        : 0;
    const avgAmpere =
      totalReadings > 0
        ? Number((chrono.reduce((s, l) => s + (Number(l.ampere) || 0), 0) / totalReadings).toFixed(1))
        : 0;
    const breakdownCount = chrono.filter((l) => Boolean(l.systemBreakdown)).length;
    const complianceRate =
      sessionSummaries.length > 0 ? Math.round((compliantSessions / sessionSummaries.length) * 100) : 0;

    return {
      sessionSummaries,
      chartComparison,
      stationRollup,
      auditRows,
      totals: {
        sessions: sessionSummaries.length,
        readings: totalReadings,
        durationLabel: totalDurationMins > 0 ? formatDurationMinutes(totalDurationMins) : '0 hrs 00 mins',
        avgTemp,
        avgAmpere,
        breakdownCount,
        compliantSessions,
        complianceRate,
      },
      periodLabel: `${safeFormat(startDate, 'dd/MM/yyyy')} - ${safeFormat(endDate, 'dd/MM/yyyy')}`,
    };
  }, [logs, mccs, selectedMccId, tankFilter, statusFilter, searchTerm, startDate, endDate]);

  const totalPages = Math.ceil(reportData.auditRows.length / pageSize);
  const paginatedRows = reportData.auditRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const exportToExcel = () => {
    const summarySheetRows = reportData.sessionSummaries.map((s, idx) => ({
      'No.': idx + 1,
      Date: safeFormat(s.date, 'dd/MM/yyyy'),
      MCC: s.mccName,
      Tank: s.tank,
      'Start Time': s.startTime,
      'End Time': s.endTime,
      Duration: s.durationLabel,
      Readings: s.readingsCount,
      'Start Temp (°C)': s.startTemp,
      'Final Temp (°C)': s.endTemp,
      'Temp Drop (°C)': s.tempDrop,
      'Avg Ampere (A)': s.avgAmpere,
      'Volume (Lts)': s.latestQuantity,
      '≤ 4.0°C Target': s.compliant ? 'Compliant' : 'Above Target',
      Breakdowns: s.breakdownCount,
    }));

    const detailSheetRows = reportData.auditRows.map((r) => ({
      'No.': r.no,
      Date: safeFormat(r.date, 'dd/MM/yyyy'),
      MCC: r.mccName,
      Tank: r.tank,
      'Time (AM/PM)': r.timeAmPm,
      'Temp (°C)': Number(r.temperature).toFixed(1),
      'Ampere (A)': Number(r.ampere).toFixed(1),
      'Quantity (Lts)': r.quantity,
      Status: r.systemBreakdown ? 'BREAKDOWN' : 'Normal',
      'Breakdown Details': r.breakdownNotes || '',
      Remarks: r.remarks || '',
      'Recorded By': r.recordedBy || '',
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheetRows), 'Tank Chilling Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailSheetRows), 'Hourly Audit Log');
    XLSX.writeFile(wb, `Cooling_Process_Report_${startDate}_to_${endDate}.xlsx`);
  };

  const buildPdfDoc = () => {
    const doc = new jsPDF('landscape');
    doc.setFontSize(18);
    doc.text('Jambo Food Products Ltd', 14, 15);
    doc.setFontSize(14);
    doc.text(`Cooling Process Monitor Report (${reportData.periodLabel})`, 14, 22);
    doc.setFontSize(10);
    doc.text(
      `Sessions: ${reportData.totals.sessions} | Total Cooling Duration: ${reportData.totals.durationLabel} | ≤ 4.0°C Compliance: ${reportData.totals.complianceRate}% | Breakdowns: ${reportData.totals.breakdownCount}`,
      14,
      28
    );

    autoTable(doc, {
      startY: 34,
      head: [
        [
          'Date',
          'MCC',
          'Tank',
          'Span (AM/PM)',
          'Duration',
          'Start °C',
          'Final °C',
          'Drop °C',
          'Avg Amp',
          'Vol (Lts)',
          'Target ≤4°C',
          'Breakdowns',
        ],
      ],
      body: reportData.sessionSummaries.map((s) => [
        safeFormat(s.date, 'dd/MM/yyyy'),
        s.mccName,
        s.tank,
        `${s.startTime} - ${s.endTime}`,
        s.durationLabel,
        `${s.startTemp.toFixed(1)}°C`,
        `${s.endTemp.toFixed(1)}°C`,
        `${s.tempDrop >= 0 ? '-' : '+'}${Math.abs(s.tempDrop).toFixed(1)}°C`,
        `${s.avgAmpere.toFixed(1)}A`,
        formatNumber(s.latestQuantity, 2),
        s.compliant ? 'Met' : 'Above',
        String(s.breakdownCount),
      ]),
      theme: 'grid',
      styles: { fontSize: 8 },
      headStyles: { fillColor: [192, 23, 26] },
    });

    const nextY = ((doc as any).lastAutoTable?.finalY || 90) + 10;
    doc.setFontSize(11);
    doc.text('Hourly Telemetry Audit Log', 14, nextY);

    autoTable(doc, {
      startY: nextY + 4,
      head: [['No.', 'Date', 'MCC', 'Tank', 'Time', 'Temp °C', 'Amp (A)', 'Qty (Lts)', 'Status', 'Remarks / Breakdown']],
      body: reportData.auditRows.map((r) => [
        r.no,
        safeFormat(r.date, 'dd/MM/yyyy'),
        r.mccName,
        r.tank,
        r.timeAmPm,
        `${Number(r.temperature).toFixed(1)}°C`,
        `${Number(r.ampere).toFixed(1)}A`,
        formatNumber(r.quantity, 3),
        r.systemBreakdown ? 'BREAKDOWN' : 'Normal',
        r.systemBreakdown ? r.breakdownNotes || 'Breakdown' : r.remarks || '-',
      ]),
      theme: 'grid',
      styles: { fontSize: 8 },
      headStyles: { fillColor: [192, 23, 26] },
    });

    return doc;
  };

  const exportToPDF = () => {
    const doc = buildPdfDoc();
    doc.save(`Cooling_Process_Report_${startDate}_to_${endDate}.pdf`);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        const doc = buildPdfDoc();
        const pdfBlob = doc.output('blob');
        const file = new File([pdfBlob], `Cooling_Process_Report_${startDate}_to_${endDate}.pdf`, {
          type: 'application/pdf',
        });
        await navigator.share({
          title: 'Cooling Process Monitor Report',
          text: `Cooling Process Report (${reportData.periodLabel})`,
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

  if (!reportsAccess.canRead) {
    return (
      <div className="flex flex-col items-center justify-center p-20 bg-white rounded-2xl border border-neutral-200 shadow-xs">
        <AlertCircle size={48} className="text-error mb-4" />
        <h2 className="text-xl font-bold text-on-surface">Access Restricted</h2>
        <p className="text-on-surface-variant text-sm mt-1">You do not have permission to view cooling reports.</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-6 pb-10', loading && 'opacity-60')}>
      {loading && logs.length === 0 && (
        <div className="flex justify-center p-16">
          <LiquidPillLoader size="lg" label="Loading cooling process report..." />
        </div>
      )}

      {/* Print Masthead */}
      <div className="hidden print:block border-b-2 border-primary pb-4 mb-6">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-primary">Jambo Food Products Ltd</p>
            <h1 className="text-2xl font-black text-on-surface">Cooling Process Monitor Report</h1>
          </div>
          <div className="text-right text-xs text-on-surface-variant tabular-nums">
            <p>Period: {reportData.periodLabel}</p>
            <p>MCC: {selectedMccId === 'all' ? 'All Stations' : getMccName(selectedMccId)}</p>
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
              <span className="text-primary font-bold">Cold Chain Audit</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface tracking-tight flex items-center gap-2 mt-0.5">
              <ThermometerSnowflake className="text-primary shrink-0" size={22} />
              <span>Cooling Process Monitor Report</span>
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Print Report"
          >
            <Printer size={16} />
            <span className="hidden sm:inline">Print</span>
          </button>
          <DownloadProgressButton
            onDownload={exportToExcel}
            label="Excel"
            icon={<FileSpreadsheet size={16} />}
            className="px-3 py-2 bg-green-600 text-white border border-green-700 rounded-lg text-xs font-bold hover:bg-green-700 whitespace-nowrap shrink-0"
            title="Export to Excel"
          />
          <DownloadProgressButton
            onDownload={exportToPDF}
            label="PDF"
            icon={<FileDown size={16} />}
            className="px-3 py-2 bg-primary text-white border border-primary rounded-lg text-xs font-bold hover:bg-primary-dim whitespace-nowrap shrink-0"
            title="Export to PDF"
          />
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-secondary text-white rounded-lg text-xs font-bold hover:bg-secondary-dim cursor-pointer whitespace-nowrap shrink-0"
            title="Share PDF"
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
          <AlertTriangle size={18} />
          <span className="text-sm font-medium">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Filters Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200 shadow-xs space-y-3.5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap bg-neutral-50 rounded-lg p-0.5 border border-neutral-200 items-center">
            {[
              { id: 'day', label: 'Today' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'custom', label: 'Custom' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                onClick={() => handlePeriodSelect(p.id as any)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer whitespace-nowrap',
                  period === p.id
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-white'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <span className="text-xs font-semibold text-on-surface-variant tabular-nums">
            {reportData.periodLabel} · {reportData.totals.readings} logged interval{reportData.totals.readings === 1 ? '' : 's'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="space-y-1 lg:col-span-2 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant block">Search</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={16} />
              <input
                placeholder="MCC, breakdown notes, remarks..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-white border border-neutral-200 rounded-lg text-sm h-10 focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="min-w-0">
            <DateInput value={startDate} onChange={handleStartDateChange} max={endDate || undefined} label="From" />
          </div>

          <div className="min-w-0">
            <DateInput value={endDate} onChange={handleEndDateChange} min={startDate || undefined} label="To" />
          </div>

          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant block">MCC Station</label>
            <select
              value={selectedMccId}
              onChange={(e) => setSelectedMccId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-semibold h-10"
            >
              <option value="all">All MCCs</option>
              {availableMccs.map((mcc) => (
                <option key={mcc.id} value={mcc.id}>
                  {mcc.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2 min-w-0">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block">Tank</label>
              <select
                value={tankFilter}
                onChange={(e) => setTankFilter(e.target.value as any)}
                className="w-full px-2 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-semibold h-10"
              >
                <option value="all">All</option>
                <option value="Tank 1">Tank 1</option>
                <option value="Tank 2">Tank 2</option>
              </select>
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant block">Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="w-full px-2 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-semibold h-10"
              >
                <option value="all">All</option>
                <option value="normal">Normal</option>
                <option value="breakdown">Breakdowns</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Unified Executive KPI Metric Strip */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Total Cooling Duration</p>
              <Clock size={16} className="text-primary shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">{reportData.totals.durationLabel}</p>
            <p className="text-xs text-on-surface-variant mt-1.5 tabular-nums">
              {reportData.totals.sessions} chilling sessions · {reportData.totals.readings} intervals
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Target Compliance (≤ 4.0°C)</p>
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-emerald-700 tabular-nums mt-2">
              {reportData.totals.complianceRate}%
            </p>
            <div className="mt-2 h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all"
                style={{ width: `${Math.min(100, reportData.totals.complianceRate)}%` }}
              />
            </div>
            <p className="text-[11px] text-on-surface-variant mt-1.5 tabular-nums">
              {reportData.totals.compliantSessions} of {reportData.totals.sessions} sessions met target
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">Avg Temp &amp; Current</p>
              <Zap size={16} className="text-amber-600 shrink-0" />
            </div>
            <p className="text-2xl font-black text-on-surface tabular-nums mt-2">
              {reportData.totals.readings > 0
                ? `${reportData.totals.avgTemp.toFixed(1)} °C · ${reportData.totals.avgAmpere.toFixed(1)} A`
                : '—'}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">Mean across selected telemetry</p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-on-surface-variant">System Breakdowns</p>
              <AlertTriangle
                size={16}
                className={reportData.totals.breakdownCount > 0 ? 'text-error shrink-0' : 'text-emerald-600 shrink-0'}
              />
            </div>
            <p
              className={cn(
                'text-2xl font-black tabular-nums mt-2',
                reportData.totals.breakdownCount > 0 ? 'text-error' : 'text-emerald-700'
              )}
            >
              {reportData.totals.breakdownCount} {reportData.totals.breakdownCount === 1 ? 'Incident' : 'Incidents'}
            </p>
            <p className="text-xs text-on-surface-variant mt-1.5">
              {reportData.totals.breakdownCount > 0 ? 'Inspect flagged rows in log below' : 'No equipment faults reported'}
            </p>
          </div>
        </div>
      </div>

      {/* Visual Analytics Section */}
      {reportData.chartComparison.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-8 bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-on-surface flex items-center gap-2">
                  <BarChart3 size={18} className="text-primary" />
                  <span>Tank Chilling Performance (Start vs. Final °C &amp; Avg Ampere)</span>
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Comparing initial intake temperature against final chilled temperature per station tank (Target ≤ 4.0°C)
                </p>
              </div>
            </div>

            <div className="h-[290px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={260}>
                <ComposedChart data={reportData.chartComparison} margin={{ top: 14, right: 16, left: 4, bottom: 16 }}>
                  <CartesianGrid yAxisId="temp" strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={14}
                    tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                    dy={8}
                  />
                  <YAxis
                    yAxisId="temp"
                    axisLine={false}
                    tickLine={false}
                    width={46}
                    tickCount={5}
                    domain={[0, 'auto']}
                    tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                    tickFormatter={(v) => `${Math.round(Number(v))}°C`}
                  />
                  <YAxis
                    yAxisId="amp"
                    orientation="right"
                    axisLine={false}
                    tickLine={false}
                    width={42}
                    tickCount={5}
                    domain={[0, 'auto']}
                    tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                    tickFormatter={(v) => `${Math.round(Number(v))}A`}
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
                    formatter={(value: any, name: string) => [
                      name.includes('Amp') ? `${Number(value).toFixed(1)} A` : `${Number(value).toFixed(1)} °C`,
                      name,
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '10px' }} />
                  <ReferenceLine
                    yAxisId="temp"
                    y={4}
                    stroke="#1E7E34"
                    strokeDasharray="4 4"
                    label={{ value: '≤ 4.0°C Target', position: 'insideTopRight', fill: '#1E7E34', fontSize: 11, fontWeight: 700 }}
                  />
                  <Bar yAxisId="temp" dataKey="startTemp" name="Avg Start Temp (°C)" fill="#FCA5A5" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar yAxisId="temp" dataKey="finalTemp" name="Avg Final Temp (°C)" fill="#C0171A" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Line
                    yAxisId="amp"
                    type="monotone"
                    dataKey="avgAmpere"
                    name="Avg Current (Amp)"
                    stroke="#D97706"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: '#D97706', strokeWidth: 0 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Station Rollup Panel */}
          <div className="xl:col-span-4 bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-on-surface">Station Compliance Rollup</h2>
              <p className="text-xs text-on-surface-variant mt-0.5">
                Mean final tank temperature &amp; ≤ 4.0°C target adherence
              </p>
            </div>

            <div className="divide-y divide-neutral-100 flex-1 overflow-y-auto max-h-[270px] pr-1">
              {reportData.stationRollup.map((st) => (
                <div key={st.mccName} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-on-surface truncate">{st.mccName}</span>
                    <span className="font-black tabular-nums text-on-surface whitespace-nowrap">
                      {st.avgFinalTemp.toFixed(1)} °C avg ·{' '}
                      <span className={st.compliancePct >= 80 ? 'text-emerald-700' : 'text-amber-700'}>
                        {st.compliancePct}% met
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all',
                        st.compliancePct >= 80 ? 'bg-emerald-600' : st.compliancePct >= 50 ? 'bg-amber-500' : 'bg-primary'
                      )}
                      style={{ width: `${Math.max(4, st.compliancePct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-on-surface-variant tabular-nums">
                    <span>
                      {st.sessions} session{st.sessions === 1 ? '' : 's'} · {st.totalDurationLabel}
                    </span>
                    <span>
                      {st.breakdowns > 0 ? (
                        <span className="text-error font-semibold">{st.breakdowns} fault(s)</span>
                      ) : (
                        `${formatNumber(st.totalVolume, 0, false, true)} L logged`
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tank Chilling Sessions Summary Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-on-surface">MCC &amp; Tank Chilling Session Summary</h2>
            <p className="text-xs text-on-surface-variant">Aggregated per station, date, and bulk milk tank</p>
          </div>
          <span className="text-xs font-bold text-on-surface-variant tabular-nums">
            {reportData.sessionSummaries.length} {reportData.sessionSummaries.length === 1 ? 'Session' : 'Sessions'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead className="bg-neutral-50/80 font-bold uppercase text-[11px] tracking-wider text-neutral-600 border-b border-neutral-200">
              <tr>
                <th className="px-4 py-3.5">Date</th>
                <th className="px-4 py-3.5">MCC Station</th>
                <th className="px-4 py-3.5">Tank</th>
                <th className="px-4 py-3.5">Time Span</th>
                <th className="px-4 py-3.5">Duration</th>
                <th className="px-4 py-3.5 text-right">Start → Final Temp</th>
                <th className="px-4 py-3.5 text-right">Net Drop</th>
                <th className="px-4 py-3.5 text-right">Avg Amp</th>
                <th className="px-4 py-3.5 text-right">Volume (Lts)</th>
                <th className="px-4 py-3.5">Compliance &amp; Health</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {reportData.sessionSummaries.map((s) => (
                <tr key={s.key} className="hover:bg-neutral-50/70 transition-colors">
                  <td className="px-4 py-3.5 font-semibold tabular-nums">{safeFormat(s.date, 'dd/MM/yyyy')}</td>
                  <td className="px-4 py-3.5 font-bold text-on-surface">{s.mccName}</td>
                  <td className="px-4 py-3.5 font-semibold text-on-surface-variant">{s.tank}</td>
                  <td className="px-4 py-3.5 font-semibold text-on-surface tabular-nums whitespace-nowrap">
                    {s.startTime} → {s.endTime}
                  </td>
                  <td className="px-4 py-3.5 text-on-surface-variant font-semibold tabular-nums">{s.durationLabel}</td>
                  <td className="px-4 py-3.5 text-right font-bold tabular-nums">
                    <span className="text-on-surface-variant font-semibold">{s.startTemp.toFixed(1)}°C</span>
                    <span className="mx-1 text-neutral-400">→</span>
                    <span className={s.compliant ? 'text-emerald-700' : 'text-primary'}>{s.endTemp.toFixed(1)}°C</span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-bold tabular-nums text-emerald-700">
                    {s.tempDrop >= 0 ? `-${s.tempDrop.toFixed(1)}°C` : `+${Math.abs(s.tempDrop).toFixed(1)}°C`}
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold tabular-nums">{s.avgAmpere.toFixed(1)} A</td>
                  <td className="px-4 py-3.5 text-right font-bold tabular-nums">{formatNumber(s.latestQuantity, 2, false, true)} L</td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-bold">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 whitespace-nowrap',
                          s.compliant ? 'text-emerald-700' : 'text-amber-700'
                        )}
                      >
                        {s.compliant ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                        {s.compliant ? '≤ 4.0°C Met' : 'Above 4.0°C'}
                      </span>
                      {s.breakdownCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-error whitespace-nowrap">
                          <AlertTriangle size={13} />
                          {s.breakdownCount} Fault
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {reportData.sessionSummaries.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-on-surface-variant">
                    No cooling sessions recorded for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Hourly Telemetry Audit Table */}
      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-on-surface">Detailed Hourly Readings Log</h2>
            <p className="text-xs text-on-surface-variant">Chronological 1-hour interval audit trail across selected stations</p>
          </div>
          <span className="text-xs font-bold text-on-surface-variant tabular-nums">
            {reportData.auditRows.length} Total Readings
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[780px]">
            <thead className="bg-neutral-50/80 font-bold uppercase text-[11px] tracking-wider text-neutral-600 border-b border-neutral-200">
              <tr>
                <th className="px-4 py-3.5">No.</th>
                <th className="px-4 py-3.5">Date</th>
                <th className="px-4 py-3.5">MCC</th>
                <th className="px-4 py-3.5">Tank</th>
                <th className="px-4 py-3.5">Time</th>
                <th className="px-4 py-3.5 text-right">Temp (°C)</th>
                <th className="px-4 py-3.5 text-right">Ampere (A)</th>
                <th className="px-4 py-3.5 text-right">Quantity (Lts)</th>
                <th className="px-4 py-3.5">Status &amp; Notes</th>
                <th className="px-4 py-3.5">Recorded By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {paginatedRows.map((r) => (
                <tr key={r.id} className={cn('hover:bg-neutral-50/70 transition-colors', r.systemBreakdown && 'bg-red-50/30')}>
                  <td className="px-4 py-3.5 text-on-surface-variant tabular-nums">{r.no}</td>
                  <td className="px-4 py-3.5 font-semibold tabular-nums">{safeFormat(r.date, 'dd/MM/yyyy')}</td>
                  <td className="px-4 py-3.5 font-bold text-on-surface">{r.mccName}</td>
                  <td className="px-4 py-3.5 font-semibold text-on-surface-variant">{r.tank}</td>
                  <td className="px-4 py-3.5 font-bold text-primary tabular-nums whitespace-nowrap">{r.timeAmPm}</td>
                  <td className="px-4 py-3.5 text-right font-black tabular-nums">
                    <span className={Number(r.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'}>
                      {Number(r.temperature).toFixed(1)} °C
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold tabular-nums">{Number(r.ampere).toFixed(1)} A</td>
                  <td className="px-4 py-3.5 text-right font-bold tabular-nums">{formatNumber(r.quantity, 3, false, true)} L</td>
                  <td className="px-4 py-3.5">
                    {r.systemBreakdown ? (
                      <div className="text-error font-bold">
                        <span className="inline-flex items-center gap-1">
                          <AlertTriangle size={12} /> Breakdown
                        </span>
                        {r.breakdownNotes && (
                          <p className="text-[11px] font-medium text-red-800 max-w-xs truncate mt-0.5">
                            {r.breakdownNotes}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div>
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                          <CheckCircle2 size={12} /> Normal
                        </span>
                        {r.remarks && (
                          <p className="text-[11px] text-on-surface-variant max-w-xs truncate mt-0.5">{r.remarks}</p>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-on-surface-variant">{r.recordedBy || '—'}</td>
                </tr>
              ))}
              {paginatedRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-on-surface-variant">
                    No hourly cooling readings found matching your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="bg-white px-4 sm:px-6 py-3.5 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3 print:hidden">
            <span className="text-xs text-on-surface-variant font-medium tabular-nums">
              Page {currentPage} of {totalPages} ({reportData.auditRows.length} readings)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 bg-white border border-neutral-200 rounded-lg text-xs font-bold hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="hidden print:block mt-8 text-center text-xs text-on-surface-variant tabular-nums">
        Report generated on {format(getTanzaniaDate(), 'dd/MM/yyyy HH:mm')} · Jambo MCC Management System
      </div>
    </div>
  );
}
