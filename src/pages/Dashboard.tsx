import { useState, useEffect, useMemo } from 'react';
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  getDocs, 
  doc, 
  orderBy, 
  limit,
  getAggregateFromServer,
  sum,
  count
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../hooks/useAuth';
import { useSettings } from '../hooks/useSettings';
import { useNavigate, Link } from 'react-router-dom';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { syncPublicStatsToFirestore } from '../lib/syncPublicStats';
import { 
  Milk, 
  TrendingUp, 
  Users, 
  Wallet, 
  AlertCircle,
  Receipt,
  BarChart3,
  Calendar,
  Truck,
  CheckCircle2,
  BadgeCheck
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfDay, subDays, startOfWeek, startOfMonth, eachDayOfInterval, eachMonthOfInterval, isSameMonth } from 'date-fns';
import { safeFormat, getTanzaniaTodayStr, getTanzaniaDate, getSystemStartDate, parseTanzaniaDate } from '../lib/dateUtils';
import { DateInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area,
  Legend
} from 'recharts';

interface Stats {
  totalLitres: number;
  totalPaid: number;
  totalUnpaid: number;
  totalExpenses: number;
  uniqueSellers: number;
  netBalance: number;
  totalSent: number;
  totalReceived: number;
}

const MCC_COLORS = [
  '#C0171A', // Jamukaya Crimson
  '#1E7E34', // Forest Green
  '#F4B400', // Brand Gold
  '#98000b', // Deep Crimson
  '#D97706', // Warm Amber
  '#047857', // Emerald
  '#B45309', // Copper Gold
  '#DC2626', // Scarlet
];

