import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  setDoc,
  updateDoc,
  doc,
  deleteDoc,
  limit,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, resolvePageAccess } from '../hooks/useAuth';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { offlineSafeWrite, cacheLocalCollection, readCachedCollection } from '../lib/offlineSync';
import { useOfflineSync } from '../hooks/useOfflineSync';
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
  ChevronRight,
  WifiOff,
  CloudUpload,
  Eye,
  PenTool,
} from 'lucide-react';
import { cn, formatNumber, parseDecimal } from '../lib/utils';
import { format, startOfWeek, startOfMonth } from 'date-fns';
import { getTanzaniaTodayStr, getTanzaniaDate, safeFormat } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { Modal } from '../components/Modal';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { DownloadProgressButton, ToggleSwitch, UndoToastBanner } from '../components/MicroMotions';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
} from 'recharts';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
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

function parse24To12Parts(timeStr: string): { hour12: string; minute: string; period: 'AM' | 'PM' } {
  const norm = normalize24Time(timeStr);
  const [hhStr, mmStr] = norm.split(':');
  const hh24 = Number(hhStr);
  const period: 'AM' | 'PM' = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;
  return {
    hour12: String(hh12).padStart(2, '0'),
    minute: mmStr,
    period,
  };
}

function parts12To24(hour12: string, minute: string, period: 'AM' | 'PM'): string {
  let h = Math.min(12, Math.max(1, Number(hour12) || 12));
  const m = Math.min(59, Math.max(0, Number(minute) || 0));
  if (period === 'AM' && h === 12) h = 0;
  else if (period === 'PM' && h < 12) h += 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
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
  const hrLabel = hrs === 1 ? 'hr' : 'hrs';
  const minLabel = mins === 1 ? 'min' : 'mins';
  return `${hrs} ${hrLabel} ${String(mins).padStart(2, '0')} ${minLabel}`;
}

function addOneHour24(timeStr: string): string {
  const norm = normalize24Time(timeStr);
  const [hh, mm] = norm.split(':');
  const nextHour = (Number(hh) + 1) % 24;
  return `${String(nextHour).padStart(2, '0')}:${mm}`;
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
  const breakdownLogs = sorted.filter((l) => Boolean(l.systemBreakdown));
  const avgAmpere = sorted.reduce((acc, item) => acc + (Number(item.ampere) || 0), 0) / sorted.length;

  // Group by (mccId, date, tank) to sum per-day active chilling durations accurately across multi-day ranges
  const byStationDateTank = new Map<string, CoolingLog[]>();
  const byStationTank = new Map<string, CoolingLog[]>();
  sorted.forEach((item) => {
    const dayKey = `${item.mccId}__${item.date}__${item.tank}`;
    const dayList = byStationDateTank.get(dayKey);
    if (dayList) dayList.push(item);
    else byStationDateTank.set(dayKey, [item]);

    const key = `${item.mccId}__${item.tank}`;
    const list = byStationTank.get(key);
    if (list) list.push(item);
    else byStationTank.set(key, [item]);
  });

  let durationMins = 0;
  let sessionCountWithSpan = 0;
  byStationDateTank.forEach((group) => {
    if (group.length >= 2) {
      sessionCountWithSpan += 1;
      const start = group[0];
      const end = group[group.length - 1];
      durationMins += Math.max(
        0,
        Math.round((parseLogTimestampMs(end.date, end.time) - parseLogTimestampMs(start.date, start.time)) / 60000)
      );
    }
  });

  let latestQuantitySum = 0;
  const drops: number[] = [];
  byStationTank.forEach((group) => {
    const latest = group[group.length - 1];
    latestQuantitySum += Number(latest.quantity) || 0;
    if (group.length >= 2) {
      const latestDay = latest.date;
      const latestDayLogs = group.filter((g) => g.date === latestDay);
      const startForDrop = latestDayLogs.length >= 2 ? latestDayLogs[0] : group[0];
      const drop = (Number(startForDrop.temperature) || 0) - (Number(latest.temperature) || 0);
      drops.push(drop);
    }
  });

  const avgDrop =
    drops.length > 0
      ? Number((drops.reduce((a, b) => a + b, 0) / drops.length).toFixed(1))
      : null;

  return {
    tank: label,
    count: sorted.length,
    firstLog,
    lastLog,
    durationMins,
    durationLabel: sessionCountWithSpan > 0 ? formatDurationMinutes(durationMins) : 'Awaiting next 1h input',
    tempDrop: avgDrop,
    avgAmpere: Number(avgAmpere.toFixed(1)),
    latestQuantity: Number(latestQuantitySum.toFixed(3)),
    breakdownLogs,
    hasBreakdown: breakdownLogs.length > 0,
  };
}

