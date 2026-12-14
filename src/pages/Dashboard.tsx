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
  BadgeCheck,
  ShieldCheck,
  Droplets,
  Thermometer,
  Activity,
  Beaker
} from 'lucide-react';
import { cn, formatNumber } from '../lib/utils';
import { format, startOfDay, subDays, startOfWeek, startOfMonth, eachDayOfInterval, eachMonthOfInterval, isSameMonth } from 'date-fns';
import { safeFormat, getTanzaniaTodayStr, getTanzaniaDate, getSystemStartDate, parseTanzaniaDate } from '../lib/dateUtils';
import { DateRangeInput } from '../components/DateInput';
import { LiquidPillLoader } from '../components/LiquidPillLoader';
import { 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area,
  ComposedChart,
  Line,
  BarChart,
  Bar,
  ReferenceLine,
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
  const [rangeTankers, setRangeTankers] = useState<any[]>([]);
  const [todayTankers, setTodayTankers] = useState<any[]>([]);
  const [qaScope, setQaScope] = useState<'today' | 'range'>('today');
  const [qaChartMode, setQaChartMode] = useState<'fat_temp' | 'lab' | 'volume'>('fat_temp');
  const [showFatSeries, setShowFatSeries] = useState(true);
  const [showTempSeries, setShowTempSeries] = useState(true);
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
      const list: any[] = [];
      snapshot.forEach(doc => {
        const data = doc.data();
        list.push({ id: doc.id, ...data });
        sent += (Number(data.litresLoaded) || 0);
        if (data.factoryStatus === 'Received') {
          received += (Number(data.qtyReceived) || 0);
        }
      });
      setRangeTankers(list);
      setStats(prev => ({
        ...prev,
        totalSent: sent,
        totalReceived: received
      }));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));

    let todayTankersQuery = query(collection(db, 'truck_qa'), where('date', '==', todayStr));
    if (!isGlobalViewer) {
      if (canQuery) {
        todayTankersQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', queryIds.slice(0, 10)), where('date', '==', todayStr));
      }
    } else if (selectedMccId !== 'all') {
      const mccName = mccs.find(m => m.id === selectedMccId)?.name;
      const qIds = [selectedMccId];
      if (mccName) qIds.push(mccName);
      todayTankersQuery = query(collection(db, 'truck_qa'), where('mccId', 'in', qIds), where('date', '==', todayStr));
    }

    let unsubscribeTodayTankers = () => {};
    if (canQuery) {
      unsubscribeTodayTankers = onSnapshot(todayTankersQuery, (snapshot) => {
        setTodayTankers(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      }, (error) => handleFirestoreError(error, OperationType.LIST, 'truck_qa'));
    } else {
      setTodayTankers([]);
    }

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
      unsubscribeTodayTankers();
      unsubscribeTankers();
      unsubscribeRegister();
      unsubscribeMoney();
      unsubscribeExpenses();
      unsubscribeCans();
      unsubscribeRejects();
      unsubscribeClosures();
    };
  }, [profile, selectedMccId, mccs, isGlobalViewer, startDate, endDate, todayStr]);

  const qaSummary = useMemo(() => {
    const scopeRecords = qaScope === 'today' ? todayTankers : rangeTankers;

    let passedCount = 0;
    let rejectedCount = 0;
    let totalLitres = 0;
    let passedLitres = 0;
    const fatValues: number[] = [];
    const tempValues: number[] = [];
    const phValues: number[] = [];

    for (const rec of scopeRecords) {
      const litres = Number(rec.litresLoaded || 0);
      totalLitres += litres;

      const tempVal = Number(rec.tempAtLoading);
      if (Number.isFinite(tempVal)) tempValues.push(tempVal);

      const phVal = Number(String(rec.ph ?? '').replace(',', '.'));
      if (Number.isFinite(phVal) && phVal > 0) phValues.push(phVal);

      const fatVal = Number(String(rec.fatPercentage ?? '').replace(',', '.'));
      if (rec.fatPercentage !== null && rec.fatPercentage !== undefined && rec.fatPercentage !== '' && Number.isFinite(fatVal) && fatVal > 0) {
        fatValues.push(fatVal);
      }

      const isTempFail = (rec.tempAtLoading || 0) > 6;
      const isPhFail = isNaN(phVal) || phVal < 6.6 || phVal > 6.8;
      const isAlcoholFail = rec.alcoholTest === 'Fail';
      const isAntibioticFail = rec.antibiotic === 'Positive';
      const isLabFail = isTempFail || isPhFail || isAlcoholFail || isAntibioticFail;

      const isRejected =
        rec.factoryStatus === 'Rejected' ||
        (rec.factoryStatus !== 'Received' && isLabFail);

      if (isRejected) {
        rejectedCount += 1;
      } else {
        passedCount += 1;
        passedLitres += litres;
      }
    }

    const totalCount = scopeRecords.length;
    const acceptanceRate = totalCount > 0 ? (passedCount / totalCount) * 100 : null;
    const volumeAcceptanceRate = totalLitres > 0 ? (passedLitres / totalLitres) * 100 : null;
    const avgFat = fatValues.length > 0 ? fatValues.reduce((sum, v) => sum + v, 0) / fatValues.length : null;
    const avgTemp = tempValues.length > 0 ? tempValues.reduce((sum, v) => sum + v, 0) / tempValues.length : null;
    const avgPh = phValues.length > 0 ? phValues.reduce((sum, v) => sum + v, 0) / phValues.length : null;

    return {
      totalCount,
      passedCount,
      rejectedCount,
      totalLitres,
      passedLitres,
      acceptanceRate,
      volumeAcceptanceRate,
      avgFat,
      fatCount: fatValues.length,
      avgTemp,
      avgPh,
    };
  }, [todayTankers, rangeTankers, qaScope]);

  const qaAnalytics = useMemo(() => {
    const scopeRecords = qaScope === 'today' ? todayTankers : rangeTankers;

    const parseNumeric = (val: any) => {
      if (val === null || val === undefined || val === '') return null;
      const num = Number(String(val).replace(',', '.'));
      return Number.isFinite(num) ? num : null;
    };

    const resolveMccLabel = (rawMccId: string) => {
      const matched = mccs.find((m) => m.id === rawMccId || m.name === rawMccId);
      return matched?.name || rawMccId || 'Unassigned';
    };

    const evalRecord = (rec: any) => {
      const tempVal = parseNumeric(rec.tempAtLoading);
      const phRaw = parseNumeric(rec.ph);
      const phVal = phRaw !== null && phRaw > 0 ? phRaw : null;
      const fatRaw = parseNumeric(rec.fatPercentage);
      const fatVal = fatRaw !== null && fatRaw > 0 ? fatRaw : null;

      const isTempFail = (rec.tempAtLoading || 0) > 6;
      const isPhFail = phVal === null || phVal < 6.6 || phVal > 6.8;
      const isAlcoholFail = rec.alcoholTest === 'Fail';
      const isAntibioticFail = rec.antibiotic === 'Positive';
      const isLabFail = isTempFail || isPhFail || isAlcoholFail || isAntibioticFail;
      const isRejected = rec.factoryStatus === 'Rejected' || (rec.factoryStatus !== 'Received' && isLabFail);

      return {
        tempVal,
        phVal,
        fatVal,
        isTempPass: tempVal !== null && tempVal <= 6,
        isPhPass: phVal !== null && phVal >= 6.6 && phVal <= 6.8,
        isFatPass: fatVal !== null && fatVal >= 3.2,
        isRichFat: fatVal !== null && fatVal >= 3.5,
        isAlcoholPass: rec.alcoholTest === 'Pass',
        hasAlcohol: Boolean(rec.alcoholTest),
        isAntibioticPass: rec.antibiotic === 'Negative',
        hasAntibiotic: Boolean(rec.antibiotic),
        isRejected,
        litres: Number(rec.litresLoaded || 0),
      };
    };

    let tempTested = 0;
    let tempPassed = 0;
    let phTested = 0;
    let phPassed = 0;
    let fatTested = 0;
    let fatPassed = 0;
    let richFatCount = 0;
    let minFat: number | null = null;
    let maxFat: number | null = null;
    let minTemp: number | null = null;
    let maxTemp: number | null = null;
    let alcoholTested = 0;
    let alcoholPassed = 0;
    let antibioticTested = 0;
    let antibioticPassed = 0;

    const mccMap = new Map<
      string,
      { name: string; total: number; passed: number; fatSum: number; fatCount: number; litres: number }
    >();

    for (const rec of scopeRecords) {
      const ev = evalRecord(rec);

      if (ev.tempVal !== null) {
        tempTested += 1;
        if (ev.isTempPass) tempPassed += 1;
        if (minTemp === null || ev.tempVal < minTemp) minTemp = ev.tempVal;
        if (maxTemp === null || ev.tempVal > maxTemp) maxTemp = ev.tempVal;
      }
      if (ev.phVal !== null) {
        phTested += 1;
        if (ev.isPhPass) phPassed += 1;
      }
      if (ev.fatVal !== null) {
        fatTested += 1;
        if (ev.isFatPass) fatPassed += 1;
        if (ev.isRichFat) richFatCount += 1;
        if (minFat === null || ev.fatVal < minFat) minFat = ev.fatVal;
        if (maxFat === null || ev.fatVal > maxFat) maxFat = ev.fatVal;
      }
      if (ev.hasAlcohol) {
        alcoholTested += 1;
        if (ev.isAlcoholPass) alcoholPassed += 1;
      }
      if (ev.hasAntibiotic) {
        antibioticTested += 1;
        if (ev.isAntibioticPass) antibioticPassed += 1;
      }

      const mccName = resolveMccLabel(String(rec.mccId || ''));
      const entry = mccMap.get(mccName) || {
        name: mccName,
        total: 0,
        passed: 0,
        fatSum: 0,
        fatCount: 0,
        litres: 0,
      };
      entry.total += 1;
      if (!ev.isRejected) entry.passed += 1;
      if (ev.fatVal !== null) {
        entry.fatSum += ev.fatVal;
        entry.fatCount += 1;
      }
      entry.litres += ev.litres;
      mccMap.set(mccName, entry);
    }

    const compliance = [
      {
        key: 'temp',
        label: 'Temperature',
        target: '≤ 6.0°C',
        passed: tempPassed,
        tested: tempTested,
        rate: tempTested > 0 ? (tempPassed / tempTested) * 100 : null,
      },
      {
        key: 'ph',
        label: 'Acidity (pH)',
        target: '6.6–6.8',
        passed: phPassed,
        tested: phTested,
        rate: phTested > 0 ? (phPassed / phTested) * 100 : null,
      },
      {
        key: 'fat',
        label: 'Butterfat Content',
        target: '≥ 3.2%',
        passed: fatPassed,
        tested: fatTested,
        rate: fatTested > 0 ? (fatPassed / fatTested) * 100 : null,
      },
      {
        key: 'alcohol',
        label: 'Alcohol Test',
        target: 'Pass',
        passed: alcoholPassed,
        tested: alcoholTested,
        rate: alcoholTested > 0 ? (alcoholPassed / alcoholTested) * 100 : null,
      },
      {
        key: 'antibiotic',
        label: 'Antibiotic Screen',
        target: 'Negative',
        passed: antibioticPassed,
        tested: antibioticTested,
        rate: antibioticTested > 0 ? (antibioticPassed / antibioticTested) * 100 : null,
      },
    ];

    const mccBreakdown = Array.from(mccMap.values())
      .map((item) => ({
        name: item.name,
        total: item.total,
        passed: item.passed,
        acceptanceRate: item.total > 0 ? (item.passed / item.total) * 100 : 0,
        avgFat: item.fatCount > 0 ? item.fatSum / item.fatCount : null,
        litres: item.litres,
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

    // Build Trend Series:
    // If Today is selected and has >= 2 tankers, plot individual tanker dispatches for today.
    // Otherwise use rangeTankers so the trend chart has meaningful multi-day context.
    const useTodayTankers = qaScope === 'today' && todayTankers.length >= 2;
    const trendRecords = useTodayTankers ? todayTankers : rangeTankers;
    const isSingleDayRange = useTodayTankers || startDate === endDate;

    let trendData: Array<{
      name: string;
      fullDate: string;
      avgFat: number | null;
      avgTemp: number | null;
      avgPh: number | null;
      clearedLitres: number;
      flaggedLitres: number;
      tankerCount: number;
    }> = [];

    if (trendRecords.length > 0) {
      if (isSingleDayRange) {
        trendData = [...trendRecords]
          .sort((a, b) => String(a.timeDispatched || a.createdAt || '').localeCompare(String(b.timeDispatched || b.createdAt || '')))
          .map((rec, idx) => {
            const ev = evalRecord(rec);
            const label = rec.truckReg ? String(rec.truckReg) : `Tanker ${idx + 1}`;
            const mccName = resolveMccLabel(String(rec.mccId || ''));
            return {
              name: label,
              fullDate: `${label} · ${mccName} (${safeFormat(rec.date, 'dd/MM/yyyy')})`,
              avgFat: ev.fatVal !== null ? Number(ev.fatVal.toFixed(2)) : null,
              avgTemp: ev.tempVal !== null ? Number(ev.tempVal.toFixed(1)) : null,
              avgPh: ev.phVal !== null ? Number(ev.phVal.toFixed(2)) : null,
              clearedLitres: ev.isRejected ? 0 : Math.round(ev.litres),
              flaggedLitres: ev.isRejected ? Math.round(ev.litres) : 0,
              tankerCount: 1,
            };
          });
      } else {
        const rawStart = startDate ? parseTanzaniaDate(startDate) : subDays(getTanzaniaDate(), 6);
        const rawEnd = endDate ? parseTanzaniaDate(endDate) : getTanzaniaDate();
        const safeStart = startOfDay(rawStart <= rawEnd ? rawStart : rawEnd);
        const safeEnd = startOfDay(rawEnd >= rawStart ? rawEnd : rawStart);
        const allDays = eachDayOfInterval({ start: safeStart, end: safeEnd });
        const useMonthlyBuckets = timeframe === 'all' || allDays.length > 45;

        if (useMonthlyBuckets) {
          const months = eachMonthOfInterval({ start: startOfMonth(safeStart), end: startOfMonth(safeEnd) });
          trendData = months.map((monthStart) => {
            const bucket = trendRecords.filter((rec) => rec.date && isSameMonth(parseTanzaniaDate(rec.date), monthStart));
            let fatSum = 0;
            let fatN = 0;
            let tempSum = 0;
            let tempN = 0;
            let phSum = 0;
            let phN = 0;
            let clearedLitres = 0;
            let flaggedLitres = 0;

            bucket.forEach((rec) => {
              const ev = evalRecord(rec);
              if (ev.fatVal !== null) {
                fatSum += ev.fatVal;
                fatN += 1;
              }
              if (ev.tempVal !== null) {
                tempSum += ev.tempVal;
                tempN += 1;
              }
              if (ev.phVal !== null) {
                phSum += ev.phVal;
                phN += 1;
              }
              if (ev.isRejected) flaggedLitres += ev.litres;
              else clearedLitres += ev.litres;
            });

            return {
              name: format(monthStart, 'MMM yy'),
              fullDate: format(monthStart, 'MMMM yyyy'),
              avgFat: fatN > 0 ? Number((fatSum / fatN).toFixed(2)) : null,
              avgTemp: tempN > 0 ? Number((tempSum / tempN).toFixed(1)) : null,
              avgPh: phN > 0 ? Number((phSum / phN).toFixed(2)) : null,
              clearedLitres: Math.round(clearedLitres),
              flaggedLitres: Math.round(flaggedLitres),
              tankerCount: bucket.length,
            };
          });
        } else {
          const chartDays = allDays.slice(-31);
          const byDate = new Map<string, any[]>();
          trendRecords.forEach((rec) => {
            if (!rec.date) return;
            const list = byDate.get(rec.date) || [];
            list.push(rec);
            byDate.set(rec.date, list);
          });

          trendData = chartDays.map((day) => {
            const dayStr = format(day, 'yyyy-MM-dd');
            const bucket = byDate.get(dayStr) || [];
            let fatSum = 0;
            let fatN = 0;
            let tempSum = 0;
            let tempN = 0;
            let phSum = 0;
            let phN = 0;
            let clearedLitres = 0;
            let flaggedLitres = 0;

            bucket.forEach((rec) => {
              const ev = evalRecord(rec);
              if (ev.fatVal !== null) {
                fatSum += ev.fatVal;
                fatN += 1;
              }
              if (ev.tempVal !== null) {
                tempSum += ev.tempVal;
                tempN += 1;
              }
              if (ev.phVal !== null) {
                phSum += ev.phVal;
                phN += 1;
              }
              if (ev.isRejected) flaggedLitres += ev.litres;
              else clearedLitres += ev.litres;
            });

            return {
              name: chartDays.length <= 7 ? format(day, 'EEE dd/MM') : format(day, 'dd/MM'),
              fullDate: format(day, 'dd MMM yyyy'),
              avgFat: fatN > 0 ? Number((fatSum / fatN).toFixed(2)) : null,
              avgTemp: tempN > 0 ? Number((tempSum / tempN).toFixed(1)) : null,
              avgPh: phN > 0 ? Number((phSum / phN).toFixed(2)) : null,
              clearedLitres: Math.round(clearedLitres),
              flaggedLitres: Math.round(flaggedLitres),
              tankerCount: bucket.length,
            };
          });
        }
      }
    }

    const hasAnyFatPoints = trendData.some((d) => d.avgFat !== null);
    const hasAnyTempPoints = trendData.some((d) => d.avgTemp !== null);
    const hasAnyFatOrTempPoints = hasAnyFatPoints || hasAnyTempPoints;
    const trendLabel = useTodayTankers
      ? 'Today dispatches (per tanker)'
      : qaScope === 'today' && rangeTankers.length > 0
      ? `Selected range trend (${rangeTankers.length} dispatches)`
      : isSingleDayRange
      ? `Dispatches on ${safeFormat(startDate, 'dd/MM/yyyy')}`
      : `${safeFormat(startDate, 'dd/MM/yyyy')} → ${safeFormat(endDate, 'dd/MM/yyyy')}`;

    return {
      compliance,
      mccBreakdown,
      trendData,
      hasAnyFatPoints,
      hasAnyTempPoints,
      hasAnyFatOrTempPoints,
      trendLabel,
      minFat,
      maxFat,
      minTemp,
      maxTemp,
      richFatCount,
      fatTested,
      scopeCount: scopeRecords.length,
    };
  }, [todayTankers, rangeTankers, qaScope, mccs, startDate, endDate, timeframe]);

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
    <div className={cn("space-y-6", loading && "opacity-60")}>
      {loading && allEntries.length === 0 && (
        <div className="flex justify-center p-20">
          <LiquidPillLoader size="lg" label="Loading dashboard overview..." />
        </div>
      )}
      <div className="neu-surface p-3 sm:p-3.5 rounded-xl border border-neutral-200/80 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {isGlobalViewer && (
            <select 
              value={selectedMccId} 
              onChange={e => setSelectedMccId(e.target.value)}
              className="w-full sm:w-auto bg-white border border-neutral-200 rounded-lg px-3 text-xs font-bold focus:ring-2 focus:ring-primary/20 outline-none h-10 sm:h-9"
            >
              <option value="all">All MCCs</option>
              {mccs.map(mcc => <option key={mcc.id} value={mcc.id}>{mcc.name}</option>)}
            </select>
          )}
          
          <div className="flex flex-wrap items-center neu-inset border border-neutral-200/80 p-0.5 rounded-lg w-full sm:w-auto gap-0.5 min-h-[40px] sm:min-h-[36px]">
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
                  "px-2.5 py-1.5 sm:py-1 text-xs font-bold rounded-md transition-all capitalize cursor-pointer",
                  timeframe === t ? "bg-primary text-white shadow-sm" : "text-on-surface-variant hover:text-primary hover:bg-white/80"
                )}
              >
                {t === 'all' ? 'All Time' : t}
              </button>
            ))}
          </div>

          <DateRangeInput
            startDate={startDate}
            endDate={endDate}
            onStartChange={handleStartDateChange}
            onEndChange={handleEndDateChange}
          />
        </div>
      </div>

      {/* Summary Section */}
      <div className="neu-surface p-5 sm:p-6 rounded-xl sm:rounded-2xl border border-neutral-200/80 border-t-4 border-t-primary">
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
          <div key={stat.name} className="neu-card p-5 rounded-xl border border-neutral-200/80 hover:border-primary/40 hover:-translate-y-0.5 transition-all min-w-0">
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

      {/* Daily Quality Assurance Summary Widget (moved from Truck & QA) */}
      {checkWidgetPerm('Daily QA Summary') && (
        <section
          aria-label="Daily Quality Assurance Summary"
          className="neu-surface rounded-2xl border border-primary/15 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/20 text-primary neu-icon-tile shrink-0">
                <ShieldCheck size={20} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-lg font-black tracking-tight text-on-surface">
                    Daily Quality Assurance Summary
                  </h2>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-neutral-100 text-on-surface-variant border border-neutral-200 tabular-nums">
                    {qaScope === 'today'
                      ? safeFormat(todayStr, 'dd MMM yyyy')
                      : `${safeFormat(startDate, 'dd MMM')} – ${safeFormat(endDate, 'dd MMM yyyy')}`}
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant font-medium">
                  {selectedMccId === 'all'
                    ? 'All MCC Stations'
                    : mccs.find(m => m.id === selectedMccId)?.name || 'Selected MCC'}{' '}
                  · Acceptance rates, butterfat averages &amp; lab checks
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <div
                role="tablist"
                aria-label="QA summary timeframe"
                className="neu-inset inline-flex items-center p-1 rounded-xl border border-neutral-200/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={qaScope === 'today'}
                  onClick={() => setQaScope('today')}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                    qaScope === 'today'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-on-surface-variant hover:text-on-surface'
                  )}
                >
                  Today
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={qaScope === 'range'}
                  onClick={() => setQaScope('range')}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                    qaScope === 'range'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-on-surface-variant hover:text-on-surface'
                  )}
                >
                  Selected Range ({rangeTankers.length})
                </button>
              </div>
              <Link
                to="/truck-qa"
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-primary hover:bg-primary/10 transition-colors whitespace-nowrap"
              >
                Open Truck &amp; QA →
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            {/* Acceptance Rate Card */}
            <div className="neu-card rounded-xl border border-neutral-200/90 p-4 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-on-surface-variant">Acceptance Rate</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold',
                    qaSummary.acceptanceRate === null
                      ? 'bg-neutral-100 text-neutral-600'
                      : qaSummary.acceptanceRate >= 95
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : qaSummary.acceptanceRate >= 85
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-red-50 text-error border border-red-200'
                  )}
                >
                  {qaSummary.acceptanceRate === null ? (
                    'No Tankers'
                  ) : qaSummary.acceptanceRate >= 95 ? (
                    <>
                      <CheckCircle2 size={11} /> Optimal
                    </>
                  ) : qaSummary.acceptanceRate >= 85 ? (
                    <>
                      <AlertCircle size={11} /> Watch
                    </>
                  ) : (
                    <>
                      <AlertCircle size={11} /> Low Pass
                    </>
                  )}
                </span>
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums">
                  {qaSummary.acceptanceRate !== null ? `${formatNumber(qaSummary.acceptanceRate, 1)}%` : '—'}
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-500',
                      qaSummary.acceptanceRate === null
                        ? 'bg-neutral-300'
                        : qaSummary.acceptanceRate >= 95
                        ? 'bg-[#1E7E34]'
                        : qaSummary.acceptanceRate >= 85
                        ? 'bg-amber-500'
                        : 'bg-primary'
                    )}
                    style={{ width: `${Math.min(100, Math.max(0, qaSummary.acceptanceRate ?? 0))}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-on-surface-variant tabular-nums">
                <span className="text-emerald-700">{qaSummary.passedCount} Passed</span>
                <span>·</span>
                <span className={qaSummary.rejectedCount > 0 ? 'text-error font-bold' : ''}>
                  {qaSummary.rejectedCount} Rejected
                </span>
                <span>·</span>
                <span>{qaSummary.totalCount} Total</span>
              </div>
            </div>

            {/* Average Fat Percentage Card */}
            <div className="neu-card rounded-xl border border-neutral-200/90 p-4 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-on-surface-variant flex items-center gap-1.5">
                  <Droplets size={14} className="text-amber-600" />
                  Average Fat (%)
                </span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold',
                    qaSummary.avgFat === null
                      ? 'bg-neutral-100 text-neutral-600'
                      : qaSummary.avgFat >= 3.5
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : qaSummary.avgFat >= 3.2
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-red-50 text-error border border-red-200'
                  )}
                >
                  {qaSummary.avgFat === null
                    ? 'Pending'
                    : qaSummary.avgFat >= 3.5
                    ? 'Rich Grade'
                    : qaSummary.avgFat >= 3.2
                    ? 'Standard'
                    : 'Below 3.2%'}
                </span>
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums">
                  {qaSummary.avgFat !== null ? `${formatNumber(qaSummary.avgFat, 2)}%` : '—'}
                </div>
                <p className="text-[11px] font-medium text-on-surface-variant mt-1.5">
                  {qaSummary.fatCount > 0
                    ? `Mean across ${qaSummary.fatCount} fat test${qaSummary.fatCount === 1 ? '' : 's'} (target ≥ 3.20%)`
                    : 'Add Fat (%) on dispatch records to calculate average'}
                </p>
              </div>
              <div className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                {qaScope === 'today' && qaSummary.totalCount === 0 && rangeTankers.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setQaScope('range')}
                    className="text-primary font-bold hover:underline cursor-pointer"
                  >
                    View {rangeTankers.length} record{rangeTankers.length === 1 ? '' : 's'} in range →
                  </button>
                ) : (
                  <span>Coverage: {qaSummary.totalCount > 0 ? `${qaSummary.fatCount}/${qaSummary.totalCount} tankers` : '0 tankers'}</span>
                )}
              </div>
            </div>

            {/* Volume QA Cleared Card */}
            <div className="neu-card rounded-xl border border-neutral-200/90 p-4 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-on-surface-variant flex items-center gap-1.5">
                  <Truck size={14} className="text-primary" />
                  QA Cleared Volume
                </span>
                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-primary/10 text-primary tabular-nums">
                  {qaSummary.volumeAcceptanceRate !== null ? `${formatNumber(qaSummary.volumeAcceptanceRate, 1)}%` : '0%'}
                </span>
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight tabular-nums">
                  {formatNumber(qaSummary.passedLitres, 0, true, true)} L
                </div>
                <p className="text-[11px] font-medium text-on-surface-variant mt-1.5 tabular-nums">
                  {qaSummary.totalLitres > 0
                    ? `Of ${formatNumber(qaSummary.totalLitres, 0, true, true)} L dispatched`
                    : 'No dispatches logged for this scope'}
                </p>
              </div>
              <div className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                {qaSummary.passedCount} cleared · {qaSummary.rejectedCount} flagged
              </div>
            </div>

            {/* Lab Averages (Temp & pH) Card */}
            <div className="neu-card rounded-xl border border-neutral-200/90 p-4 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-on-surface-variant flex items-center gap-1.5">
                  <Activity size={14} className="text-primary" />
                  Lab Averages
                </span>
                <span className="text-[11px] font-semibold text-on-surface-variant">Temp &amp; pH</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="neu-inset rounded-lg p-2.5 border border-neutral-200/70">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-on-surface-variant mb-0.5">
                    <Thermometer size={12} className="text-primary" />
                    Avg Temp
                  </div>
                  <div
                    className={cn(
                      'text-lg font-black tabular-nums',
                      qaSummary.avgTemp === null
                        ? 'text-on-surface'
                        : qaSummary.avgTemp <= 6
                        ? 'text-emerald-700'
                        : 'text-error'
                    )}
                  >
                    {qaSummary.avgTemp !== null ? `${formatNumber(qaSummary.avgTemp, 1)}°C` : '—'}
                  </div>
                  <div className="text-[10px] font-semibold text-on-surface-variant">Target ≤ 6.0°C</div>
                </div>
                <div className="neu-inset rounded-lg p-2.5 border border-neutral-200/70">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-on-surface-variant mb-0.5">
                    <Beaker size={12} className="text-primary" />
                    Avg pH
                  </div>
                  <div
                    className={cn(
                      'text-lg font-black tabular-nums',
                      qaSummary.avgPh === null
                        ? 'text-on-surface'
                        : qaSummary.avgPh >= 6.6 && qaSummary.avgPh <= 6.8
                        ? 'text-emerald-700'
                        : 'text-error'
                    )}
                  >
                    {qaSummary.avgPh !== null ? formatNumber(qaSummary.avgPh, 2) : '—'}
                  </div>
                  <div className="text-[10px] font-semibold text-on-surface-variant">Range 6.6–6.8</div>
                </div>
              </div>
            </div>
          </div>

          {/* QA Metrics Breakdown & Fat Percentage Trends */}
          <div className="neu-card rounded-xl border border-neutral-200/90 p-4 sm:p-5">
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left: QA Fat % & Temperature Trends Chart */}
              <div className="xl:col-span-7 flex flex-col min-w-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <h4 className="text-sm sm:text-base font-bold text-on-surface tracking-tight">
                      {qaChartMode === 'fat_temp'
                        ? 'QA Fat % & Temperature Trends'
                        : qaChartMode === 'lab'
                        ? 'Acidity (pH) & Temperature Stability'
                        : 'QA Volume Clearance'}
                    </h4>
                    <p className="text-xs font-medium text-on-surface-variant tabular-nums">
                      {qaAnalytics.trendLabel} ·{' '}
                      {qaChartMode === 'fat_temp'
                        ? 'Fat ≥ 3.20% · Temp ≤ 6.0°C'
                        : qaChartMode === 'lab'
                        ? 'pH 6.6–6.8 · Temp ≤ 6.0°C'
                        : 'Cleared vs Flagged Liters'}
                    </p>
                  </div>

                  <div
                    role="tablist"
                    aria-label="QA chart view"
                    className="neu-inset inline-flex items-center p-0.5 rounded-lg border border-neutral-200/80 self-start sm:self-auto shrink-0"
                  >
                    {(
                      [
                        { id: 'fat_temp', label: 'Fat & Temp' },
                        { id: 'lab', label: 'pH & Temp' },
                        { id: 'volume', label: 'Volume QA' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={qaChartMode === tab.id}
                        onClick={() => setQaChartMode(tab.id)}
                        className={cn(
                          'px-2.5 py-1.5 sm:py-1 rounded-md text-xs font-bold transition-all cursor-pointer whitespace-nowrap',
                          qaChartMode === tab.id
                            ? 'bg-primary text-white shadow-xs'
                            : 'text-on-surface-variant hover:text-on-surface'
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {qaChartMode === 'fat_temp' && qaAnalytics.trendData.length > 0 && qaAnalytics.hasAnyFatOrTempPoints && (
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (showFatSeries && !showTempSeries) return;
                        setShowFatSeries((prev) => !prev);
                      }}
                      aria-pressed={showFatSeries}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap',
                        showFatSeries
                          ? 'bg-amber-50 text-amber-900 border-amber-300'
                          : 'bg-neutral-50 text-on-surface-variant border-neutral-200 opacity-65 hover:opacity-100'
                      )}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-[#D97706] shrink-0" aria-hidden="true" />
                      Fat (%)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (showTempSeries && !showFatSeries) return;
                        setShowTempSeries((prev) => !prev);
                      }}
                      aria-pressed={showTempSeries}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap',
                        showTempSeries
                          ? 'bg-red-50 text-primary border-red-200'
                          : 'bg-neutral-50 text-on-surface-variant border-neutral-200 opacity-65 hover:opacity-100'
                      )}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-[#C0171A] shrink-0" aria-hidden="true" />
                      Temp (°C)
                    </button>
                  </div>
                )}

                {qaAnalytics.trendData.length === 0 ? (
                  <div className="h-[260px] flex flex-col items-center justify-center text-center px-4 border border-dashed border-neutral-200 rounded-xl bg-neutral-50/50">
                    <Droplets size={24} className="text-on-surface-variant/50 mb-2" />
                    <p className="text-sm font-bold text-on-surface">No tanker QA dispatches recorded</p>
                    <p className="text-xs text-on-surface-variant mt-0.5">
                      Log tanker loading and lab readings in Truck &amp; QA to plot fat and temperature trends.
                    </p>
                    <Link
                      to="/truck-qa"
                      className="mt-3 text-xs font-bold text-primary hover:underline"
                    >
                      Record Tanker QA →
                    </Link>
                  </div>
                ) : qaChartMode === 'fat_temp' && !qaAnalytics.hasAnyFatOrTempPoints ? (
                  <div className="h-[260px] flex flex-col items-center justify-center text-center px-4 border border-dashed border-neutral-200 rounded-xl bg-neutral-50/50">
                    <Thermometer size={24} className="text-amber-600/60 mb-2" />
                    <p className="text-sm font-bold text-on-surface">Fat percentage and temperature readings pending</p>
                    <p className="text-xs text-on-surface-variant mt-0.5">
                      {qaAnalytics.trendData.length} period bucket{qaAnalytics.trendData.length === 1 ? '' : 's'} found, but Fat (%) and Temp (°C) have not been entered yet.
                    </p>
                    <button
                      type="button"
                      onClick={() => setQaChartMode('volume')}
                      className="mt-3 text-xs font-bold text-primary hover:underline cursor-pointer"
                    >
                      View Volume QA →
                    </button>
                  </div>
                ) : (
                  <div className="h-[260px] sm:h-[290px] min-h-[260px] w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={250} initialDimension={{ width: 640, height: 250 }}>
                      {qaChartMode === 'fat_temp' ? (
                        <ComposedChart data={qaAnalytics.trendData} margin={{ top: 14, right: 10, left: 0, bottom: 12 }}>
                          <defs>
                            <linearGradient id="fatTrendGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#D97706" stopOpacity={0.22} />
                              <stop offset="95%" stopColor="#D97706" stopOpacity={0.01} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(15,23,42,0.08)" />
                          <XAxis
                            dataKey="name"
                            axisLine={false}
                            tickLine={false}
                            minTickGap={18}
                            tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                            dy={8}
                          />
                          <YAxis
                            yAxisId="fat"
                            hide={!showFatSeries}
                            axisLine={false}
                            tickLine={false}
                            width={showFatSeries ? 44 : 0}
                            domain={[2.8, 'auto']}
                            tick={{ fontSize: 10, fill: '#B45309', fontWeight: 600 }}
                            tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                          />
                          <YAxis
                            yAxisId="temp"
                            orientation="right"
                            hide={!showTempSeries}
                            axisLine={false}
                            tickLine={false}
                            width={showTempSeries ? 42 : 0}
                            domain={[0, 'auto']}
                            tick={{ fontSize: 10, fill: '#C0171A', fontWeight: 600 }}
                            tickFormatter={(v) => `${v}°C`}
                          />
                          <Tooltip
                            content={({ active, payload, label }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const row = payload[0]?.payload;
                              return (
                                <div className="bg-white rounded-xl border border-primary/20 shadow-lg px-3 py-2.5 text-xs space-y-1.5 min-w-[175px]">
                                  <div className="font-bold text-on-surface border-b border-neutral-100 pb-1">
                                    {row?.fullDate || label}
                                  </div>
                                  <div className="flex items-center justify-between gap-4 tabular-nums">
                                    <span className="text-amber-800 font-semibold">Avg Fat</span>
                                    <span className="font-bold text-on-surface">
                                      {row?.avgFat !== null && row?.avgFat !== undefined ? `${formatNumber(row.avgFat, 2)}%` : '—'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-4 tabular-nums">
                                    <span className="text-primary font-semibold">Avg Temp</span>
                                    <span className="font-bold text-on-surface">
                                      {row?.avgTemp !== null && row?.avgTemp !== undefined ? `${formatNumber(row.avgTemp, 1)}°C` : '—'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-4 tabular-nums">
                                    <span className="text-emerald-700 font-semibold">Avg pH</span>
                                    <span className="font-bold text-on-surface">
                                      {row?.avgPh !== null && row?.avgPh !== undefined ? formatNumber(row.avgPh, 2) : '—'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-4 pt-1 border-t border-neutral-100 text-[11px] text-on-surface-variant tabular-nums">
                                    <span>{row?.tankerCount ?? 0} tanker{(row?.tankerCount ?? 0) === 1 ? '' : 's'}</span>
                                    <span>{formatNumber((row?.clearedLitres ?? 0) + (row?.flaggedLitres ?? 0), 0)} L</span>
                                  </div>
                                </div>
                              );
                            }}
                          />
                          {showFatSeries && (
                            <ReferenceLine
                              yAxisId="fat"
                              y={3.2}
                              stroke="#D97706"
                              strokeDasharray="4 4"
                              strokeWidth={1.25}
                              label={{ value: 'Min Fat 3.2%', position: 'insideBottomLeft', fill: '#B45309', fontSize: 10, fontWeight: 700 }}
                            />
                          )}
                          {showTempSeries && (
                            <ReferenceLine
                              yAxisId="temp"
                              y={6.0}
                              stroke="#C0171A"
                              strokeDasharray="4 4"
                              strokeWidth={1.25}
                              label={{ value: 'Max 6.0°C', position: 'insideTopRight', fill: '#C0171A', fontSize: 10, fontWeight: 700 }}
                            />
                          )}
                          {showFatSeries && (
                            <Area
                              yAxisId="fat"
                              type="monotone"
                              dataKey="avgFat"
                              name="Avg Fat (%)"
                              stroke="#D97706"
                              strokeWidth={2.5}
                              fillOpacity={1}
                              fill="url(#fatTrendGrad)"
                              connectNulls
                              dot={{ r: 3.5, fill: '#D97706', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                              activeDot={{ r: 5, fill: '#B45309', stroke: '#FFFFFF', strokeWidth: 2 }}
                              animationDuration={350}
                            />
                          )}
                          {showTempSeries && (
                            <Line
                              yAxisId="temp"
                              type="monotone"
                              dataKey="avgTemp"
                              name="Avg Temp (°C)"
                              stroke="#C0171A"
                              strokeWidth={2.25}
                              connectNulls
                              dot={{ r: 3.5, fill: '#C0171A', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                              activeDot={{ r: 5, fill: '#98000b', stroke: '#FFFFFF', strokeWidth: 2 }}
                              animationDuration={350}
                            />
                          )}
                        </ComposedChart>
                      ) : qaChartMode === 'lab' ? (
                        <ComposedChart data={qaAnalytics.trendData} margin={{ top: 14, right: 8, left: 0, bottom: 12 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(15,23,42,0.08)" />
                          <XAxis
                            dataKey="name"
                            axisLine={false}
                            tickLine={false}
                            minTickGap={18}
                            tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                            dy={8}
                          />
                          <YAxis
                            yAxisId="temp"
                            axisLine={false}
                            tickLine={false}
                            width={42}
                            domain={[0, 'auto']}
                            tick={{ fontSize: 10, fill: '#C0171A', fontWeight: 600 }}
                            tickFormatter={(v) => `${v}°C`}
                          />
                          <YAxis
                            yAxisId="ph"
                            orientation="right"
                            axisLine={false}
                            tickLine={false}
                            width={38}
                            domain={[6.2, 7.2]}
                            tick={{ fontSize: 10, fill: '#1E7E34', fontWeight: 600 }}
                            tickFormatter={(v) => Number(v).toFixed(1)}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: '12px',
                              border: '1px solid rgba(192,23,26,0.2)',
                              boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                              fontSize: '12px',
                              padding: '8px 12px',
                            }}
                            formatter={(value: any, name: string) => {
                              if (value === null || value === undefined) return ['—', name];
                              if (name.includes('Temp')) return [`${formatNumber(value, 1)}°C`, name];
                              return [formatNumber(value, 2), name];
                            }}
                            labelFormatter={(label, payload) => payload[0]?.payload?.fullDate || label}
                          />
                          <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '8px' }} />
                          <ReferenceLine
                            yAxisId="temp"
                            y={6.0}
                            stroke="#C0171A"
                            strokeDasharray="4 4"
                            strokeWidth={1.25}
                            label={{ value: 'Max 6.0°C', position: 'insideTopRight', fill: '#C0171A', fontSize: 10, fontWeight: 700 }}
                          />
                          <Line
                            yAxisId="temp"
                            type="monotone"
                            dataKey="avgTemp"
                            name="Avg Temp (°C)"
                            stroke="#C0171A"
                            strokeWidth={2.25}
                            connectNulls
                            dot={{ r: 3, fill: '#C0171A', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                            animationDuration={350}
                          />
                          <Line
                            yAxisId="ph"
                            type="monotone"
                            dataKey="avgPh"
                            name="Avg pH"
                            stroke="#1E7E34"
                            strokeWidth={2.25}
                            connectNulls
                            dot={{ r: 3, fill: '#1E7E34', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                            animationDuration={350}
                          />
                        </ComposedChart>
                      ) : (
                        <BarChart data={qaAnalytics.trendData} margin={{ top: 14, right: 12, left: 0, bottom: 12 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(15,23,42,0.08)" />
                          <XAxis
                            dataKey="name"
                            axisLine={false}
                            tickLine={false}
                            minTickGap={18}
                            tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                            dy={8}
                          />
                          <YAxis
                            axisLine={false}
                            tickLine={false}
                            width={50}
                            tick={{ fontSize: 10, fill: '#525252', fontWeight: 600 }}
                            tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k L` : `${v} L`)}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: '12px',
                              border: '1px solid rgba(192,23,26,0.2)',
                              boxShadow: '0 8px 20px -6px rgba(15,23,42,0.12)',
                              fontSize: '12px',
                              padding: '8px 12px',
                            }}
                            formatter={(value: any, name: string) => [`${formatNumber(value, 0)} L`, name]}
                            labelFormatter={(label, payload) => payload[0]?.payload?.fullDate || label}
                          />
                          <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600, paddingTop: '8px' }} />
                          <Bar
                            dataKey="clearedLitres"
                            name="QA Cleared (L)"
                            stackId="qaVol"
                            fill="#1E7E34"
                            radius={[0, 0, 0, 0]}
                            maxBarSize={36}
                            animationDuration={350}
                          />
                          <Bar
                            dataKey="flaggedLitres"
                            name="Flagged / Rejected (L)"
                            stackId="qaVol"
                            fill="#C0171A"
                            radius={[4, 4, 0, 0]}
                            maxBarSize={36}
                            animationDuration={350}
                          />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="mt-3 pt-3 border-t border-neutral-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-on-surface-variant tabular-nums">
                  <span>
                    {qaAnalytics.minFat !== null && qaAnalytics.maxFat !== null
                      ? `Fat: ${formatNumber(qaAnalytics.minFat, 2)}%–${formatNumber(qaAnalytics.maxFat, 2)}%`
                      : 'Fat: —'}
                    {' · '}
                    {qaAnalytics.minTemp !== null && qaAnalytics.maxTemp !== null
                      ? `Temp: ${formatNumber(qaAnalytics.minTemp, 1)}–${formatNumber(qaAnalytics.maxTemp, 1)}°C`
                      : 'Temp: —'}
                  </span>
                  <span>
                    Rich Grade (≥ 3.50%):{' '}
                    <strong className="text-emerald-700">
                      {qaAnalytics.richFatCount}/{qaAnalytics.fatTested}
                    </strong>
                  </span>
                </div>
              </div>

              {/* Right: Lab Parameter Compliance + MCC Quality Breakdown */}
              <div className="xl:col-span-5 xl:border-l xl:border-neutral-200/80 xl:pl-6 flex flex-col gap-5 min-w-0">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h4 className="text-sm font-bold text-on-surface tracking-tight">Parameter Compliance Breakdown</h4>
                    <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                      {qaAnalytics.scopeCount} tanker{qaAnalytics.scopeCount === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {qaAnalytics.compliance.map((metric) => {
                      const pct = metric.rate;
                      const barColor =
                        pct === null
                          ? 'bg-neutral-300'
                          : pct >= 95
                          ? 'bg-[#1E7E34]'
                          : pct >= 85
                          ? 'bg-amber-500'
                          : 'bg-primary';
                      const textColor =
                        pct === null
                          ? 'text-on-surface-variant'
                          : pct >= 95
                          ? 'text-emerald-700'
                          : pct >= 85
                          ? 'text-amber-700'
                          : 'text-error';

                      return (
                        <div key={metric.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-on-surface truncate">
                              {metric.label}{' '}
                              <span className="text-[11px] font-medium text-on-surface-variant">({metric.target})</span>
                            </span>
                            <span className={cn('font-bold tabular-nums shrink-0', textColor)}>
                              {pct !== null ? `${formatNumber(pct, 0)}%` : '—'}{' '}
                              <span className="text-[11px] font-medium text-on-surface-variant">
                                ({metric.passed}/{metric.tested})
                              </span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                            <div
                              className={cn('h-full rounded-full transition-all duration-500', barColor)}
                              style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {qaAnalytics.mccBreakdown.length > 0 && (
                  <div className="pt-4 border-t border-neutral-200/80">
                    <h4 className="text-xs font-bold text-on-surface-variant tracking-tight mb-2.5">
                      Station Quality Breakdown
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-neutral-200 text-[11px] font-bold text-on-surface-variant">
                            <th className="py-1.5 pr-2">MCC</th>
                            <th className="py-1.5 px-2 text-right">Loads</th>
                            <th className="py-1.5 px-2 text-right">Pass</th>
                            <th className="py-1.5 pl-2 text-right">Avg Fat</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100 tabular-nums">
                          {qaAnalytics.mccBreakdown.slice(0, 6).map((row) => (
                            <tr key={row.name}>
                              <td className="py-2 pr-2 font-semibold text-on-surface truncate max-w-[130px]">{row.name}</td>
                              <td className="py-2 px-2 text-right text-on-surface-variant">{row.total}</td>
                              <td
                                className={cn(
                                  'py-2 px-2 text-right font-bold',
                                  row.acceptanceRate >= 95
                                    ? 'text-emerald-700'
                                    : row.acceptanceRate >= 85
                                    ? 'text-amber-700'
                                    : 'text-error'
                                )}
                              >
                                {formatNumber(row.acceptanceRate, 0)}%
                              </td>
                              <td className="py-2 pl-2 text-right font-bold text-on-surface">
                                {row.avgFat !== null ? `${formatNumber(row.avgFat, 2)}%` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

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
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240} initialDimension={{ width: 640, height: 240 }}>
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