export default function Dashboard() {
  const { profile, effectiveRole, permissions } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats>({
    totalLitres: 0,
    totalPaid: 0,
    totalUnpaid: 0,
    totalExpenses: 0,
    uniqueSellers: 0,
    netBalance: 0,
    totalSent: 0,
    totalReceived: 0
  });
  const [milkCanStats, setMilkCanStats] = useState({
    issued: 0,
    returned: 0
  });
  const [rejectStats, setRejectStats] = useState({
    totalLitres: 0,
    count: 0
  });
  const [recentEntries, setRecentEntries] = useState<any[]>([]);
  const [recentTankers, setRecentTankers] = useState<any[]>([]);
  const [allEntries, setAllEntries] = useState<any[]>([]);
  const [sellers, setSellers] = useState<any[]>([]);
  const [mccs, setMccs] = useState<any[]>([]);
  const [selectedMccId, setSelectedMccId] = useState<string>('all');
  const [timeframe, setTimeframe] = useState<'daily' | 'weekly' | 'monthly' | 'all' | 'custom'>('monthly');
  const [startDate, setStartDate] = useState<string>(format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState<string>(getTanzaniaTodayStr());
  const [loading, setLoading] = useState(true);
  const { settings: globalSettings } = useSettings();
  const [closures, setClosures] = useState<any[]>([]);

  const handleStartDateChange = (val: string) => {
    setTimeframe('custom');
    setStartDate(val);
    if (val && endDate && val > endDate) {
      setEndDate(val);
    }
  };

  const handleEndDateChange = (val: string) => {
    setTimeframe('custom');
    setEndDate(val);
    if (val && startDate && val < startDate) {
      setStartDate(val);
    }
  };

  const todayStr = getTanzaniaTodayStr();

  const filteredStatsByTimeframe = useMemo(() => {
    let rangeStartStr = startDate;
    let rangeEndStr = endDate || todayStr;

    if (timeframe === 'daily') {
      rangeStartStr = todayStr;
      rangeEndStr = todayStr;
    } else if (timeframe === 'weekly') {
      rangeStartStr = format(startOfWeek(getTanzaniaDate(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
      rangeEndStr = todayStr;
    } else if (timeframe === 'monthly') {
      rangeStartStr = format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd');
      rangeEndStr = todayStr;
    } else if (timeframe === 'all') {
      rangeStartStr = '';
      rangeEndStr = '';
    }

    const filtered = allEntries.filter(e => {
      const d = String(e.date || '');
      if (rangeStartStr && d < rangeStartStr) return false;
      if (rangeEndStr && d > rangeEndStr) return false;
      return true;
    });
    
    let litres = 0;
    let paid = 0;
    let unpaid = 0;
    
    filtered.forEach(e => {
      const qty = Number(e.quantity) || 0;
      const price = Number(e.pricePerUnit) || 0;
      const amount = Number(e.amount) || (qty * price);
      litres += qty;
      if (e.status === 'PAID') paid += amount;
      else unpaid += amount;
    });
    
    return { litres, paid, unpaid };
  }, [allEntries, timeframe, startDate, endDate, todayStr]);

  const isGlobalViewer = profile && ['Super User', 'Admin', 'Milk Receiving Unit (MRU)', 'Field Extension Officer', 'Supervisor', 'Manager', 'Director'].includes(effectiveRole as string);

  useEffect(() => {
    if (!profile) return;

    // Fetch MCCs for filtering
    const unsubscribeMccs = onSnapshot(collection(db, 'mccs'), (snapshot) => {
      setMccs(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'mccs'));

    syncPublicStatsToFirestore();

    return () => {
      unsubscribeMccs();
    };
  }, [profile]);

  useEffect(() => {
    if (!profile || mccs.length === 0) return;

    const mccIds = profile.mccIds;
    let canQuery = true;
    if (!isGlobalViewer && mccIds.length === 0) {
      canQuery = false;
      setLoading(false);
    }

    const qStart = !endDate || startDate <= endDate ? startDate : endDate;
    const qEnd = !startDate || endDate >= startDate ? endDate : startDate;

    // Fetch Sellers for names and count
    let sellersQuery = query(collection(db, 'sellers'));
    if (!isGlobalViewer) {
      if (canQuery) {
        sellersQuery = query(collection(db, 'sellers'), where('mccIds', 'array-contains-any', mccIds));
      }
    } else if (selectedMccId !== 'all') {
      sellersQuery = query(collection(db, 'sellers'), where('mccIds', 'array-contains', selectedMccId));
    }

    const unsubscribeSellers = onSnapshot(sellersQuery, (snapshot) => {
      const sellersData = snapshot.docs.map(doc => {
        const data = doc.data();
        const smccIds = data.mccIds || (data.mccId ? [data.mccId] : []);
        return { id: doc.id, ...data, mccIds: smccIds };
      });
      setSellers(sellersData);
      const activeCount = sellersData.filter((s: any) => s.active !== false).length;
      setStats(prev => ({ ...prev, uniqueSellers: activeCount }));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'sellers'));

    const mccNames = mccIds.map(id => mccs.find(m => m.id === id)?.name).filter(Boolean);
    const queryIds = [...mccIds, ...mccNames];
    let allTankersQuery = query(collection(db, 'truck_qa'), where('date', '>=', qStart), where('date', '<=', qEnd));
    if (!isGlobalViewer) {
      if (canQuery) {
        allTankersQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', queryIds.slice(0, 10)), where('date', '>=', qStart), where('date', '<=', qEnd));
      }
    } else if (selectedMccId !== 'all') {
      const mccName = mccs.find(m => m.id === selectedMccId)?.name;
      const qIds = [selectedMccId];
      if (mccName) qIds.push(mccName);
      allTankersQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', qIds), where('date', '>=', qStart), where('date', '<=', qEnd));
    }

    const unsubscribeAllTankers = onSnapshot(allTankersQuery, (snapshot) => {
      let sent = 0;
      let received = 0;
      snapshot.forEach(doc => {
        const data = doc.data();
        sent += (Number(data.litresLoaded) || 0);
        if (data.factoryStatus === 'Received') {
          received += (Number(data.qtyReceived) || 0);
        }
      });
      setStats(prev => ({
        ...prev,
        totalSent: sent,
        totalReceived: received
      }));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));

    // Recent Tankers Query
    let tankerQuery = query(collection(db, 'truck_qa'), where('date', '>=', qStart), where('date', '<=', qEnd), orderBy('date', 'desc'), limit(5));
    if (!isGlobalViewer) {
      if (canQuery) {
        tankerQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', queryIds.slice(0, 10)), where('date', '>=', qStart), where('date', '<=', qEnd), orderBy('date', 'desc'), limit(5));
      }
    } else if (selectedMccId !== 'all') {
      const mccName = mccs.find(m => m.id === selectedMccId)?.name;
      const qIds = [selectedMccId];
      if (mccName) qIds.push(mccName);
      tankerQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', qIds), where('date', '>=', qStart), where('date', '<=', qEnd), orderBy('date', 'desc'), limit(5));
    }

    const unsubscribeTankers = onSnapshot(tankerQuery, (snapshot) => {
      setRecentTankers(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));

    // Daily Register Query (Merged for Stats and Balance)
    let registerQuery = query(collection(db, 'daily_register'), where('date', '>=', qStart), where('date', '<=', qEnd));
    if (!isGlobalViewer) {
      if (canQuery) {
        registerQuery = query(collection(db, 'daily_register'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      }
    } else if (selectedMccId !== 'all') {
      registerQuery = query(collection(db, 'daily_register'), where('mccId', '==', selectedMccId), where('date', '>=', qStart), where('date', '<=', qEnd));
    }

    let unsubscribeRegister = () => {};
    let totalMilkPurchases = 0;
    let totalReceived = 0;
    let totalExpenses = 0;

    const updateNetBalance = () => {
      setStats(prev => ({
        ...prev,
        totalExpenses,
        netBalance: totalReceived - (totalExpenses + totalMilkPurchases)
      }));
    };

    if (canQuery) {
      unsubscribeRegister = onSnapshot(registerQuery, (snapshot) => {
        let litres = 0;
        let paid = 0;
        let unpaid = 0;
        let milkPurchases = 0;
        const entries: any[] = [];

        snapshot.forEach((doc) => {
          const data = doc.data();
          const qty = Number(data.quantity) || 0;
          const price = Number(data.pricePerUnit) || 0;
          const entryAmount = Number(data.amount) || (qty * price);
          
          litres += qty;
          if (data.status === 'PAID') paid += entryAmount;
          else unpaid += entryAmount;
          
          milkPurchases += entryAmount;
          entries.push({ id: doc.id, ...data });
        });

        totalMilkPurchases = milkPurchases;
        setStats(prev => ({
          ...prev,
          totalLitres: litres,
          totalPaid: paid,
          totalUnpaid: unpaid
        }));
        setAllEntries(entries);
        updateNetBalance();
        setRecentEntries(entries.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 5));
        setLoading(false);
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'daily_register'));
    }

    // Money Received and Expenses
    let moneyQuery = query(collection(db, 'money_received'), where('date', '>=', qStart), where('date', '<=', qEnd));
    let expensesQuery = query(collection(db, 'expenses'), where('date', '>=', qStart), where('date', '<=', qEnd));
    
    if (!isGlobalViewer) {
      if (canQuery) {
        moneyQuery = query(collection(db, 'money_received'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
        expensesQuery = query(collection(db, 'expenses'), where('mccId', 'in', mccIds), where('date', '>=', qStart), where('date', '<=', qEnd));
      }
    } else if (selectedMccId !== 'all') {
      moneyQuery = query(collection(db, 'money_received'), where('mccId', '==', selectedMccId), where('date', '>=', qStart), where('date', '<=', qEnd));
      expensesQuery = query(collection(db, 'expenses'), where('mccId', '==', selectedMccId), where('date', '>=', qStart), where('date', '<=', qEnd));
    }

    let unsubscribeMoney = () => {};
    let unsubscribeExpenses = () => {};

    if (canQuery) {
      unsubscribeMoney = onSnapshot(moneyQuery, (snapshot) => {
        totalReceived = snapshot.docs.reduce((sum, doc) => sum + (Number(doc.data().amountReceived) || 0), 0);
        updateNetBalance();
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'money_received'));

      unsubscribeExpenses = onSnapshot(expensesQuery, (snapshot) => {
        totalExpenses = snapshot.docs.reduce((sum, doc) => sum + (Number(doc.data().total) || 0), 0);
        updateNetBalance();
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'expenses'));
    }

    // Milk Cans Query
    let cansQuery = query(collection(db, 'milk_cans'), where('dateIssued', '>=', qStart), where('dateIssued', '<=', qEnd));
    if (!isGlobalViewer) {
      if (canQuery) {
        cansQuery = query(collection(db, 'milk_cans'), where('mccId', 'in', mccIds), where('dateIssued', '>=', qStart), where('dateIssued', '<=', qEnd));
      }
    } else if (selectedMccId !== 'all') {
      cansQuery = query(collection(db, 'milk_cans'), where('mccId', '==', selectedMccId), where('dateIssued', '>=', qStart), where('dateIssued', '<=', qEnd));
    }

    let unsubscribeCans = () => {};
    if (canQuery) {
      unsubscribeCans = onSnapshot(cansQuery, (snapshot) => {
        let issued = 0;
        let returned = 0;
        snapshot.forEach((doc) => {
          const data = doc.data();
          if (data.status === 'Taken') issued += (Number(data.quantity) || 0);
          else returned += (Number(data.quantity) || 0);
        });
        setMilkCanStats({ issued, returned });
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'milk_cans'));
    }

    // Rejects Query
    let rejectsQuery = query(collection(db, 'rejects'), where('date', '>=', qStart), where('date', '<=', qEnd));
    if (!isGlobalViewer) {
      if (canQuery) {
        const mccNames = mccIds.map(id => mccs.find(m => m.id === id)?.name).filter(Boolean);
        const queryIds = [...mccIds, ...mccNames];
        rejectsQuery = query(collection(db, 'rejects'), where('mccId', 'in', queryIds.slice(0, 10)), where('date', '>=', qStart), where('date', '<=', qEnd));
      }
    } else if (selectedMccId !== 'all') {
      const mccName = mccs.find(m => m.id === selectedMccId)?.name;
      const queryIds = [selectedMccId];
      if (mccName) queryIds.push(mccName);
      rejectsQuery = query(collection(db, 'rejects'), where('mccId', 'in', queryIds), where('date', '>=', qStart), where('date', '<=', qEnd));
    }

    let unsubscribeRejects = () => {};
    if (canQuery) {
      unsubscribeRejects = onSnapshot(rejectsQuery, (snapshot) => {
        let totalLitres = 0;
        snapshot.forEach((doc) => {
          totalLitres += (Number(doc.data().litersRejected) || 0);
        });
        setRejectStats({ totalLitres, count: snapshot.size });
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'rejects'));
    }

    // Daily Collection Closures Query
    let closuresQuery = query(collection(db, 'daily_closures'), where('date', '>=', qStart), where('date', '<=', qEnd));
    if (!isGlobalViewer && canQuery) {
      closuresQuery = query(collection(db, 'daily_closures'), where('mccId', 'in', mccIds.slice(0, 10)), where('date', '>=', qStart), where('date', '<=', qEnd));
    } else if (selectedMccId !== 'all') {
      closuresQuery = query(collection(db, 'daily_closures'), where('mccId', '==', selectedMccId), where('date', '>=', qStart), where('date', '<=', qEnd));
    }

    let unsubscribeClosures = () => {};
    if (canQuery) {
      unsubscribeClosures = onSnapshot(closuresQuery, (snapshot) => {
        setClosures(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'daily_closures'));
    }

    return () => {
      unsubscribeSellers();
      unsubscribeAllTankers();
      unsubscribeTankers();
      unsubscribeRegister();
      unsubscribeMoney();
      unsubscribeExpenses();
      unsubscribeCans();
      unsubscribeRejects();
      unsubscribeClosures();
    };
  }, [profile, selectedMccId, mccs, isGlobalViewer, startDate, endDate]);

  const targetClosureDate = startDate === endDate ? startDate : todayStr;
  const overviewCollectionEnded = useMemo(() => {
    const dayClosures = closures.filter((c) => c.date === targetClosureDate && c.ended === true);
    if (dayClosures.length === 0) return false;
    if (selectedMccId !== 'all') return dayClosures.some((c) => c.mccId === selectedMccId);
    const activeMccs = mccs.filter((m) => !m.status || m.status === 'Active');
    const scopedMccs = isGlobalViewer
      ? (activeMccs.length > 0 ? activeMccs : mccs)
      : mccs.filter((m) => profile?.mccIds?.includes(m.id));
    if (scopedMccs.length === 0) return dayClosures.length > 0;
    return scopedMccs.every((m) => dayClosures.some((c) => c.mccId === m.id));
  }, [closures, targetClosureDate, selectedMccId, mccs, isGlobalViewer, profile?.mccIds]);

  const chartData = useMemo(() => {
    if (allEntries.length === 0) return [];

    // Pre-process entries into a map for faster lookup: [date][mccId]
    const entriesByDateAndMcc = new Map<string, Map<string, number>>();
    allEntries.forEach(e => {
      if (!e.date) return;
      if (!entriesByDateAndMcc.has(e.date)) {
        entriesByDateAndMcc.set(e.date, new Map());
      }
      const mccMap = entriesByDateAndMcc.get(e.date)!;
      const mccKey = e.mccId;
      mccMap.set(mccKey, (mccMap.get(mccKey) || 0) + (Number(e.quantity) || 0));
    });

    const getMccDataForDate = (dateStr: string) => {
      const mccData: Record<string, number> = {};
      const mccMap = entriesByDateAndMcc.get(dateStr);
      let total = 0;

      mccs.forEach(mcc => {
        const val = (mccMap?.get(mcc.id) || 0) + (mccMap?.get(mcc.name) || 0);
        mccData[mcc.name] = Number(val.toFixed(2));
        total += val;
      });
      return { mccData, total: Number(total.toFixed(2)) };
    };

    const rawStart = startDate ? parseTanzaniaDate(startDate) : subDays(getTanzaniaDate(), 6);
    const rawEnd = endDate ? parseTanzaniaDate(endDate) : getTanzaniaDate();
    const safeStart = startOfDay(rawStart <= rawEnd ? rawStart : rawEnd);
    const safeEnd = startOfDay(rawEnd >= rawStart ? rawEnd : rawStart);

    if (timeframe === 'all') {
      const months = eachMonthOfInterval({ start: startOfMonth(safeStart), end: startOfMonth(safeEnd) });
      return months.map((monthStart) => {
        let monthTotal = 0;
        const monthMccData: Record<string, number> = {};
        mccs.forEach((mcc) => {
          monthMccData[mcc.name] = 0;
        });

        allEntries.forEach((e) => {
          if (!e.date) return;
          if (isSameMonth(parseTanzaniaDate(e.date), monthStart)) {
            const qty = Number(e.quantity) || 0;
            monthTotal += qty;
            const mcc = mccs.find((m) => m.id === e.mccId || m.name === e.mccId);
            if (mcc) {
              monthMccData[mcc.name] = Number((monthMccData[mcc.name] + qty).toFixed(2));
            }
          }
        });

        return {
          name: format(monthStart, 'MMM yy'),
          ...monthMccData,
          total: Number(monthTotal.toFixed(2)),
          fullDate: format(monthStart, 'MMMM yyyy'),
        };
      });
    }

    const days = eachDayOfInterval({ start: safeStart, end: safeEnd });
    const chartDays = days.slice(-31);

    return chartDays.map((day) => {
      const dayStr = format(day, 'yyyy-MM-dd');
      const { mccData, total } = getMccDataForDate(dayStr);

      return {
        name: chartDays.length <= 7 ? format(day, 'EEE dd/MM') : format(day, 'dd/MM'),
        ...mccData,
        total,
        fullDate: format(day, 'dd MMM yyyy'),
      };
    });
  }, [allEntries, timeframe, mccs, startDate, endDate]);


  const checkWidgetPerm = (name: string) => {
    if (profile?.role === 'Admin' || profile?.role === 'Super User' || effectiveRole === 'Admin' || effectiveRole === 'Super User') return true;
    
    // Check custom user permissions first
    if (profile?.customPermissions?.dashboard) {
      const hasCustomPerm = profile.customPermissions.dashboard[name];
      if (hasCustomPerm !== undefined) return hasCustomPerm;
    }

    // Check granular role-based permissions if they exist
    if (permissions && effectiveRole && permissions[effectiveRole]) {
      const hasPerm = permissions[effectiveRole].dashboard?.[name];
      if (hasPerm !== undefined) return hasPerm;
    }
    return true; // Default to true if no permission defined
  };

  const statCards = [
    { name: timeframe === 'all' ? 'Total Litres (Lifetime)' : timeframe === 'custom' ? 'Litres (Custom Range)' : `Litres (${timeframe})`, value: `${formatNumber(filteredStatsByTimeframe.litres, 2, false, true)} L`, icon: Milk, color: 'text-green-700', bg: 'bg-green-50 border border-green-200', hide: !checkWidgetPerm('Total Litres') },
    { name: timeframe === 'all' ? 'Total Sent (Lifetime)' : timeframe === 'custom' ? 'Sent (Custom Range)' : `Sent (${timeframe})`, value: `${formatNumber(stats.totalSent, 2, false, true)} L`, icon: Truck, color: 'text-primary', bg: 'bg-primary/10 border border-primary/20', hide: !checkWidgetPerm('Total Sent') },
    { name: timeframe === 'all' ? 'Total Received (Lifetime)' : timeframe === 'custom' ? 'Received (Custom Range)' : `Received (${timeframe})`, value: `${formatNumber(stats.totalReceived, 2, false, true)} L`, icon: CheckCircle2, color: 'text-green-700', bg: 'bg-green-50 border border-green-200', hide: !checkWidgetPerm('Total Received') },
    { 
      name: 'Dispatch Difference', 
      value: `${(stats.totalReceived - stats.totalSent) > 0 ? '+' : ''}${formatNumber(stats.totalReceived - stats.totalSent, 2, false, true)} L`, 
      icon: TrendingUp, 
      color: (stats.totalReceived - stats.totalSent) >= 0 ? 'text-green-700' : 'text-error', 
      bg: (stats.totalReceived - stats.totalSent) >= 0 ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200',
      hide: !checkWidgetPerm('Dispatch Difference')
    },
    { name: timeframe === 'all' ? 'Total Paid (Lifetime)' : timeframe === 'custom' ? 'Paid (Custom Range)' : `Paid (${timeframe})`, value: `TSh ${formatNumber(filteredStatsByTimeframe.paid, 2, true, true)}`, icon: TrendingUp, color: 'text-green-700', bg: 'bg-green-50 border border-green-200', hide: !checkWidgetPerm('Total Paid') },
    { name: timeframe === 'all' ? 'Total Unpaid (Lifetime)' : timeframe === 'custom' ? 'Unpaid (Custom Range)' : `Unpaid (${timeframe})`, value: `TSh ${formatNumber(filteredStatsByTimeframe.unpaid, 2, true, true)}`, icon: AlertCircle, color: filteredStatsByTimeframe.unpaid > 0 ? 'text-amber-700' : 'text-on-surface', bg: filteredStatsByTimeframe.unpaid > 0 ? 'bg-amber-50 border border-amber-200' : 'bg-primary/10 border border-primary/20', hide: !checkWidgetPerm('Total Unpaid') },
    { name: 'Station Expenses', value: `TSh ${formatNumber(stats.totalExpenses, 2, true, true)}`, icon: Receipt, color: 'text-error', bg: 'bg-red-50 border border-red-200', hide: !checkWidgetPerm('Station Expenses') },
    { 
      name: 'Net Balance', 
      value: `TSh ${formatNumber(stats.netBalance, 2, true, true)}`, 
      icon: Wallet, 
      color: stats.netBalance >= 0 ? 'text-green-700' : 'text-error', 
      bg: stats.netBalance >= 0 ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200', 
      hide: !checkWidgetPerm('Net Balance')
    },
    { name: 'Cans Issued', value: (milkCanStats.issued - milkCanStats.returned).toString(), icon: Milk, color: 'text-primary', bg: 'bg-primary/10 border border-primary/20', hide: !checkWidgetPerm('Cans Issued') },
    { name: "Total Rejects", value: `${formatNumber(rejectStats.totalLitres, 2, false, true)} L`, icon: AlertCircle, color: 'text-error', bg: 'bg-red-50 border border-red-200', hide: !checkWidgetPerm('Today\'s Rejects') },
    { name: 'Active Sellers', value: stats.uniqueSellers, icon: Users, color: 'text-primary', bg: 'bg-primary/10 border border-primary/20', hide: !checkWidgetPerm('Active Sellers') },
  ];

  return (
    <div className={cn("space-y-8", loading && "opacity-60")}>
      {loading && allEntries.length === 0 && (
        <div className="flex justify-center p-20">
          <LiquidPillLoader size="lg" label="Loading dashboard overview..." />
        </div>
      )}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-on-surface">Dashboard Overview</h1>
          <p className="text-on-surface-variant font-medium text-sm">{globalSettings?.systemName || 'Real-time performance metrics for Jambo MCC'}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2.5 w-full xl:w-auto">
          {isGlobalViewer && (
            <select 
              value={selectedMccId} 
              onChange={e => setSelectedMccId(e.target.value)}
              className="w-full sm:w-auto bg-white border border-neutral-200 rounded-lg px-4 py-2 text-sm font-bold shadow-sm focus:ring-2 focus:ring-primary/20 outline-none h-10 sm:h-11"
            >
              <option value="all">All MCCs</option>
              {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
            </select>
          )}
          
          <div className="flex flex-wrap items-center bg-white border border-neutral-200 p-1 rounded-lg w-full sm:w-auto gap-0.5 shadow-sm">
            {(['daily', 'weekly', 'monthly', 'all', 'custom'] as const).map((t) => (
              <button
                key={t}
                onClick={() => {
                  setTimeframe(t);
                  if (t === 'all') {
                    setStartDate(getSystemStartDate());
                    setEndDate(getTanzaniaTodayStr());
                  } else if (t === 'daily') {
                    setStartDate(getTanzaniaTodayStr());
                    setEndDate(getTanzaniaTodayStr());
                  } else if (t === 'weekly') {
                    setStartDate(format(startOfWeek(getTanzaniaDate(), { weekStartsOn: 1 }), 'yyyy-MM-dd'));
                    setEndDate(getTanzaniaTodayStr());
                  } else if (t === 'monthly') {
                    setStartDate(format(startOfMonth(getTanzaniaDate()), 'yyyy-MM-dd'));
                    setEndDate(getTanzaniaTodayStr());
                  }
                }}
                className={cn(
                  "px-3 py-1.5 text-xs font-bold rounded-md transition-all capitalize cursor-pointer",
                  timeframe === t ? "bg-primary text-white shadow-sm" : "text-on-surface-variant hover:text-primary hover:bg-neutral-50"
                )}
              >
                {t === 'all' ? 'All Time' : t}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white p-1.5 sm:p-1 rounded-lg border border-neutral-200 shadow-sm w-full sm:w-auto">
            <DateInput 
              value={startDate} 
              onChange={handleStartDateChange}
              max={endDate || undefined}
              label="From"
              className="flex-1 min-w-[144px] sm:flex-none"
            />
            <div className="hidden sm:block w-px h-8 bg-neutral-200 self-end mb-1"></div>
            <DateInput 
              value={endDate} 
              onChange={handleEndDateChange}
              min={startDate || undefined}
              label="To"
              className="flex-1 min-w-[144px] sm:flex-none"
            />
          </div>
        </div>
      </div>

      {/* Summary Section */}
      <div className="bg-white p-5 sm:p-6 rounded-xl sm:rounded-2xl border border-neutral-200 border-t-4 border-t-primary shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5 pb-4 border-b border-neutral-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-primary/10 border border-primary/20 rounded-xl text-primary shrink-0">
              <Calendar size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold tracking-tight text-on-surface">
                {timeframe === 'daily' ? 'Daily Sales Overview' : 
                 timeframe === 'weekly' ? 'Weekly Sales Overview' : 
                 timeframe === 'monthly' ? 'Monthly Sales Overview' : 
                 timeframe === 'custom' ? 'Custom Period Overview' : 'All-Time Sales Overview'}
              </h3>
              <p className="text-xs text-on-surface-variant">
                {timeframe === 'daily' ? `Today's collection summary (${safeFormat(todayStr)})` : 
                 timeframe === 'custom' ? `Performance from ${safeFormat(startDate) || '?'} to ${safeFormat(endDate) || '?'}` :
                 `Performance summary for ${timeframe}`}
              </p>
            </div>
          </div>

        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-semibold text-on-surface-variant leading-none">Total Liters</span>
              {overviewCollectionEnded && (
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700" title="Verified Collection Ended">
                  <BadgeCheck size={14} aria-label="Collection ended and verified" />
                </span>
              )}
            </div>
            <span className="text-2xl sm:text-3xl font-black text-primary tracking-tight break-words tabular-nums">{formatNumber(filteredStatsByTimeframe.litres, 2, false, true)} L</span>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-semibold text-on-surface-variant leading-none mb-2">Amount Paid</span>
            <span className="text-2xl sm:text-3xl font-black text-green-700 tracking-tight break-words tabular-nums">TSh {formatNumber(filteredStatsByTimeframe.paid, 2, true, true)}</span>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-semibold text-on-surface-variant leading-none mb-2">Amount Unpaid</span>
            <span className="text-2xl sm:text-3xl font-black text-amber-700 tracking-tight break-words tabular-nums">TSh {formatNumber(filteredStatsByTimeframe.unpaid, 2, true, true)}</span>
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {statCards.filter(stat => !stat.hide).map((stat) => (
          <div key={stat.name} className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm hover:border-primary/40 transition-colors min-w-0">
            <div className="flex items-center justify-between mb-3">
              <div className={cn("p-2.5 rounded-lg", stat.bg)}>
                <stat.icon className={stat.color} size={18} />
              </div>
            </div>
            <p className="text-xs font-semibold text-on-surface-variant leading-snug mb-1">{stat.name}</p>
            <p className={cn("text-lg sm:text-xl font-black tracking-tight break-words tabular-nums", stat.color)}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Performance Chart */}
      {checkWidgetPerm('MCC Performance') && (
        <div className="bg-white p-4 sm:p-6 rounded-xl sm:rounded-2xl border border-neutral-200 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-primary/10 border border-primary/20 rounded-xl text-primary shrink-0">
                <BarChart3 size={20} />
              </div>
              <div>
                <h3 className="text-lg font-bold tracking-tight text-on-surface">MCC Performance</h3>
                <p className="text-xs font-medium text-on-surface-variant">Milk collection trends across the network</p>
              </div>
            </div>
          </div>

          <div className="h-[260px] sm:h-[320px] min-h-[260px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
              <AreaChart data={chartData} margin={{ top: 12, right: 16, left: 8, bottom: 16 }}>
                <defs>
                  {mccs.map((mcc, index) => (
                    <linearGradient key={mcc.id} id={`color-${mcc.id}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={MCC_COLORS[index % MCC_COLORS.length]} stopOpacity={0.14}/>
                      <stop offset="95%" stopColor={MCC_COLORS[index % MCC_COLORS.length]} stopOpacity={0}/>
                    </linearGradient>
                  ))}
                  <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#C0171A" stopOpacity={0.16}/>
                    <stop offset="95%" stopColor="#C0171A" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(192,23,26,0.12)" />
                <XAxis 
                  dataKey="name" 
                  axisLine={false} 
                  tickLine={false}
                  minTickGap={16}
                  tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                  dy={10}
                />
                <YAxis 
                  axisLine={false} 
                  tickLine={false}
                  width={56}
                  tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                  tickFormatter={(value) => value >= 1000 ? `${(value / 1000).toFixed(1)}k L` : `${value} L`}
                />
                <Tooltip 
                  contentStyle={{ 
                    backgroundColor: '#FFFFFF', 
                    borderRadius: '12px', 
                    border: '1px solid rgba(192,23,26,0.2)',
                    boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                    fontSize: '12px',
                    padding: '8px 12px'
                  }}
                  formatter={(value: any, name: string) => [`${formatNumber(value, 2)} Liters`, name]}
                  labelFormatter={(label, payload) => {
                    const data = payload[0]?.payload;
                    return data?.fullDate || label;
                  }}
                  cursor={{ stroke: '#C0171A', strokeWidth: 1, strokeDasharray: '4 4' }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '12px' }} />
                {selectedMccId === 'all' ? (
                  mccs.map((mcc, index) => (
                    <Area 
                      key={mcc.id}
                      type="monotone" 
                      dataKey={mcc.name} 
                      stroke={MCC_COLORS[index % MCC_COLORS.length]} 
                      strokeWidth={2}
                      fillOpacity={1} 
                      fill={`url(#color-${mcc.id})`} 
                      stackId="1"
                      animationDuration={400}
                    />
                  ))
                ) : (
                  <Area 
                    type="monotone" 
                    dataKey={mccs.find(m => m.id === selectedMccId)?.name || 'litres'} 
                    stroke="#C0171A" 
                    strokeWidth={3}
                    fillOpacity={1} 
                    fill="url(#colorTotal)" 
                    animationDuration={400}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Activity */}
        {checkWidgetPerm('Recent Milk Intake') && (
          <div className="lg:col-span-2 bg-white rounded-xl sm:rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-2">
              <h3 className="font-bold text-base sm:text-lg tracking-tight text-on-surface">Recent Milk Intake</h3>
              <button 
                onClick={() => navigate(`/daily-register?mccId=${selectedMccId}`)}
                className="text-xs font-semibold text-primary hover:underline bg-neutral-100 px-3 py-1.5 rounded-lg shrink-0 cursor-pointer"
              >
                View All
              </button>
            </div>
            <div className="overflow-x-auto max-h-[400px] overflow-y-auto custom-scrollbar-light">
              <table className="w-full text-left min-w-[540px]">
                <thead className="bg-neutral-50 border-b border-neutral-200 text-xs uppercase tracking-wider text-neutral-700 font-bold">
                  <tr>
                    <th className="px-4 sm:px-6 py-3">Date</th>
                    <th className="px-4 sm:px-6 py-3">Seller Name</th>
                    <th className="px-4 sm:px-6 py-3 text-right">Quantity</th>
                    <th className="px-4 sm:px-6 py-3 text-right">Amount</th>
                    <th className="px-4 sm:px-6 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/80">
                  {recentEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-neutral-50 transition-colors">
                      <td className="px-4 sm:px-6 py-3.5 text-xs font-medium tabular-nums">{safeFormat(entry.date, 'dd/MM/yyyy')}</td>
                      <td className="px-4 sm:px-6 py-3.5 text-sm font-bold">
                        {entry.manualSellerName || sellers.find(s => s.id === entry.sellerId)?.name || entry.sellerId || 'Unknown'}
                      </td>
                      <td className="px-4 sm:px-6 py-3.5 text-sm font-semibold text-right tabular-nums">{formatNumber(entry.quantity, 2, false, true)} {entry.unit}</td>
                      <td className="px-4 sm:px-6 py-3.5 text-sm font-bold text-primary text-right tabular-nums">TSh {formatNumber(entry.quantity * entry.pricePerUnit, 2, true, true)}</td>
                      <td className="px-4 sm:px-6 py-3.5">
                        <span className={cn(
                          "px-2.5 py-1 rounded-md text-[11px] font-bold uppercase",
                          entry.status === 'PAID' ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                        )}>
                          {entry.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {recentEntries.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 sm:px-6 py-12 text-center text-on-surface-variant font-medium">No recent entries found</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* MCC Status */}
        {checkWidgetPerm('MCC Network Status') && (
          <div className="bg-white rounded-xl sm:rounded-2xl border border-neutral-200 shadow-sm p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-neutral-200">
              <h3 className="font-bold text-base sm:text-lg tracking-tight text-on-surface">Recent Tanker Movements</h3>
              <button 
                onClick={() => navigate('/factory-intake')}
                className="text-xs font-semibold text-primary hover:underline bg-neutral-100 px-3 py-1 rounded-lg cursor-pointer"
              >
                Dispatches
              </button>
            </div>
            <div className="divide-y divide-primary/10 max-h-[340px] overflow-y-auto pr-1 custom-scrollbar-light">
              {recentTankers.map((tanker) => (
                <div key={tanker.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                       <Truck size={15} className="text-primary shrink-0" />
                       <span className="text-sm font-bold">{tanker.truckReg}</span>
                    </div>
                    <span className={cn(
                      "text-[11px] font-bold uppercase px-2 py-0.5 rounded-md",
                      tanker.factoryStatus === 'Received' ? "bg-green-100 text-green-700" : "bg-primary text-white"
                    )}>
                      {tanker.factoryStatus || 'In Transit'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-on-surface font-semibold">
                    <span>{mccs.find(m => m.id === tanker.mccId)?.name || 'Unknown MCC'}</span>
                    <span className="font-bold text-primary tabular-nums">{formatNumber(tanker.litresLoaded, 2, false, true)} L</span>
                  </div>
                  <div className="flex justify-between items-center text-[11px] font-medium text-on-surface-variant tabular-nums">
                    <span>Sent: {safeFormat(tanker.date)}</span>
                    {tanker.receivedAt && (
                      <span className="text-green-700 font-semibold">Rec: {safeFormat(tanker.receivedAt)}</span>
                    )}
                  </div>
                </div>
              ))}
              {recentTankers.length === 0 && (
                <div className="text-center py-10 text-on-surface-variant text-sm font-medium">No recent movements</div>
              )}
            </div>
            
            <div className="mt-6 pt-5 border-t border-primary/15">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-base tracking-tight text-on-surface">MCC Network Status</h3>
                <span className="text-xs font-semibold text-on-surface-variant tabular-nums">{mccs.length} Total</span>
              </div>
              <div className="divide-y divide-primary/10 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar-light">
                {mccs.map((mcc) => (
                  <div key={mcc.id} className="flex items-center justify-between py-2.5">
                    <span className="text-sm font-semibold text-on-surface">{mcc.name}</span>
                    <span className={cn(
                      "text-[11px] font-bold uppercase px-2 py-0.5 rounded-md",
                      mcc.status === 'Active' ? 'bg-green-100 text-green-700' : 
                      mcc.status === 'Closed' ? 'bg-red-100 text-red-700' :
                      mcc.status === 'Coming Soon' ? 'bg-amber-100 text-amber-700' : 'bg-primary/10 text-primary'
                    )}>{mcc.status}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