export default function CoolingMonitor() {
  const { profile, effectiveRole, permissions } = useAuth();
  const offlineSync = useOfflineSync();
  const [logs, setLogs] = useState<CoolingLog[]>(() => readCachedCollection<CoolingLog>('cooling_logs'));
  const [mccs, setMccs] = useState<any[]>(() => readCachedCollection<any>('mccs'));
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<CoolingLog | null>(null);
  const [logToDelete, setLogToDelete] = useState<CoolingLog | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [errorTick, setErrorTick] = useState(0);
  const [successMessage, setSuccessMessage] = useState('');
  const [lastUpdatedId, setLastUpdatedId] = useState<string | null>(null);
  const [undoDeleted, setUndoDeleted] = useState<{ id: string; payload: Record<string, any>; label: string } | null>(null);

  const raiseError = (msg: string) => {
    setErrorMessage(msg);
    setErrorTick((n) => n + 1);
  };

  // Filters
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'custom'>('month');
  const [startDate, setStartDate] = useState(() => format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(() => getTanzaniaTodayStr());
  const [mccFilter, setMccFilter] = useState('all');
  const [tankFilter, setTankFilter] = useState<'all' | 'Tank 1' | 'Tank 2'>('all');
  const [chartMetric, setChartMetric] = useState<'both' | 'temp' | 'amp'>('both');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);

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

  const isActualAdmin = Boolean(profile && ['Admin', 'Super User'].includes(profile.role));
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
  const roleDefaultCanWrite = Boolean(
    isActualAdmin ||
    (profile &&
      [
        'Quality Controller',
        'Cashier',
        'Supervisor',
        'Milk Receiving Unit (MRU)',
        'Field Extension Officer',
      ].includes(effectiveRole as string))
  );
  const pageAccess = resolvePageAccess(profile, effectiveRole, permissions, 'Cooling Monitor', roleDefaultCanWrite);
  const canRead = pageAccess.canRead;
  const canWrite = pageAccess.canWrite;
  const canDelete =
    pageAccess.canDelete &&
    Boolean(
      isActualAdmin ||
      pageAccess.hasCustomOverride ||
      (profile && ['Quality Controller', 'Supervisor', 'Cashier'].includes(effectiveRole as string))
    );

  const [formData, setFormData] = useState({
    mccId: '',
    date: getTanzaniaTodayStr(),
    tank: 'Tank 1' as 'Tank 1' | 'Tank 2',
    time: '06:00',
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
          .map((d) => ({
            id: d.id,
            ...d.data(),
            _pendingSync: d.metadata.hasPendingWrites,
          } as CoolingLog))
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
        const amPm = formatTimeAmPm(log.time).toLowerCase();
        const matchesSearch =
          !q ||
          log.tank.toLowerCase().includes(q) ||
          log.time.toLowerCase().includes(q) ||
          amPm.includes(q) ||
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

  // Per-(MCC, Date, Tank) chronological interval calculation
  const intervalMap = useMemo(() => {
    const map = new Map<string, number | null>();
    const scopedGroups = new Map<string, CoolingLog[]>();
    filteredLogs.forEach((l) => {
      const k = `${l.mccId}__${l.date}__${l.tank}`;
      const list = scopedGroups.get(k);
      if (list) list.push(l);
      else scopedGroups.set(k, [l]);
    });

    scopedGroups.forEach((tankRows) => {
      const sortedRows = [...tankRows].sort(
        (a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time)
      );
      sortedRows.forEach((row, idx) => {
        if (idx === 0) {
          map.set(row.id, null);
        } else {
          const prev = sortedRows[idx - 1];
          const mins = Math.round(
            (parseLogTimestampMs(row.date, row.time) - parseLogTimestampMs(prev.date, prev.time)) / 60000
          );
          map.set(row.id, mins);
        }
      });
    });
    return map;
  }, [filteredLogs]);

  // Group Hourly Cooling Readings sharing the same Date & MCC, Tank, and Quantity (Lts)
  const groupedLogs = useMemo(() => {
    const groupsMap = new Map<string, CoolingLog[]>();
    filteredLogs.forEach((log) => {
      const normalizedQty = Number.isFinite(Number(log.quantity)) ? Number(log.quantity) : 0;
      const key = `${log.date}__${log.mccId}__${log.tank}__${normalizedQty}`;
      const existing = groupsMap.get(key);
      if (existing) {
        existing.push(log);
      } else {
        groupsMap.set(key, [log]);
      }
    });

    return Array.from(groupsMap.entries())
      .map(([key, items]) => {
        const sorted = [...items].sort(
          (a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time)
        );
        const firstLog = sorted[0];
        const lastLog = sorted[sorted.length - 1];
        const durationMins = Math.max(
          0,
          Math.round(
            (parseLogTimestampMs(lastLog.date, lastLog.time) -
              parseLogTimestampMs(firstLog.date, firstLog.time)) /
              60000
          )
        );
        const avgAmpere =
          sorted.reduce((acc, item) => acc + (Number(item.ampere) || 0), 0) / sorted.length;
        const breakdownCount = sorted.filter((l) => Boolean(l.systemBreakdown)).length;

        return {
          key,
          date: firstLog.date,
          mccId: firstLog.mccId,
          tank: firstLog.tank,
          quantity: Number(firstLog.quantity) || 0,
          items: sorted,
          firstLog,
          lastLog,
          durationMins,
          durationLabel:
            sorted.length >= 2 ? formatDurationMinutes(durationMins) : 'Single reading',
          avgAmpere: Number(avgAmpere.toFixed(1)),
          hasBreakdown: breakdownCount > 0,
          breakdownCount,
        };
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (
          parseLogTimestampMs(a.firstLog.date, a.firstLog.time) -
          parseLogTimestampMs(b.firstLog.date, b.firstLog.time)
        );
      });
  }, [filteredLogs]);

  const selectedGroup = useMemo(
    () => groupedLogs.find((g) => g.key === selectedGroupKey) || null,
    [groupedLogs, selectedGroupKey]
  );

  // Align station colors with Dashboard MCC Performance
  const STATION_CURVE_COLORS = [
    '#C0171A',
    '#D97706',
    '#98000b',
    '#F4B400',
    '#1E7E34',
    '#0284c7',
    '#7C3AED',
    '#0F766E',
  ];

  const STATION_TANK_PALETTE = [
    { tank1Temp: '#C0171A', tank1Amp: '#EF4444', tank2Temp: '#DC2626', tank2Amp: '#F87171' },
    { tank1Temp: '#D97706', tank1Amp: '#F59E0B', tank2Temp: '#B45309', tank2Amp: '#FBBF24' },
    { tank1Temp: '#98000b', tank1Amp: '#E11D48', tank2Temp: '#7C3AED', tank2Amp: '#A855F7' },
    { tank1Temp: '#F4B400', tank1Amp: '#CA8A04', tank2Temp: '#0284c7', tank2Amp: '#38BDF8' },
    { tank1Temp: '#1E7E34', tank1Amp: '#10B981', tank2Temp: '#0F766E', tank2Amp: '#14B8A6' },
    { tank1Temp: '#0284c7', tank1Amp: '#38BDF8', tank2Temp: '#1D4ED8', tank2Amp: '#60A5FA' },
    { tank1Temp: '#7C3AED', tank1Amp: '#A855F7', tank2Temp: '#DB2777', tank2Amp: '#F472B6' },
  ];

  // Chart data merged by canonical timestamp (AM/PM display label)
  const chartData = useMemo(() => {
    const multiDay = startDate !== endDate;
    const bucket = new Map<
      string,
      {
        key: string;
        label: string;
        fullLabel: string;
        ts: number;
        tank1Temp?: number;
        tank2Temp?: number;
        tank1Amp?: number;
        tank2Amp?: number;
      }
    >();

    filteredLogs.forEach((log) => {
      const normTime = normalize24Time(log.time);
      const bucketKey = `${log.date}__${normTime}`;
      const amPmLabel = formatTimeAmPm(normTime);
      const shortDate = /^\d{4}-\d{2}-\d{2}$/.test(log.date)
        ? `${log.date.slice(8, 10)}/${log.date.slice(5, 7)}`
        : log.date;
      const label = multiDay ? `${shortDate} ${amPmLabel}` : amPmLabel;
      const existing = bucket.get(bucketKey) || {
        key: bucketKey,
        label,
        fullLabel: `${safeFormat(log.date, 'dd MMM yyyy')} · ${amPmLabel}`,
        ts: parseLogTimestampMs(log.date, normTime),
      };
      if (log.tank === 'Tank 1') {
        existing.tank1Temp = Number(log.temperature);
        existing.tank1Amp = Number(log.ampere);
      } else {
        existing.tank2Temp = Number(log.temperature);
        existing.tank2Amp = Number(log.ampere);
      }
      bucket.set(bucketKey, existing);
    });

    return Array.from(bucket.values()).sort((a, b) => a.ts - b.ts);
  }, [filteredLogs, startDate, endDate]);

  // Per-MCC Station cooling curves separated by Tank 1 and Tank 2 for the single combined chart
  const stationCharts = useMemo(() => {
    const multiDay = startDate !== endDate;
    const baseList: Array<{ id: string; name: string }> = availableMccs.map((m) => ({
      id: m.id,
      name: m.name || 'Station',
    }));
    const seenIds = new Set(baseList.map((m) => m.id));
    filteredLogs.forEach((log) => {
      if (log.mccId && !seenIds.has(log.mccId)) {
        seenIds.add(log.mccId);
        baseList.push({ id: log.mccId, name: getMccName(log.mccId) });
      }
    });

    baseList.sort((a, b) => a.name.localeCompare(b.name));

    return baseList.map((station, idx) => {
      const stationLogs = filteredLogs.filter((l) => l.mccId === station.id);
      const bucket = new Map<
        string,
        {
          key: string;
          label: string;
          fullLabel: string;
          ts: number;
          tank1Temp?: number;
          tank2Temp?: number;
          tank1Amp?: number;
          tank2Amp?: number;
        }
      >();

      let hasTank1 = false;
      let hasTank2 = false;
      let latestTank1: CoolingLog | null = null;
      let latestTank2: CoolingLog | null = null;

      stationLogs.forEach((log) => {
        const normTime = normalize24Time(log.time);
        const bucketKey = `${log.date}__${normTime}`;
        const amPmLabel = formatTimeAmPm(normTime);
        const shortDate = /^\d{4}-\d{2}-\d{2}$/.test(log.date)
          ? `${log.date.slice(8, 10)}/${log.date.slice(5, 7)}`
          : log.date;
        const label = multiDay ? `${shortDate} ${amPmLabel}` : amPmLabel;
        const existing = bucket.get(bucketKey) || {
          key: bucketKey,
          label,
          fullLabel: `${safeFormat(log.date, 'dd MMM yyyy')} · ${amPmLabel}`,
          ts: parseLogTimestampMs(log.date, normTime),
        };
        const tempNum = Number(log.temperature);
        const ampNum = Number(log.ampere);
        if (log.tank === 'Tank 1') {
          hasTank1 = true;
          existing.tank1Temp = tempNum;
          existing.tank1Amp = ampNum;
          latestTank1 = log;
        } else {
          hasTank2 = true;
          existing.tank2Temp = tempNum;
          existing.tank2Amp = ampNum;
          latestTank2 = log;
        }
        bucket.set(bucketKey, existing);
      });

      const data = Array.from(bucket.values()).sort((a, b) => a.ts - b.ts);
      const latestLog = stationLogs.length > 0 ? stationLogs[stationLogs.length - 1] : null;
      return {
        id: station.id,
        name: station.name,
        color: STATION_CURVE_COLORS[idx % STATION_CURVE_COLORS.length],
        palette: STATION_TANK_PALETTE[idx % STATION_TANK_PALETTE.length],
        count: stationLogs.length,
        hasTank1,
        hasTank2,
        latestTank1,
        latestTank2,
        latestLog,
        data,
      };
    });
  }, [availableMccs, filteredLogs, startDate, endDate, mccs]);

  const activeStationCharts = useMemo(
    () => stationCharts.filter((s) => s.count > 0),
    [stationCharts]
  );

  // Single-chart series separating Tank 1 and Tank 2 across all MCC stations
  const allStationsChartData = useMemo(() => {
    const bucket = new Map<string, Record<string, any>>();
    activeStationCharts.forEach((station) => {
      station.data.forEach((pt) => {
        const row = bucket.get(pt.key) || { label: pt.label, fullLabel: pt.fullLabel, ts: pt.ts };
        if (pt.tank1Temp !== undefined) row[`t1Temp_${station.id}`] = pt.tank1Temp;
        if (pt.tank1Amp !== undefined) row[`t1Amp_${station.id}`] = pt.tank1Amp;
        if (pt.tank2Temp !== undefined) row[`t2Temp_${station.id}`] = pt.tank2Temp;
        if (pt.tank2Amp !== undefined) row[`t2Amp_${station.id}`] = pt.tank2Amp;
        bucket.set(pt.key, row);
      });
    });
    return Array.from(bucket.values()).sort((a, b) => a.ts - b.ts);
  }, [activeStationCharts]);

  const suggestNextReadingDefaults = (targetTank: 'Tank 1' | 'Tank 2', targetDate: string, targetMccId: string) => {
    const matching = logs
      .filter((l) => l.tank === targetTank && l.date === targetDate && (!targetMccId || l.mccId === targetMccId))
      .sort((a, b) => parseLogTimestampMs(a.date, a.time) - parseLogTimestampMs(b.date, b.time));
    if (matching.length > 0) {
      const last = matching[matching.length - 1];
      return {
        time: addOneHour24(last.time),
        quantity: String(last.quantity ?? ''),
      };
    }
    return {
      time: '06:00',
      quantity: '',
    };
  };

  const openAddModal = (
    preselectedTank?: 'Tank 1' | 'Tank 2',
    batchPreset?: { mccId: string; date: string; tank: 'Tank 1' | 'Tank 2'; lastTime: string; quantity: number }
  ) => {
    const defaultMcc =
      batchPreset?.mccId ||
      (mccFilter !== 'all'
        ? mccFilter
        : availableMccs[0]?.id || profile?.mccIds?.[0] || mccs[0]?.id || '');
    const defaultTank =
      batchPreset?.tank || preselectedTank || (tankFilter !== 'all' ? tankFilter : 'Tank 1');
    const targetDate = batchPreset?.date || endDate || getTanzaniaTodayStr();
    const suggestion = suggestNextReadingDefaults(defaultTank, targetDate, defaultMcc);

    setSelectedGroupKey(null);
    setEditingLog(null);
    setErrorMessage('');
    setFormData({
      mccId: defaultMcc,
      date: targetDate,
      tank: defaultTank,
      time: batchPreset ? addOneHour24(batchPreset.lastTime) : suggestion.time,
      temperature: '',
      ampere: '',
      quantity: batchPreset ? String(batchPreset.quantity) : suggestion.quantity,
      systemBreakdown: false,
      breakdownNotes: '',
      remarks: '',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (log: CoolingLog) => {
    const normalizedTime = normalize24Time(log.time);
    setSelectedGroupKey(null);
    setEditingLog(log);
    setErrorMessage('');
    setFormData({
      mccId: log.mccId,
      date: log.date,
      tank: log.tank,
      time: normalizedTime,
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
      time: suggestion.time,
      quantity: suggestion.quantity || prev.quantity,
    }));
  };

  const handleMccChangeInForm = (nextMccId: string) => {
    if (editingLog) {
      setFormData((prev) => ({ ...prev, mccId: nextMccId }));
      return;
    }
    const suggestion = suggestNextReadingDefaults(formData.tank, formData.date, nextMccId);
    setFormData((prev) => ({
      ...prev,
      mccId: nextMccId,
      time: suggestion.time,
      quantity: suggestion.quantity || prev.quantity,
    }));
  };

  const handleDateChangeInForm = (nextDate: string) => {
    if (editingLog) {
      setFormData((prev) => ({ ...prev, date: nextDate }));
      return;
    }
    const suggestion = suggestNextReadingDefaults(formData.tank, nextDate, formData.mccId);
    setFormData((prev) => ({
      ...prev,
      date: nextDate,
      time: suggestion.time,
      quantity: suggestion.quantity || prev.quantity,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || isSubmitting) return;
    setErrorMessage('');

    if (!formData.mccId) {
      raiseError('Please select a Milk Collection Center.');
      return;
    }
    const timeMatch = /^(\d{1,2}):(\d{2})$/.exec((formData.time || '').trim());
    if (!timeMatch) {
      raiseError('Please enter a valid Time.');
      return;
    }
    const tempVal = parseDecimal(formData.temperature);
    const ampVal = parseDecimal(formData.ampere);
    const qtyVal = parseDecimal(formData.quantity);

    if (formData.temperature.trim() === '' || Number.isNaN(tempVal)) {
      raiseError('Please enter a valid Milk Temperature (°C).');
      return;
    }
    if (formData.ampere.trim() === '' || Number.isNaN(ampVal) || ampVal < 0) {
      raiseError('Please enter a valid Ampere (Amp) reading.');
      return;
    }
    if (formData.quantity.trim() === '' || Number.isNaN(qtyVal) || qtyVal < 0) {
      raiseError('Please enter a valid Milk Quantity (Lts).');
      return;
    }
    if (formData.systemBreakdown && !formData.breakdownNotes.trim()) {
      raiseError('Please describe the system breakdown or issue.');
      return;
    }

    const formattedTime = normalize24Time(formData.time);
    const displayTime = formatTimeAmPm(formattedTime);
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
        const res = await offlineSafeWrite(
          updateDoc(doc(db, 'cooling_logs', editingLog.id), payload),
          'cooling_log_update'
        );
        setLastUpdatedId(editingLog.id);
        window.setTimeout(() => setLastUpdatedId((prev) => (prev === editingLog.id ? null : prev)), 1800);
        setSuccessMessage(
          res.queuedOffline
            ? `${formData.tank} reading updated offline — queued for automatic sync.`
            : `${formData.tank} reading at ${displayTime} updated.`
        );
      } else {
        const ref = doc(collection(db, 'cooling_logs'));
        const res = await offlineSafeWrite(
          setDoc(ref, {
            ...payload,
            createdAt: new Date().toISOString(),
          }),
          'cooling_log_create'
        );
        setLastUpdatedId(ref.id);
        window.setTimeout(() => setLastUpdatedId((prev) => (prev === ref.id ? null : prev)), 1800);
        setSuccessMessage(
          res.queuedOffline
            ? `${formData.tank} reading saved offline — queued for automatic sync.`
            : `${formData.tank} reading at ${displayTime} recorded.`
        );
      }
      setIsModalOpen(false);
      setEditingLog(null);
      window.setTimeout(() => setSuccessMessage(''), 4000);
    } catch (err) {
      handleFirestoreError(
        err,
        editingLog ? OperationType.UPDATE : OperationType.CREATE,
        'cooling_logs'
      );
      raiseError('Failed to save cooling reading. Please verify permissions and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!logToDelete || !canDelete) return;
    const deletedSnapshot = { ...logToDelete };
    const { id: deletedId, _pendingSync, ...restorePayload } = deletedSnapshot;
    try {
      const res = await offlineSafeWrite(
        deleteDoc(doc(db, 'cooling_logs', logToDelete.id)),
        'cooling_log_delete'
      );
      setUndoDeleted({
        id: deletedId,
        payload: restorePayload,
        label: `${deletedSnapshot.tank} (${formatTimeAmPm(deletedSnapshot.time)})`,
      });
      setSuccessMessage(
        res.queuedOffline ? 'Cooling reading deleted offline — queued for sync.' : 'Cooling reading removed.'
      );
      setLogToDelete(null);
      window.setTimeout(() => setSuccessMessage(''), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `cooling_logs/${logToDelete.id}`);
      raiseError('Could not delete reading.');
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const item = undoDeleted;
    setUndoDeleted(null);
    try {
      await offlineSafeWrite(setDoc(doc(db, 'cooling_logs', item.id), item.payload), 'cooling_log_restore');
      setLastUpdatedId(item.id);
      window.setTimeout(() => setLastUpdatedId((prev) => (prev === item.id ? null : prev)), 1800);
      setSuccessMessage('Deleted cooling reading restored.');
      window.setTimeout(() => setSuccessMessage(''), 3500);
    } catch (err: any) {
      raiseError('Could not restore reading: ' + err.message);
    }
  };

  const exportToExcel = () => {
    const rows = filteredLogs.map((log) => ({
      Date: log.date,
      MCC: getMccName(log.mccId),
      Tank: log.tank,
      'Time (AM/PM)': formatTimeAmPm(log.time),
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
      formatTimeAmPm(log.time),
      `${Number(log.temperature).toFixed(1)} °C`,
      `${Number(log.ampere).toFixed(1)} A`,
      `${formatNumber(log.quantity, 3)} L`,
      log.systemBreakdown ? `BREAKDOWN: ${log.breakdownNotes || 'Reported'}` : 'Normal',
      log.remarks || '-',
    ]);

    autoTable(docPdf, {
      head: [['Date', 'MCC', 'Tank', 'Time (AM/PM)', 'Temp (°C)', 'Ampere', 'Quantity (Lts)', 'Breakdown Status', 'Remarks']],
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
          {canRead && filteredLogs.length > 0 && (
            <>
              <DownloadProgressButton
                onDownload={exportToExcel}
                label="Excel"
                icon={<FileSpreadsheet size={15} className="text-green-700" />}
                className="glass-card border border-primary/15 text-on-surface hover:bg-primary/5"
              />
              <DownloadProgressButton
                onDownload={exportToPDF}
                label="PDF"
                icon={<Download size={15} className="text-primary" />}
                className="glass-card border border-primary/15 text-on-surface hover:bg-primary/5"
              />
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

      {/* Offline Sync & Access Level Notices */}
      {(!offlineSync.isOnline || offlineSync.hasPendingWrites) && (
        <div
          className={cn(
            'p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 animate-micro-pop bg-white',
            !offlineSync.isOnline
              ? 'bg-amber-50/90 border-amber-300 text-amber-900'
              : 'border-primary/25 text-primary'
          )}
        >
          <span className="flex items-center gap-2">
            {!offlineSync.isOnline ? <WifiOff size={15} /> : <CloudUpload size={15} />}
            {!offlineSync.isOnline
              ? 'Offline mode active — new cooling logs are saved locally and sync automatically when internet returns.'
              : `Syncing ${offlineSync.pendingCount} pending offline reading(s)...`}
          </span>
        </div>
      )}

      {(pageAccess.isReadOnly || pageAccess.isWriteOnly) && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-on-surface flex items-center gap-2">
          {pageAccess.isReadOnly ? (
            <>
              <Eye size={15} className="text-primary shrink-0" />
              <span>Read-Only Access: You can view and export cooling monitoring logs. Adding or modifying entries is disabled.</span>
            </>
          ) : (
            <>
              <PenTool size={15} className="text-primary shrink-0" />
              <span>Write-Only Access: You can log hourly readings offline or online. Historical summaries and exports are hidden.</span>
            </>
          )}
        </div>
      )}

      {/* Feedback Banner */}
      {successMessage && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2 animate-micro-pop">
          <CheckCircle2 size={16} className="shrink-0 animate-check-draw" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Primary Cooling Output Cards: Cooling Duration & System Breakdown Status */}
      {canRead && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Overall Cooling Duration Output */}
        <div className="lg:col-span-5 glass-card bg-white/95 rounded-2xl border border-primary/15 p-5 shadow-sm flex flex-col justify-between gap-4">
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
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-neutral-200 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase text-on-surface-variant">First Input</p>
                <p className="font-black text-on-surface tabular-nums mt-0.5">
                  {formatTimeAmPm(overallSummary.firstLog.time)} · {Number(overallSummary.firstLog.temperature).toFixed(1)} °C
                </p>
                <p className="text-[11px] text-on-surface-variant">{overallSummary.firstLog.tank} ({overallSummary.firstLog.date})</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-on-surface-variant">Last Input</p>
                <p className="font-black text-on-surface tabular-nums mt-0.5">
                  {formatTimeAmPm(overallSummary.lastLog.time)} · {Number(overallSummary.lastLog.temperature).toFixed(1)} °C
                </p>
                <p className="text-[11px] text-on-surface-variant">{overallSummary.lastLog.tank} ({overallSummary.lastLog.date})</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-on-surface-variant pt-3 border-t border-neutral-200">
              Log Tank 1 or Tank 2 readings at 1-hour intervals to compute cooling duration.
            </p>
          )}
        </div>

        {/* System Breakdown Output */}
        <div
          className={cn(
            'lg:col-span-4 rounded-2xl border p-5 shadow-sm flex flex-col justify-between gap-3',
            overallSummary.count === 0
              ? 'bg-white border-neutral-200'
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
                  ? 'bg-neutral-100 text-on-surface-variant'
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
                    {b.tank} @ {formatTimeAmPm(b.time)}:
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
        <div className="lg:col-span-3 bg-white rounded-2xl border border-primary/20 p-5 shadow-sm grid grid-cols-2 lg:grid-cols-1 gap-3">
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

          <div className="col-span-2 lg:col-span-1 flex items-center justify-between gap-2 pt-2 border-t border-primary/15">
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
      )}

      {/* Tank 1 vs Tank 2 Individual Cooling Duration Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[tank1Summary, tank2Summary].map((tSum) => (
          <div
            key={tSum.tank}
            className="glass-card bg-white/95 rounded-2xl border border-primary/15 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-black text-on-surface">{tSum.tank}</span>
                {canRead && (
                <span
                  className={cn(
                    'text-[10px] font-black uppercase px-2 py-0.5 rounded-md',
                    tSum.count === 0
                      ? 'bg-neutral-100 text-on-surface-variant'
                      : tSum.hasBreakdown
                      ? 'bg-red-100 text-red-700'
                      : 'bg-emerald-100 text-emerald-700'
                  )}
                >
                  {tSum.count === 0 ? 'Idle' : tSum.hasBreakdown ? 'Breakdown' : 'Normal'}
                </span>
                )}
              </div>
              {canRead ? (
                <>
                  <p className="text-lg font-black text-primary tabular-nums">{tSum.durationLabel}</p>
                  {tSum.firstLog && tSum.lastLog && (
                    <p className="text-xs text-on-surface-variant tabular-nums">
                      {formatTimeAmPm(tSum.firstLog.time)} ({Number(tSum.firstLog.temperature).toFixed(1)} °C) → {formatTimeAmPm(tSum.lastLog.time)} ({Number(tSum.lastLog.temperature).toFixed(1)} °C) · {formatNumber(tSum.latestQuantity, 3)} Lts
                    </p>
                  )}
                </>
              ) : (
                <p className="text-xs text-on-surface-variant">Tap to record {tSum.tank} hourly telemetry</p>
              )}
            </div>

            {canWrite && (
              <button
                type="button"
                onClick={() => openAddModal(tSum.tank as 'Tank 1' | 'Tank 2')}
                className="px-3.5 py-2 bg-white border border-primary/25 hover:bg-primary hover:text-white text-primary font-bold text-xs rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
              >
                + Log {tSum.tank}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Filters & Charts & Readings (shown when canRead) */}
      {canRead && (
      <>
      {/* Filters */}
      <div className="bg-white rounded-xl border border-neutral-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap bg-white rounded-lg p-0.5 border border-neutral-200 items-center">
            {[
              { id: 'day', label: 'Today' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'custom', label: 'Custom' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePeriodSelect(p.id as any)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer',
                  period === p.id
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-on-surface-variant hover:bg-neutral-100'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <span className="text-xs font-semibold text-on-surface-variant tabular-nums">
            Showing {safeFormat(startDate, 'dd MMM')} – {safeFormat(endDate, 'dd MMM yyyy')}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant flex items-center gap-1">
              <Calendar size={12} /> From Date
            </label>
            <DateInput value={startDate} onChange={handleStartDateChange} max={endDate || undefined} />
          </div>
          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant flex items-center gap-1">
              <Calendar size={12} /> To Date
            </label>
            <DateInput value={endDate} onChange={handleEndDateChange} min={startDate || undefined} />
          </div>
          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant">MCC Station</label>
            <select
              value={mccFilter}
              onChange={(e) => setMccFilter(e.target.value)}
              className="w-full h-10 px-3 bg-white border border-neutral-200 rounded-lg text-xs font-semibold"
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
            <label className="text-xs font-semibold text-on-surface-variant">Tank</label>
            <select
              value={tankFilter}
              onChange={(e) => setTankFilter(e.target.value as any)}
              className="w-full h-10 px-3 bg-white border border-neutral-200 rounded-lg text-xs font-semibold"
            >
              <option value="all">All Tanks (Tank 1 &amp; 2)</option>
              <option value="Tank 1">Tank 1</option>
              <option value="Tank 2">Tank 2</option>
            </select>
          </div>
          <div className="space-y-1 min-w-0">
            <label className="text-xs font-semibold text-on-surface-variant">Search</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Time, breakdown, remarks..."
                className="w-full h-10 pl-8 pr-3 bg-white border border-neutral-200 rounded-lg text-xs font-semibold"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Cooling Temperature & Ampere Trend Chart (Styled like Dashboard MCC Performance) */}
      {(chartData.length > 0 || (mccFilter === 'all' && stationCharts.length > 0)) && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-4 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="p-2.5 bg-primary/10 border border-primary/20 rounded-xl text-primary shrink-0">
                <ThermometerSnowflake size={20} />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-on-surface">
                  Hourly Cooling Curve (Temp °C &amp; Ampere)
                </h2>
                <p className="text-xs font-medium text-on-surface-variant">
                  Target raw milk storage threshold: ≤ 4.0 °C
                  {mccFilter === 'all'
                    ? ` · Showing all ${stationCharts.length} MCC Station${stationCharts.length === 1 ? '' : 's'} (${activeStationCharts.length} active) · Tank 1 & Tank 2 separated`
                    : ` · ${getMccName(mccFilter)}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex items-center bg-neutral-50 border border-neutral-200 p-1 rounded-lg">
                {([
                  { id: 'both', label: 'Temp & Amp' },
                  { id: 'temp', label: 'Temp °C' },
                  { id: 'amp', label: 'Ampere (A)' },
                ] as const).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setChartMetric(m.id)}
                    className={cn(
                      'px-2.5 py-1 text-xs font-bold rounded-md transition-all cursor-pointer',
                      chartMetric === m.id
                        ? 'bg-primary text-white shadow-xs'
                        : 'text-on-surface-variant hover:text-primary hover:bg-white'
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {mccFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setMccFilter('all')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-white hover:bg-primary hover:text-white border border-primary/25 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  Show All {stationCharts.length} MCC Stations
                </button>
              )}
              {mccFilter === 'all' && stationCharts.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-white border border-neutral-200 px-2.5 py-1.5 rounded-lg tabular-nums">
                  All MCC Stations ({activeStationCharts.length}/{stationCharts.length} Active)
                </span>
              )}
            </div>
          </div>

          {mccFilter === 'all' ? (
            <div className="space-y-4">
              {/* Compact Station Tank 1 & Tank 2 Status Strip (Click to Focus Station) */}
              {stationCharts.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {stationCharts.map((station) => (
                    <button
                      key={station.id}
                      type="button"
                      onClick={() => setMccFilter(station.id)}
                      title={`Click to isolate ${station.name}`}
                      className={cn(
                        'inline-flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs transition-all cursor-pointer',
                        station.count > 0
                          ? 'bg-white border-neutral-200 hover:border-primary shadow-xs'
                          : 'bg-white border-neutral-200/70 text-on-surface-variant hover:border-primary/30'
                      )}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: station.color }}
                        aria-hidden="true"
                      />
                      <span className="font-black text-on-surface">{station.name}</span>
                      {station.count > 0 ? (
                        <span className="flex flex-wrap items-center gap-1.5 tabular-nums text-[11px] font-bold">
                          {station.latestTank1 && tankFilter !== 'Tank 2' && (
                            <span
                              className="px-1.5 py-0.5 rounded bg-neutral-50 border border-neutral-200"
                              style={{ color: station.palette.tank1Temp }}
                            >
                              T1: {Number(station.latestTank1.temperature).toFixed(1)}°C · {Number(station.latestTank1.ampere).toFixed(1)}A
                            </span>
                          )}
                          {station.latestTank2 && tankFilter !== 'Tank 1' && (
                            <span
                              className="px-1.5 py-0.5 rounded bg-neutral-50 border border-neutral-200"
                              style={{ color: station.palette.tank2Temp }}
                            >
                              T2: {Number(station.latestTank2.temperature).toFixed(1)}°C · {Number(station.latestTank2.ampere).toFixed(1)}A
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-on-surface-variant">
                          0 readings
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {/* Single Unified Multi-Station, Tank-Separated Graph (Styled like Dashboard MCC Performance) */}
              {allStationsChartData.length > 0 ? (
                <div className="h-[280px] sm:h-[340px] min-h-[280px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={270}>
                    <ComposedChart data={allStationsChartData} margin={{ top: 12, right: 16, left: 8, bottom: 16 }}>
                      <defs>
                        {stationCharts.map((station) => (
                          <React.Fragment key={`grad-${station.id}`}>
                            <linearGradient id={`t1Area-${station.id}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={station.palette.tank1Temp} stopOpacity={0.14} />
                              <stop offset="95%" stopColor={station.palette.tank1Temp} stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id={`t2Area-${station.id}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={station.palette.tank2Temp} stopOpacity={0.12} />
                              <stop offset="95%" stopColor={station.palette.tank2Temp} stopOpacity={0} />
                            </linearGradient>
                          </React.Fragment>
                        ))}
                      </defs>
                      <CartesianGrid
                        yAxisId={chartMetric === 'amp' ? 'amp' : 'temp'}
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="rgba(192,23,26,0.12)"
                      />
                      <XAxis
                        dataKey="label"
                        axisLine={false}
                        tickLine={false}
                        minTickGap={18}
                        tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                        dy={10}
                      />
                      {chartMetric !== 'amp' && (
                        <YAxis
                          yAxisId="temp"
                          axisLine={false}
                          tickLine={false}
                          width={46}
                          tickCount={5}
                          domain={[0, 'auto']}
                          tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                          tickFormatter={(v) => `${Math.round(Number(v))}°C`}
                        />
                      )}
                      {chartMetric !== 'temp' && (
                        <YAxis
                          yAxisId="amp"
                          orientation={chartMetric === 'amp' ? 'left' : 'right'}
                          axisLine={false}
                          tickLine={false}
                          width={42}
                          tickCount={5}
                          domain={[0, 'auto']}
                          tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                          tickFormatter={(v) => `${Math.round(Number(v))}A`}
                        />
                      )}
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '12px',
                          border: '1px solid rgba(192,23,26,0.2)',
                          boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                          fontSize: '12px',
                          padding: '8px 12px',
                        }}
                        formatter={(value: any, name: string) => [
                          name.includes('Temp') ? `${Number(value).toFixed(1)} °C` : `${Number(value).toFixed(1)} A`,
                          name,
                        ]}
                        labelFormatter={(label, payload) => payload?.[0]?.payload?.fullLabel || label}
                        cursor={{ stroke: '#C0171A', strokeWidth: 1, strokeDasharray: '4 4' }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '12px' }} />
                      {chartMetric !== 'amp' && (
                        <ReferenceLine
                          yAxisId="temp"
                          y={4}
                          stroke="#1E7E34"
                          strokeDasharray="4 4"
                          label={{ value: '≤ 4.0°C Target', position: 'insideTopRight', fill: '#1E7E34', fontSize: 11, fontWeight: 700 }}
                        />
                      )}
                      {stationCharts.map((station) => {
                        const showPlaceholderSeries = !station.hasTank1 && !station.hasTank2;
                        return (
                          <React.Fragment key={station.id}>
                            {(station.hasTank1 || showPlaceholderSeries) && tankFilter !== 'Tank 2' && (
                              <>
                                {chartMetric !== 'amp' && (
                                  <Area
                                    yAxisId="temp"
                                    type="monotone"
                                    dataKey={`t1Temp_${station.id}`}
                                    name={`${station.name} · Tank 1 Temp (°C)`}
                                    stroke={station.palette.tank1Temp}
                                    strokeWidth={2}
                                    fillOpacity={1}
                                    fill={`url(#t1Area-${station.id})`}
                                    dot={station.hasTank1 ? { r: 3 } : false}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                    animationDuration={400}
                                  />
                                )}
                                {chartMetric !== 'temp' && (
                                  <Line
                                    yAxisId="amp"
                                    type="monotone"
                                    dataKey={`t1Amp_${station.id}`}
                                    name={`${station.name} · Tank 1 Amp (A)`}
                                    stroke={station.palette.tank1Amp}
                                    strokeDasharray="5 3"
                                    strokeWidth={1.75}
                                    dot={station.hasTank1 ? { r: 2.5 } : false}
                                    connectNulls
                                    animationDuration={400}
                                  />
                                )}
                              </>
                            )}
                            {station.hasTank2 && tankFilter !== 'Tank 1' && (
                              <>
                                {chartMetric !== 'amp' && (
                                  <Area
                                    yAxisId="temp"
                                    type="monotone"
                                    dataKey={`t2Temp_${station.id}`}
                                    name={`${station.name} · Tank 2 Temp (°C)`}
                                    stroke={station.palette.tank2Temp}
                                    strokeWidth={2}
                                    fillOpacity={1}
                                    fill={`url(#t2Area-${station.id})`}
                                    dot={{ r: 3 }}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                    animationDuration={400}
                                  />
                                )}
                                {chartMetric !== 'temp' && (
                                  <Line
                                    yAxisId="amp"
                                    type="monotone"
                                    dataKey={`t2Amp_${station.id}`}
                                    name={`${station.name} · Tank 2 Amp (A)`}
                                    stroke={station.palette.tank2Amp}
                                    strokeDasharray="2 3"
                                    strokeWidth={1.75}
                                    dot={{ r: 2.5 }}
                                    connectNulls
                                    animationDuration={400}
                                  />
                                )}
                              </>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="py-8 text-center text-xs font-medium text-on-surface-variant border border-dashed border-neutral-200 rounded-xl">
                  No cooling readings logged for the selected date range and filters yet.
                </div>
              )}
            </div>
          ) : (
            <div className="h-[260px] sm:h-[310px] min-h-[256px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
                <ComposedChart data={chartData} margin={{ top: 12, right: 16, left: 8, bottom: 16 }}>
                  <defs>
                    <linearGradient id="singleTank1Temp" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#C0171A" stopOpacity={0.16} />
                      <stop offset="95%" stopColor="#C0171A" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="singleTank2Temp" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.14} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    yAxisId={chartMetric === 'amp' ? 'amp' : 'temp'}
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="rgba(192,23,26,0.12)"
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={18}
                    tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                    dy={10}
                  />
                  {chartMetric !== 'amp' && (
                    <YAxis
                      yAxisId="temp"
                      axisLine={false}
                      tickLine={false}
                      width={46}
                      tickCount={5}
                      domain={[0, 'auto']}
                      tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                      tickFormatter={(v) => `${Math.round(Number(v))}°C`}
                    />
                  )}
                  {chartMetric !== 'temp' && (
                    <YAxis
                      yAxisId="amp"
                      orientation={chartMetric === 'amp' ? 'left' : 'right'}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                      tickCount={5}
                      domain={[0, 'auto']}
                      tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                      tickFormatter={(v) => `${Math.round(Number(v))}A`}
                    />
                  )}
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '12px',
                      border: '1px solid rgba(192,23,26,0.2)',
                      boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                      fontSize: '12px',
                      padding: '8px 12px',
                    }}
                    formatter={(value: any, name: string) => [
                      name.includes('Temp') ? `${Number(value).toFixed(1)} °C` : `${Number(value).toFixed(1)} A`,
                      name,
                    ]}
                    labelFormatter={(label, payload) => payload?.[0]?.payload?.fullLabel || label}
                    cursor={{ stroke: '#C0171A', strokeWidth: 1, strokeDasharray: '4 4' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '12px' }} />
                  {chartMetric !== 'amp' && (
                    <ReferenceLine
                      yAxisId="temp"
                      y={4}
                      stroke="#1E7E34"
                      strokeDasharray="4 4"
                      label={{ value: '≤ 4.0°C Target', position: 'insideTopRight', fill: '#1E7E34', fontSize: 11, fontWeight: 700 }}
                    />
                  )}
                  {tankFilter !== 'Tank 2' && (
                    <>
                      {chartMetric !== 'amp' && (
                        <Area
                          yAxisId="temp"
                          type="monotone"
                          dataKey="tank1Temp"
                          name="Tank 1 Temp (°C)"
                          stroke="#C0171A"
                          strokeWidth={2.5}
                          fillOpacity={1}
                          fill="url(#singleTank1Temp)"
                          dot={{ r: 3.5 }}
                          activeDot={{ r: 5.5 }}
                          connectNulls
                          animationDuration={400}
                        />
                      )}
                      {chartMetric !== 'temp' && (
                        <Line
                          yAxisId="amp"
                          type="monotone"
                          dataKey="tank1Amp"
                          name="Tank 1 Amp (A)"
                          stroke="#F59E0B"
                          strokeDasharray="4 2"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          connectNulls
                          animationDuration={400}
                        />
                      )}
                    </>
                  )}
                  {tankFilter !== 'Tank 1' && (
                    <>
                      {chartMetric !== 'amp' && (
                        <Area
                          yAxisId="temp"
                          type="monotone"
                          dataKey="tank2Temp"
                          name="Tank 2 Temp (°C)"
                          stroke="#0284c7"
                          strokeWidth={2.5}
                          fillOpacity={1}
                          fill="url(#singleTank2Temp)"
                          dot={{ r: 3.5 }}
                          activeDot={{ r: 5.5 }}
                          connectNulls
                          animationDuration={400}
                        />
                      )}
                      {chartMetric !== 'temp' && (
                        <Line
                          yAxisId="amp"
                          type="monotone"
                          dataKey="tank2Amp"
                          name="Tank 2 Amp (A)"
                          stroke="#7C3AED"
                          strokeDasharray="4 2"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          connectNulls
                          animationDuration={400}
                        />
                      )}
                    </>
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* Readings Table (Desktop) & Cards (Mobile) */}
      <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight">
            Hourly Cooling Readings ({filteredLogs.length})
          </h2>
          <span className="text-xs font-bold text-primary tabular-nums">
            1-Hour Interval Log
          </span>
        </div>

        {loading ? (
          <div className="p-12 flex justify-center">
            <LiquidPillLoader size="md" label="Loading cooling logs..." />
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
                className="px-4 py-2 bg-primary text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                Record First Hourly Reading
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-primary/10">
              {groupedLogs.map((group) => {
                const isMulti = group.items.length > 1;

                if (!isMulti) {
                  const log = group.firstLog;
                  const gapMins = intervalMap.get(log.id);
                  return (
                    <div key={group.key} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black text-primary tabular-nums">{formatTimeAmPm(log.time)}</span>
                            <span className="text-xs font-bold text-on-surface bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded-md">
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
                              className="p-2 text-on-surface-variant hover:text-primary hover:bg-neutral-100 rounded-lg"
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

                      <div className="grid grid-cols-3 gap-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg p-2.5">
                        <div>
                          <span className="text-[11px] font-semibold text-on-surface-variant block">Milk Temp</span>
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
                          <span className="text-[11px] font-semibold text-on-surface-variant block">Ampere</span>
                          <span className="font-black text-on-surface tabular-nums">
                            {Number(log.ampere).toFixed(1)} Amp
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-semibold text-on-surface-variant block">Quantity</span>
                          <span className="font-black text-on-surface tabular-nums">
                            {formatNumber(log.quantity, 3)} Lts
                          </span>
                        </div>
                      </div>

                      {log.systemBreakdown ? (
                        <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 font-bold flex items-start gap-2">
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
                }

                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => setSelectedGroupKey(group.key)}
                      className={cn(
                        'w-full text-left p-4 space-y-3 transition-colors cursor-pointer hover:bg-neutral-50',
                        group.hasBreakdown && 'bg-red-50/30'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-sm font-black text-primary tabular-nums">
                              {formatTimeAmPm(group.firstLog.time)} → {formatTimeAmPm(group.lastLog.time)}
                            </span>
                            <span className="text-xs font-bold text-on-surface bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded-md">
                              {group.tank}
                            </span>
                            <span className="text-[11px] font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-md tabular-nums">
                              {group.items.length} readings
                            </span>
                          </div>
                          <p className="text-xs text-on-surface-variant mt-1">
                            {safeFormat(group.date, 'dd MMM yyyy')} · {getMccName(group.mccId)} · {group.durationLabel}
                          </p>
                        </div>

                        <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-primary shrink-0 mt-0.5">
                          View All
                          <ChevronRight size={14} />
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg p-2.5">
                      <div>
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Temp Range</span>
                        <span
                          className={cn(
                            'font-black tabular-nums',
                            Number(group.lastLog.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'
                          )}
                        >
                          {Number(group.firstLog.temperature).toFixed(1)} → {Number(group.lastLog.temperature).toFixed(1)} °C
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Avg Amp</span>
                        <span className="font-black text-on-surface tabular-nums">
                          {group.avgAmpere.toFixed(1)} Amp
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Quantity</span>
                        <span className="font-black text-on-surface tabular-nums">
                          {formatNumber(group.quantity, 3)} Lts
                        </span>
                      </div>
                    </div>

                    {group.hasBreakdown ? (
                      <div className="text-[11px] font-bold text-red-700 flex items-center gap-1">
                        <AlertTriangle size={13} /> Breakdown reported ({group.breakdownCount}) · Tap to view readings
                      </div>
                    ) : (
                      <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 size={13} /> Normal cooling operation · Tap to view {group.items.length} readings
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto custom-scrollbar-light">
              <table className="w-full text-left min-w-[780px]">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] font-bold uppercase tracking-wider text-neutral-700">
                  <tr>
                    <th className="px-5 py-3">Date &amp; MCC</th>
                    <th className="px-5 py-3">Tank</th>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Interval</th>
                    <th className="px-5 py-3 text-right">Temp (°C)</th>
                    <th className="px-5 py-3 text-right">Ampere (Amp)</th>
                    <th className="px-5 py-3 text-right">Quantity (Lts)</th>
                    <th className="px-5 py-3">System Breakdown</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/80 text-xs">
                  {groupedLogs.map((group) => {
                    const isMulti = group.items.length > 1;

                    if (!isMulti) {
                      const log = group.firstLog;
                      const gapMins = intervalMap.get(log.id);
                      return (
                        <tr
                          key={group.key}
                          className={cn(
                            'hover:bg-neutral-50 transition-colors',
                            log.systemBreakdown && 'bg-red-50/50',
                            lastUpdatedId === log.id && 'animate-row-updated'
                          )}
                        >
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2">
                              <p className="font-bold text-on-surface tabular-nums">{log.date}</p>
                              {log._pendingSync && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  Queued
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-on-surface-variant">{getMccName(log.mccId)}</p>
                          </td>
                          <td className="px-5 py-3.5 font-black text-on-surface">{log.tank}</td>
                          <td className="px-5 py-3.5 font-black text-primary tabular-nums text-sm whitespace-nowrap">
                            {formatTimeAmPm(log.time)}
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
                                  className="p-1.5 text-on-surface-variant hover:text-primary hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer"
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
                    }

                    return (
                      <tr
                        key={group.key}
                        onClick={() => setSelectedGroupKey(group.key)}
                        className={cn(
                          'cursor-pointer transition-colors hover:bg-neutral-50',
                          group.hasBreakdown && 'bg-red-50/40 hover:bg-red-50/70'
                        )}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="font-bold text-on-surface tabular-nums">{group.date}</p>
                                <span className="text-[11px] font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-md tabular-nums">
                                  {group.items.length} readings
                                </span>
                              </div>
                              <p className="text-[11px] text-on-surface-variant">{getMccName(group.mccId)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-black text-on-surface">{group.tank}</td>
                        <td className="px-5 py-3.5 font-black text-primary tabular-nums text-sm whitespace-nowrap">
                          {formatTimeAmPm(group.firstLog.time)} → {formatTimeAmPm(group.lastLog.time)}
                        </td>
                        <td className="px-5 py-3.5 text-on-surface-variant font-semibold tabular-nums">
                          {group.durationLabel}
                        </td>
                        <td className="px-5 py-3.5 text-right font-black tabular-nums">
                          <span
                            className={cn(
                              Number(group.lastLog.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'
                            )}
                          >
                            {Number(group.firstLog.temperature).toFixed(1)} →{' '}
                            {Number(group.lastLog.temperature).toFixed(1)} °C
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right font-bold tabular-nums">
                          Avg {group.avgAmpere.toFixed(1)} Amp
                        </td>
                        <td className="px-5 py-3.5 text-right font-bold tabular-nums">
                          {formatNumber(group.quantity, 3)} Lts
                        </td>
                        <td className="px-5 py-3.5">
                          {group.hasBreakdown ? (
                            <span className="inline-flex items-center gap-1 font-bold text-red-700">
                              <AlertTriangle size={13} /> Breakdown ({group.breakdownCount})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                              <CheckCircle2 size={13} /> Normal
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedGroupKey(group.key);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-primary/15 bg-white hover:bg-primary/[0.04] text-[11px] font-bold text-primary transition-colors cursor-pointer"
                          >
                            View All
                            <ChevronRight size={13} />
                          </button>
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
      </>
      )}

      {/* Grouped Hourly Readings Pop-Up Modal */}
      <Modal
        isOpen={Boolean(selectedGroup)}
        onClose={() => setSelectedGroupKey(null)}
        title={selectedGroup ? `${selectedGroup.tank} · Hourly Cooling Readings` : 'Hourly Cooling Readings'}
        icon={<ThermometerSnowflake size={20} />}
        maxWidth="max-w-4xl"
      >
        {selectedGroup && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <div>
                  <span className="text-[11px] font-semibold text-on-surface-variant block">Date &amp; MCC</span>
                  <span className="font-bold text-on-surface tabular-nums">
                    {safeFormat(selectedGroup.date, 'dd MMM yyyy')} · {getMccName(selectedGroup.mccId)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-on-surface-variant block">Quantity</span>
                  <span className="font-bold text-on-surface tabular-nums">
                    {formatNumber(selectedGroup.quantity, 3)} Lts
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-on-surface-variant block">Cooling Span</span>
                  <span className="font-bold text-primary tabular-nums">
                    {formatTimeAmPm(selectedGroup.firstLog.time)} → {formatTimeAmPm(selectedGroup.lastLog.time)} ({selectedGroup.durationLabel})
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-on-surface-variant block">Readings</span>
                  <span className="font-bold text-on-surface tabular-nums">
                    {selectedGroup.items.length}
                  </span>
                </div>
              </div>

              {canWrite && (
                <button
                  type="button"
                  onClick={() =>
                    openAddModal(selectedGroup.tank, {
                      mccId: selectedGroup.mccId,
                      date: selectedGroup.date,
                      tank: selectedGroup.tank,
                      lastTime: selectedGroup.lastLog.time,
                      quantity: selectedGroup.quantity,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-primary text-white rounded-lg text-xs font-bold hover:bg-primary-container transition-colors cursor-pointer shrink-0"
                >
                  <Plus size={14} />
                  Log Next Hour
                </button>
              )}
            </div>

            {/* Mobile View Inside Pop-Up */}
            <div className="sm:hidden divide-y divide-neutral-200 border border-neutral-200 rounded-xl overflow-hidden bg-white">
              {selectedGroup.items.map((log, idx) => {
                const stepGap =
                  idx === 0
                    ? null
                    : Math.round(
                        (parseLogTimestampMs(log.date, log.time) -
                          parseLogTimestampMs(selectedGroup.items[idx - 1].date, selectedGroup.items[idx - 1].time)) /
                          60000
                      );
                return (
                  <div key={log.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-on-surface-variant tabular-nums">
                          #{idx + 1}
                        </span>
                        <span className="text-sm font-black text-primary tabular-nums">{formatTimeAmPm(log.time)}</span>
                        <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                          {stepGap === null ? 'Start' : `+${formatDurationMinutes(stepGap)}`}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEditModal(log)}
                            className="p-1.5 text-on-surface-variant hover:text-primary hover:bg-neutral-100 rounded-lg"
                            aria-label="Edit reading"
                          >
                            <Edit2 size={15} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setLogToDelete(log)}
                            className="p-1.5 text-on-surface-variant hover:text-error hover:bg-red-50 rounded-lg"
                            aria-label="Delete reading"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg p-2">
                      <div>
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Temp</span>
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
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Ampere</span>
                        <span className="font-bold text-on-surface tabular-nums">
                          {Number(log.ampere).toFixed(1)} Amp
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold text-on-surface-variant block">Quantity</span>
                        <span className="font-bold text-on-surface tabular-nums">
                          {formatNumber(log.quantity, 3)} Lts
                        </span>
                      </div>
                    </div>

                    {log.systemBreakdown ? (
                      <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 font-bold flex items-start gap-1.5">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        <span>Breakdown: {log.breakdownNotes || 'System breakdown recorded'}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 size={12} /> Normal
                        {log.remarks ? ` · ${log.remarks}` : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table Inside Pop-Up */}
            <div className="hidden sm:block overflow-x-auto border border-neutral-200 rounded-xl">
              <table className="w-full text-left min-w-[660px]">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-[11px] font-bold uppercase tracking-wider text-neutral-700">
                  <tr>
                    <th className="px-4 py-2.5">#</th>
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-4 py-2.5">Interval</th>
                    <th className="px-4 py-2.5 text-right">Temp (°C)</th>
                    <th className="px-4 py-2.5 text-right">Ampere (Amp)</th>
                    <th className="px-4 py-2.5 text-right">Quantity (Lts)</th>
                    <th className="px-4 py-2.5">Status &amp; Remarks</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/80 text-xs">
                  {selectedGroup.items.map((log, idx) => {
                    const stepGap =
                      idx === 0
                        ? null
                        : Math.round(
                            (parseLogTimestampMs(log.date, log.time) -
                              parseLogTimestampMs(
                                selectedGroup.items[idx - 1].date,
                                selectedGroup.items[idx - 1].time
                              )) /
                              60000
                          );
                    return (
                      <tr
                        key={log.id}
                        className={cn(
                          'hover:bg-neutral-50 transition-colors',
                          log.systemBreakdown && 'bg-red-50/50'
                        )}
                      >
                        <td className="px-4 py-3 font-bold text-on-surface-variant tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-3 font-black text-primary tabular-nums text-sm whitespace-nowrap">
                          {formatTimeAmPm(log.time)}
                        </td>
                        <td className="px-4 py-3 text-on-surface-variant font-semibold tabular-nums">
                          {stepGap === null ? 'Start' : `+${formatDurationMinutes(stepGap)}`}
                        </td>
                        <td className="px-4 py-3 text-right font-black tabular-nums">
                          <span
                            className={cn(
                              Number(log.temperature) <= 4 ? 'text-emerald-700' : 'text-on-surface'
                            )}
                          >
                            {Number(log.temperature).toFixed(1)} °C
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {Number(log.ampere).toFixed(1)} Amp
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {formatNumber(log.quantity, 3)} Lts
                        </td>
                        <td className="px-4 py-3">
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
                            <div>
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                                <CheckCircle2 size={13} /> Normal
                              </span>
                              {log.remarks && (
                                <p className="text-[11px] text-on-surface-variant max-w-xs truncate">
                                  {log.remarks}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => openEditModal(log)}
                                className="p-1.5 text-on-surface-variant hover:text-primary hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer"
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

            <div className="pt-2 border-t border-neutral-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedGroupKey(null)}
                className="px-5 py-2.5 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-bold text-on-surface cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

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
            <div key={errorTick} className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-bold flex items-center gap-2 animate-error-shake">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant">
                MCC Station
              </label>
              <select
                required
                value={formData.mccId}
                onChange={(e) => handleMccChangeInForm(e.target.value)}
                className="w-full min-w-0 h-11 px-3 bg-white border border-neutral-200 rounded-lg text-sm font-semibold"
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
              <label className="text-xs font-semibold text-on-surface-variant">
                Date
              </label>
              <DateInput
                value={formData.date}
                onChange={handleDateChangeInForm}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant">
                Tank
              </label>
              <select
                required
                value={formData.tank}
                onChange={(e) => handleTankChangeInForm(e.target.value as 'Tank 1' | 'Tank 2')}
                className="w-full min-w-0 h-11 px-3 bg-white border border-neutral-200 rounded-lg text-sm font-semibold"
              >
                <option value="Tank 1">Tank 1</option>
                <option value="Tank 2">Tank 2</option>
              </select>
            </div>

            {/* 12-Hour AM/PM Time Selector with 1-Hour Interval Helper */}
            {(() => {
              const { hour12, minute, period } = parse24To12Parts(formData.time);
              return (
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-on-surface-variant">
                      Time (1-Hour Interval · AM/PM)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, time: addOneHour24(prev.time) }))
                      }
                      className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      +1 Hr
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 h-11">
                    <select
                      aria-label="Hour"
                      value={hour12}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          time: parts12To24(e.target.value, minute, period),
                        }))
                      }
                      className="flex-1 min-w-0 h-full px-2 bg-white border border-neutral-200 rounded-lg text-sm font-bold tabular-nums"
                    >
                      {['12', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'].map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                    <span className="font-black text-on-surface-variant">:</span>
                    <select
                      aria-label="Minute"
                      value={minute}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          time: parts12To24(hour12, e.target.value, period),
                        }))
                      }
                      className="flex-1 min-w-0 h-full px-2 bg-white border border-neutral-200 rounded-lg text-sm font-bold tabular-nums"
                    >
                      {Array.from({ length: 60 }, (_, idx) => String(idx).padStart(2, '0')).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <div className="inline-flex h-full rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 shrink-0">
                      {(['AM', 'PM'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              time: parts12To24(hour12, minute, p),
                            }))
                          }
                          className={cn(
                            'px-2.5 h-full rounded-md text-xs font-black transition-all cursor-pointer',
                            period === p
                              ? 'bg-primary text-white shadow-xs'
                              : 'text-on-surface-variant hover:text-on-surface'
                          )}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant">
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
                className="w-full min-w-0 h-11 px-3 bg-white border border-primary/15 rounded-lg text-sm font-semibold tabular-nums"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant">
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
                className="w-full min-w-0 h-11 px-3 bg-white border border-primary/15 rounded-lg text-sm font-semibold tabular-nums"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-xs font-semibold text-on-surface-variant">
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
                className="w-full min-w-0 h-11 px-3 bg-white border border-primary/15 rounded-lg text-sm font-semibold tabular-nums"
              />
            </div>
          </div>

          {/* System Breakdown Selector */}
          <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-on-surface block">
                  System Breakdown During This Interval?
                </span>
                <span className="text-[11px] font-medium text-on-surface-variant">
                  {formData.systemBreakdown ? 'Breakdown reported — enter details below' : 'Normal cooling operation'}
                </span>
              </div>
              <ToggleSwitch
                checked={formData.systemBreakdown}
                onChange={(checked) =>
                  setFormData({
                    ...formData,
                    systemBreakdown: checked,
                    breakdownNotes: checked ? formData.breakdownNotes : '',
                  })
                }
                ariaLabel="Toggle system breakdown status"
                tone="crimson"
              />
            </div>

            {formData.systemBreakdown && (
              <div className="space-y-1 animate-micro-pop">
                <label className="text-xs font-semibold text-red-700">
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
            <label className="text-xs font-semibold text-on-surface-variant">
              Remarks (Optional)
            </label>
            <input
              type="text"
              value={formData.remarks}
              onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
              placeholder="Optional cooling observations..."
              className="w-full min-w-0 h-10 px-3 bg-white border border-neutral-200 rounded-lg text-sm font-medium"
            />
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsModalOpen(false);
                setEditingLog(null);
              }}
              className="w-full sm:flex-1 py-3 rounded-xl font-bold text-sm text-on-surface-variant bg-white border border-neutral-200 hover:bg-neutral-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full sm:flex-1 py-3 rounded-xl font-black text-sm text-white bg-primary hover:bg-primary-container shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <LiquidPillLoader inline tone="white" size="xs" />
              ) : (
                <>
                  <Save size={16} />
                  {editingLog ? 'Update Reading' : 'Save Reading'}
                </>
              )}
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
            <span className="font-bold text-on-surface tabular-nums">{logToDelete ? formatTimeAmPm(logToDelete.time) : ''}</span> on{' '}
            <span className="font-bold text-on-surface tabular-nums">{logToDelete?.date}</span>?
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => setLogToDelete(null)}
              className="w-full sm:flex-1 py-2.5 rounded-xl font-bold text-sm bg-white border border-primary/15 text-on-surface-variant cursor-pointer"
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

      <UndoToastBanner
        visible={Boolean(undoDeleted)}
        label={undoDeleted ? `Deleted ${undoDeleted.label}` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => setUndoDeleted(null)}
      />
    </div>
  );
}
